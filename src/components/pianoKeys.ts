import { isBlackKey } from '../audio/musicTheory';

export const PIANO_WIDTH = 59;
export const BLACK_KEY_WIDTH = 34;

// 坐标以半音为单位。白键在相邻白键的中点相接，黑键覆盖其左端。
// 较矮的行允许黑键略宽于一个半音，以便容纳升号，仍露出两侧白键。
export function keyBounds(midi: number, rowHeight: number) {
  if (isBlackKey(midi)) {
    const halfHeight = Math.min(.72, Math.max(.5, 7 / rowHeight));
    return { lower: midi - halfHeight, upper: midi + halfHeight };
  }
  return {
    lower: midi - (isBlackKey(midi - 1) ? 1 : .5),
    upper: midi + (isBlackKey(midi + 1) ? 1 : .5),
  };
}

export function keyAtPosition(x: number, midi: number, rowHeight: number) {
  const nearest = Math.round(midi);
  if (x < BLACK_KEY_WIDTH) {
    for (let m = nearest - 1; m <= nearest + 1; m++) {
      if (!isBlackKey(m)) continue;
      const { lower, upper } = keyBounds(m, rowHeight);
      if (midi >= lower && midi < upper) return m;
    }
  }
  return isBlackKey(nearest) ? nearest + (midi < nearest ? -1 : 1) : nearest;
}

// 取 1、2、5 的十进制倍数，保证长录音总览时刻度不会重叠。
export function timeGridStep(span: number, width: number) {
  const minStep = Math.max(.5, 44 * span / Math.max(width, 1));
  const scale = 10 ** Math.floor(Math.log10(minStep));
  if (minStep <= scale) return scale;
  if (minStep <= 2 * scale) return 2 * scale;
  if (minStep <= 5 * scale) return 5 * scale;
  return 10 * scale;
}

// 小屏以档案中心为准，在保持琴键可读可点（每半音约 11 px）的前提下尽量一次展示 2–3 个八度，减少上下拖动。
export function fitLiveKeyboard(low: number, high: number, height: number) {
  const perSemitone = height < 450 ? 11.2 : 11;
  const maxByHeight = Math.max(18, Math.floor(height / perSemitone));
  const span = Math.max(12, Math.min(54, maxByHeight, Math.round(high - low) + 8));
  const centered = Math.round((low + high - span + 1) / 2) - .5;
  const min = Math.max(28, Math.min(96 - span, centered));
  return { min, max: min + span };
}

// 只有持续发声到达边缘时才小幅平移，避免画面跟着每个音分的变化抖动。
export function followKeyboard(min: number, max: number, midi: number) {
  const span = max - min;
  if (midi > max - .65) return Math.min(96 - span, min + Math.ceil(midi - max + 3));
  if (midi < min + .65) return Math.max(28, min - Math.ceil(min - midi + 3));
  return min;
}
