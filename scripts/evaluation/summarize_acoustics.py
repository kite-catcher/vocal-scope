"""Validate a complete acoustic study and export aggregate counts only."""
import csv
import json
import math
import sys
from pathlib import Path

from acoustic_study import require


def compare(reference, hz):
    require(len(reference)==len(hz), 'reference length mismatch')
    pairs = [(x, y) for x, y in zip(reference, hz) if x and y]
    return dict(refVoiced=sum(x>0 for x in reference), overlap=len(pairs),
                near=sum(abs(1200*math.log2(x/y))<=50 for x, y in pairs),
                extra=sum(not x and y>0 for x, y in zip(reference, hz)))


def register_stats(rows, arm):
    items = [(x['truth'], x['arms'][arm]) for x in rows]

    def count(label, pred=None):
        return sum(t==label and (pred is None or y['pred']==pred) for t, y in items)

    return dict(hits=sum(t==y['pred'] for t, y in items), chest=count('chest'), falsetto=count('falsetto'),
                chestHits=count('chest','chest'), falsettoHits=count('falsetto','falsetto'),
                chestToFalsetto=count('chest','falsetto'), falsettoToChest=count('falsetto','chest'),
                wrongStrong=sum(y['strong']-y['strongCounts'].get(t, 0) for t, y in items))


def stats(study, condition, rows, refs=None):
    require(rows, f'no rows in {condition}')
    for arm in rows[0]['arms']:
        records = [x['arms'][arm] for x in rows]
        summary = dict(study=study, condition=condition, arm=arm, files=len(rows),
                       detected=sum(y['voiced']>0 for y in records),
                       changed=sum(x['arms']['base']['pred']!=y['pred'] for x, y in zip(rows, records)))
        for key in ('voiced','frames','uncertain','strong'):
            summary[key] = sum(y[key] for y in records)
        if 'truth' in rows[0]:
            summary.update(register_stats(rows, arm))
        if refs:
            matches = [compare(refs[x['id']]['hz'], y['hz']) for x, y in zip(rows, records)]
            for key in matches[0]:
                summary[key] = sum(m[key] for m in matches)
            summary['medianNear'] = sum(y['medianHz'] is not None and refs[x['id']]['medianHz'] is not None
                and abs(1200*math.log2(y['medianHz']/refs[x['id']]['medianHz']))<=50 for x, y in zip(rows, records))
        if 'hz' in records[0]:
            newly = lost = 0
            for x, y in zip(rows, records):
                a, b = x['arms']['base']['hz'], y['hz']
                require(len(a)==len(b)==y['frames'], 'arm length mismatch')
                newly += sum(not u and v>0 for u, v in zip(a, b))
                lost += sum(u>0 and not v for u, v in zip(a, b))
            summary.update(newFrames=newly, lostFrames=lost)
        yield summary


def aggregate(root):
    def read(study, expected):
        rows = [json.loads(line) for line in (root/(study+'.jsonl')).read_text(encoding='utf-8').splitlines()]
        require(len(rows)==expected, f'incomplete {study}')
        for x in rows:
            for y in x['arms'].values():
                require(y['voiced']==sum(y['counts'].values()) and y['strong']==sum(y['strongCounts'].values())
                        and 0<=y['uncertain']<=y['voiced']<=y['frames'], 'frame count mismatch')
        return rows

    for study, size in [('validation',4285), ('test',3585)]:
        d = read(study, size)
        dry = {x['id']:x for x in d if x['condition']=='dry' and not x['duplicate']}
        rooms = [x for x in d if x['condition']=='rir']
        points = sorted({x['position'] for x in rooms})
        require(len(dry)==256 and len(points)==10 and len(rooms)==2560 and
                len({(x['id'],x['position']) for x in rooms if x['id'] in dry})==2560, 'room grid')
        for condition in sorted({x['condition'] for x in d}):
            yield from stats(study, condition, [x for x in d if x['condition']==condition])
        for key in ('group','position','preset'):
            for group in sorted({x[key] for x in rooms}):
                yield from stats(study, 'rir-'+group, [x for x in rooms if x[key]==group])
        yield from stats(study, 'dry-unique', list(dry.values()))
        flips = [x for x in rooms if x['truth']=='chest' and dry[x['id']]['arms']['base']['pred']=='chest']
        yield from stats(study, 'originalChestHit', flips)

    d = read('devices',64)
    reference = {x['id']:x['arms']['base'] for x in d if x['condition']=='behringer'}
    phone = [x for x in d if x['condition']=='motorolaone']
    require(len(reference)==32 and {x['id'] for x in phone}==set(reference), 'missing pairs')
    yield from stats('devices','behringer',[x for x in d if x['condition']=='behringer'])
    yield from stats('devices','motorolaone',phone,reference)
    yield from stats('devices','missed',[x for x in phone if not x['arms']['base']['voiced']],reference)
    yield from stats('devices','unchangedLevel',[x for x in phone if x['gain']==0],reference)
    d = read('negative',399)
    yield from stats('negative','all',d)
    for case in sorted({x['condition'] for x in d}):
        yield from stats('negative',case,[x for x in d if x['condition']==case])
    d = read('attenuated',576)
    reference = {x['id']:x['arms']['base'] for x in d if x['condition']=='reference'}
    require(len(reference)==64, 'attenuated reference')
    for case in sorted({x['condition'] for x in d}):
        s = [x for x in d if x['condition']==case]
        require(len(s)==64 and {x['id'] for x in s}==set(reference), 'attenuated grid')
        yield from stats('attenuated',case,s,reference)
    yield from stats('personal','unlabelled',read('personal',1))


if __name__=='__main__':
    directory = Path(sys.argv[1])
    result = list(aggregate(directory))
    fields = list(dict.fromkeys(k for row in result for k in row))
    with (directory/'summary.csv').open('x', encoding='utf-8-sig', newline='') as output:
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        writer.writerows(result)
    print('aggregate rows',len(result))
