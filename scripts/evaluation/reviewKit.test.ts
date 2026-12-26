import {it,expect} from 'vitest';
import {makeReviewKit,attachReview} from './reviewKit';

const selected = [{start:.032,end:.048,frames:1},{start:1,end:1.032,frames:2}];
const pcm = Float32Array.from({length:16000},(_,i)=>i/16384);

it('按采样点保留核心及两侧最多 800 ms 的原始声音',()=>{
  const {clips}=makeReviewKit(pcm,8000,selected,{windows:selected});
  expect(clips.map(c=>[c.offset,c.size])).toEqual([[0,6784],[1600,13056]]);
  const last=Buffer.from(clips[1].pcm,'base64');
  expect(last.readInt16LE((8000-1600)*2)).toBe(16000);
  expect(last.length).toBe(13056*2);
});
it('拒绝旧清单与复算窗口错位、空任务和越界窗口',()=>{
  expect(()=>makeReviewKit(pcm,8000,selected,{windows:selected.slice(1)})).toThrow(/不一致/);
  expect(()=>makeReviewKit(pcm,8000,[],{windows:[]})).toThrow();
  const outside=[{start:2,end:2.016,frames:1}];
  expect(()=>makeReviewKit(pcm,8000,outside,{windows:outside})).toThrow();
});

it('只允许将与同一份进度和原声一致的高把握属性写入个人开发清单',()=>{
  const kit=makeReviewKit(pcm,8000,selected,{windows:selected});
  const row={id:'p',singer:'p',source:'personal',split:'dev',permission:'local',device:'mic',audio:'p.wav',preset:'male',condition:'review'};
  const progress={id:kit.id,answers:[{register:'skip',breath:'no',certainty:'high'},
    {register:'chest',breath:'unknown',certainty:'medium'}]};
  const exported=[{start:.032,end:.048,breathy:false}];
  expect(attachReview([row],kit,progress,exported)[0].segments).toEqual(exported);
  expect(()=>attachReview([row],kit,{...progress,id:'other'},exported)).toThrow();
  expect(()=>attachReview([row],kit,progress,[...exported,{start:1,end:1.032,register:'chest'}])).toThrow();
  expect(()=>attachReview([{...row,split:'holdout'}],kit,progress,exported)).toThrow();
  expect(()=>attachReview([row],kit,progress,[])).toThrow();
});
