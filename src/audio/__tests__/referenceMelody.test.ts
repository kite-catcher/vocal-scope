import { expect, it } from 'vitest';
import { makeMelody, overlap, firstVisible, melodyPitch, sameSource } from '../referenceMelody';

it('同源对照需要双方有相同的原声 ID',()=>{
  expect(sameSource('audio-1','audio-1')).toBe(true);
  expect(sameSource('audio-1','audio-2')).toBe(false);
  expect(sameSource(undefined,undefined)).toBe(false);
  expect(sameSource('','')).toBe(false);
  expect(sameSource('audio-1',undefined)).toBe(false);
});

const tone = (timeSec: number, frequencyHz=440) => ({ timeSec, frequencyHz, voiced: frequencyHz > 0 });

it('按实唱 A4 重新换算，保留八度和时间，跳过静音并断线', () => {
  const input = [tone(0,442), tone(.016,442), tone(.032,0), tone(.048,442), tone(.064,884), tone(.2,884)];
  const copy = structuredClone(input);
  const melody = makeMelody(input, 442);
  expect(melody.map(p => p.midi)).toEqual([69,69,69,81,81]);
  expect(melody.map(p => p.start)).toEqual([true,false,true,true,true]);
  expect(input).toEqual(copy);
  expect(firstVisible(melody,.048)).toBe(2);
  expect(firstVisible(melody,.50)).toBe(5);
  expect(firstVisible(melody,-.04)).toBe(0);
  expect(melodyPitch(melody,.016,-12)).toBe(57);
  expect(melodyPitch(melody,.032,0)).toBeNull();
});

it('拒绝全静音和损坏的参考时间轴', () => {
  expect(()=>makeMelody([tone(0,0)],440)).toThrow(/音高/);
  expect(()=>makeMelody([tone(0),tone(-.1)],440)).toThrow(/时间/);
  expect(()=>makeMelody([tone(1),tone(1)],440)).toThrow(/时间/);
  expect(()=>makeMelody([tone(NaN)],440)).toThrow(/时间/);
});

it('正偏移让参考晚开始，负偏移裁掉参考开头；只在两段交集试听', () => {
  expect(overlap(5,3,1)).toEqual([1,4]);
  expect(overlap(5,7,-1)).toEqual([0,5]);
  expect(overlap(5,3,-2)).toEqual([0,1]);
  expect(overlap(5,3,5)).toBeNull();
  expect(overlap(5,3,-3)).toBeNull();
});
