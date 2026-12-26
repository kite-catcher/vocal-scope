/**
 * 带抛物线插值与八度跳变抑制的 YIN 降级音高检测算法。
 * 当极端设备无法加载 SwiftF0 ONNX WASM 时自动启用，确保软件始终可用。
 */
export interface YinResult {
  pitchHz: number;
  confidence: number;
  loudnessDb: number;
}

export function detectPitchYin(
  frame: Float32Array,
  sampleRate: number,
  fmin = 55,
  fmax = 1400,
  threshold = 0.15
): YinResult {
  const n = frame.length;
  let peak = 0;
  let powerSum = 0;
  for (let i = 0; i < n; i++) {
    const v = frame[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    powerSum += v * v;
  }
  const rms = Math.sqrt(powerSum / Math.max(1, n));
  const loudnessDb = 20 * Math.log10(Math.max(rms, 1e-7));
  if (peak < 1e-3 || n < 64) {
    return { pitchHz: 0, confidence: 0, loudnessDb };
  }

  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / fmin));
  const minLag = Math.max(2, Math.floor(sampleRate / fmax));
  if (maxLag <= minLag + 2) {
    return { pitchHz: 0, confidence: 0, loudnessDb };
  }

  const half = maxLag + 1;
  const diff = new Float32Array(half);
  const cmnd = new Float32Array(half);
  const winLen = n - maxLag;

  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let j = 0; j < winLen; j++) {
      const d = frame[j] - frame[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  // 先寻找首个低于阈值的局部极小值（防高次谐波与八度错判）
  let bestTau = -1;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 < maxLag && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.45) {
      return { pitchHz: 0, confidence: Math.max(0, 1 - minVal), loudnessDb };
    }
  }

  // 三点抛物线插值获得亚采样点精度
  let betterTau = bestTau;
  if (bestTau > 1 && bestTau < maxLag) {
    const s0 = cmnd[bestTau - 1];
    const s1 = cmnd[bestTau];
    const s2 = cmnd[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      betterTau = bestTau + (s2 - s0) / denom;
    }
  }

  const pitchHz = sampleRate / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmnd[bestTau]));
  return { pitchHz, confidence, loudnessDb };
}
