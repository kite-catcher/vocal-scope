import type { PitchFrame, RegisterEstimation } from '../../src/audio/types';

export type Observation = Pick<PitchFrame,'timeSec'|'frequencyHz'|'voiced'> & {
  register: Pick<RegisterEstimation,'register'|'uncertain'|'confidence'|'breathinessScore'>;
};
export type Label = 'chest' | 'falsetto' | 'mix';
export type Segment = {start:number; end:number; register?:Label; breathy?:boolean};
type Reference = {time:number; hz:number};

export function parseF0(csv: string): Reference[] {
  let last = -1;
  return csv.trim().split(/\r?\n/).map((line,i) => {
    const fields = line.split(',').map(x => x.trim());
    const [time,hz] = fields.map(Number);
    if (fields.length !== 2 || fields.includes('') || !Number.isFinite(time) || time < 0 || time <= last ||
        !Number.isFinite(hz) || hz < 0) throw Error('F0 第 ' + (i+1) + ' 行无效，应为递增的秒数和非负 Hz');
    last = time;
    return {time,hz};
  });
}

export function emptyCounts() {
  return {
    total:0, voiced:0, uncertain:0, pitched:0, correctPitch:0, missed:0, octave:0,
    silent:0, falseVoice:0, labelled:0, correctRegister:0, strong:0, wrongStrong:0,
    breathPositive:0, breathNegative:0, breathDetected:0, breathFalse:0,
  };
}
export type Counts = ReturnType<typeof emptyCounts>;
export function combine(rows: Counts[]) {
  const total = emptyCounts();
  for (const key of Object.keys(total) as (keyof Counts)[]) {
    for (const row of rows) total[key] += row[key];
  }
  return total;
}

export function score(frames: Observation[], reference: Reference[], segments: Segment[]): Counts {
  const c = emptyCounts();
  let i = 0;
  // SwiftF0 每 16 ms 一帧。按参考时刻取半帧内最近值，不外推，不穿过无声区插值。
  for (const {time,hz} of reference) {
    while (i+1 < frames.length && Math.abs(frames[i+1].timeSec-time) < Math.abs(frames[i].timeSec-time)) i++;
    const f = frames[i];
    const predicted = f && Math.abs(f.timeSec-time) <= .008000001 && f.voiced && f.frequencyHz > 0 ? f.frequencyHz : 0;
    if (!hz) {
      c.silent++;
      if (predicted) c.falseVoice++;
      continue;
    }
    c.pitched++;
    if (!predicted) { c.missed++; continue; }
    const distance = Math.abs(1200 * Math.log2(predicted / hz));
    if (distance < 50) c.correctPitch++;
    if (Math.abs(distance-1200) < 50) c.octave++;
  }
  let s = 0;
  for (const f of frames) {
    c.total++;
    const r = f.register;
    if (f.voiced) {
      c.voiced++;
      if (r.uncertain) c.uncertain++;
    }
    while (s < segments.length && segments[s].end <= f.timeSec) s++;
    const label = segments[s];
    if (!label || label.start > f.timeSec) continue;
    if (label.register) {
      c.labelled++;
      const prediction = r.register === 'strong_mix' || r.register === 'light_mix' ? 'mix' : r.register;
      const hit = f.voiced && prediction === label.register;
      if (hit) c.correctRegister++;
      if (f.voiced && !r.uncertain && r.confidence >= .8) {
        c.strong++;
        if (!hit) c.wrongStrong++;
      }
    }
    // 与声区标签正交。固定阈值仅作观测，不回写分类器。
    const breath = f.voiced && r.breathinessScore >= 72;
    if (label.breathy === true) { c.breathPositive++; if (breath) c.breathDetected++; }
    if (label.breathy === false) { c.breathNegative++; if (breath) c.breathFalse++; }
  }
  return c;
}

const ratio = (n:number,d:number) => d ? n/d : null;
export function rates(c: Counts) {
  return {
    voicedFraction:ratio(c.voiced,c.total), uncertainRate:ratio(c.uncertain,c.voiced),
    pitchAccuracy:ratio(c.correctPitch,c.pitched), missedRate:ratio(c.missed,c.pitched),
    octaveError:ratio(c.octave,c.pitched), falseAlarm:ratio(c.falseVoice,c.silent),
    registerAccuracy:ratio(c.correctRegister,c.labelled), highConfidenceError:ratio(c.wrongStrong,c.strong),
    breathRecall:ratio(c.breathDetected,c.breathPositive), breathFalseAlarm:ratio(c.breathFalse,c.breathNegative),
  };
}
