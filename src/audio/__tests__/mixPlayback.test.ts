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
  const cleanup=followTake(voice,backing,{takeSec:.2,backingSec:12,rate:1},.1,vi.fn());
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
  cleanup();
  expect(backing.currentTime).toBe(4);
  voice.dispatchEvent(new Event('playing'));
  expect(paused).toBe(true);
});
