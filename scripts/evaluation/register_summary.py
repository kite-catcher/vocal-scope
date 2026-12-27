"""Paired error counts and source-clustered descriptive intervals for R3."""
import csv
import json
import math
from pathlib import Path
import sys

import numpy as np

from acoustic_study import require

LABELS=('chest','falsetto')


def source(row):
    return row['rate'],row['pcmHash']


def validate(rows,n_sources,n_points):
    points=set()
    pairs=set()
    labels={}
    for r in rows:
        key=source(r)
        point=r['room'],r['point']
        require((key,point) not in pairs,'duplicate observation')
        pairs.add((key,point))
        points.add(point)
        meta=r['truth'],r['split']
        require(r['truth'] in LABELS and labels.setdefault(key,meta)==meta,'label or split mismatch')
        orig=r['base']['pred']
        if orig!=r['pred']:
            require({orig,r['pred']}==set(LABELS) and r['features'] is not None,'invalid correction')
    require(len(labels)==n_sources and len(points)==n_points and len(pairs)==n_sources*n_points,
            'incomplete grid')
    return labels


def prediction(r,arm):
    base=r['base']
    if arm=='protectChest':
        if base['pred']=='chest' and base['counts']['chest']==base['voiced']:
            return 'chest'
        return r['pred']
    if arm=='both' or (arm=='toChest' and r['pred']=='chest') or (arm=='toFalsetto' and r['pred']=='falsetto'):
        return r['pred']
    require(arm in ('base','toChest','toFalsetto'),'unknown comparison')
    return base['pred']


def score(rows,arm):
    result=dict(arm=arm,total=len(rows),eligible=0,chest=0,falsetto=0,c2f=0,f2c=0,
                hits=0,other=0,fixed=0,broken=0)
    affected={'chest':set(),'falsetto':set()}
    for r in rows:
        truth,before,after=r['truth'],r['base']['pred'],prediction(r,arm)
        result[truth]+=1
        result['eligible']+=int(r['features'] is not None)
        if after==truth:
            result['hits']+=1
            result['fixed']+=int(before!=after)
        elif after in LABELS:
            affected[truth].add(source(r))
            result['c2f' if truth=='chest' else 'f2c']+=1
            result['broken']+=int(before==truth)
        else:
            result['other']+=1
    return dict(result,affectedC=len(affected['chest']),affectedF=len(affected['falsetto']))


def paired_delta(rows,truth):
    """Change in errors (percentage points), resampling recordings, not IRs."""
    clusters={}
    for r in rows:
        if r['truth']==truth:
            delta=int(r['base']['pred']==truth)-int(r['pred']==truth)
            clusters.setdefault(source(r),[]).append(delta)
    require(clusters and len({len(v) for v in clusters.values()})==1,'unbalanced clusters')
    values=np.array(list(clusters.values())).mean(axis=1)*100
    rng=np.random.default_rng(20261227)
    samples=values[rng.integers(0,len(values),size=(4000,len(values)))].mean(axis=1)
    return tuple(round(float(x),3) for x in (values.mean(),*np.quantile(samples,[.025,.975])))


def match_pitch(dry):
    """Greedy 1:1 matching by dry F0 within a quarter semitone; no vote input."""
    candidates=[]
    pitched=[r for r in dry if (r['base']['medianHz'] or 0)>0]
    for a in pitched:
        if a['truth']!='chest':
            continue
        for b in pitched:
            if b['truth']!='falsetto' or a['split']!=b['split'] or a['rate']!=b['rate']:
                continue
            cents=abs(1200*math.log2(a['base']['medianHz']/b['base']['medianHz']))
            if cents<=25:
                candidates.append((cents,source(a),source(b)))
    selected=set()
    for _,a,b in sorted(candidates):
        if a not in selected and b not in selected:
            selected.update((a,b))
    return selected


def groups(suite,rows,matched):
    for room in sorted({x['room'] for x in rows}):
        yield room,[r for r in rows if r['room']==room]
    if suite=='grid':
        yield 'six',[r for r in rows if r['room'] not in ('dry','classroom')]
        rows=[r for r in rows if r['room']!='dry']
    if suite!='stress':
        yield 'all',rows
        yield 'matchedPitch',[r for r in rows if source(r) in matched]
        for rate in (22050,44100):
            yield str(rate),[r for r in rows if r['rate']==rate]
        for split in ('validation','train','test'):
            yield split,[r for r in rows if r['split']==split]
    yield 'outsidePilot',[r for r in rows if r['split']!='validation']


def aggregate(root,reference):
    protocol=None
    labels=None
    matched=set()
    for suite,size,old in [('grid',23,'register'),('extra',12,'additional'),
                           ('channel',8,None),('stress',2,None),('reserve',12,None)]:
        current=json.loads((root/(suite+'.json')).read_text(encoding='utf8'))
        require(current and (protocol is None or current==protocol),'different protocols')
        protocol=current
        with (root/(suite+'.jsonl')).open(encoding='utf8') as f:
            rows=[json.loads(line) for line in f]
        check=validate(rows,458,size)
        require(labels is None or labels==check,'source mismatch')
        labels=check
        if old:
            with (reference/(old+'.jsonl')).open(encoding='utf8') as f:
                for r,line in zip(rows,f,strict=True):
                    prev=json.loads(line)
                    keys=('truth','split','rate','pcmHash','room','point')
                    require(all(r[k]==prev[k] for k in keys) and r['base']==prev['arms']['base'],
                            'baseline has drifted')
        if suite=='grid':
            dry=[r for r in rows if r['room']=='dry']
            require(len(dry)==458,'missing dry recordings')
            matched=match_pitch(dry)
            require(matched,'no pitch pairs')
        for group,items in groups(suite,rows,matched):
            for arm in ('base','toChest','toFalsetto','both','protectChest'):
                out=dict(suite=suite,group=group,**score(items,arm))
                if arm=='both' and group in ('all','outsidePilot','dry','rolloff','noise10','matchedPitch'):
                    for truth,prefix in [('chest','c2f'),('falsetto','f2c')]:
                        for suffix,value in zip(('Delta','Lo','Hi'),paired_delta(items,truth)):
                            out[prefix+suffix]=value
                yield out


def write(root,reference):
    rows=list(aggregate(root,reference))
    fields=list(dict.fromkeys(k for r in rows for k in r))
    with (root/'summary.csv').open('x',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print('aggregate rows',len(rows))


if __name__=='__main__':
    write(Path(sys.argv[1]),Path(sys.argv[2]))
