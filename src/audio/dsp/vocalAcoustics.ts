import type { AcousticFeatures } from '../types';
import { RealFFT } from './fft';

const DEFAULT_FFT_SIZE = 4096;
// 低音按 10 个周期选窗，最长 80 ms，不增加实时模型前瞻。
export const analysisSeconds = (hz: number) => hz>0 ? clamp(10/hz, .048, .080) : .048;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 统一分析采样率的声学特征提取器：
 * 依赖高精度 F0（由 SwiftF0 或 YIN 提供）计算 H1-H2、频谱倾斜、
 * Alpha Ratio、2.2-4.2kHz 共鸣比、谐噪比 HNR、倒谱峰显著度 CPP 与谐波谱。
 */
export class VocalAcousticAnalyzer {
  private readonly aligned = new Float64Array(3840);
  private readonly fft: RealFFT;
  private readonly magnitude: Float64Array;
  private readonly power: Float64Array;
  private readonly logMag: Float64Array;
  private readonly cepstrum: Float64Array;

  constructor(fftSize = DEFAULT_FFT_SIZE) {
    this.fft = new RealFFT(fftSize);
    const bins = (fftSize >> 1) + 1;
    this.magnitude = new Float64Array(bins);
    this.power = new Float64Array(bins);
    this.logMag = new Float64Array(bins);
    this.cepstrum = new Float64Array(bins);
  }

  // 预计算分数延时滤波器。线性插值的镜像分量会在对数频谱中放大，污染 CPP。
  private kernelRate = 0;
  private kernels: Float64Array[] = [];
  private prepareKernels(rate: number) {
    if (rate === this.kernelRate) return;
    this.kernelRate = rate;
    const cutoff = Math.min(1, 48000/rate);
    this.kernels = Array.from({length: 257}, (_, p) => {
      const taps = Float64Array.from({length: 24}, (_, k) => {
        const x = k-11-p/256;
        const t = Math.PI*x*cutoff;
        return (t ? Math.sin(t)/t : 1) * (.42+.5*Math.cos(Math.PI*x/12)+.08*Math.cos(Math.PI*x/6));
      });
      const sum = taps.reduce((a,b)=>a+b,0);
      return taps.map(t => t/sum);
    });
  }

  public analyze(
    signal: Float32Array | Float64Array,
    sampleRate: number,
    f0Hz: number
  ): AcousticFeatures {
    // 1. 计算 RMS dBFS
    let clipped = false;
    let flatLength = 0;
    let sumSq = 0;
    const len = signal.length;
    for (let i = 0; i < len; i++) {
      const s = signal[i];
      if (Math.abs(s) >= .999) {
        flatLength = i && Math.abs(s - signal[i-1]) < .0001 ? flatLength+1 : 1;
        if (flatLength >= 3) clipped = true;
      } else flatLength = 0;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, len));
    const rmsDb = 20 * Math.log10(Math.max(rms, 1e-7));

    if (!Number.isFinite(f0Hz) || f0Hz < 45 || f0Hz > 2100 || len < 64) {
      return {
        clipped, rmsDb,
        h1h2Db: 0,
        h1h2RobustDb: 0,
        harmonicEnergyRatioDb: -12,
        upperHarmonicRatioDb: -24,
        spectralTiltDbPerOct: -12,
        alphaRatioDb: -20,
        highBandRatioDb: -28,
        hnrDb: 0,
        cppDb: 0,
        spectralCentroidHz: 0,
        harmonicsDb: new Array(10).fill(-80),
      };
    }

    // 保留原始电平与平顶检测。声学分析统一到 48 kHz，固定 FFT 频格和倒谱尺度。
    const rate = 48000;
    const size = Math.min(this.fft.size, Math.round(analysisSeconds(f0Hz)*rate), Math.round(len * rate / sampleRate));
    if (sampleRate === rate) {
      const start = (len - size) >> 1;
      this.fft.analyzeMagnitude(signal.subarray(start, start+size), this.magnitude, this.power);
    } else {
      this.prepareKernels(sampleRate);
      const step = sampleRate / rate;
      const start = Math.max(0, (len - size * step) / 2);
      for (let i=0; i<size; i++) {
        const pos = Math.min(start+i*step, len-1);
        const left = Math.floor(pos);
        const taps = this.kernels[Math.round((pos-left)*256)];
        let value = 0;
        for (let k=0;k<taps.length;k++) value += taps[k]*signal[clamp(left+k-11,0,len-1)];
        this.aligned[i] = value;
      }
      this.fft.analyzeMagnitude(this.aligned.subarray(0,size), this.magnitude, this.power);
    }
    sampleRate = rate;
    const bins = this.magnitude.length;
    const binHz = sampleRate / this.fft.size;
    const nyquist = sampleRate * 0.5;

    // 3. 精确追踪前 10 阶谐波峰值（抛物线插值）
    const harmonicsDb: number[] = [];
    const harmonicsPower: number[] = [];
    const validHarmonics: Array<{ k: number; db: number }> = [];
    for (let k = 1; k <= 10; k++) {
      const targetHz = k * f0Hz;
      if (targetHz >= nyquist - binHz * 2) {
        harmonicsDb.push(-85);
        harmonicsPower.push(1e-12);
        continue;
      }
      const searchHz = Math.max(binHz * 2.4, Math.min(targetHz * 0.05, f0Hz * 0.35));
      const lo = Math.max(1, Math.floor((targetHz - searchHz) / binHz));
      const hi = Math.min(bins - 2, Math.ceil((targetHz + searchHz) / binHz));

      let peakIdx = lo;
      let peakVal = -1;
      for (let i = lo; i <= hi; i++) {
        if (this.magnitude[i] > peakVal) {
          peakVal = this.magnitude[i];
          peakIdx = i;
        }
      }

      // 抛物线插值微调 dB 峰值
      const m0 = Math.log(Math.max(this.magnitude[peakIdx - 1], 1e-9));
      const m1 = Math.log(Math.max(this.magnitude[peakIdx], 1e-9));
      const m2 = Math.log(Math.max(this.magnitude[peakIdx + 1], 1e-9));
      const denom = m0 - 2 * m1 + m2;
      let peakMag = peakVal;
      if (Math.abs(denom) > 1e-9) {
        const delta = clamp(0.5 * (m0 - m2) / denom, -0.5, 0.5);
        const logInterp = m1 - 0.25 * (m0 - m2) * delta;
        peakMag = Math.exp(logInterp);
      }

      const db = 20 * Math.log10(Math.max(peakMag, 1e-7));
      harmonicsDb.push(db);
      harmonicsPower.push(peakMag * peakMag);
      if (k <= 8 && db > rmsDb - 45) {
        validHarmonics.push({ k, db });
      }
    }

    // 4. H1 - H2 与抗元音平滑 h1h2RobustDb
    const h1Db = harmonicsDb[0] ?? -80;
    const h2Db = harmonicsDb[1] ?? -80;
    const h3Db = harmonicsDb[2] ?? -80;
    const hasH2 = 2 * f0Hz < nyquist - binHz * 2;
    const hasH3 = 3 * f0Hz < nyquist - binHz * 2;
    const h1h2Db = hasH2 ? clamp(h1Db - h2Db, -18, 30) : 10;
    const h1h2RobustDb =
      hasH2 && hasH3
        ? clamp(0.55 * (h1Db - h2Db) + 0.45 * (h1Db - 0.5 * (h2Db + h3Db)), -18, 30)
        : h1h2Db;

    // 4b. 音高无关核心声门源指标：HER（高次总谐波比 H2..H10 / H1）与 UHR（高阶厚度比 H4..H10 / H1..H3）
    const p1 = Math.max(harmonicsPower[0] ?? 1e-12, 1e-12);
    let sum2To10 = 0;
    let sum1To3 = p1 + (harmonicsPower[1] ?? 0) + (harmonicsPower[2] ?? 0);
    let sum4To10 = 0;
    for (let k = 1; k < 10; k++) {
      const pk = harmonicsPower[k] ?? 0;
      sum2To10 += pk;
      if (k >= 3) sum4To10 += pk;
    }
    const harmonicEnergyRatioDb = clamp(10 * Math.log10((sum2To10 + 1e-12) / p1), -26, 20);
    const upperHarmonicRatioDb = clamp(
      10 * Math.log10((sum4To10 + 1e-12) / (Math.max(sum1To3, 1e-12))),
      -38,
      12
    );

    // 5. 频谱倾斜（对前 8 阶谐波做 log2(k) -> dB 线性回归）
    let spectralTiltDbPerOct = -10;
    if (validHarmonics.length >= 2) {
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      for (const h of validHarmonics) {
        const x = Math.log2(h.k);
        sx += x;
        sy += h.db;
        sxx += x * x;
        sxy += x * h.db;
      }
      const n = validHarmonics.length;
      const denom = n * sxx - sx * sx;
      if (Math.abs(denom) > 1e-9) {
        spectralTiltDbPerOct = clamp((n * sxy - sx * sy) / denom, -32, 6);
      }
    }

    // 6. Alpha Ratio: 1000-5000 Hz 能量 / 50-1000 Hz 能量
    //    High Band Ratio: 2200-4200 Hz 能量 / 100-2200 Hz 能量（歌手共振峰/强混闭合亮度）
    let lowE = 0;
    let midHighE = 0;
    let base2200E = 0;
    let singerBandE = 0;
    let centroidNum = 0;
    let centroidDen = 0;
    for (let i = 1; i < bins; i++) {
      const freq = i * binHz;
      if (freq > 6000) break;
      const p = this.power[i];
      if (freq >= 50 && freq < 1000) lowE += p;
      else if (freq >= 1000 && freq <= 5000) midHighE += p;

      if (freq >= 100 && freq < 2200) base2200E += p;
      else if (freq >= 2200 && freq <= 4200) singerBandE += p;

      if (freq >= 60 && freq <= 5500) {
        const m = this.magnitude[i];
        centroidNum += freq * m;
        centroidDen += m;
      }
    }
    const alphaRatioDb = clamp(
      10 * Math.log10((midHighE + 1e-13) / (lowE + 1e-13)),
      -42,
      12
    );
    const highBandRatioDb = clamp(
      10 * Math.log10((singerBandE + 1e-13) / (base2200E + 1e-13)),
      -48,
      10
    );
    const spectralCentroidHz = centroidDen > 1e-9 ? centroidNum / centroidDen : 0;

    // 7. 频域梳状谐噪比 HNR (dB)：按频率成比例加宽谐波掩模，防止歌唱颤音（±85¢）溢入噪声带被误判成气声
    const hnrCeilingHz = Math.min(4800, Math.max(2200, f0Hz * 14), nyquist - binHz * 2);
    const maxHarmonicOrder = Math.min(28, Math.floor(hnrCeilingHz / f0Hz));
    const startBin = Math.max(1, Math.floor((f0Hz * 0.5) / binHz));
    const endBin = Math.min(bins - 1, Math.ceil(hnrCeilingHz / binHz));
    const isHarm = new Uint8Array(endBin + 1);
    for (let k = 1; k <= maxHarmonicOrder; k++) {
      const centerHz = k * f0Hz;
      const halfHz = Math.max(24, Math.min(centerHz * 0.052, f0Hz * 0.34));
      const lo = Math.max(startBin, Math.floor((centerHz - halfHz) / binHz));
      const hi = Math.min(endBin, Math.ceil((centerHz + halfHz) / binHz));
      for (let i = lo; i <= hi; i++) isHarm[i] = 1;
    }
    let harmE = 0;
    let noiseE = 0;
    let harmCount = 0;
    let noiseCount = 0;
    let hiHarmE = 0;
    let hiNoiseE = 0;
    let hiHarmCount = 0;
    let hiNoiseCount = 0;
    const midSplitBin = Math.floor(1200 / binHz);
    for (let i = startBin; i <= endBin; i++) {
      const p = this.power[i];
      if (isHarm[i]) {
        harmE += p;
        harmCount++;
        if (i >= midSplitBin) {
          hiHarmE += p;
          hiHarmCount++;
        }
      } else {
        noiseE += p;
        noiseCount++;
        if (i >= midSplitBin) {
          hiNoiseE += p;
          hiNoiseCount++;
        }
      }
    }
    const avgHarm = harmCount > 0 ? harmE / harmCount : 1e-12;
    const avgNoise = noiseCount > 0 ? noiseE / noiseCount : 1e-12;
    const fullHnrDb = 10 * Math.log10(Math.max(avgHarm - avgNoise, 1e-12) / (avgNoise + 1e-12));

    const totalBandE = harmE + noiseE + 1e-12;
    const hiBandE = hiHarmE + hiNoiseE;
    const hasSignificantHiBand = hiHarmCount > 0 && hiNoiseCount > 0 && hiBandE / totalBandE > 1e-4;
    let hnrDb = fullHnrDb;
    if (hasSignificantHiBand) {
      const hiAvgHarm = hiHarmE / hiHarmCount;
      const hiAvgNoise = hiNoiseE / hiNoiseCount;
      const hiHnrDb = 10 * Math.log10(Math.max(hiAvgHarm - hiAvgNoise, 1e-12) / (hiAvgNoise + 1e-12));
      // 仅当 1.2–4.8kHz 存在可观测声学能量时才融合高频清晰度，避免把暗元音/滚降麦误判为气声
      hnrDb = 0.42 * fullHnrDb + 0.58 * hiHnrDb;
    }
    hnrDb = clamp(hnrDb, -8, 36);

    // 8. 倒谱峰值显著度 CPP (dB)：对单边对数幅度谱做 IFFT
    for (let i = 0; i < bins; i++) {
      // 只比较各输入设备共有的人声频带。高频端渐隐，防止硬截断产生伪峰。
      const taper = clamp((8000-i*binHz)/1200, 0, 1);
      this.logMag[i] = taper * Math.max(0, 80 + 20*Math.log10(Math.max(this.magnitude[i]/Math.max(1e-9,rms), 1e-5)));
    }
    // 用高频几何均值抑制少数强谐波的影响。白噪声使 CPP 偏低，不能直接当作假声证据。
    const lower = Math.ceil(5000/binHz), upper = Math.floor(8000/binHz);
    let logPower = 0, meanPower = 0;
    for (let i=1; i<bins; i++) {
      meanPower += this.power[i];
      if (i>=lower && i<=upper) logPower += Math.log(Math.max(1e-18,this.power[i]));
    }
    const noiseRatioDb = 10/Math.LN10*(logPower/(upper-lower+1) -
      Math.log(Math.max(1e-18,meanPower/(bins-1))));
    this.fft.computeCepstrum(this.logMag, this.cepstrum);
    const qMin = Math.max(4, Math.floor(sampleRate / 1200));
    const qMax = Math.min(this.cepstrum.length - 1, Math.ceil(sampleRate / 60));
    let qPeakVal = -Infinity;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    let qCount = 0;
    let qPeakIdx = qMin;
    for (let q = qMin; q <= qMax; q++) {
      const v = this.cepstrum[q];
      if (v > qPeakVal) {
        qPeakVal = v;
        qPeakIdx = q;
      }
      sx += q;
      sy += v;
      sxx += q * q;
      sxy += q * v;
      qCount++;
    }
    let cppDb = 0;
    if (qCount > 4) {
      const denom = qCount * sxx - sx * sx;
      const slope = Math.abs(denom) > 1e-9 ? (qCount * sxy - sx * sy) / denom : 0;
      const intercept = (sy - slope * sx) / qCount;
      const baseline = slope * qPeakIdx + intercept;
      cppDb = clamp(qPeakVal - baseline, 0, 28);
    }

    return {
      clipped,
      rmsDb,
      h1h2Db,
      h1h2RobustDb,
      harmonicEnergyRatioDb,
      upperHarmonicRatioDb,
      spectralTiltDbPerOct,
      alphaRatioDb,
      highBandRatioDb,
      hnrDb,
      cppDb, cppBandHz: 8000, noiseRatioDb,
      spectralCentroidHz,
      harmonicsDb,
    };
  }
}
