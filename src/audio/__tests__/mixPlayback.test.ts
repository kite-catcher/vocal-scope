// @vitest-environment jsdom
import {expect,it,vi} from 'vitest';
import { followTake } from '../mixPlayback';

it('uses take media time across seeks, pauses, out-of-bounds and cleanup',async()=>{
  const voice=new Audio(), backing=new Audio();
  Object.defineProperty(backing,'duration',{value:24});
  Object.defineProperty(voice,'paused',{get:()=>false});
  let paused=true;
  Object.defineProperty(backing,'paused',{get:()=>paused});
  backing.play=vi.fn(async()=>{paused=false;});
  backing.pause=vi.fn(()=>{paused=true;});
  backing.currentTime=4;
  voice.currentTime=2.2;
  const transport=followTake(voice,backing,{takeSec:.2,backingSec:12,rate:1},.1,vi.fn());
  expect(backing.currentTime).toBeCloseTo(13.9);
  expect(paused).toBe(false);
  voice.dispatchEvent(new Event('seeking'));
  expect(paused).toBe(true);
  voice.currentTime=20;
  voice.dispatchEvent(new Event('seeked'));
  expect(paused).toBe(true);
  voice.currentTime=3;
  voice.dispatchEvent(new Event('seeked'));
  expect(backing.currentTime).toBeCloseTo(14.7);
  expect(paused).toBe(false);
  voice.dispatchEvent(new Event('pause'));
  expect(paused).toBe(true);
  transport.dispose();
  expect(backing.currentTime).toBe(4);
  voice.dispatchEvent(new Event('playing'));
  expect(paused).toBe(true);
});

function media(duration=12) {
  const el=new Audio();
  let paused=true;
  Object.defineProperties(el,{duration:{value:duration},paused:{get:()=>paused}});
  el.play=vi.fn(async()=>{paused=false;});
  el.pause=vi.fn(()=>{paused=true;});
  return el;
}

const anchor={takeSec:0,backingSec:2,rate:1};
const warp=[{source:0,aligned:0},{source:4,aligned:5}];

it('同一时钟驱动伴奏与反向映射的参考，变速、等待、循环和释放均保持同步',async()=>{
  const voice=media(), backing=media(), ref=media(), fail=vi.fn();
  voice.currentTime=3;
  voice.playbackRate=.75;
  await voice.play();
  const transport=followTake(voice,backing,anchor,.1,fail,{audio:ref,offsetSec:.5,warp});
  try {
    expect(ref.currentTime).toBeCloseTo(2);
    expect(ref.playbackRate).toBeCloseTo(.6);
    expect(backing.currentTime).toBeCloseTo(4.9);
    expect(backing.playbackRate).toBe(.75);
    voice.dispatchEvent(new Event('waiting'));
    expect(ref.paused && backing.paused).toBe(true);
    voice.currentTime=.2;
    voice.dispatchEvent(new Event('playing'));
    expect(ref.paused).toBe(true);
    expect(backing.paused).toBe(false);
    voice.currentTime=1.5;
    voice.dispatchEvent(new Event('seeked'));
    expect(ref.currentTime).toBeCloseTo(.8);
    expect(ref.paused).toBe(false);
    transport.align(-.1,{offsetSec:1});
    voice.dispatchEvent(new Event('seeked'));
    expect(ref.currentTime).toBeCloseTo(.5);
    expect(backing.currentTime).toBeCloseTo(3.6);
    expect(ref.playbackRate).toBe(.75);
  } finally {transport.dispose();}
  expect(ref.paused && backing.paused).toBe(true);
  expect([ref.playbackRate,backing.playbackRate]).toEqual([1,1]);
  expect(fail).not.toHaveBeenCalled();
});

it('先结束的伴奏独立静音，参考失败只通知一次，释放后不再响应',async()=>{
  const voice=media(), backing=media(3), ref=media(), fail=vi.fn();
  voice.currentTime=2;
  await voice.play();
  const transport=followTake(voice,backing,anchor,0,fail,{audio:ref,offsetSec:0});
  expect(backing.paused).toBe(true);
  expect(ref.paused).toBe(false);
  ref.dispatchEvent(new Event('error'));
  ref.dispatchEvent(new Event('error'));
  expect(fail).toHaveBeenCalledExactlyOnceWith('reference');
  transport.dispose();
  await ref.play();
  voice.dispatchEvent(new Event('pause'));
  transport.dispose();
  expect(ref.paused).toBe(false);
});

it('拖动后忽略旧的播放拒绝，当前伴奏拒绝则回退',async()=>{
  const voice=media(), backing=media(), ref=media(), fail=vi.fn();
  await voice.play();
  ref.play=vi.fn().mockRejectedValue(new Error('old'));
  const transport=followTake(voice,backing,anchor,0,fail,{audio:ref,offsetSec:0});
  voice.dispatchEvent(new Event('seeking'));
  await Promise.resolve();
  expect(fail).not.toHaveBeenCalled();
  backing.play=vi.fn().mockRejectedValue(new Error('blocked'));
  voice.currentTime=1;
  transport.align(0,{offsetSec:2});
  voice.dispatchEvent(new Event('seeked'));
  await Promise.resolve();
  expect(fail).toHaveBeenCalledExactlyOnceWith('backing');
  transport.dispose();
});

it('持续纠偏只移动偏离的轨道，参考到尾后回跳可以再次进入',async()=>{
  const voice=media(), backing=media(), ref=media(2);
  let next:FrameRequestCallback|undefined;
  const frame=vi.spyOn(window,'requestAnimationFrame').mockImplementation(cb=>{next=cb;return 1;});
  await voice.play();
  const transport=followTake(voice,backing,anchor,0,vi.fn(),{audio:ref,offsetSec:0});
  try {
    voice.currentTime=1;
    backing.currentTime=3.02;
    ref.currentTime=.7;
    next!(0);
    expect(backing.currentTime).toBe(3.02);
    expect(ref.currentTime).toBe(1);
    voice.currentTime=2.3;
    next!(1);
    expect(ref.paused).toBe(true);
    expect(backing.currentTime).toBeCloseTo(4.3);
    voice.currentTime=.4;
    next!(2);
    expect(ref.paused).toBe(false);
    expect(ref.currentTime).toBeCloseTo(.4);
  } finally {
    transport.dispose();
    frame.mockRestore();
  }
});
