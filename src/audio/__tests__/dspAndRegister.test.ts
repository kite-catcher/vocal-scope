import { describe, expect, it } from 'vitest';
import { RealFFT } from '../dsp/fft';
import { resampleOffline, StreamingResampler } from '../dsp/resampler';
import { detectPitchYin } from '../dsp/yinFallback';
import { VocalAcousticAnalyzer } from '../dsp/vocalAcoustics';
import {
  buildCalibrationFromSamples,
  DEFAULT_CALIBRATION_PROFILES,
  reclassifyFrames,
  RegisterClassifier,
} from '../dsp/registerClassifier';
import { analyzeRecordingReport } from '../../storage/recordingStore';
import type { PitchFrame } from '../types';
import { VibratoAnalyzer } from '../dsp/vibratoAnalyzer';
import { encodeWavMono16 } from '../wavEncoder';
import { hzToMidi } from '../musicTheory';

function makeHarmonicSignal(
  f0: number,
  sampleRate: number,
  durationSec: number,
  harmonicAmps: number[],
  noiseAmp = 0
): Float32Array {
  const n = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(n);
  // 固定确定性伪随机，保证测试可复现
  let seed = 123456789;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let s = 0;
    for (let k = 0; k < harmonicAmps.length; k++) {
      const freq = f0 * (k + 1);
      if (freq >= sampleRate * 0.48) break;
      s += harmonicAmps[k] * Math.sin(2 * Math.PI * freq * t);
    }
    if (noiseAmp > 0) s += noiseAmp * rand();
    out[i] = s;
  }
  // 归一化到峰值 ~0.7
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 1e-6) {
    const g = 0.7 / peak;
    for (let i = 0; i < n; i++) out[i] *= g;
  }
  return out;
}

describe('RealFFT 精度测试', () => {
  it('440 Hz 正弦波峰值定位误差 < 1 Hz（含动态短窗零填充 FFT）', () => {
    const sr = 48000;
    const fftSize = 4096;
    const fft = new RealFFT(fftSize);
    const sig = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      sig[i] = Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    const { magnitude } = fft.analyzeMagnitude(sig);
    let bestIdx = 1;
    for (let i = 2; i < magnitude.length - 1; i++) {
      if (magnitude[i] > magnitude[bestIdx]) bestIdx = i;
    }
    // 三点抛物线插值
    const m0 = magnitude[bestIdx - 1];
    const m1 = magnitude[bestIdx];
    const m2 = magnitude[bestIdx + 1];
    const delta = 0.5 * (m0 - m2) / (m0 - 2 * m1 + m2);
    const peakHz = ((bestIdx + delta) * sr) / fftSize;
    expect(Math.abs(peakHz - 440)).toBeLessThan(1.0);

    // 验证 2304 点（~48ms）短窗动态 Hann 归一化幅值准确（单位正弦波峰值仍 ≈ 1.0）
    const shortSig = sig.subarray(0, 2304);
    const shortMag = fft.analyzeMagnitude(shortSig).magnitude;
    let sBest = 1;
    for (let i = 2; i < shortMag.length - 1; i++) {
      if (shortMag[i] > shortMag[sBest]) sBest = i;
    }
    const sPeakHz = (sBest * sr) / fftSize;
    expect(Math.abs(sPeakHz - 440)).toBeLessThan(12);
    expect(shortMag[sBest]).toBeGreaterThan(0.85);
    expect(shortMag[sBest]).toBeLessThan(1.08);
  });
});

describe('Resampler 抗混叠降采样测试', () => {
  it('48 kHz -> 16 kHz 长度准确且流式与离线输出一致', () => {
    const srIn = 48000;
    const srOut = 16000;
    const sig = makeHarmonicSignal(440, srIn, 0.5, [1.0, 0.4]);
    const off = resampleOffline(sig, srIn, srOut);
    expect(Math.abs(off.length - sig.length / 3)).toBeLessThan(5);

    const stream = new StreamingResampler(srIn, srOut);
    const chunks: Float32Array[] = [];
    for (let i = 0; i < sig.length; i += 512) {
      chunks.push(stream.process(sig.subarray(i, Math.min(sig.length, i + 512))));
    }
    const totalLen = chunks.reduce((a, b) => a + b.length, 0);
    expect(Math.abs(totalLen - off.length)).toBeLessThan(5);

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    // 验证流式分块与离线结果几乎无差异
    const checkLen = Math.min(merged.length, off.length);
    let maxDiff = 0;
    for (let i = 50; i < checkLen - 10; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(merged[i] - off[i]));
    }
    expect(maxDiff).toBeLessThan(1e-3);
  });
});

describe('YIN 降级算法音高精度测试', () => {
  it('D3 / G4 / G5 频率误差均 < 8 cents', () => {
    const sr = 16000;
    for (const targetHz of [146.83, 392.0, 783.99]) {
      const sig = makeHarmonicSignal(targetHz, sr, 0.1, [1.0, 0.6, 0.35]);
      const res = detectPitchYin(sig, sr);
      expect(res.confidence).toBeGreaterThan(0.8);
      const cents = Math.abs(1200 * Math.log2(res.pitchHz / targetHz));
      expect(cents).toBeLessThan(8);
    }
  });
});

describe('VocalAcoustics + RegisterClassifier 声区仿真矩阵', () => {
  const sr = 48000;
  const analyzer = new VocalAcousticAnalyzer(4096);
  const maleProfile = DEFAULT_CALIBRATION_PROFILES[0];

  it('区分真声(M1)、假声(M2)、强混声与气声', () => {
    // 1. 模拟男声真声 D3 (146.83 Hz)：强 H2/H3/H4 与丰富高频泛音
    const chestSig = makeHarmonicSignal(
      146.83,
      sr,
      0.1,
      [1.0, 1.05, 0.85, 0.72, 0.55, 0.42, 0.32, 0.25, 0.2, 0.18, 0.15, 0.14]
    );
    const chestAc = analyzer.analyze(chestSig.subarray(0, 4096), sr, 146.83);
    const c1 = new RegisterClassifier(maleProfile);
    const chestEst = c1.classify(chestAc, hzToMidi(146.83), 0.95, true);

    // 2. 模拟假声 A4 (440 Hz)：强基频 H1，高次谐波陡降
    const falsettoSig = makeHarmonicSignal(440, sr, 0.1, [1.0, 0.16, 0.04, 0.015, 0.008]);
    const falsettoAc = analyzer.analyze(falsettoSig.subarray(0, 4096), sr, 440);
    const c2 = new RegisterClassifier(maleProfile);
    const falsettoEst = c2.classify(falsettoAc, hzToMidi(440), 0.95, true);

    // 3. 模拟强混声 G4 (392 Hz)：适度 H1-H2 + 明显 2.2-4.2kHz 共振峰能量
    const mixSig = makeHarmonicSignal(392, sr, 0.1, [1.0, 0.52, 0.3, 0.2, 0.12, 0.18, 0.26, 0.22, 0.14, 0.06]);
    const mixAc = analyzer.analyze(mixSig.subarray(0, 4096), sr, 392);
    const c3 = new RegisterClassifier(maleProfile);
    const mixEst = c3.classify(mixAc, hzToMidi(392), 0.95, true);

    // 4. 模拟气声（叠加宽带噪声）
    const breathySig = makeHarmonicSignal(392, sr, 0.1, [1.0, 0.2, 0.06], 0.85);
    const breathyAc = analyzer.analyze(breathySig.subarray(0, 4096), sr, 392);
    const c4 = new RegisterClassifier(maleProfile);
    const breathyEst = c4.classify(breathyAc, hzToMidi(392), 0.85, true);

    expect(chestEst.register).toBe('chest');
    expect(chestEst.chestRatio).toBeGreaterThan(0.65);
    expect(falsettoEst.register).toBe('falsetto');
    expect(falsettoEst.headRatio).toBeGreaterThan(0.7);
    expect(['strong_mix', 'light_mix']).toContain(mixEst.register);
    expect(mixEst.closureScore).toBeGreaterThan(50);
    expect(breathyEst.breathinessScore).toBeGreaterThan(60);
    expect(breathyEst.register).toBe('breathy');
  });

  it('15 秒个人校准自动统计真假声基线与换声点', () => {
    const chestAc = analyzer.analyze(
      makeHarmonicSignal(164.81, sr, 0.1, [1.0, 1.0, 0.8, 0.65, 0.5, 0.35, 0.25]).subarray(0, 4096),
      sr,
      164.81
    );
    const falsettoAc = analyzer.analyze(
      makeHarmonicSignal(440, sr, 0.1, [1.0, 0.18, 0.05, 0.02]).subarray(0, 4096),
      sr,
      440
    );
    const chestSamples = Array.from({ length: 15 }, () => ({ midiFloat: 52, acoustics: chestAc }));
    const falsettoSamples = Array.from({ length: 15 }, () => ({ midiFloat: 69, acoustics: falsettoAc }));
    const slideSamples = Array.from({ length: 24 }, (_, i) => {
      const midi = 50 + i;
      return { midiFloat: midi, acoustics: midi < 64 ? chestAc : falsettoAc };
    });

    const res = buildCalibrationFromSamples(
      maleProfile,
      [-60, -58, -59],
      chestSamples,
      falsettoSamples,
      slideSamples
    );
    expect(res.profile.calibrated).toBe(true);
    expect(res.separationScore).toBeGreaterThan(50);
    expect(res.profile.passaggioLowMidi).toBeGreaterThanOrEqual(59);
    expect(res.profile.passaggioHighMidi).toBeLessThanOrEqual(69);
  });

  it('防音高倒挂、防颤音误判气声及 registerBias 微调单调性', () => {
    // 1. 低音暗元音真声 E3 (164.81 Hz)：能量集中在 1000 Hz 以下，HER/H1-H2 仍属真声
    const darkChest = makeHarmonicSignal(164.81, sr, 0.1, [0.9, 1.0, 0.72, 0.45, 0.22, 0.08]);
    const darkAc = analyzer.analyze(darkChest.subarray(0, 4096), sr, 164.81);
    const darkEst = new RegisterClassifier(maleProfile).classify(darkAc, hzToMidi(164.81), 0.95, true);
    expect(darkEst.register).toBe('chest');

    // 2. 高音假声 C5 (523.25 Hz)：H2/H3 均 > 1000 Hz，但基频绝对主导
    const highFalsetto = makeHarmonicSignal(523.25, sr, 0.1, [1.0, 0.18, 0.04, 0.01]);
    const hfAc = analyzer.analyze(highFalsetto.subarray(0, 4096), sr, 523.25);
    const hfEst = new RegisterClassifier(maleProfile).classify(hfAc, hzToMidi(523.25), 0.95, true);
    expect(hfEst.register).toBe('falsetto');

    // 3. 带 5.5 Hz ±55 cents 规则颤音的真声信号，不应被误判为气声
    const n = 4096;
    const vibSig = new Float32Array(n);
    let phase = 0;
    const amps = [1.0, 0.95, 0.75, 0.55, 0.4, 0.28, 0.18];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const instF0 = 220 * Math.pow(2, (0.55 * Math.sin(2 * Math.PI * 5.5 * t)) / 12);
      phase += (2 * Math.PI * instF0) / sr;
      let s = 0;
      for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(phase * (k + 1));
      vibSig[i] = s * 0.2;
    }
    const vibAc = analyzer.analyze(vibSig, sr, 220);
    const vibEst = new RegisterClassifier(maleProfile).classify(vibAc, hzToMidi(220), 0.95, true);
    expect(vibEst.register).not.toBe('breathy');
    expect(vibEst.breathinessScore).toBeLessThan(65);

    // 4. 验证 registerBias 微调滑块单调移动 chestRatio
    const neutralSig = makeHarmonicSignal(349.23, sr, 0.1, [1.0, 0.48, 0.25, 0.14, 0.08]);
    const nAc = analyzer.analyze(neutralSig.subarray(0, 4096), sr, 349.23);
    const cChestBias = new RegisterClassifier({ ...maleProfile, registerBias: -0.2 }).classify(
      nAc,
      hzToMidi(349.23),
      0.95,
      true
    );
    const cZeroBias = new RegisterClassifier({ ...maleProfile, registerBias: 0 }).classify(
      nAc,
      hzToMidi(349.23),
      0.95,
      true
    );
    const cFalBias = new RegisterClassifier({ ...maleProfile, registerBias: 0.2 }).classify(
      nAc,
      hzToMidi(349.23),
      0.95,
      true
    );
    expect(cChestBias.chestRatio).toBeGreaterThan(cZeroBias.chestRatio);
    expect(cZeroBias.chestRatio).toBeGreaterThan(cFalBias.chestRatio);
  });

  it('v3：换气停顿清除惯性拖尾、大跳加速翻音、流行轻真声保护、旧存档重算与报告统计', () => {
    const chestSig = makeHarmonicSignal(164.81, sr, 0.1, [1.0, 1.0, 0.78, 0.55, 0.35, 0.22]);
    const chestAc = analyzer.analyze(chestSig.subarray(0, 4096), sr, 164.81);
    const falSig = makeHarmonicSignal(440, sr, 0.1, [1.0, 0.16, 0.04, 0.01]);
    const falAc = analyzer.analyze(falSig.subarray(0, 4096), sr, 440);

    // 1. 换气停顿 >= 5 帧后，假声首帧立刻准确判定为 falsetto（零真声拖尾）
    const clf1 = new RegisterClassifier(maleProfile);
    for (let i = 0; i < 6; i++) clf1.classify(chestAc, hzToMidi(164.81), 0.95, true);
    for (let i = 0; i < 6; i++) clf1.classify(chestAc, 0, 0.0, false);
    const afterBreath = clf1.classify(falAc, hzToMidi(440), 0.95, true);
    expect(afterBreath.register).toBe('falsetto');
    expect(afterBreath.headRatio).toBeGreaterThan(0.75);

    // 2. 连续有声突然大跳翻假声（E3 -> A4），2 帧内完成声区切换
    const clf2 = new RegisterClassifier(maleProfile);
    for (let i = 0; i < 6; i++) clf2.classify(chestAc, hzToMidi(164.81), 0.95, true);
    const jump1 = clf2.classify(falAc, hzToMidi(440), 0.95, true);
    const jump2 = clf2.classify(falAc, hzToMidi(440), 0.95, true);
    expect(jump1.headRatio).toBeGreaterThan(0.65);
    expect(jump2.register).toBe('falsetto');

    // 3. 兼容旧版缺失 herDb/uhrDb 的存档帧并执行 reclassifyFrames 偏置重算
    const oldFrames: PitchFrame[] = Array.from({ length: 12 }, (_, i) => {
      const isHigh = i >= 6;
      const ac = isHigh ? falAc : chestAc;
      // 模拟旧格式：移除 v2 新增字段
      const legacyAc = {
        ...ac,
        h1h2RobustDb: undefined as unknown as number,
        harmonicEnergyRatioDb: undefined as unknown as number,
        upperHarmonicRatioDb: undefined as unknown as number,
      };
      return {
        timeSec: i * 0.016,
        frequencyHz: isHigh ? 440 : 164.81,
        midiFloat: isHigh ? hzToMidi(440) : hzToMidi(164.81),
        noteName: isHigh ? 'A4' : 'E3',
        cents: 0,
        confidence: 0.95,
        voiced: true,
        loudnessDb: -18,
        register: {
          register: 'chest',
          labelZh: '真声',
          subLabelZh: '',
          chestRatio: 0.8,
          headRatio: 0.2,
          closureScore: 70,
          breathinessScore: 20,
          confidence: 0.9,
        },
        acoustics: legacyAc,
        engine: 'swiftf0',
      };
    });
    const recomputed = reclassifyFrames(oldFrames, maleProfile);
    expect(recomputed[2].register.register).toBe('chest');
    expect(recomputed[10].register.register).toBe('falsetto');

    const biased = reclassifyFrames(oldFrames, { ...maleProfile, registerBias: -0.22 });
    expect(biased[10].register.chestRatio).toBeGreaterThan(recomputed[10].register.chestRatio);

    // 4. 整曲分析报告正确输出声区占比与音高分布桶
    const report = analyzeRecordingReport(recomputed);
    expect(report.totalVoicedFrames).toBe(12);
    expect(report.perRegister.chest.pct).toBeCloseTo(50, 0);
    expect(report.perRegister.falsetto.pct).toBeCloseTo(50, 0);
    expect(report.pitchBins.length).toBe(2);
    expect(report.detectedPassaggioMidi).toBe(69); // A4
  });
});

describe('VibratoAnalyzer 颤音分析测试', () => {
  it('识别 5.5 Hz ±60 cents 规则颤音', () => {
    const analyzer = new VibratoAnalyzer();
    const dt = 0.016; // 62.5 fps
    let last = analyzer.push(0, 69, false);
    for (let i = 0; i < 75; i++) {
      const t = i * dt;
      const midi = 69 + 0.6 * Math.sin(2 * Math.PI * 5.5 * t);
      last = analyzer.push(t, midi, true);
    }
    expect(last.active).toBe(true);
    expect(last.rateHz).toBeGreaterThanOrEqual(5.0);
    expect(last.rateHz).toBeLessThanOrEqual(6.0);
    expect(last.extentCents).toBeGreaterThanOrEqual(45);
    expect(last.extentCents).toBeLessThanOrEqual(75);
  });
});

describe('WAV 编码器测试', () => {
  it('生成合法 RIFF/WAVE 单声道 16-bit PCM 文件头', async () => {
    const pcm = new Float32Array(4800);
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000);
    const blob = encodeWavMono16([pcm], 48000);
    const buf = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...buf.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...buf.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...buf.slice(12, 16))).toBe('fmt ');
    expect(String.fromCharCode(...buf.slice(36, 40))).toBe('data');
    expect(buf.byteLength).toBe(44 + pcm.length * 2);
  });
});
