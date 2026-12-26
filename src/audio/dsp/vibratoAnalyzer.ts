import type { VibratoMetrics } from '../types';

/**
 * 实时颤音与音高稳定度分析器：
 * 维护最近 ~1.2 秒连续有声 midiFloat 序列，去线性趋势后做自相关检测 3.8–8.5 Hz 颤音。
 */
export class VibratoAnalyzer {
  private buffer: Array<{ t: number; midi: number }> = [];
  private readonly maxWindowSec = 1.25;

  public reset(): void {
    this.buffer = [];
  }

  public push(timeSec: number, midiFloat: number, voiced: boolean): VibratoMetrics {
    if (!voiced || midiFloat <= 0) {
      // 保留最后少量帧防短暂辅音打断，超过 0.25s 无声再清空
      const last = this.buffer[this.buffer.length - 1];
      if (!last || timeSec - last.t > 0.25) {
        this.buffer = [];
      }
      return {
        active: false,
        rateHz: 0,
        extentCents: 0,
        regularity: 0,
        pitchStabilityCents: 0,
      };
    }

    this.buffer.push({ t: timeSec, midi: midiFloat });
    while (this.buffer.length > 0 && timeSec - this.buffer[0].t > this.maxWindowSec) {
      this.buffer.shift();
    }

    const n = this.buffer.length;
    if (n < 12) {
      return { active: false, rateHz: 0, extentCents: 0, regularity: 0, pitchStabilityCents: 0 };
    }

    const duration = this.buffer[n - 1].t - this.buffer[0].t;
    // 去线性趋势，防止滑音或缓升被误判成音准不稳或颤音
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      sx += i;
      sy += this.buffer[i].midi;
      sxx += i * i;
      sxy += i * this.buffer[i].midi;
    }
    const denom = n * sxx - sx * sx;
    const slope = Math.abs(denom) > 1e-9 ? (n * sxy - sx * sy) / denom : 0;
    const intercept = (sy - slope * sx) / n;

    const detrendedCents = new Float64Array(n);
    let varSum = 0;
    let maxAbs = 0;
    for (let i = 0; i < n; i++) {
      const c = (this.buffer[i].midi - (slope * i + intercept)) * 100;
      detrendedCents[i] = c;
      varSum += c * c;
      const a = Math.abs(c);
      if (a > maxAbs) maxAbs = a;
    }
    const pitchStabilityCents = Math.sqrt(varSum / n);

    if (duration < 0.45 || n < 24 || pitchStabilityCents < 12 || pitchStabilityCents > 220) {
      return {
        active: false,
        rateHz: 0,
        extentCents: 0,
        regularity: 0,
        pitchStabilityCents: Math.round(pitchStabilityCents * 10) / 10,
      };
    }

    const avgDt = duration / (n - 1);
    const fs = 1 / avgDt;
    const minLag = Math.max(2, Math.floor(fs / 8.5));
    const maxLag = Math.min(Math.floor(n * 0.65), Math.ceil(fs / 3.8));
    if (maxLag <= minLag) {
      return {
        active: false,
        rateHz: 0,
        extentCents: 0,
        regularity: 0,
        pitchStabilityCents: Math.round(pitchStabilityCents * 10) / 10,
      };
    }

    let bestLag = -1;
    let bestCorr = -1;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let d1 = 0;
      let d2 = 0;
      const limit = n - lag;
      for (let i = 0; i < limit; i++) {
        const a = detrendedCents[i];
        const b = detrendedCents[i + lag];
        num += a * b;
        d1 += a * a;
        d2 += b * b;
      }
      const norm = Math.sqrt(d1 * d2);
      const corr = norm > 1e-9 ? num / norm : 0;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    // 抛物线插值估计精准颤音频率
    let exactLag = bestLag;
    if (bestLag > minLag && bestLag < maxLag) {
      const calcCorr = (lag: number) => {
        let num = 0;
        let d1 = 0;
        let d2 = 0;
        const limit = n - lag;
        for (let i = 0; i < limit; i++) {
          const a = detrendedCents[i];
          const b = detrendedCents[i + lag];
          num += a * b;
          d1 += a * a;
          d2 += b * b;
        }
        const norm = Math.sqrt(d1 * d2);
        return norm > 1e-9 ? num / norm : 0;
      };
      const c0 = calcCorr(bestLag - 1);
      const c1 = bestCorr;
      const c2 = calcCorr(bestLag + 1);
      const d = 2 * (2 * c1 - c2 - c0);
      if (Math.abs(d) > 1e-9) {
        exactLag = bestLag + (c2 - c0) / d;
      }
    }

    // 正弦颤音 RMS 与峰值幅度关系：extent ≈ sqrt(2) * RMS
    const extentCents = Math.round(pitchStabilityCents * Math.SQRT2);
    const rateHz = exactLag > 0 ? Math.round((fs / exactLag) * 10) / 10 : 0;
    const regularity = Math.max(0, Math.min(1, bestCorr));
    const active = regularity >= 0.48 && extentCents >= 18 && extentCents <= 220 && rateHz >= 3.8 && rateHz <= 8.5;

    return {
      active,
      rateHz: active ? rateHz : 0,
      extentCents: active ? extentCents : 0,
      regularity: Math.round(regularity * 100) / 100,
      pitchStabilityCents: Math.round(pitchStabilityCents * 10) / 10,
    };
  }
}
