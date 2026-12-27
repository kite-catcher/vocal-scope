"""R2 local replay. No network access. Run from the project root with -B."""
import argparse
import base64
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess
import wave

import numpy as np

from acoustic_study import convolve, negatives, pairs, pcm16, read_pcm, require, scaled, verify


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def inventory(root, sources):
    with (root/'verified.csv').open(encoding='utf-8-sig') as f:
        files = list(csv.DictReader(f))
    result = []
    for entry in files:
        name = entry['relative']
        if name.split('/')[0] not in sources:
            continue
        path = (root/name).resolve()
        require(path.is_relative_to(root) and digest(path)==entry['sha256'], f'verify {name}')
        result.append(path)
    return sorted(result)


def response(file, rate, channel=0):
    # Preserve the 8 kHz limit of the phone channels. Never fill the upper spectrum with noise.
    if file.parent.name=='AIR':
        with wave.open(str(file)) as w:
            require(w.getparams()[:4]==(2,2,16000,48000), 'AIR format')
            require(channel in (0,1), 'AIR channel')
            h = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1,2)[:,channel].astype(float)/32768
        spec = np.fft.rfft(h)
        spec[-1] *= .5
        return np.fft.irfft(spec, n=rate*3)*(rate/16000)
    sr, h = read_pcm(file,3)
    require(sr==96000 and len(h)==sr*2, 'QMUL format')
    spec = np.fft.rfft(h)[:rate+1].copy()
    spec[-1] = 2*spec[-1].real
    return np.fft.irfft(spec,n=rate*2)*(rate/sr)


def filters(root):
    result = {}
    for f in verify(root.parent/'acoustics'):
        if f.parent.name=='Omni':
            result['classroom',f.stem] = f
    for f in inventory(root, {'AIR','QMUL'}):
        if f.parent.name=='AIR':
            place, kind = f.stem.split('_')[-2:]
            result[place,kind] = f
        elif f.stem in ('x04y06','x04y12'):
            result[f.parent.name,f.stem] = f
    require(len(result)==22 and len(set(k[0] for k in result))==7, 'room coverage')
    return result


def through(x,h):
    y = convolve(x,h)
    require(np.linalg.norm(y)>0, 'empty convolution')
    y *= np.linalg.norm(x)/np.linalg.norm(y)
    return y*min(1., .999/np.max(np.abs(y)))


def register_cases(root, old, extra=False, *, dry_only=False):
    rooms = {} if dry_only else filters(root)
    if extra:
        rooms = {(f.parent.name,f.stem):f for f in inventory(root,{'QMUL'})
                 if f.stem not in ('x04y06','x04y12')}
        require(len(rooms)==12,'additional grid')
    cache = {}
    seen = set()
    for split in ('validation','test','train'):
        for f in sorted((old/split).glob('*.wav')):
            match = re.fullmatch(r'(\d+)_([mf])_(chest|falsetto)\.wav',f.name)
            require(match is not None, 'CCMUSIC name')
            rate, x = read_pcm(f)
            key = (rate, hashlib.sha256(x.astype('<f4').tobytes()).hexdigest())
            if key in seen:
                continue
            seen.add(key)
            if match[2]!='m':
                continue
            meta = dict(split=split,id=match[1],truth=match[3],rate=rate,preset='male',pcmHash=key[1])
            if not extra:
                yield dict(meta,room='dry',point='dry'), x
            for (room,point),file in rooms.items():
                if (file,rate) not in cache:
                    cache[file,rate] = response(file,rate)
                yield dict(meta,room=room,point=point), through(x,cache[file,rate])


def run(cases, output):
    cmd = ['node.exe','node_modules/vite-node/vite-node.mjs','scripts/evaluation/fieldStudy.ts']
    with output.open('x',encoding='utf-8') as report, subprocess.Popen(
            cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf-8') as p:
        count = 0
        for meta, x in cases:
            require(len(x)>0 and np.isfinite(x).all(), 'invalid samples')
            data = base64.b64encode(x.astype('<f4').tobytes()).decode('ascii')
            kind = meta.get('kind','room')
            p.stdin.write(' '.join([kind,meta['preset'],str(meta['rate']),data])+'\n')
            p.stdin.flush()
            result = json.loads(p.stdout.readline())
            report.write(json.dumps({**meta,**result},allow_nan=False,separators=(',',':'))+'\n')
            count += 1
            if count%1000==0:
                print(count,flush=True)
        p.stdin.close()
        require(p.wait()==0, 'worker failure')
    print(output.name,count,flush=True)

def background(root):
    noise = inventory(root, {'ESC50'})
    require(len(noise)==12, 'ESC noise inventory')
    for f in noise:
        rate, x = read_pcm(f)
        require(rate==44100, 'noise rate')
        yield f.stem, x


def noise_cases(root):
    for m, x in negatives():
        yield dict(m,kind='weak',group='synthetic'), x
    for key, x in background(root):
        m = dict(id=key,rate=44100,kind='weak',preset='male',group='recorded')
        yield dict(m,condition='natural'), x
        for db in (-56,-62,-68):
            yield dict(m,condition=str(db)), pcm16(scaled(x,db))
        alternating = np.concatenate([x[:44100],scaled(x[44100:-44100],-62),x[-44100:]])
        yield dict(m,condition='variable'), pcm16(alternating)


def phone_cases(root):
    previous = list(pairs(verify(root.parent/'acoustics')))
    old = {m['id'] for m,_ in previous}
    for m,x in previous:
        yield dict(m,kind='weak',group='legacy'), x
    groups = {}
    for f in inventory(root,{'Hannover'}):
        speaker,mode,vowel,note,device,take = f.stem.split('_')
        key = '_'.join([speaker,mode,vowel,note,take])
        require(key not in old and device not in groups.get(key, {}), 'overlap or duplicate pair')
        groups.setdefault(key,{})[device] = f
    require(len(groups)==150,'new paired recordings')
    for key, channels in groups.items():
        speaker = key.split('_')[0]
        expected = {'behringer','MotorolaOne'} if speaker=='s4' else {'behringer','MotorolaOne','IPhone'}
        require(set(channels)==expected, 'missing channel')
        for channel, f in channels.items():
            rate, x = read_pcm(f)
            require(rate==44100,'phone rate')
            m = dict(id=key,rate=rate,preset='female' if speaker in ('s1','s4') else 'male',
                     kind='weak',condition=channel.lower())
            yield dict(m,group='natural'), x
            if channel!='behringer':
                yield dict(m,group='quiet'), pcm16(scaled(x,-62))
                # Same utterance, unchanged frame grid. One strong onset and a weak continuation.
                cut = len(x)//3
                amplitude = np.ones(len(x))
                amplitude[:cut] = 10**(32/20)
                mixed = pcm16(scaled(x,-62)*amplitude)
                yield dict(m,group='variable',cut=cut), mixed


def vowel_cases(root):
    files = inventory(root,{'VocalSet'})
    require(len(files)==40 and len({f.parents[2].name for f in files})==20,'VocalSet inventory')
    rooms = filters(root)
    noises = list(background(root))
    for i,f in enumerate(files):
        speaker = f.parents[2].name
        rate, x = read_pcm(f)
        require(rate==44100 and f.parent.name in ('pp','straight') and f.stem.endswith('_u'), 'sustained /u/ only')
        m = dict(id=f.stem,singer=speaker,style=f.parent.name,rate=rate,kind='weak',
                 preset='female' if speaker.startswith('female') else 'male')
        yield dict(m,condition='original'),x
        soft = scaled(x,-62)
        yield dict(m,condition='quiet'),pcm16(soft)
        cut = len(x)//3
        mixed = soft.copy()
        mixed[:cut] *= 10**(32/20)
        yield dict(m,condition='variable',cut=cut),pcm16(mixed)
        noise = np.resize(noises[i%len(noises)][1],len(x))
        yield dict(m,condition='snr10'),pcm16(soft+scaled(noise,-72))
        for room in sorted(set(place for place,_ in rooms)):
            choices = [f for (place,_),f in rooms.items() if place==room]
            h = response(choices[i%len(choices)],rate)
            yield dict(m,kind='vowel',condition=room),through(x,h)

def personal(root):
    rate, x = read_pcm(root.parent/'alpha1'/'核听原声.wav')
    yield dict(id='personal',kind='personal',rate=rate,preset='male'), x


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data',type=Path)
    parser.add_argument('legacy',type=Path)
    parser.add_argument('batch')
    parser.add_argument('suites',nargs='+',choices=['register','additional','phone','vowel','noise','personal'])
    args = parser.parse_args()
    require(re.fullmatch('[A-Za-z0-9_-]+',args.batch),'choose a new batch name')
    root = (args.data/'acoustic-r2').resolve()
    dest = (args.data/'alpha2'/args.batch).resolve()
    require(dest.is_relative_to(args.data.resolve()) and not dest.is_relative_to(Path.cwd().resolve()),
            'use external storage')
    scripts = Path(__file__).parent
    protocol = {p.name:digest(p) for p in [Path(__file__),scripts/'fieldStudy.ts',
               scripts/'fieldCandidates.ts',scripts/'acousticCandidates.ts',scripts/'acoustic_study.py',
               scripts/'runner.ts',root/'verified.csv',root.parent/'acoustics'/'verified-files.csv']}
    protocol['numpy'] = np.__version__
    dest.mkdir(parents=True,exist_ok=True)
    log = dest/'field-protocol.json'
    if not log.exists():
        with log.open('x',encoding='utf8') as f:
            json.dump(protocol,f,indent=2)
    require(json.loads(log.read_text(encoding='utf8'))==protocol,'inputs changed, use a new batch')
    cases = {'register':register_cases(root,args.legacy),'additional':register_cases(root,args.legacy,True),'phone':phone_cases(root),
             'vowel':vowel_cases(root),'noise':noise_cases(root),'personal':personal(root)}
    for name in args.suites:
        run(cases[name],dest/(name+'.jsonl'))


if __name__=='__main__':
    main()
