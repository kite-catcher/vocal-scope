import {it,expect,vi} from 'vitest';
import * as manifest from './manifest';
import fs from 'node:fs';
import {discover,vocaditoRows, vocalSetRow, makeRoster, approve} from './importers';
import {distribution, matchedVowels, type ProfileRow} from './distribution';

const csv='track_id,singer_id,language,extra\r\nvocadito_1,P01,en,"studio, one"\r\nvocadito_2,Ｐ０１,en,x\r\nvocadito_3,P02,es,y';
it('Vocadito 的数值 track_id 映射到对应 WAV 与单一 F0 路径',()=>{
  const ids=Array.from({length:40},(_,i)=>i+1);
  const samples=vocaditoRows('track_id,singer_id\n'+ids.map(i=>i+',s'+i).join('\n'));
  expect(samples.map(r=>r.audio)).toEqual(ids.map(i=>'vocadito/Audio/vocadito_'+i+'.wav'));
  expect(samples.map(r=>r.f0)).toEqual(ids.map(i=>'vocadito/Annotations/F0/vocadito_'+i+'_f0.csv'));
  expect(()=>vocaditoRows('track_id,singer_id\n1,a\nvocadito_1,b')).toThrow(/重复/);
});
it('从元数据检查完整 40 对本地路径，缺文件在任何分析前报错',()=>{
  const names:string[]=[];
  const table='track_id,singer_id\n'+Array.from({length:40},(_,i)=>(i+1)+',test-'+i).join('\n');
  try{
    vi.spyOn(fs,'existsSync').mockImplementation(name=>String(name).endsWith('vocadito'));
    vi.spyOn(fs,'readFileSync').mockReturnValue(table);
    vi.spyOn(manifest,'localFile').mockImplementation((_root,name)=>{names.push(name);return name});
    const {entries}=discover('test-data');
    expect(entries).toHaveLength(40);
    expect(names).toHaveLength(81);
    expect(names).toContain('vocadito/Annotations/F0/vocadito_40_f0.csv');
    vi.mocked(manifest.localFile).mockImplementation((_root,name)=>{
      if(name.endsWith('vocadito_1.wav'))throw Error('缺文件');
      return name;
    });
    expect(()=>discover('test-data')).toThrow(/缺文件/);
  } finally{vi.restoreAllMocks()}
});
const set='vocalset/FULL/female2/scales/straight/f2_scales_straight_i.wav';
it('只用专家 F0，按人划分，禁止未审核许可、跨集别名及变更过的输入',()=>{
  const entries=vocaditoRows(csv);
  const draft=makeRoster(entries);
  expect(draft.people).toHaveLength(2);
  expect(()=>approve(entries,draft)).toThrow(/复核/);
  const approved={...draft,reviewed:true};
  const samples=approve(entries,approved);
  expect(samples[0].f0).toBe('vocadito/Annotations/F0/vocadito_1_f0.csv');
  expect(samples[0].split).toBe(samples[1].split);
  expect(samples[2].split).not.toBe(samples[0].split);
  expect(()=>approve(entries.slice(1),approved)).toThrow();
  expect(()=>approve(entries,{...approved,license:'pending'})).toThrow();
  expect(()=>approve(entries,{...approved,people:draft.people.map(p=>({...p,singer:'same'}))})).toThrow(/跨集合/);
  expect(()=>vocaditoRows(csv.replace('P02','unknown'))).toThrow();
});
it('只取 FULL 的单元音练习，元音与唱法不变成监督标签',()=>{
  expect(vocalSetRow(set)).toMatchObject({source:'vocalset',condition:'scales:straight:i',preset:'female'});
  expect(vocalSetRow(set.replace('scales','excerpts'))).toBeNull();
  expect(vocalSetRow(set.replace('FULL','VOWELS'))).toBeNull();
  expect(vocalSetRow(set.replace('straight_i','straight'))).toBeNull();
  expect(()=>vocalSetRow(set.replace('f2_','m2_'))).toThrow(/冲突/);
});
it('各元音只和同歌手、预设、练习、唱法的 a 比较，先人内再人间平均',()=>{
  const dist=distribution([{voiced:true,register:{register:'breathy',uncertain:true}},
    {voiced:false,register:{register:'unvoiced',uncertain:false}}]);
  expect(dist.counts.breathy).toBe(1);
  expect(dist.voiced).toBe(1);
  const row=(singer:string,condition:string,uncertain:boolean):ProfileRow=>({
    singer,condition,preset:'male',profile:distribution([{voiced:true,register:{register:'chest',uncertain}}])
  });
  const a=row('X','scales:slow:a',false), i=row('X','scales:slow:i',true);
  const result=matchedVowels([a,i,row('Y','scales:slow:u',false),row('x','arpeggios:slow:u',false),
    row('Y','scales:slow:a',true),row('Y','scales:slow:i',true),
    row('X','long_tones:slow:a',false),row('X','long_tones:slow:i',true)]);
  expect(result.i).toMatchObject({pairs:3,singers:2,uncertainDelta:.5});
  expect(result.u).toMatchObject({pairs:1,singers:1,uncertainDelta:-1});
  expect(result.e.uncertainDelta).toBeNull();
});
