/**
 * 零依赖基-2 Cooley-Tukey FFT，支持预缓存位反转与旋转因子。
 * 同时提供幅度谱、功率谱与实数倒谱（IFFT）计算。
 */
export class RealFFT {
  public readonly size: number;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly bitRev: Uint32Array;
  private readonly hann: Float64Array;
  private readonly hannSum: number;
  private readonly re: Float64Array;
  private readonly im: Float64Array;

  constructor(size: number) {
    if ((size & (size - 1)) !== 0 || size < 16) {
      throw new Error(`FFT size 必须为 >=16 的 2 的幂，收到: ${size}`);
    }
    this.size = size;
    const half = size >> 1;
    this.cosTable = new Float64Array(half);
    this.sinTable = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }

    const levels = Math.log2(size) | 0;
    this.bitRev = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let x = i;
      let rev = 0;
      for (let b = 0; b < levels; b++) {
        rev = (rev << 1) | (x & 1);
        x >>>= 1;
      }
      this.bitRev[i] = rev;
    }

    this.hann = new Float64Array(size);
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
      this.hann[i] = w;
      sum += w;
    }
    this.hannSum = sum;
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  /** 对复数缓冲原地执行 FFT（inverse=true 时为 IFFT 并除以 size） */
  public transformComplex(real: Float64Array, imag: Float64Array, inverse = false): void {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      const j = this.bitRev[i];
      if (j > i) {
        const tr = real[i];
        real[i] = real[j];
        real[j] = tr;
        const ti = imag[i];
        imag[i] = imag[j];
        imag[j] = ti;
      }
    }

    const sign = inverse ? -1 : 1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        let k = 0;
        for (let j = 0; j < half; j++) {
          const wr = this.cosTable[k];
          const wi = sign * this.sinTable[k];
          const idx1 = i + j;
          const idx2 = idx1 + half;
          const xr = real[idx2] * wr - imag[idx2] * wi;
          const xi = real[idx2] * wi + imag[idx2] * wr;
          real[idx2] = real[idx1] - xr;
          imag[idx2] = imag[idx1] - xi;
          real[idx1] += xr;
          imag[idx1] += xi;
          k += step;
        }
      }
    }

    if (inverse) {
      const inv = 1 / n;
      for (let i = 0; i < n; i++) {
        real[i] *= inv;
        imag[i] *= inv;
      }
    }
  }

  /**
   * 对加窗后的实数信号做 FFT，输出前 size/2 + 1 个单边幅度与功率。
   * 仅填充输入有效长度，超出部分自动零填充。
   */
  public analyzeMagnitude(
    signal: Float32Array | Float64Array,
    magOut?: Float64Array,
    powerOut?: Float64Array
  ): { magnitude: Float64Array; power: Float64Array } {
    const n = this.size;
    const bins = (n >> 1) + 1;
    const magnitude = magOut ?? new Float64Array(bins);
    const power = powerOut ?? new Float64Array(bins);

    const len = Math.min(signal.length, n);
    // 先去直流偏置
    let mean = 0;
    for (let i = 0; i < len; i++) mean += signal[i];
    mean = len > 0 ? mean / len : 0;

    let usedHannSum = this.hannSum;
    if (len === n) {
      for (let i = 0; i < n; i++) {
        this.re[i] = (signal[i] - mean) * this.hann[i];
        this.im[i] = 0;
      }
    } else if (len > 1) {
      // 对短于 FFT 尺寸的窗口按实际长度对称生成 Hann 窗，避免半边窗导致严重谱泄漏
      const denom = len - 1;
      let sum = 0;
      for (let i = 0; i < len; i++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
        this.re[i] = (signal[i] - mean) * w;
        this.im[i] = 0;
        sum += w;
      }
      for (let i = len; i < n; i++) {
        this.re[i] = 0;
        this.im[i] = 0;
      }
      usedHannSum = sum;
    } else {
      for (let i = 0; i < n; i++) {
        this.re[i] = 0;
        this.im[i] = 0;
      }
      usedHannSum = 1;
    }

    this.transformComplex(this.re, this.im, false);

    // 归一化使单位振幅正弦波峰值幅度 ≈ 1.0
    const scale = 2 / Math.max(1e-9, usedHannSum);
    for (let k = 0; k < bins; k++) {
      const rr = this.re[k];
      const ii = this.im[k];
      const p = rr * rr + ii * ii;
      const m = Math.sqrt(p) * (k === 0 || k === bins - 1 ? scale * 0.5 : scale);
      magnitude[k] = m;
      power[k] = m * m;
    }
    return { magnitude, power };
  }

  /**
   * 计算实数功率倒谱（用于倒谱峰值显著度 CPP）。
   * 传入单边对数幅度谱 logMag[0..size/2]，对称镜像后执行 IFFT。
   */
  public computeCepstrum(logMag: Float64Array, out?: Float64Array): Float64Array {
    const n = this.size;
    const half = n >> 1;
    for (let k = 0; k <= half; k++) {
      this.re[k] = logMag[k];
      this.im[k] = 0;
    }
    for (let k = 1; k < half; k++) {
      this.re[n - k] = logMag[k];
      this.im[n - k] = 0;
    }
    this.transformComplex(this.re, this.im, true);
    const cep = out ?? new Float64Array(half + 1);
    for (let i = 0; i <= half; i++) {
      cep[i] = Math.abs(this.re[i]);
    }
    return cep;
  }
}
