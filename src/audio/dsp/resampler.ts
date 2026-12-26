/**
 * 流式与离线抗混叠降采样器：
 * 级联两段 2 阶 Butterworth 低通滤波器（合计 4 阶，截止 7200 Hz），
 * 再做线性插值重采样至目标采样率（SwiftF0 需要 16000 Hz）。
 */
interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

class BiquadFilter {
  private z1 = 0;
  private z2 = 0;
  constructor(private readonly c: BiquadCoeffs) {}

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  public process(x: number): number {
    const y = this.c.b0 * x + this.z1;
    this.z1 = this.c.b1 * x - this.c.a1 * y + this.z2;
    this.z2 = this.c.b2 * x - this.c.a2 * y;
    return y;
  }
}

function makeLowpass(sampleRate: number, cutoffHz: number, q: number): BiquadCoeffs {
  const safeCutoff = Math.min(cutoffHz, sampleRate * 0.45);
  const w0 = (2 * Math.PI * safeCutoff) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cosw0) / 2) / a0,
    b1: (1 - cosw0) / a0,
    b2: ((1 - cosw0) / 2) / a0,
    a1: (-2 * cosw0) / a0,
    a2: (1 - alpha) / a0,
  };
}

export class StreamingResampler {
  private readonly ratio: number;
  private readonly f1: BiquadFilter | null;
  private readonly f2: BiquadFilter | null;
  private fracPos = 0;
  private prevSample = 0;
  private hasPrev = false;

  constructor(
    public readonly inputRate: number,
    public readonly outputRate = 16000
  ) {
    this.ratio = inputRate / outputRate;
    if (inputRate > outputRate * 1.01) {
      // 4 阶 Butterworth 品质因数：0.5411961 与 1.3065630
      const cutoff = Math.min(7200, outputRate * 0.45);
      this.f1 = new BiquadFilter(makeLowpass(inputRate, cutoff, 0.5411961));
      this.f2 = new BiquadFilter(makeLowpass(inputRate, cutoff, 1.306563));
    } else {
      this.f1 = null;
      this.f2 = null;
    }
  }

  public reset(): void {
    this.f1?.reset();
    this.f2?.reset();
    this.fracPos = 0;
    this.prevSample = 0;
    this.hasPrev = false;
  }

  public process(input: Float32Array): Float32Array {
    if (input.length === 0) return new Float32Array(0);
    if (Math.abs(this.inputRate - this.outputRate) < 1) {
      return new Float32Array(input);
    }

    const filtered = new Float32Array(input.length);
    if (this.f1 && this.f2) {
      for (let i = 0; i < input.length; i++) {
        filtered[i] = this.f2.process(this.f1.process(input[i]));
      }
    } else {
      filtered.set(input);
    }

    // 拼接上一个块的末样本，确保跨块线性插值与整段离线降采样完全一致
    const len = filtered.length;
    if (!this.hasPrev) {
      this.prevSample = filtered[0];
      this.hasPrev = true;
    }

    const extended = new Float32Array(len + 1);
    extended[0] = this.prevSample;
    extended.set(filtered, 1);

    const out: number[] = [];
    // pos 相对于 current chunk 索引（0 对应 extended[1]），允许 [-1, len - 1) 区间无缝跨块
    let pos = this.fracPos;
    while (pos < len - 1) {
      const extPos = pos + 1;
      const idx = Math.floor(extPos);
      const frac = extPos - idx;
      const safeIdx = Math.max(0, Math.min(extended.length - 2, idx));
      out.push(extended[safeIdx] + (extended[safeIdx + 1] - extended[safeIdx]) * frac);
      pos += this.ratio;
    }

    this.fracPos = pos - len;
    this.prevSample = filtered[len - 1];

    return Float32Array.from(out);
  }
}

export function resampleOffline(
  input: Float32Array,
  inputRate: number,
  outputRate = 16000
): Float32Array {
  if (Math.abs(inputRate - outputRate) < 1) return input;
  const r = new StreamingResampler(inputRate, outputRate);
  return r.process(input);
}
