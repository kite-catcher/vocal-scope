import type { PitchFrame } from '../../src/audio/types';

// 沿用 v1.5.1 审计的音高因子分组。实际补偿还取决于 HNR、滚降等特征，不能由分组推断。
type Point = Pick<PitchFrame,'voiced'|'midiFloat'|'frequencyHz'|'timeSec'>;
export function reviewWindows(frames: Point[]) {
  const windows: {start:number; end:number; frames:number}[] = [];
  let full = 0, excluded = 0, selected = 0;
  for (const frame of frames) {
    if (!frame.voiced || frame.midiFloat<58 || frame.midiFloat>64) continue;
    const harmonics = 2200/frame.frequencyHz;
    if (harmonics>=8.5) { full++; continue; }
    if (harmonics<=7) { excluded++; continue; }
    selected++;
    const prev = windows.at(-1);
    const end = +(frame.timeSec+.016).toFixed(3);
    if (prev && Math.abs(frame.timeSec-prev.end)<.001) { prev.end=end; prev.frames++; }
    else windows.push({start:+frame.timeSec.toFixed(3),end,frames:1});
  }
  return {eligible:full+selected+excluded,full,selected,excluded,windows};
}
