import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import type { PitchFrame } from '../types';
import type { WorkerRequest, WorkerResponse } from '../workers/pitchWorker';
import { DEFAULT_CALIBRATION_PROFILES } from '../dsp/registerClassifier';

it('实时 Worker 在稳定 A4 纯音上保持连续跟踪', async () => {
  const frames: PitchFrame[] = [];
  let resolve: (value: WorkerResponse) => void;
  let reject: (error: Error) => void;
  const scope = {
    onmessage: (event: { data: WorkerRequest }) => { throw new Error('Worker 未初始化 ' + event.data.type); },
    postMessage(message: WorkerResponse) {
      if (message.type === 'error') reject(new Error(message.message));
      else resolve(message);
    },
  };
  const send = (data: WorkerRequest) => new Promise<WorkerResponse>((ok, fail) => {
    resolve = ok;
    reject = fail;
    scope.onmessage({ data });
  });

  try {
    vi.stubGlobal('self', scope);
    vi.stubGlobal('fetch', async (url: string) => new Response(fs.readFileSync(new URL(url))));
    await import('../workers/pitchWorker');
    const ready = await send({
      type: 'init', profile: DEFAULT_CALIBRATION_PROFILES[0],
      baseUrl: pathToFileURL(path.resolve('public') + path.sep).href, a4Hz: 440, confidenceThreshold: 0.5,
    });
    expect(ready).toMatchObject({ type: 'ready', engine: 'swiftf0' });
    for (let i = 0; i < 100;) {
      const count = i === 0 ? 20 : 2;
      const samples = Float32Array.from({ length: count * 768 },
        (_, n) => 0.35 * Math.sin(2 * Math.PI * 440 * (i * 768 + n) / 48000));
      const result = await send({ type: 'realtime_chunk', samples, sampleRate: 48000 });
      if (result.type !== 'realtime_frames') throw new Error(result.type);
      frames.push(...result.frames);
      i += count;
    }
    const tracked = frames.slice(20, 80).filter(f => f.voiced && Math.abs(f.frequencyHz - 440) < 2);
    expect(tracked.length).toBeGreaterThanOrEqual(57);

    // 同一滑音的实时曲线应落在与离线相同的时间点。
    scope.onmessage({ data: { type: 'reset' } });
    const glide = Float32Array.from({ length: 768 * 100 }, (_, i) => {
      const t = i / 48000;
      const phase = 2 * Math.PI * (180 * t + 90 * t * t);
      return 0.35 * Math.sin(phase) + 0.16 * Math.sin(2 * phase);
    });
    const live: PitchFrame[] = [];
    for (let i = 0; i < 100;) {
      const end = i === 0 ? 20 : i + 2;
      const result = await send({
        type: 'realtime_chunk', samples: glide.slice(i * 768, end * 768), sampleRate: 48000,
      });
      if (result.type !== 'realtime_frames') throw new Error(result.type);
      live.push(...result.frames);
      i = end;
    }
    const gap = await send({type:'realtime_chunk', samples:glide.slice(0, 20 * 768), sampleRate:48000, startSample:144000});
    if (gap.type !== 'realtime_frames') throw new Error(gap.type);
    expect(gap.frames[0].timeSec).toBe(3);
    const done = new Promise<PitchFrame[]>((ok, fail) => {
      scope.postMessage = (message) => {
        if (message.type === 'offline_result') ok(message.frames);
        if (message.type === 'error') fail(new Error(message.message));
      };
    });
    scope.onmessage({ data: { type: 'analyze_offline', requestId: 'glide', samples: glide, sampleRate: 48000 } });
    const offline = await done;
    const matched = live.slice(20, 80).filter((f, i) => f.voiced &&
      Math.abs(f.frequencyHz - offline[i + 20].frequencyHz) < 1);
    expect(matched.length).toBeGreaterThanOrEqual(57);

    // 稳定、带泛音的低电平测试信号，隔离滑音速度对置信度的影响。
    const quiet = glide.map((_, i) => {
      const phase = 2 * Math.PI * 220 * i / 48000;
      return 0.01 * (Math.sin(phase) + 0.5 * Math.sin(2*phase) + 0.35 * Math.sin(3*phase) + 0.2 * Math.sin(4*phase));
    });
    async function analyze(gateDb: number) {
      return new Promise<PitchFrame[]>((ok, fail) => {
        scope.postMessage = msg => {
          if (msg.type === 'offline_result') ok(msg.frames);
          if (msg.type === 'error') fail(new Error(msg.message));
        };
        scope.onmessage({ data: { type: 'analyze_offline', requestId: 'quiet', samples:quiet, sampleRate:48000, gateDb } });
      });
    }
    expect((await analyze(-36)).filter(f => f.voiced)).toHaveLength(0);
    expect((await analyze(-60)).filter(f => f.voiced).length).toBeGreaterThan(60);
  } finally {
    vi.unstubAllGlobals();
  }
});
