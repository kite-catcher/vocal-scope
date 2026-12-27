import { hzToMidi } from './musicTheory';
import type { PitchFrame } from './types';

export interface MelodyPoint {
  timeSec: number;
  midi: number;
  start: boolean;
}

export interface ReferenceMelody {
  title: string;
  points: readonly MelodyPoint[];
  durationSec: number;
  audio?: Blob;
  offsetSec: number;
  semitones: number;
}

export function makeMelody(
  frames: readonly Pick<PitchFrame, 'voiced' | 'timeSec' | 'frequencyHz'>[], tuning: number
): MelodyPoint[] {
  const points: MelodyPoint[] = [];
  let lastTime = -Infinity;
  let gap = true;
  for (const frame of frames) {
    const { timeSec, frequencyHz } = frame;
    if (!Number.isFinite(timeSec) || timeSec < 0 || timeSec <= lastTime) {
      throw Error('参考时间轴异常，请先重解析该录音。');
    }
    lastTime = timeSec;
    if (!frame.voiced || !Number.isFinite(frequencyHz) || frequencyHz <= 0) {
      gap = true;
      continue;
    }
    // 不同存档可能采用不同基准频率，一律使用本次实唱的 A4。
    const midi = hzToMidi(frequencyHz, tuning);
    const prev = points.at(-1);
    const start = gap || !prev || timeSec - prev.timeSec > .024 || Math.abs(midi - prev.midi) >= 7;
    points.push({ timeSec, midi, start });
    gap = false;
  }
  if (!points.length) throw Error('没有检测到参考音高，请选择清晰的单人清唱。');
  return points;
}

export function firstVisible(points: readonly MelodyPoint[], time: number) {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timeSec < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function melodyPitch(points: readonly MelodyPoint[], time: number, shift: number) {
  const i = firstVisible(points, time);
  const left = points[i - 1], right = points[i];
  const best = !right || (left && time - left.timeSec < right.timeSec - time) ? left : right;
  return best && Math.abs(best.timeSec - time) <= .008001 ? best.midi + shift : null;
}

// 实唱时间 = 参考时间 + 偏移。只允许在共同的时间范围内试听。
export function overlap(takeLength: number, refLength: number, offset: number): [number, number] | null {
  const start = Math.max(0, offset);
  const end = Math.min(takeLength, refLength + offset);
  return end > start ? [start, end] : null;
}
