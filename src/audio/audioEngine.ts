import type { CalibrationProfile, PitchEngineName, PitchFrame } from './types';
import type { WorkerRequest, WorkerResponse } from './workers/pitchWorker';
import { StreamingResampler } from './dsp/resampler';
import { fileGate } from './session';
import { watchCapture, type CaptureStatus } from './captureStatus';
import { encodeWavMono16 } from './wavEncoder';

// Browser permission and decoder promises cannot themselves be cancelled.
// Release a late stream even if the user has already started another session.
function duringStart<T>(task:Promise<T>,signal?:AbortSignal,late?:(value:T)=>void):Promise<T> {
  if (!signal) return task;
  return new Promise<T>((resolve,reject)=>{
    const cancel=()=>reject(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    if (signal.aborted) cancel();
    task.then(value=>{
      signal.removeEventListener('abort',cancel);
      if (signal.aborted) late?.(value);
      else resolve(value);
    },error=>{
      signal.removeEventListener('abort',cancel);
      reject(error);
    });
  });
}

export interface AudioEngineCallbacks {
  onCapture?: (status: CaptureStatus | null) => void;
  onReady?: (engine: PitchEngineName, warning?: string) => void;
  onFrames?: (frames: PitchFrame[], engine: PitchEngineName, inferenceMs: number) => void;
  onOfflineWarning?: (message: string) => void;
  onError?: (message: string) => void;
  onLevelDb?: (db: number) => void;
}

export interface OfflineAnalysisResult {
  recoveredFrames?: number;
  gateDb: number;
  frames: PitchFrame[];
  engine: PitchEngineName;
  durationSec: number;
  sampleRate: number;
  audioBlob: Blob;
}

export function describeMicError(err: unknown): string {
  const domErr = err as Partial<DOMException> | null | undefined;
  const name = domErr?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '麦克风权限被拒绝。请在浏览器地址栏或系统隐私设置中允许访问麦克风，完成后重新点击开始。';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风正被通话或其他应用占用，暂时无法开启。请结束占用或重新插拔耳机后再试。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未检测到可用麦克风设备，请检查耳麦连接或系统输入设置后重试。';
  }
  if (name === 'SecurityError') {
    return '当前页面环境不允许调用麦克风，请在顶层 HTTPS 或 localhost 页面重试。';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return '当前麦克风不支持所请求的音频参数，请改选默认麦克风或关闭原始人声模式后重试。';
  }
  return `无法启动麦克风：${domErr?.message || String(err)}`;
}

function isInsecurePage(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.isSecureContext === 'boolean') return !window.isSecureContext;
  const loc = window.location;
  if (!loc?.protocol) return false;
  return loc.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname || '');
}

export class VocalAudioEngine {
  private worker: Worker | null = null;
  private audioCtx: AudioContext | null = null;
  private unwatch?: () => void;
  private micStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private isListening = false;
  private isRecording = false;
  private recordChunks: Float32Array[] = [];
  private guideStart = Infinity;
  private guideEnd = -Infinity;

  public markGuide(durationSec: number) {
    this.guideStart = this.captureTime();
    this.guideEnd = this.guideStart + durationSec + 0.25;
  }

  public endGuide() {
    this.guideEnd = Math.min(this.guideEnd, this.captureTime() + 0.25);
  }

  public inGuide(time: number) {
    return time >= this.guideStart && time < this.guideEnd;
  }

  private capturedSamples = 0;
  private recordingSamples = 0;
  private recordingRate = 48000;
  private converter: StreamingResampler | null = null;

  public captureTime(): number {
    return this.capturedSamples / this.currentSampleRate;
  }

  public recordingTime(): number {
    return this.isRecording ? this.recordingSamples / this.recordingRate : 0;
  }

  private currentSampleRate = 48000;
  private engineName: PitchEngineName | null = null;
  private callbacks: AudioEngineCallbacks = {};
  private offlineQueue: Promise<void> = Promise.resolve();
  private cancelOffline?: () => void;
  private lifetime = 0;
  private initialized = false;

  public setCallbacks(cb: AudioEngineCallbacks): void {
    this.callbacks = cb;
  }

  public getEngineName(): PitchEngineName {
    return this.engineName ?? 'swiftf0';
  }

  public getSampleRate(): number {
    return this.currentSampleRate;
  }

  public isActive(): boolean {
    return this.isListening;
  }

  public initWorker(
    profile: CalibrationProfile,
    a4Hz: number,
    confidenceThreshold: number,
    noiseGateOffsetDb = 6
  ): void {
    if (this.initialized && this.worker) return;
    this.initialized = true;
    const worker = new Worker(new URL('./workers/pitchWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      switch (msg.type) {
        case 'ready':
          this.engineName = msg.engine;
          this.callbacks.onReady?.(msg.engine, msg.error);
          break;
        case 'realtime_frames':
          this.engineName = msg.engine;
          if (!this.isListening) break;
          this.callbacks.onFrames?.(msg.frames, msg.engine, msg.inferenceMs);
          break;
        case 'error':
          this.callbacks.onError?.(msg.message);
          break;
      }
    };
    worker.onerror = (err) => {
      this.callbacks.onError?.(`音频分析后台线程异常：${err.message || '未知错误'}`);
    };

    // 使用当前页面目录推导绝对 baseUrl，兼容子路径与本地 HTTPS
    const baseUrl = new URL('./', window.location.href).href;
    const initMsg: WorkerRequest = {
      type: 'init',
      baseUrl,
      profile,
      a4Hz,
      confidenceThreshold,
      noiseGateOffsetDb,
    };
    worker.postMessage(initMsg);
    this.worker = worker;
  }

  public updateConfig(opts: {
    calibrationFloorDb?: number | null;
    profile?: CalibrationProfile;
    a4Hz?: number;
    confidenceThreshold?: number;
    noiseGateOffsetDb?: number;
  }): void {
    this.worker?.postMessage({
      type: 'update_config',
      ...opts,
    } satisfies WorkerRequest);
  }

  public async listAudioInputs(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    } catch {
      return [];
    }
  }

  public resetStream(): void {
    this.worker?.postMessage({ type: 'reset' } satisfies WorkerRequest);
  }

  public async startMic(rawMicMode = true, deviceId = '', signal?:AbortSignal): Promise<void> {
    if (this.isListening) return;
    signal?.throwIfAborted();
    try {
      await this.connectMic(rawMicMode,deviceId,signal);
      signal?.throwIfAborted();
    } catch (error) {
      if (signal?.aborted) this.stopMic(this.isRecording);
      throw error;
    }
  }

  private async connectMic(rawMicMode:boolean,deviceId:string,signal?:AbortSignal) {

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (isInsecurePage()) {
        throw new Error(
          '当前页面未处于安全连接（HTTPS 或 localhost），浏览器禁止调用麦克风。请使用可信 HTTPS 地址或本机 localhost 打开后重试。'
        );
      }
      throw new Error(
        '当前浏览器不支持麦克风接口。请改用 Safari、Chrome 或 Edge 打开，iPhone 可从 Safari 添加到主屏幕后使用。'
      );
    }

    const baseConstraints: MediaTrackConstraints = rawMicMode
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        };

    const audioConstraints: MediaTrackConstraints = deviceId
      ? { ...baseConstraints, deviceId: { exact: deviceId } }
      : baseConstraints;

    const open=(audio:MediaTrackConstraints)=>duringStart(navigator.mediaDevices.getUserMedia({audio}),
      signal,late=>late.getTracks().forEach(track=>track.stop()));
    let stream: MediaStream;
    try {
      stream = await open(audioConstraints);
    } catch (err) {
      signal?.throwIfAborted();
      // 指定设备不可用时自动回落系统默认麦克风
      if (deviceId) {
        try {
          stream = await open(baseConstraints);
        } catch (fallbackErr) {
          signal?.throwIfAborted();
          throw new Error(describeMicError(fallbackErr));
        }
      } else {
        throw new Error(describeMicError(err));
      }
    }

    const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.micStream = stream;
    signal?.throwIfAborted();
    const ctx = new AudioCtxCtor({ latencyHint: 'interactive' });
    this.audioCtx = ctx;
    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      await duringStart(ctx.resume(),signal);
      signal?.throwIfAborted();
    }

    this.currentSampleRate = ctx.sampleRate;
    this.capturedSamples = 0;
    this.guideStart = Infinity;
    this.resetStream();

    const src = ctx.createMediaStreamSource(stream);
    this.sourceNode = src;

    const handleChunk = (chunk: Float32Array) => {
      if (!this.isListening || ctx !== this.audioCtx) return;
      const startSample = this.capturedSamples;
      this.capturedSamples += chunk.length;
      // 简单快速计算瞬时 RMS 音量供校准底噪与电平表使用
      let sumSq = 0;
      for (let i = 0; i < chunk.length; i++) sumSq += chunk[i] * chunk[i];
      const db = 20 * Math.log10(Math.max(Math.sqrt(sumSq / Math.max(1, chunk.length)), 1e-7));
      this.callbacks.onLevelDb?.(db);

      if (this.isRecording) {
        this.appendRecording(chunk, this.currentSampleRate);
      }

      const transferCopy = chunk.slice();
      this.worker?.postMessage(
        {
          type: 'realtime_chunk',
          startSample,
          samples: transferCopy,
          sampleRate: this.currentSampleRate,
        } satisfies WorkerRequest,
        [transferCopy.buffer]
      );
    };

    try {
      const workletUrl = new URL('./worklets/vocal-processor.js', window.location.href).href;
      await duringStart(ctx.audioWorklet.addModule(workletUrl),signal);
      signal?.throwIfAborted();
      const node = new AudioWorkletNode(ctx, 'vocal-capture-processor');
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        handleChunk(ev.data);
      };
      // 不连接 destination，避免啸叫监听回声
      src.connect(node);
      this.workletNode = node;
    } catch {
      signal?.throwIfAborted();
      // 兼容不支持 AudioWorklet 的旧环境
      const scriptNode = ctx.createScriptProcessor(1024, 1, 1);
      scriptNode.onaudioprocess = (ev) => {
        handleChunk(ev.inputBuffer.getChannelData(0).slice());
      };
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;
      src.connect(scriptNode);
      scriptNode.connect(zeroGain);
      zeroGain.connect(ctx.destination);
      this.scriptNode = scriptNode;
    }

    const mic = stream.getAudioTracks()[0];
    if (!mic || mic.readyState === 'ended') {
      this.stopMic(this.isRecording);
      throw Error('麦克风已断开，请重新选择输入设备。');
    }
    this.unwatch = watchCapture(mic,ctx,value=>this.callbacks.onCapture?.(value));
    this.isListening = true;
  }

  public stopMic(keepRecording = false): void {
    this.isListening = false;
    this.unwatch?.();
    this.unwatch = undefined;
    this.callbacks.onCapture?.(null);
    this.converter = null;
    if (!keepRecording) {
      this.isRecording = false;
      this.recordChunks = [];
    }
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }

  public startRecording(): void {
    this.recordingSamples = 0;
    this.recordingRate = this.currentSampleRate;
    this.converter = null;
    this.recordChunks = [];
    this.isRecording = true;
  }

  // 录音始终使用开始录制时的采样率。换设备的连接空档不写入伪造样本。
  public appendRecording(chunk: Float32Array, rate: number): void {
    if (!this.isRecording || !chunk.length) return;
    if (rate === this.recordingRate) this.converter = null;
    else if (this.converter?.inputRate !== rate) this.converter = new StreamingResampler(rate, this.recordingRate);
    const samples = this.converter ? this.converter.process(chunk) : chunk.slice();
    this.recordChunks.push(samples);
    this.recordingSamples += samples.length;
  }

  public stopRecording(): { audioBlob: Blob; sampleRate: number; durationSec: number } | null {
    if (!this.isRecording) return null;
    this.isRecording = false;
    if (this.recordChunks.length === 0) return null;
    const blob = encodeWavMono16(this.recordChunks, this.recordingRate);
    this.recordChunks = [];
    return { audioBlob: blob, sampleRate: this.recordingRate, durationSec: this.recordingSamples / this.recordingRate };
  }

  public async analyzeAudioFile(
    file: File | Blob,
    profile: CalibrationProfile,
    a4Hz: number,
    confidenceThreshold: number,
    onProgress?: (p: number) => void,
    gateOverride?: number, enhanceWeak = false
  ): Promise<OfflineAnalysisResult> {
    // 排队后再解码，任意时刻最多保留一个离线模型和一份解码缓冲。
    const lifetime = this.lifetime;
    const job = this.offlineQueue.then(() => {
      if (lifetime !== this.lifetime) throw new Error('分析已取消');
      return this.analyzeQueued(file, profile, a4Hz, confidenceThreshold, lifetime, onProgress, gateOverride, enhanceWeak);
    });
    this.offlineQueue = job.then(() => undefined, () => undefined);
    return job;
  }

  private async analyzeQueued(
    file: Blob, profile: CalibrationProfile, a4Hz: number, confidenceThreshold: number,
    lifetime: number, onProgress?: (p: number) => void, gateOverride?: number, enhanceWeak = false
  ): Promise<OfflineAnalysisResult> {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    // 固定 48 kHz 解码，避免 192 kHz 声卡把普通音频无谓上采样 4 倍拖慢分析
    let ctx: AudioContext;
    try {
      ctx = new AudioCtxCtor({ sampleRate: 48000 });
    } catch {
      ctx = new AudioCtxCtor();
    }
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    } finally {
      void ctx.close();
    }

    if (lifetime !== this.lifetime) throw new Error('分析已取消');
    // 混合为单声道
    const len = decoded.length;
    const mono = new Float32Array(len);
    const chCount = decoded.numberOfChannels;
    for (let ch = 0; ch < chCount; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) mono[i] += data[i] / chCount;
    }

    const requestId = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const gateDb = gateOverride ?? fileGate(mono, decoded.sampleRate);
    const audioBlob = file.type.includes('wav') ? file : encodeWavMono16([mono], decoded.sampleRate);
    const worker = new Worker(new URL('./workers/pitchWorker.ts', import.meta.url), { type: 'module' });
    try {
      return await new Promise<OfflineAnalysisResult>((resolve, reject) => {
        this.cancelOffline = () => reject(new Error('分析已取消'));
        worker.onerror = ev => reject(new Error(ev.message || '离线线程启动失败'));
        worker.onmessageerror = () => reject(new Error('无法读取离线分析结果'));
        worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
          switch (data.type) {
            case 'ready':
              if (data.error && this.engineName === 'swiftf0') {
                reject(new Error(data.error));
                return;
              }
              if (data.error) this.callbacks.onOfflineWarning?.('本次离线分析使用 YIN。' + data.error);
              worker.postMessage({
                type: 'analyze_offline', requestId, gateDb, enhanceWeak, samples: mono,
                sampleRate: decoded.sampleRate, profile, a4Hz, confidenceThreshold,
              } satisfies WorkerRequest, [mono.buffer]);
              break;
            case 'offline_progress':
              onProgress?.(data.progress);
              break;
            case 'offline_result':
              resolve({ frames: data.frames, recoveredFrames: data.recoveredFrames, engine: data.engine, durationSec: data.durationSec,
                gateDb, sampleRate: decoded.sampleRate, audioBlob });
              break;
            case 'error':
              reject(new Error(data.message));
              break;
          }
        };
        worker.postMessage({ type: 'init', baseUrl: new URL('./', window.location.href).href,
          profile, a4Hz, confidenceThreshold } satisfies WorkerRequest);
      });
    } finally {
      this.cancelOffline = undefined;
      worker.terminate();
    }
  }

  public dispose(): void {
    this.lifetime++;
    this.cancelOffline?.();
    this.stopMic();
    this.worker?.terminate();
    this.worker = null;
    this.engineName = null;
    this.initialized = false;
  }
}

export const vocalAudioEngine = new VocalAudioEngine();
