"""Local research only. Python owns labels and perturbations. Node receives mono PCM and preset."""
import argparse
import base64
import csv
import hashlib
import json
import re
import subprocess
import wave
from pathlib import Path

import numpy as np


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_pcm(file, width=2):
    with wave.open(str(file), 'rb') as w:
        require(w.getnchannels() == 1 and w.getsampwidth() == width, f'PCM format: {file.name}')
        raw = w.readframes(w.getnframes())
        require(len(raw) == width * w.getnframes() > 0, f'PCM length: {file.name}')
        if width == 2:
            return w.getframerate(), np.frombuffer(raw, '<i2').astype(float) / 32768
        b = np.frombuffer(raw, np.uint8).astype(np.int32).reshape(-1, 3)
        data = b[:, 0] + 256*b[:, 1] + 65536*b[:, 2]
        data[data >= 2**23] -= 2**24
        return w.getframerate(), data.astype(float) / 2**23


def verify(root):
    with (root/'verified-files.csv').open(encoding='utf-8-sig') as f:
        entries = list(csv.DictReader(f))
    require(len({e['relative_path'] for e in entries}) == 75, 'acoustic inventory')
    for e in entries:
        p = (root/e['relative_path']).resolve()
        require(p.is_relative_to(root.resolve()), 'inventory path')
        require(hashlib.sha256(p.read_bytes()).hexdigest() == e['sha256'], f'SHA-256: {p.name}')
    return sorted(root/e['relative_path'] for e in entries if e['relative_path'].endswith('.wav'))


def sources(root):
    seen = set()
    for split, n in [('validation', 256), ('test', 257)]:
        files = sorted((root/split).glob('*.wav'))
        require(len(files) == n, f'CCMUSIC {split} size')
        for f in files:
            m = re.fullmatch(r'(\d+)_([mf])_(chest|falsetto)\.wav', f.name)
            require(m is not None, f'label: {f.name}')
            rate, x = read_pcm(f)
            key = (rate, hashlib.sha256(x.astype('<f4').tobytes()).hexdigest())
            require(rate in (22050, 44100) and np.linalg.norm(x) > 0, 'invalid source')
            yield dict(id=m[1], preset='male' if m[2]=='m' else 'female', rate=rate, truth=m[3],
                       split=split, duplicate=key in seen, pcmHash=key[1]), x
            seen.add(key)


def convolve(x, h):
    n = 1 << (len(x) + len(h) - 2).bit_length()
    full = np.fft.irfft(np.fft.rfft(x, n)*np.fft.rfft(h, n), n)
    start = np.argmax(np.abs(h))
    return full[start:start+len(x)]


def room_cases(files, clips, split):
    x = np.arange(200, dtype=float)/250
    require(np.allclose(x, convolve(x, np.array([0., 1., 0.])), atol=1e-10), 'impulse alignment')
    irs = [p for p in files if p.parent.name=='Omni']
    require(len(irs)==10, 'response count')
    filters = {}
    for p in irs:
        rate, h = read_pcm(p, 3)
        require(rate == 96000 and len(h)==2*rate, 'response format')
        for sr in (22050, 44100):
            spectrum = np.fft.rfft(h)[:sr+1].copy()
            spectrum[-1] = 2*spectrum[-1].real
            filters[p, sr] = np.fft.irfft(spectrum, n=sr*2)*(sr/rate)
    for m, x in clips:
        if m['split'] != split:
            continue
        yield dict(m, condition='dry'), x
        if m['duplicate']:
            continue
        for idx, p in enumerate(irs):
            y = convolve(x, filters[p, m['rate']])
            y *= np.linalg.norm(x)/np.linalg.norm(y)
            limit = min(1., .999/np.max(np.abs(y)))
            if limit < 1 and split=='validation':
                yield dict(m, condition='level', position=p.stem), x*limit
            yield dict(m, condition='rir', position=p.stem, group='first7' if idx<7 else 'last3',
                       limited=bool(limit<1)), y*limit
        for case in ('dry48', 'echo', 'noise'):
            yield dict(m, condition=case, simulation=case), x


def pairs(files):
    keys = set()
    for f in files:
        if f.parent.name not in ('Edge', 'Curbing'):
            continue
        speaker, mode, vowel, note, device, take = f.stem.split('_')
        key = '_'.join([speaker, mode, vowel, note, take])
        rate, y = read_pcm(f)
        require(rate==44100 and (key, device.lower()) not in keys, 'device pair')
        keys.add((key, device.lower()))
        yield dict(id=key, preset='female' if speaker in ('s1','s4') else 'male',
                   condition=device.lower(), rate=rate), y
    require(len(keys)==64 and all((i, d) in keys for i, _ in keys
            for d in ('behringer','motorolaone')), 'incomplete pairs')


def run(rows, study, output):
    # One line in, one line out. No PCM written to disk, no metadata sent to the classifier.
    cmd = ['node.exe', 'node_modules/vite-node/vite-node.mjs', 'scripts/evaluation/acousticStudy.ts']
    kind = {'devices':'phone','negative':'weak','attenuated':'weak','personal':'personal'}.get(study, 'room')
    count = 0
    with output.open('x', encoding='utf-8') as report, subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf-8') as proc:
        for m, y in rows:
            require(len(y)>0 and np.isfinite(y).all(), 'invalid waveform')
            data = base64.b64encode(y.astype('<f4').tobytes()).decode('ascii')
            request = [kind, m['preset'], str(m['rate']), m.get('simulation', 'none'), data]
            proc.stdin.write(' '.join(request)+'\n')
            proc.stdin.flush()
            line = proc.stdout.readline()
            require(line, 'worker exited before responding')
            stats = json.loads(line)
            report.write(json.dumps({**m, **stats}, separators=(',', ':'), allow_nan=False)+'\n')
            count += 1
        proc.stdin.close()
        require(proc.wait()==0, 'worker failed')
    print(study, count, flush=True)

def scaled(y, db):
    return y*(10**(db/20)/np.sqrt(np.mean(y*y)))


def pcm16(y):
    return np.clip(np.rint(y*32768), -32768, 32767)/32768


def negatives():
    for rate in (16000, 44100, 48000):
        t = np.arange(rate*3//4)/rate
        yield dict(id=str(rate), preset='male', condition='silence', rate=rate), np.zeros_like(t)
        for seed in range(3):
            rng = np.random.default_rng(rate+seed)
            noise = rng.standard_normal(len(t))
            phase = rng.uniform(-np.pi, np.pi)
            hz = np.fft.rfftfreq(len(t), 1/rate)
            spectrum = np.fft.rfft(noise)
            pink = np.fft.irfft(spectrum/np.sqrt(np.maximum(30, hz)), n=len(t))
            breath = np.fft.irfft(spectrum*((hz>500)&(hz<4500)), n=len(t))*np.sin(4*np.pi*t)**2
            hum = (50, 60, 60)[seed]
            mains = sum(np.sin(k*2*np.pi*t*hum+phase)/k for k in range(1, 8))
            fan = np.fft.irfft(spectrum/(1+(hz/700)**2), n=len(t)) + .1*mains
            click = np.zeros_like(t)
            click[::rate//5] = 1
            whistle = np.sin(2*np.pi*350*t+phase+1.3*np.sin(2*np.pi*t*4))
            tone = np.sin(2*np.pi*t*(120+40*seed)+phase)
            # Harmonic interference with slow motor speed drift. Especially prone to false triggers.
            motor = sum(np.sin(k*(2*np.pi*t*(120+20*seed)+phase+.45*np.sin(5*np.pi*t)))/k
                        for k in range(1, 6))
            swell = 1+.22*np.sin(6*np.pi*t+phase)
            for case, y in dict(white=noise, pink=pink, breath=breath, mains=mains, fan=fan,
                                click=click, whistle=whistle, tone=tone, motor=motor, modulated=motor*swell,
                                humNoise=mains*swell+.05*noise).items():
                for db in (-48, -55, -63, -72):
                    yield dict(id=f'{rate}-{seed}-{db}', preset='male', condition=case,
                               rate=rate, db=db), pcm16(scaled(y, db))


def attenuated(clips):
    # Fixed sample across the four sex/register strata, one reference per recording.
    rng = np.random.default_rng(20261227)
    for preset in ('male','female'):
        for truth in ('chest','falsetto'):
            pool = [(m, x) for m, x in clips if m['split']=='test' and not m['duplicate']
                    and m['preset']==preset and m['truth']==truth]
            for i in np.linspace(0, len(pool)-1, 16, dtype=int):
                m, x = pool[i]
                yield dict(m, condition='reference'), x
                noise = rng.standard_normal(len(x))
                for db in (-50, -56, -62, -68, -74):
                    yield dict(m, condition=f'clean{db}'), pcm16(scaled(x, db))
                for snr in (20, 10, 0):
                    mixed = scaled(x, -62)+scaled(noise, -62-snr)
                    yield dict(m, condition=f'snr{snr}'), pcm16(mixed)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', type=Path)
    parser.add_argument('legacy', type=Path)
    parser.add_argument('run_name')
    parser.add_argument('studies', nargs='+', choices=['validation','test','devices','negative','attenuated','personal'])
    args = parser.parse_args()
    require(re.fullmatch(r'[A-Za-z0-9_-]+', args.run_name), 'use a new run name')
    root = args.data.resolve()
    dest = (root/'alpha2'/args.run_name).resolve()
    require(dest.is_relative_to(root) and not dest.is_relative_to(Path.cwd().resolve()), 'external data only')
    files = verify(root/'acoustics')
    clips = list(sources(args.legacy))
    require(sum(m['duplicate'] for m, _ in clips)==1, 'check PCM duplicates')
    dest.mkdir(parents=True, exist_ok=True)
    scripts = Path(__file__).parent
    protocol = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in [
        Path(__file__), scripts/'acousticCandidates.ts', scripts/'acousticStudy.ts', scripts/'simulation.ts',
        scripts/'runner.ts', root/'acoustics'/'verified-files.csv']}
    protocol['numpy'] = np.__version__
    index = dest/'protocol.json'
    if not index.exists():
        with index.open('x', encoding='utf-8') as f:
            json.dump(protocol, f, indent=2)
    require(json.loads(index.read_text(encoding='utf-8')) == protocol, 'choose a new run after script changes')
    for study in args.studies:
        if study in ('test','validation'):
            rows = room_cases(files, clips, study)
        elif study=='devices':
            rows = pairs(files)
        elif study=='personal':
            rate, y = read_pcm(root/'alpha1'/'核听原声.wav')
            rows = [(dict(id='personal', preset='male', rate=rate, condition='unlabelled'), y)]
        elif study=='negative':
            rows = negatives()
        else:
            rows = attenuated(clips)
        run(rows, study, dest/(study+'.jsonl'))


if __name__ == '__main__':
    main()
