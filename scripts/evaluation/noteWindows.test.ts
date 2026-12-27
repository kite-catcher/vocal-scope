import {it, expect} from 'vitest';
import { noteWindows } from './noteWindows';

it('默认不分析额外片段，仅对指定起点取完整半秒',()=>{
  const x=new Float32Array(32000);
  x[8000]=.125;
  expect(noteWindows(x,16000,[])).toEqual([]);
  const clips=noteWindows(x,16000,['--note-starts','0.5','1.5']);
  expect(clips.map(c=>[c.startSec,c.samples.length])).toEqual([[.5,8000],[1.5,8000]]);
  expect(clips[0].samples[0]).toBe(.125);
  clips[0].samples[0]=0;
  expect(x[8000]).toBe(.125);
});

it('拒绝无效起点、重复和不支持的频率',()=>{
  const x=new Float32Array(32000);
  expect(()=>noteWindows(x,16000,['0'])).toThrow();
  for(const p of [[],[''],['-1'],['1.52'],['NaN'],['1','1.000001'],['0','0.1']]) {
    expect(()=>noteWindows(x,16000,['--note-starts',...p])).toThrow();
  }
  expect(()=>noteWindows(x,8000,['--note-starts','0'])).toThrow();
});
