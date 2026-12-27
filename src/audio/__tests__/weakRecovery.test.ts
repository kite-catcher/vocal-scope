import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { DEFAULT_CALIBRATION_PROFILES } from '../dsp/registerClassifier';
import type { WorkerRequest, WorkerResponse } from '../workers/pitchWorker';

const rate = 48000;
const scope = {
  onmessage(event: {data: WorkerRequest}) { throw Error(event.data.type); },
  postMessage(_msg: WorkerResponse) {},
};

beforeAll(async () => {
  vi.stubGlobal('self', scope);
  vi.stubGlobal('fetch', async (url: string) => new Response(fs.readFileSync(new URL(url))));
  await import('../workers/pitchWorker');
  const ready = await new Promise<WorkerResponse>(resolve => {
    scope.postMessage = resolve;
    scope.onmessage({data:{type:'init', profile:DEFAULT_CALIBRATION_PROFILES[0], a4Hz:442,
      confidenceThreshold:0.5, baseUrl:pathToFileURL(path.resolve('public') + path.sep).href}});
  });
  expect(ready).toMatchObject({type:'ready', engine:'swiftf0'});
});
afterAll(() => vi.unstubAllGlobals());

async function analyze(samples: Float32Array, enhanceWeak = false) {
  const progress: number[] = [];
  const result = await new Promise<Extract<WorkerResponse, {type:'offline_result'}>>((resolve, reject) => {
    scope.postMessage = msg => {
      if (msg.type === 'offline_progress') progress.push(msg.progress);
      if (msg.type === 'offline_result') resolve(msg);
      if (msg.type === 'error') reject(Error(msg.message));
    };
    scope.onmessage({data:{type:'analyze_offline', requestId:'test', samples, sampleRate:rate, gateDb:-60, enhanceWeak}});
  });
  expect(progress.at(-1)).toBe(1);
  expect(progress.every((v,i) => v >= 0 && v <= 1 && (!i || v >= progress[i-1]))).toBe(true);
  return result;
}

// 轻微颤动、渐变的泛音，末尾留出静音。无外部录音。
function signal(mixed:boolean, end = 2.5) {
  return Float32Array.from({length:(end+.5)*rate}, (_,i) => {
    const t=i/rate;
    const phase=2*Math.PI*220*t + .55*Math.sin(2*Math.PI*4*t);
    const level=t>=end ? 0 : mixed && t<1 ? .1 : .0005;
    return level*(1+.28*Math.sin(14*t))*(Math.sin(phase) +
      (.55+.12*Math.cos(16*t))*Math.sin(2*phase) + (.35+.1*Math.sin(19*t))*Math.sin(3*phase)
      +.23*Math.sin(4*phase)+.12*Math.sin(5*phase));
  });
}

it.each([
  { mixed: false, end: 2.5 },
  { mixed: true, end: 3.5 },
  { mixed: true, end: 2.5 },
])('真实离线补检保留原电平、时轴及输入，局部增益 $mixed，收尾 $end 秒', async ({mixed, end}) => {
  const samples=signal(mixed, end);
  const original=samples.slice();
  const base=await analyze(samples);
  const enhanced=await analyze(samples,true);
  const added=enhanced.frames.filter((f,i)=>f.voiced && !base.frames[i].voiced);
  if (mixed && end === 2.5) {
    // 短尾音单独核对 R2 在此输入上通过连续置信度保护的全部三个区间。
    const expected = [[85,13],[115,11],[143,7]].flatMap(([start,n]) =>
      Array.from({length:n}, (_,i) => (start+i)*.016));
    expect(added.map(f => f.timeSec)).toEqual(expected);
  } else {
    // 两段都包含 2.5 秒弱音。
    expect(added.length).toBeGreaterThan(40);
  }
  expect(enhanced.recoveredFrames).toBe(added.length);
  expect(enhanced.frames.length).toBe(base.frames.length);
  expect(enhanced.durationSec).toBe(base.durationSec);
  expect(Buffer.from(samples.buffer).equals(Buffer.from(original.buffer))).toBe(true);
  enhanced.frames.forEach((f,i)=>{
    const before=base.frames[i];
    if (before.voiced || !f.voiced) expect(f).toEqual(before);
    else {
      expect(f.timeSec).toBe(before.timeSec);
      expect(f.loudnessDb).toBe(before.loudnessDb);
      expect(f.timeSec).toBeGreaterThanOrEqual(mixed ? 1.02 : 0);
      expect(f.timeSec).toBeLessThan(end+.02);
      expect(f.acoustics.rmsDb).toBeLessThan(-60);
      expect(Math.abs(f.frequencyHz-220)).toBeLessThan(6);
      expect(f.midiFloat).toBeCloseTo(69+12*Math.log2(f.frequencyHz/442),5);
      expect(f.noteName).toBe('A3');
      expect(f.register.register).not.toBe('unvoiced');
    }
  });
});

it('静音、恒定干扰和正常强度无需补检', async () => {
  for (const amp of [0, .00045, .2]) {
    const x=Float32Array.from({length:rate},(_,i)=>amp*Math.sin(2*Math.PI*200*i/rate));
    const before=await analyze(x), after=await analyze(x,true);
    expect(after.frames).toEqual(before.frames);
    expect(after.recoveredFrames).toBe(0);
  }
});
