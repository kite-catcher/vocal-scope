import type { PitchFrame, VocalExercise } from './types';

export interface Target { midi: number; startSec: number; endSec: number }

// 截断示范和倒数，只给本次独唱的帧设置相对时间。
export function answerFrames(stream: readonly PitchFrame[], start: number, length: number) {
  let first = stream.length;
  while (first > 0 && stream[first-1].timeSec >= start) first--;
  const frames: PitchFrame[] = [];
  for (let i = first; i < stream.length && stream[i].timeSec < start + length; i++) {
    frames.push({ ...stream[i], timeSec: stream[i].timeSec - start });
  }
  return frames;
}

export function makeTargets(exercise: VocalExercise, root: number, bpm: number, start: number, single?: number): Target[] {
  const steps = single === undefined ? exercise.steps : [exercise.steps[single]];
  let cursor = start;
  return steps.map(step => {
    const startSec = cursor;
    cursor += step.beats * 60 / bpm;
    return { midi: root + step.semitoneOffset, startSec, endSec: cursor };
  });
}
