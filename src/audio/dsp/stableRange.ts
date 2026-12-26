import type { PitchFrame } from '../types';

// 9 帧的首尾相距 128 ms。取真实中位帧，保留复盘定位所需的时间戳。
const WINDOW = 9;

export class StableRange {
  private readonly window: PitchFrame[] = [];
  low: PitchFrame | null = null;
  high: PitchFrame | null = null;
  chestMaxMidi = 0;

  push(frame: PitchFrame): void {
    const prev = this.window.at(-1);
    if (prev && (frame.timeSec <= prev.timeSec || frame.timeSec - prev.timeSec > 0.024)) {
      this.window.length = 0;
    }
    if (!frame.voiced || !(frame.confidence >= 0.6) || !(frame.midiFloat > 0)) {
      this.window.length = 0;
      return;
    }
    this.window.push(frame);
    if (this.window.length > WINDOW) this.window.shift();
    if (this.window.length < WINDOW) return;

    const sorted = [...this.window].sort((a, b) => a.midiFloat - b.midiFloat);
    if (sorted[WINDOW - 1].midiFloat - sorted[0].midiFloat > 1) return;
    const middle = sorted[Math.floor(WINDOW / 2)];
    if (!this.low || middle.midiFloat < this.low.midiFloat) this.low = middle;
    if (!this.high || middle.midiFloat > this.high.midiFloat) this.high = middle;
    if (this.window.every(f => f.register.register === 'chest' || f.register.register === 'strong_mix')) {
      this.chestMaxMidi = Math.max(this.chestMaxMidi, middle.midiFloat);
    }
  }

  snapshot() {
    return { minMidi: this.low?.midiFloat ?? 0, maxMidi: this.high?.midiFloat ?? 0, chestMaxMidi: this.chestMaxMidi };
  }
}
