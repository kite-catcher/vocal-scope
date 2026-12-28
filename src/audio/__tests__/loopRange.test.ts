import { expect, it } from 'vitest';
import { initialLoop, playableRange, loopPosition } from '../loopRange';

it('最后两秒向前取足，短录音取全长，正常位置向后最多六秒',()=>{
  expect(initialLoop(4,4)).toEqual([2,4]);
  expect(initialLoop(3.9,4)).toEqual([2,4]);
  expect(initialLoop(1,1)).toEqual([0,1]);
  expect(initialLoop(2,12)).toEqual([2,8]);
  expect(initialLoop(-1,8)).toEqual([0,6]);
  expect(initialLoop(99,8)).toEqual([6,8]);
  for (const len of [0,.049,-1,NaN,Infinity]) expect(initialLoop(0,len)).toBeNull();
  expect(initialLoop(NaN,4)).toBeNull();
});

it('两轨只播放可用区间，跳到区间外从 A 开始',()=>{
  expect(playableRange(4,[2,4])).toEqual([2,4]);
  expect(playableRange(4,[2,4],[0,3])).toEqual([2,3]);
  expect(playableRange(4,[2,4],[0,2])).toBeNull();
  expect(playableRange(4,[4,4])).toBeNull();
  expect(playableRange(4,[0,5])).toBeNull();
  expect(playableRange(4,null,null)).toBeNull();
  expect(loopPosition(1.9,[2,4])).toBe(2);
  expect(loopPosition(3,[2,4])).toBe(3);
  expect(loopPosition(4,[2,4])).toBe(2);
});
