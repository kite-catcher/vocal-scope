import type { PitchFrame } from '../types';

import type { Target } from '../practice';

export type Assessment = {
  status: 'hit' | 'miss' | 'missing' | 'silent' | 'quiet' | 'unclear';
  cents: number | null;
};

// 中间 60% 的有效窗口，避免把起音、收尾和前一轮的提示音算进去。
export function assessNote(frames: readonly PitchFrame[], note: Target, gate: number): Assessment {
  const margin = (note.endSec - note.startSec) * 0.2;
  const start = note.startSec + margin;
  const end = note.endSec - margin;
  let total = 0;
  let hits = 0;
  let peak = -Infinity;
  const offsets: number[] = [];
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (f.timeSec < start) break;
    if (f.timeSec > end) continue;
    total++;
    peak = Math.max(peak, f.loudnessDb);
    if (f.voiced) {
      offsets.push((f.midiFloat - note.midi) * 100);
      if (Math.abs(f.midiFloat - note.midi) <= 0.45) hits++;
    }
  }
  if (total < 3 || total * 0.016 < (end - start) * 0.75) return {status:'missing', cents:null};
  if (!offsets.length) {
    return {status: peak < -75 ? 'silent' : peak < gate ? 'quiet' : 'unclear', cents:null};
  }
  offsets.sort((a, b) => a - b);
  const m = Math.floor(offsets.length / 2);
  const cents = Math.round((offsets[m] + offsets[Math.floor((offsets.length - 1) / 2)]) / 2);
  return { status: hits > total / 2 ? 'hit' : 'miss', cents };
}

export function scoreNote(frames: readonly PitchFrame[], note: Target): boolean | null {
  const result = assessNote(frames, note, -60);
  return result.status === 'missing' ? null : result.status === 'hit';
}
