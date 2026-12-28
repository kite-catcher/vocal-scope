import { pianoSynth } from '../pianoSynth';
import { afterEach, expect, it, vi } from 'vitest';
import { VocalAudioEngine } from '../audioEngine';
import { getPresetByVoiceType, calibrationFloor } from '../dsp/registerClassifier';
import { frameAt } from '../session';
import type { WorkerRequest } from '../workers/pitchWorker';

afterEach(() => vi.unstubAllGlobals());

it('复盘取最近帧，不跨越缺失的时间段', () => {
  const frames = [{ timeSec: 0 }, { timeSec: .016 }, { timeSec: 3 }];
  expect(frameAt(frames, .011)).toBe(frames[1]);
  expect(frameAt(frames, .001)).toBe(frames[0]);
  expect(frameAt(frames, 3.012)).toBe(frames[2]);
  expect(frameAt(frames, 1)).toBeNull();
  expect(frameAt([], 0)).toBeNull();
});

it('临时底噪采用稳健中位数且沿用正式校准的限制', () => {
  expect(calibrationFloor([-72,-71,-20], -42)).toBe(-71);
  expect(calibrationFloor([-110], -42)).toBe(-85);
  expect(calibrationFloor([], -42)).toBe(-42);
});

it('离线分析隔离于实时线程，失败后释放并继续队列', async () => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    messages: WorkerRequest[] = [];
    terminate = vi.fn();
    onmessage = (_ev: unknown) => {};
    constructor() { workers.push(this); }
    postMessage(msg: WorkerRequest) {
      this.messages.push(msg);
      if (msg.type === 'init') queueMicrotask(() =>
        this.onmessage({data:{type:'ready',engine:'swiftf0'}}));
    }
  }
  class DecodeContext {
    decodeAudioData() {
      return {length:480, numberOfChannels:1, sampleRate:48000, getChannelData:()=>new Float32Array(480)};
    }
    close() {}
  }
  vi.stubGlobal('window', {location:{href:'http://localhost/'},AudioContext:DecodeContext});
  vi.stubGlobal('Worker', FakeWorker);
  const engine = new VocalAudioEngine();
  const profile = getPresetByVoiceType('male');
  engine.initWorker(profile,440,.5);
  const job = () => engine.analyzeAudioFile(new Blob(['a'],{type:'audio/wav'}),profile,440,.5);
  const first = expect(job()).rejects.toThrow('offline failure');
  const second = job();
  await vi.waitFor(() => expect(workers[1]?.messages.length).toBe(2), {timeout:500});
  expect(workers).toHaveLength(2);
  expect(workers[0].messages.map(m=>m.type)).toEqual(['init']);
  workers[1].onmessage({data:{type:'error',message:'offline failure'}});
  await first;
  await vi.waitFor(() => expect(workers[2]?.messages.length).toBe(2));
  workers[2].onmessage({data:{type:'offline_result',durationSec:.01,frames:[],engine:'swiftf0'}});
  expect((await second).durationSec).toBe(.01);
  expect(workers[1].terminate).toHaveBeenCalledOnce();
  expect(workers[2].terminate).toHaveBeenCalledOnce();
  expect(workers[0].terminate).not.toHaveBeenCalled();
  engine.dispose();
});

it.each([false,true])('离线 YIN 初始化失败信号只在实时模型已就绪时拒绝 (已就绪 %s)', async ready=>{
  const workers: FallbackWorker[]=[];
  class FallbackWorker {
    onmessage=(_event:unknown)=>{};
    terminate=vi.fn();
    constructor(){ workers.push(this); }
    postMessage(msg:WorkerRequest) {
      if (msg.type==='init' && this===workers[0]) {
        if (ready) this.onmessage({data:{type:'ready',engine:'swiftf0'}});
      } else if (msg.type==='init') {
        this.onmessage({data:{type:'ready',engine:'yin',error:'WASM unavailable'}});
      } else if (msg.type==='analyze_offline') {
        this.onmessage({data:{type:'offline_result',engine:'yin',frames:[],durationSec:.01}});
      }
    }
  }
  class Decoder {
    decodeAudioData() { return {length:480,numberOfChannels:1,sampleRate:48000,getChannelData:()=>new Float32Array(480)}; }
    close() {}
  }
  vi.stubGlobal('window',{location:{href:'http://localhost/'},AudioContext:Decoder});
  vi.stubGlobal('Worker',FallbackWorker);
  const engine=new VocalAudioEngine();
  const profile=getPresetByVoiceType('male');
  engine.initWorker(profile,440,.5);
  const job=engine.analyzeAudioFile(new Blob(['a']),profile,440,.5);
  if (ready) await expect(job).rejects.toThrow('WASM unavailable');
  else await expect(job).resolves.toMatchObject({engine:'yin'});
  expect(workers[1].terminate).toHaveBeenCalledOnce();
  engine.dispose();
});

it('取消示范音只断开引导通道，保留钢琴试听和节拍器', () => {
  const gains: { disconnect: ReturnType<typeof vi.fn> }[] = [];
  const param = { setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  class Context {
    currentTime = 0;
    destination = {};
    createGain() {
      const gain = { gain: { ...param }, connect: vi.fn(), disconnect: vi.fn() };
      gains.push(gain);
      return gain;
    }
    createBiquadFilter() { return { frequency: param, connect: vi.fn() }; }
    createOscillator() { return { frequency: param, connect() {}, start() {}, stop() {} }; }
  }
  vi.stubGlobal('window', { AudioContext: Context });
  pianoSynth.playGuide(60, 1, .7, 440);
  pianoSynth.playNote(62);
  pianoSynth.playMetronomeClick();
  pianoSynth.stopGuide();
  expect(gains[0].disconnect).not.toHaveBeenCalled();
  expect(gains[1].disconnect).toHaveBeenCalledOnce();
  expect(gains.slice(2).every(g => !g.disconnect.mock.calls.length)).toBe(true);
  pianoSynth.stopKeys();
  expect(gains.slice(2).filter(g=>g.disconnect.mock.calls.length)).toHaveLength(1);
  expect(gains[0].disconnect).not.toHaveBeenCalled();
});
