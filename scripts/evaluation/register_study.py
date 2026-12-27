"""R3. Local, fixed short-note replay. No personal input, fitting, or network."""
import argparse
import json
from pathlib import Path
import re

import numpy as np

from field_study import (background, digest, filters, inventory, register_cases, require, response,
                         run, through)


def stress(x, rate, noise):
    freq=np.fft.rfftfreq(len(x), 1/rate)
    rolled=np.fft.irfft(np.fft.rfft(x)/np.sqrt(1+(freq/3200)**4),n=len(x))
    rolled*=np.linalg.norm(x)/np.linalg.norm(rolled)
    noise=np.resize(noise,len(x))
    mixed=x+noise*np.linalg.norm(x)/np.linalg.norm(noise)/np.sqrt(10)
    return {k:v/max(1.,np.max(np.abs(v))/.999) for k,v in
            [('rolloff',rolled),('noise10',mixed)]}


def cases(root, legacy, suite):
    if suite in ('grid','extra'):
        for m,x in register_cases(root,legacy,suite=='extra'):
            yield dict(m,kind='note'),x
        return
    if suite=='reserve':
        files=inventory(root.parent/'register-r3'/'air-more',{'AIR'})
        expected={f'air_type1_air_phone_{room}_{kind}' for room in ('corridor','lecture','lecture1')
                  for kind in ('hfrp','hhp')}
        require(len(files)==6 and {f.stem for f in files}==expected,'additional AIR points')
        cache={}
        for m,x in register_cases(root,legacy,dry_only=True):
            rate=m['rate']
            for file in files:
                room,point=file.stem.split('_')[-2:]
                for channel in (0,1):
                    key=file,rate,channel
                    if key not in cache:
                        cache[key]=response(file,rate,channel)
                    yield dict(m,room=room,point=point+str(channel),kind='note'),through(x,cache[key])
        return
    require(suite in ('channel','stress'),'invalid suite')
    irs={k:f for k,f in filters(root).items() if f.parent.name=='AIR'}
    require(len(irs)==8,'AIR points')
    cache={}
    noises=[x for _,x in background(root)] if suite=='stress' else []
    for i,(m,x) in enumerate(register_cases(root,legacy,dry_only=True)):
        rate=m['rate']
        if suite=='channel':
            for (room,point),file in irs.items():
                if (file,rate) not in cache:
                    cache[file,rate]=response(file,rate,channel=1)
                yield dict(m,room=room,point=point,kind='note'),through(x,cache[file,rate])
        else:
            require(rate in (22050,44100),'unexpected sample rate')
            noise=noises[i%len(noises)]
            if rate==22050:
                # Band-limit the 44.1 kHz noise before decimation.
                spec=np.fft.rfft(noise)
                spec[len(noise)//4:]=0
                noise=np.fft.irfft(spec,n=len(noise))[::2]
            for name,y in stress(x,rate,noise).items():
                yield dict(m,room=name,point='stress',kind='note'),y


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('data',type=Path)
    parser.add_argument('legacy',type=Path)
    parser.add_argument('batch')
    parser.add_argument('suite',choices=['grid','extra','channel','stress','reserve'])
    args=parser.parse_args()
    require(re.fullmatch('[A-Za-z0-9_-]+',args.batch),'invalid batch')
    root=(args.data/'acoustic-r2').resolve()
    dest=(args.data/'register-r3'/args.batch).resolve()
    require(dest.is_relative_to(args.data.resolve()) and not dest.is_relative_to(Path.cwd().resolve()),
            'use external storage')
    scripts=Path(__file__).parent
    files=[scripts/f for f in ['register_study.py','field_study.py','fieldStudy.ts','noteReview.ts',
           'acousticCandidates.ts','acoustic_study.py','runner.ts']]
    files.extend([root/'verified.csv',root.parent/'acoustics'/'verified-files.csv',
                  Path('public/models/swiftf0.onnx'),Path('src/audio/dsp/fft.ts')])
    dest.mkdir(parents=True,exist_ok=True)
    path=dest/(args.suite+'.jsonl')
    require(not path.exists(),'new output required')
    protocol={p.name:digest(p) for p in files}
    protocol['extraAIR']=digest(root.parent/'register-r3'/'air-more'/'verified.csv')
    protocol['numpy']=np.__version__
    with path.with_suffix('.json').open('x',encoding='utf8') as f:
        json.dump(protocol,f,sort_keys=True)
    run(cases(root,args.legacy,args.suite),path)


if __name__=='__main__':
    main()
