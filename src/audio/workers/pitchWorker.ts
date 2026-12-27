import { prepareWeakInput, recoverWeak } from '../weakRecovery';
import { captureGate, nativeSample } from '../session';
import * as ort from 'onnxruntime-web/wasm';
import type {
  AcousticFeatures,
  CalibrationProfile,
  PitchEngineName,
  PitchFrame,
} from '../types';
import { hzToMidi, midiToNoteInfo } from '../musicTheory';
import { resampleOffline, StreamingResampler } from '../dsp/resampler';
import { detectPitchYin } from '../dsp/yinFallback';
import { analysisSeconds, VocalAcousticAnalyzer } from '../dsp/vocalAcoustics';
import {
  DEFAULT_CALIBRATION_PROFILES,
  RegisterClassifier,
  UNVOICED_ESTIMATION,
} from '../dsp/registerClassifier';

const MODEL_SR = 16000;
const HOP = 256; // 16 ms
const FRAME_PERIOD = HOP / MODEL_SR;
const FMIN = 46.875;
const FMAX = 2093.75;
const LEFT_FRAMES = 11;
const LOOKAHEAD_OFFLINE = 10;
const LOOKAHEAD_REALTIME = 6; // 96 ms 前瞻，减少谐波较弱时的漏检
const WINDOW_FRAMES = 1875; // 30 秒批处理窗口
const SILENCE_PEAK = 1e-3;
const FFT_SIZE = 4096;
const analysisRadius = (rate: number, hz: number) => Math.ceil(rate * analysisSeconds(hz) / 2);

export type WorkerRequest =
  | {
      type: 'init';
      baseUrl: string;
      profile: CalibrationProfile;
      a4Hz: number;
      confidenceThreshold: number;
      noiseGateOffsetDb?: number;
      fmin?: number;
      fmax?: number;
    }
  | {
      type: 'update_config';
      calibrationFloorDb?: number | null;
      profile?: CalibrationProfile;
      a4Hz?: number;
      confidenceThreshold?: number;
      noiseGateOffsetDb?: number;
      fmin?: number;
      fmax?: number;
    }
  | {
      type: 'reset';
    }
  | {
      type: 'realtime_chunk';
      startSample?: number;
      samples: Float32Array;
      sampleRate: number;
    }
  | {
      type: 'analyze_offline';
      enhanceWeak?: boolean;
      gateDb?: number;
      requestId: string;
      samples: Float32Array;
      sampleRate: number;
      profile?: CalibrationProfile;
      a4Hz?: number;
      confidenceThreshold?: number;
    };

export type WorkerResponse =
  | {
      type: 'ready';
      engine: PitchEngineName;
      error?: string;
    }
  | {
      type: 'realtime_frames';
      frames: PitchFrame[];
      engine: PitchEngineName;
      hopFrames: number;
      inferenceMs: number;
    }
  | {
      type: 'offline_progress';
      requestId: string;
      progress: number;
    }
  | {
      type: 'offline_result';
      recoveredFrames?: number;
      requestId: string;
      frames: PitchFrame[];
      engine: PitchEngineName;
      durationSec: number;
    }
  | {
      type: 'error';
      requestId?: string;
      message: string;
    };

let session: ort.InferenceSession | null = null;
let activeEngine: PitchEngineName = 'yin';
let initPromise: Promise<void> | null = null;

let a4Hz = 440;
let confidenceThreshold = 0.5;
let noiseGateOffsetDb = 6;
let fmin = FMIN;
let fmax = FMAX;
let currentProfile: CalibrationProfile = DEFAULT_CALIBRATION_PROFILES[0];

const acousticAnalyzer = new VocalAcousticAnalyzer(FFT_SIZE);
const realtimeClassifier = new RegisterClassifier(currentProfile);

// 实时流缓冲（nativeBuf 与 buf16k 的起始时间均对应 streamBaseFrame * FRAME_PERIOD）
let resampler: StreamingResampler | null = null;
let streamNativeRate = 48000;
let buf16k: Float32Array<ArrayBufferLike> = new Float32Array(0);
let nativeBuf: Float32Array<ArrayBufferLike> = new Float32Array(0);
let streamBaseFrame = 0;
let streamEmittedFrames = 0;
let lastInferTimeMs = 0;
let adaptiveStepFrames = 1; // 默认每 1 帧 (16ms, 62.5fps)，若耗时高自动降为 2 帧 (32ms)
let calibrationFloorDb: number | null = null;
let inferBusy = false;
let generation = 0;
let nextSample = 0;
let originSec = 0;
const pendingRealtimeChunks: Array<{ startSample?: number; samples: Float32Array; sampleRate: number }> = [];

function post(msg: WorkerResponse): void {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
}

function appendFloat32(a: Float32Array<ArrayBufferLike>, b: Float32Array<ArrayBufferLike>): Float32Array {
  if (a.length === 0) return new Float32Array(b);
  if (b.length === 0) return new Float32Array(a);
  const out = new Float32Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function getNativeAlignedWindow(relativeFrameIdx: number, nativeRate: number, hz: number): Float32Array {
  const halfWin = analysisRadius(nativeRate,hz);
  const center = nativeSample(streamBaseFrame + relativeFrameIdx, nativeRate) - nativeSample(streamBaseFrame, nativeRate);
  const sStart = Math.max(0, center - halfWin);
  const sEnd = Math.min(nativeBuf.length, center + halfWin);
  if (sEnd <= sStart) return new Float32Array(0);
  return nativeBuf.subarray(sStart, sEnd);
}

function median3(a: number, b: number, c: number): number {
  if (a > b) {
    if (b > c) return b;
    return a > c ? c : a;
  }
  if (a > c) return a;
  return b > c ? c : b;
}

// 只修正孤立尖峰。实时和离线都使用以当前时刻为中心的三帧，避免曲线迟一帧。
function centeredPitch(pitch: Float32Array, confidence: Float32Array, i: number, threshold = confidenceThreshold): number {
  const hz = pitch[i];
  if (i === 0 || i + 1 >= pitch.length || hz < fmin || hz > fmax ||
      confidence[i] < threshold || confidence[i - 1] < threshold ||
      confidence[i + 1] < threshold || pitch[i - 1] <= 0 || pitch[i + 1] <= 0) {
    return hz;
  }
  return median3(pitch[i - 1], hz, pitch[i + 1]);
}

function resetRealtimeState(clearQueue = true): void {
  generation++;
  nextSample = 0;
  originSec = 0;
  resampler?.reset();
  resampler = null;
  buf16k = new Float32Array(0);
  nativeBuf = new Float32Array(0);
  streamBaseFrame = 0;
  streamEmittedFrames = 0;
  adaptiveStepFrames = 1;
  if (clearQueue) pendingRealtimeChunks.length = 0;
  realtimeClassifier.reset();
}

async function initSession(baseUrl: string): Promise<void> {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  try {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = normalizedBase + 'ort/';

    const modelUrl = normalizedBase + 'models/swiftf0.onnx';
    const resp = await fetch(modelUrl);
    if (!resp.ok) {
      throw new Error(`无法加载 SwiftF0 模型 (${resp.status}): ${modelUrl}`);
    }
    const modelBytes = new Uint8Array(await resp.arrayBuffer());
    const created = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
    });
    if (
      !created.inputNames.includes('audio') ||
      !created.outputNames.includes('pitch') ||
      !created.outputNames.includes('confidence')
    ) {
      await created.release();
      throw new Error('SwiftF0 模型输入/输出张量名不符合预期');
    }
    session = created;
    activeEngine = 'swiftf0';
    post({ type: 'ready', engine: 'swiftf0' });
  } catch (err) {
    session = null;
    activeEngine = 'yin';
    const msg = err instanceof Error ? err.message : String(err);
    post({
      type: 'ready',
      engine: 'yin',
      error: `SwiftF0 初始化失败，已自动降级到 YIN 算法：${msg}`,
    });
  }
}

async function runSwiftF0(
  audio16k: Float32Array,
  bandMin: number,
  bandMax: number
): Promise<{ pitch: Float32Array; confidence: Float32Array; loudness: Float32Array }> {
  if (!session) {
    throw new Error('SwiftF0 session 尚未初始化');
  }
  const inputAudio = audio16k.buffer instanceof ArrayBuffer ? audio16k : new Float32Array(audio16k);
  const results = await session.run({
    audio: new ort.Tensor('float32', inputAudio, [1, inputAudio.length]),
    fmin: new ort.Tensor('float32', new Float32Array([bandMin]), []),
    fmax: new ort.Tensor('float32', new Float32Array([bandMax]), []),
  });

  const pitch = Float32Array.from(results.pitch.data as Float32Array);
  const confidence = Float32Array.from(results.confidence.data as Float32Array);
  const n = confidence.length;
  const loudness = new Float32Array(n);

  let prevPower = 0;
  for (let i = 0; i < n; i++) {
    const start = i * HOP;
    const end = Math.min(audio16k.length, start + HOP);
    let peak = 0;
    let power = 0;
    for (let j = start; j < end; j++) {
      const s = audio16k[j];
      const a = Math.abs(s);
      if (a > peak) peak = a;
      power += s * s;
    }
    if (peak < SILENCE_PEAK) {
      confidence[i] = 0;
    }
    const rms = Math.sqrt((prevPower + power) / 512);
    loudness[i] = 20 * Math.log10(Math.max(rms, 1e-7));
    prevPower = power;
  }

  return { pitch, confidence, loudness };
}

function runYinFallback(
  audio16k: Float32Array,
  bandMin: number,
  bandMax: number
): { pitch: Float32Array; confidence: Float32Array; loudness: Float32Array } {
  const n = Math.max(1, Math.floor(audio16k.length / HOP));
  const pitch = new Float32Array(n);
  const confidence = new Float32Array(n);
  const loudness = new Float32Array(n);
  const winLen = 1024;
  for (let i = 0; i < n; i++) {
    const center = i * HOP + (HOP >> 1);
    const start = Math.max(0, center - (winLen >> 1));
    const end = Math.min(audio16k.length, start + winLen);
    const slice = audio16k.subarray(start, end);
    const res = detectPitchYin(slice, MODEL_SR, Math.max(55, bandMin), Math.min(1500, bandMax));
    pitch[i] = res.pitchHz;
    confidence[i] = res.confidence;
    loudness[i] = res.loudnessDb;
  }
  return { pitch, confidence, loudness };
}

function buildFrame(
  timeSec: number,
  rawHz: number,
  conf: number,
  loudnessDb: number,
  acoustics: AcousticFeatures,
  classifier: RegisterClassifier,
  engine: PitchEngineName,
  gateDb: number,
  inferenceMs?: number,
  tuning = a4Hz,
  threshold = confidenceThreshold
): PitchFrame {
  // 抗近麦吸气声与 s/sh/ch 清擦音门控：极低周期性(HNR<-1.5)且低置信度(<0.72)直接判为无声
  const isBreathOrSibilant = acoustics.hnrDb < -1.5 && conf < 0.72;
  const voiced =
    conf >= threshold &&
    rawHz >= fmin &&
    rawHz <= fmax &&
    loudnessDb >= gateDb &&
    !isBreathOrSibilant;
  const midiFloat = voiced ? hzToMidi(rawHz, tuning) : 0;
  const finalHz = voiced ? rawHz : 0;
  const noteInfo = midiToNoteInfo(midiFloat);
  const register = classifier.classify(acoustics, midiFloat, conf, voiced);

  return {
    timeSec,
    frequencyHz: finalHz,
    midiFloat,
    noteName: voiced ? noteInfo.noteName : '--',
    cents: voiced ? noteInfo.cents : 0,
    confidence: conf,
    voiced,
    loudnessDb,
    register,
    acoustics,
    engine,
    inferenceMs,
  };
}

async function processRealtimeQueue(): Promise<void> {
  if (inferBusy) return;
  inferBusy = true;
  try {
    while (pendingRealtimeChunks.length > 0) {
      const item = pendingRealtimeChunks.shift()!;
      const start = item.startSample ?? nextSample;
      if (start !== nextSample || streamNativeRate !== item.sampleRate) {
        // 过载跳过的块在时间轴上保留空隙，不能把下一音提前。
        resetRealtimeState(false);
        originSec = start / item.sampleRate;
      }
      nextSample = start + item.samples.length;
      if (!resampler) {
        streamNativeRate = item.sampleRate;
        resampler = new StreamingResampler(item.sampleRate, MODEL_SR);
      }
      nativeBuf = appendFloat32(nativeBuf, item.samples);
      const down = resampler.process(item.samples);
      if (down.length === 0) continue;
      buf16k = appendFloat32(buf16k, down);

      const first = streamEmittedFrames - streamBaseFrame;
      const available = Math.floor(buf16k.length / HOP);
      const last = available - LOOKAHEAD_REALTIME;
      if (last - first < adaptiveStepFrames || available < 8) continue;

      const currentGeneration = generation;
      const t0 = performance.now();
      const result =
        activeEngine === 'swiftf0' && session
          ? await runSwiftF0(buf16k, fmin, fmax)
          : runYinFallback(buf16k, fmin, fmax);
      if (generation !== currentGeneration) continue;
      const inferMs = Math.round((performance.now() - t0) * 10) / 10;
      lastInferTimeMs = inferMs;

      // 性能自适应：若单次推理超过 12ms 自动降频为每 2 帧 (32ms)
      if (inferMs > 12) adaptiveStepFrames = 2;
      else if (inferMs < 6) adaptiveStepFrames = 1;

      const emitFrames: PitchFrame[] = [];
      const gateDb = captureGate(calibrationFloorDb ?? currentProfile.noiseFloorDb, noiseGateOffsetDb);
      const maxEmitIdx = Math.min(last, result.confidence.length);
      for (let idx = first; idx < maxEmitIdx; idx++) {
        const conf = result.confidence[idx];
        const hz = centeredPitch(result.pitch, result.confidence, idx);
        const loud = result.loudness[idx];
        const voiced =
          conf >= confidenceThreshold && hz >= fmin && hz <= fmax && loud >= gateDb;
        // 原始采样率的分析窗与离线帧使用同一时间中心。
        const alignedWin = getNativeAlignedWindow(idx, streamNativeRate, voiced ? hz : 0);
        const acoustics = acousticAnalyzer.analyze(
          alignedWin,
          streamNativeRate,
          voiced ? hz : 0
        );
        const frame = buildFrame(
          originSec + streamEmittedFrames * FRAME_PERIOD,
          hz,
          conf,
          loud,
          acoustics,
          realtimeClassifier,
          activeEngine,
          gateDb,
          idx === maxEmitIdx - 1 ? lastInferTimeMs : undefined
        );
        emitFrames.push(frame);
        streamEmittedFrames++;
      }

      const keepFrom = Math.max(0, streamEmittedFrames - LEFT_FRAMES) - streamBaseFrame;
      if (keepFrom > 0 && keepFrom * HOP < buf16k.length) {
        buf16k = buf16k.slice(keepFrom * HOP);
        const nativeDrop = nativeSample(streamBaseFrame + keepFrom, streamNativeRate) - nativeSample(streamBaseFrame, streamNativeRate);
        if (nativeDrop > 0 && nativeDrop < nativeBuf.length) {
          nativeBuf = nativeBuf.slice(nativeDrop);
        }
        streamBaseFrame += keepFrom;
      }

      if (emitFrames.length > 0) {
        post({
          type: 'realtime_frames',
          frames: emitFrames,
          engine: activeEngine,
          hopFrames: adaptiveStepFrames,
          inferenceMs: lastInferTimeMs,
        });
      }
    }
  } catch (err) {
    post({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    inferBusy = false;
  }
}

async function analyzeOfflineFrames(
  samples: Float32Array, sampleRate: number, profile: CalibrationProfile,
  tuning: number, threshold: number, gateDb: number, report: (progress: number) => void
): Promise<PitchFrame[]> {
  const audio16k = resampleOffline(samples, sampleRate, MODEL_SR);
  const totalFrames = Math.max(1, Math.floor(audio16k.length / HOP));
  const offlinePitch = new Float32Array(totalFrames);
  const offlineConf = new Float32Array(totalFrames);
  const offlineLoud = new Float32Array(totalFrames);

  // 严格按照官方 WINDOW_FRAMES=1875, LEFT=11, LOOKAHEAD=10 批处理推理
  for (let start = 0; start < totalFrames; start += WINDOW_FRAMES) {
    const end = Math.min(start + WINDOW_FRAMES, totalFrames);
    const left = Math.max(0, start - LEFT_FRAMES);
    const winStart = left * HOP;
    const winEnd = end < totalFrames ? Math.min(audio16k.length, (end + LOOKAHEAD_OFFLINE) * HOP) : audio16k.length;
    const window = audio16k.subarray(winStart, winEnd);

    const part =
      activeEngine === 'swiftf0' && session
        ? await runSwiftF0(window, fmin, fmax)
        : runYinFallback(window, fmin, fmax);

    const relStart = start - left;
    const count = end - start;
    for (let i = 0; i < count; i++) {
      const srcIdx = relStart + i;
      offlinePitch[start + i] = srcIdx < part.pitch.length ? part.pitch[srcIdx] : 0;
      offlineConf[start + i] = srcIdx < part.confidence.length ? part.confidence[srcIdx] : 0;
      offlineLoud[start + i] = srcIdx < part.loudness.length ? part.loudness[srcIdx] : -100;
    }

    report(0.5 * (end / totalFrames));
  }

  // 逐帧使用原生采样率 48–80 ms居中窗口计算声学特征与声区分类
  const classifier = new RegisterClassifier(profile);
  const frames: PitchFrame[] = [];

  const progressStep = Math.max(1, Math.floor(totalFrames / 20));

  for (let i = 0; i < totalFrames; i++) {
    const timeSec = i * FRAME_PERIOD;
    const centerSample = Math.round(timeSec * sampleRate);
    const conf = offlineConf[i];
    const hz = centeredPitch(offlinePitch, offlineConf, i, threshold);
    const voiced = conf >= threshold && hz >= fmin && hz <= fmax && offlineLoud[i] >= gateDb;
    const halfWin = analysisRadius(sampleRate,voiced ? hz : 0);
    const sStart = Math.max(0, centerSample - halfWin);
    const sEnd = Math.min(samples.length, centerSample + halfWin);
    const win = samples.subarray(sStart, sEnd);

    const acoustics = acousticAnalyzer.analyze(win, sampleRate, voiced ? hz : 0);

    frames.push(
      buildFrame(
        timeSec,
        hz,
        conf,
        offlineLoud[i],
        acoustics,
        classifier,
        activeEngine,
        gateDb, undefined, tuning, threshold
      )
    );

    if (i % progressStep === 0 || i === totalFrames - 1) {
      report(0.5 + 0.5 * ((i + 1) / totalFrames));
    }
  }

  // 离线清理持续 < 3 帧（<48ms）且前后无声的孤立短噪点（吸气/擦音/爆破音残留）
  let runStart = -1;
  for (let i = 0; i <= frames.length; i++) {
    const isV = i < frames.length && frames[i].voiced;
    if (isV && runStart === -1) {
      runStart = i;
    } else if (!isV && runStart !== -1) {
      if (i - runStart < 3) {
        for (let k = runStart; k < i; k++) {
          frames[k] = {
            ...frames[k],
            voiced: false,
            frequencyHz: 0,
            midiFloat: 0,
            noteName: '--',
            cents: 0,
            register: { ...UNVOICED_ESTIMATION },
          };
        }
      }
      runStart = -1;
    }
  }
  return frames;
}

// 增益只帮助找音高。新增帧用原采样重新测量，已有帧连同声区和时间戳原样保留。
function restoreOriginalLevels(
  samples: Float32Array, rate: number, profile: CalibrationProfile,
  base: PitchFrame[], merged: PitchFrame[]
) {
  const classifier = new RegisterClassifier(profile);
  let count = 0;
  for (let i = 0; i < merged.length; i++) {
    const frame = merged[i];
    if (frame === base[i]) {
      classifier.classify(frame.acoustics, frame.midiFloat, frame.confidence, frame.voiced);
      continue;
    }
    const center = Math.round(frame.timeSec * rate);
    const radius = analysisRadius(rate, frame.frequencyHz);
    const window = samples.subarray(Math.max(0, center - radius), center + radius);
    const acoustics = acousticAnalyzer.analyze(window, rate, frame.frequencyHz);
    const register = classifier.classify(acoustics, frame.midiFloat, frame.confidence, true);
    merged[i] = { ...frame, acoustics, register, loudnessDb: base[i].loudnessDb };
    count++;
  }
  return count;
}

async function handleOfflineAnalysis(
  requestId: string,
  samples: Float32Array,
  sampleRate: number,
  profileOverride?: CalibrationProfile,
  tuning = a4Hz,
  threshold = confidenceThreshold,
  gateDb = -60,
  enhanceWeak = false
): Promise<void> {
  try {
    if (initPromise) await initPromise;
    if (samples.length === 0) {
      throw new Error('音频内容为空');
    }
    post({ type: 'offline_progress', requestId, progress: 0.05 });

    const profile = profileOverride ?? currentProfile;
    const smart = enhanceWeak && activeEngine === 'swiftf0';
    const report = (progress: number) => post({ type: 'offline_progress', requestId, progress });
    const base = await analyzeOfflineFrames(samples, sampleRate, profile, tuning, threshold, gateDb,
      p => report(0.05 + (smart ? 0.45 : 0.95) * p));
    let frames = base;
    let recoveredFrames = smart ? 0 : undefined;
    if (smart && base.some(f => !f.voiced)) {
      const input = prepareWeakInput(samples, sampleRate, base.length);
      if (input && (!input.mask || base.some((f, i) => !f.voiced && input.mask?.[i]))) {
        const boosted = await analyzeOfflineFrames(input.samples, sampleRate, profile, tuning, threshold, gateDb,
          p => report(0.5 + 0.45 * p));
        frames = recoverWeak(base, boosted, input.mask);
        recoveredFrames = restoreOriginalLevels(samples, sampleRate, profile, base, frames);
      }
    }
    if (smart) report(1);

    post({
      type: 'offline_result',
      recoveredFrames,
      requestId,
      frames,
      engine: activeEngine,
      durationSec: samples.length / sampleRate,
    });
  } catch (err) {
    post({
      type: 'error',
      requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

(self as unknown as DedicatedWorkerGlobalScope).onmessage = (
  ev: MessageEvent<WorkerRequest>
) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'init':
      currentProfile = msg.profile;
      realtimeClassifier.setProfile(currentProfile);
      a4Hz = msg.a4Hz;
      confidenceThreshold = msg.confidenceThreshold;
      if (typeof msg.noiseGateOffsetDb === 'number') {
        noiseGateOffsetDb = msg.noiseGateOffsetDb;
      }
      fmin = msg.fmin ?? FMIN;
      fmax = msg.fmax ?? FMAX;
      if (!initPromise) {
        initPromise = initSession(msg.baseUrl);
      }
      break;
    case 'update_config':
      if (msg.calibrationFloorDb !== undefined) calibrationFloorDb = msg.calibrationFloorDb;
      if (msg.profile) {
        currentProfile = msg.profile;
        realtimeClassifier.setProfile(msg.profile);
      }
      if (typeof msg.a4Hz === 'number') a4Hz = msg.a4Hz;
      if (typeof msg.confidenceThreshold === 'number') {
        confidenceThreshold = msg.confidenceThreshold;
      }
      if (typeof msg.noiseGateOffsetDb === 'number') {
        noiseGateOffsetDb = msg.noiseGateOffsetDb;
      }
      if (typeof msg.fmin === 'number') fmin = msg.fmin;
      if (typeof msg.fmax === 'number') fmax = msg.fmax;
      break;
    case 'reset':
      resetRealtimeState();
      break;
    case 'realtime_chunk':
      pendingRealtimeChunks.push(msg);
      // 如果排队超过 6 块，丢弃最早的块以保持实时低延迟
      if (pendingRealtimeChunks.length > 6) {
        pendingRealtimeChunks.splice(0, pendingRealtimeChunks.length - 4);
      }
      void processRealtimeQueue();
      break;
    case 'analyze_offline':
      void handleOfflineAnalysis(
        msg.requestId,
        msg.samples,
        msg.sampleRate,
        msg.profile,
        msg.a4Hz,
        msg.confidenceThreshold,
        msg.gateDb,
        msg.enhanceWeak
      );
      break;
  }
};
