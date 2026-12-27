"""Aggregate R2 evidence. No per-recording IDs in the exported CSV."""
import csv
import json
import math
import sys
from pathlib import Path

from acoustic_study import require


def compare_tracks(base, track, reference=None):
    require(len(base)==len(track),'unpaired analysis')
    result = dict(new=0)
    if reference is not None:
        require(abs(len(track)-len(reference))<=1, 'check reference alignment')
        result.update(ref=sum(x>0 for x in reference),both=0,near=0,addedNear=0,addedFar=0,addedOnly=0)
    for i,(before,after) in enumerate(zip(base,track)):
        require(not before or before==after, 'candidate modified existing pitch')
        if not after:
            continue
        result['new'] += int(not before)
        if reference is None:
            continue
        ref = reference[i] if i<len(reference) else 0
        if not ref:
            result['addedOnly'] += int(not before)
            continue
        result['both'] += 1
        ok = abs(1200*math.log2(after/ref))<=50
        result['near'] += int(ok)
        if not before:
            result['addedNear' if ok else 'addedFar'] += 1
    return result


def register_counts(rows,arm):
    z = [(x['truth'],x['arms'][arm]['pred']) for x in rows]
    affected = {(x['split'],x['id']) for x in rows
                if x['truth']=='falsetto' and x['arms'][arm]['pred']=='chest'}
    return dict(hits=sum(t==p for t,p in z),falsetto=sum(t=='falsetto' for t,_ in z),
                chest=sum(t=='chest' for t,_ in z),f2c=z.count(('falsetto','chest')),
                c2f=z.count(('chest','falsetto')),affected=len(affected),
                falsettoHits=z.count(('falsetto','falsetto')),chestHits=z.count(('chest','chest')))


def stats(study,group,condition,rows,refs=None):
    require(len(rows)>0,'empty group')
    for arm in rows[0]['arms']:
        a = [x['arms'][arm] for x in rows]
        result = dict(study=study,group=group,condition=condition,arm=arm,files=len(a),
                      detected=sum(y['voiced']>0 for y in a),
                      localPass=sum(x['local'] for x in rows) if arm=='segment' else 0,
                      voteChanged=sum(x['arms']['base']['pred']!=y['pred'] for x,y in zip(rows,a)))
        for k in ('voiced','frames','strong','uncertain'):
            result[k] = sum(y[k] for y in a)
        if 'hz' in a[0]:
            scores = [compare_tracks(x['arms']['base']['hz'],y['hz'],refs[x['id']] if refs else None)
                      for x,y in zip(rows,a)]
            for k in scores[0]:
                result[k] = sum(v[k] for v in scores)
        if 'truth' in rows[0]:
            result.update(register_counts(rows,arm))
            result['strongWrong'] = sum(y['strong']-y['strongCounts'].get(x['truth'],0) for x,y in zip(rows,a))
        yield result


def read(root,name,n):
    rows = [json.loads(line) for line in (root/(name+'.jsonl')).read_text(encoding='utf8').splitlines()]
    require(len(rows)==n,f'incomplete {name}')
    for x in rows:
        for y in x['arms'].values():
            require(sum(y['counts'].values())==y['voiced'] and 0<=y['uncertain']<=y['voiced']<=y['frames'],
                    'invalid frame counts')
    return rows


def select(rows,key,value):
    return [x for x in rows if x[key]==value]


def aggregate(root):
    phone = read(root,'phone',994)
    refs = {x['id']:x['arms']['base']['hz'] for x in phone if x['condition']=='behringer'}
    require(len(refs)==182,'reference count')
    for group in ('legacy','natural','quiet','variable'):
        subset = select(phone,'group',group)
        for device in sorted({x['condition'] for x in subset}):
            matches = select(subset,'condition',device)
            yield from stats('phone',group,device,matches,refs)
        mobile = [x for x in subset if x['condition']!='behringer']
        yield from stats('phone',group,'allPhones',mobile,refs)
        if group in ('legacy','natural'):
            missed = [x for x in mobile if not x['arms']['base']['voiced']]
            if missed:
                yield from stats('phone',group,'missed',missed,refs)
    noise = read(root,'noise',459)
    for group in ('synthetic','recorded'):
        items = select(noise,'group',group)
        yield from stats('noise',group,'all',items)
        for c in sorted({x['condition'] for x in items}):
            yield from stats('noise',group,c,select(items,'condition',c))
    vowels = read(root,'vowel',440)
    refs = {x['id']:x['arms']['base']['hz'] for x in vowels if x['condition']=='original'}
    require(len(refs)==40 and len({x['singer'] for x in vowels})==20,'singer coverage')
    for case in sorted({x['condition'] for x in vowels}):
        group = select(vowels,'condition',case)
        require(len(group)==40 and {x['id'] for x in group}==set(refs),'vowel grid')
        for style in ('all','pp','straight'):
            yield from stats('vowel',style,case,group if style=='all' else select(group,'style',style),refs)
    d = read(root,'register',10534)
    require(len({(x['pcmHash'],x['room'],x['point']) for x in d})==len(d),'duplicate grid')
    for split in ('validation','test','train','pooled'):
        subset = d if split=='pooled' else select(d,'split',split)
        for place in sorted({x['room'] for x in subset}):
            yield from stats('male',split,place,select(subset,'room',place))
        new = [x for x in subset if x['room'] not in ('classroom','dry')]
        yield from stats('male',split,'sixNew',new)
        yield from stats('male',split,'allRooms',[x for x in subset if x['room']!='dry'])
    extra = read(root,'additional',5496)
    require(len({(x['pcmHash'],x['room'],x['point']) for x in extra})==len(extra),'duplicate additional sites')
    require(not ({(x['room'],x['point']) for x in extra} & {(x['room'],x['point']) for x in d}),
            'additional sites overlap')
    for split in ('validation','test','train','pooled'):
        subset = extra if split=='pooled' else select(extra,'split',split)
        for place in ('greathall','octagon'):
            yield from stats('extra',split,place,select(subset,'room',place))
        yield from stats('extra',split,'both',subset)
    yield from stats('personal','unlabelled','original',read(root,'personal',1))


def write(root):
    result = list(aggregate(root))
    fields = list(dict.fromkeys(k for row in result for k in row))
    with (root/'field-summary.csv').open('x',encoding='utf-8-sig',newline='') as f:
        writer = csv.DictWriter(f,fieldnames=fields)
        writer.writeheader()
        writer.writerows(result)
    print('aggregate rows',len(result))


if __name__=='__main__':
    write(Path(sys.argv[1]))
