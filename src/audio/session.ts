import type { PracticeRecording } from './types';

export const nativeSample = (frame: number, rate: number) => Math.round(frame * 0.016 * rate);
export const captureGate = (floor: number, offset: number) => Math.max(-64, floor + offset);
export const reviewGate = (gate: number, enhance: boolean) => enhance ? Math.min(-60, gate) : gate;

// 取 40 ms 窗的安静分位。若文件没有足够的动静差异，保留宽松门限。
export function fileGate(samples: Float32Array, rate: number): number {
  const size = Math.max(1, Math.round(rate * 0.04));
  const levels: number[] = [];
  for (let i = 0; i + size <= samples.length; i += size) {
    let sum = 0;
    for (let j = i; j < i + size; j++) sum += samples[j] ** 2;
    levels.push(10 * Math.log10(Math.max(1e-12, sum / size)));
  }
  if (levels.length < 10) return -60;
  levels.sort((a,b) => a-b);
  const floor = levels[Math.floor(levels.length * 0.1)];
  if (levels[Math.floor(levels.length * 0.9)] - floor < 12) return -60;
  return Math.round(Math.max(-60, Math.min(-48, floor + 6)));
}

export function archiveDuration(rec: Pick<PracticeRecording, 'id'|'durationSec'|'audioBlob'|'sampleRate'>) {
  // 只有应用自产的单声道 PCM16 WAV 保证为 44 字节头。
  if (rec.id.startsWith('live-') && rec.audioBlob && rec.audioBlob.size > 44 && rec.sampleRate > 0) {
    return (rec.audioBlob.size - 44) / (rec.sampleRate * 2);
  }
  return Math.max(0, rec.durationSec);
}

type ShortcutEvent = Partial<Pick<KeyboardEvent, 'repeat'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'|'defaultPrevented'|'isComposing'>> &
  { key: string; target?: {tagName: string; isContentEditable?: boolean} | null };
export function shortcutFor(e: ShortcutEvent) {
  if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing ||
      e.target?.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(e.target?.tagName ?? '')) return null;
  if (e.key === ' ' && !['BUTTON','A','SUMMARY'].includes(e.target?.tagName ?? '')) return 'mic';
  if (e.key.toLowerCase() === 'r') return 'record';
  if (e.key.toLowerCase() === 'c') return 'clear';
  return null;
}

// 回放时只接受相邻一跳内的帧，跳过缺帧区间。
export function frameAt<T extends { timeSec: number }>(frames: readonly T[], time: number): T | null {
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].timeSec < time) lo = mid + 1;
    else hi = mid;
  }
  const left = frames[lo - 1], right = frames[lo];
  const nearest = !right || (left && time - left.timeSec <= right.timeSec - time) ? left : right;
  return nearest && Math.abs(nearest.timeSec - time) <= .016001 ? nearest : null;
}
