import type { VocalExercise } from './types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const KEY_ROOT_NAMES = ['C', 'C#/Db', 'D', 'D#/Eb', 'E', 'F', 'F#/Gb', 'G', 'G#/Ab', 'A', 'A#/Bb', 'B'] as const;

const SOLFEGE_STEPS = ['1', '#1', '2', '#2', '3', '4', '#4', '5', '#5', '6', '#6', '7'] as const;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export function isBlackKey(midi: number): boolean {
  const n = ((Math.round(midi) % 12) + 12) % 12;
  return BLACK_KEYS.has(n);
}

export function hzToMidi(hz: number, a4Hz = 440): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  return 69 + 12 * Math.log2(hz / a4Hz);
}

export function midiToHz(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

export interface NoteInfo {
  midiRounded: number;
  noteName: string;
  pitchClass: string;
  octave: number;
  solfege: string;
  solfegeOctaveOffset: number;
  displayLabel: string;
  cents: number;
}

export function midiToNoteInfo(
  midiFloat: number,
  keyRoot = 0,
  useSolfege = false
): NoteInfo {
  const midiRounded = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midiRounded) * 100);
  const pc = ((midiRounded % 12) + 12) % 12;
  const octave = Math.floor(midiRounded / 12) - 1;
  const pitchClass = NOTE_NAMES[pc];
  const noteName = `${pitchClass}${octave}`;

  const rel = (((midiRounded - keyRoot) % 12) + 12) % 12;
  const solfege = SOLFEGE_STEPS[rel];
  // 以 keyRoot 所在中央八度（如 C4 = 60）为基准计算高低音点
  const refMidi = 60 + (((keyRoot % 12) + 12) % 12);
  const solfegeOctaveOffset = Math.floor((midiRounded - refMidi) / 12);
  const dot =
    solfegeOctaveOffset > 0
      ? "'".repeat(Math.min(3, solfegeOctaveOffset))
      : solfegeOctaveOffset < 0
      ? '.'.repeat(Math.min(3, -solfegeOctaveOffset))
      : '';
  const solfegeWithOct = solfegeOctaveOffset >= 0 ? `${solfege}${dot}` : `${dot}${solfege}`;

  return {
    midiRounded,
    noteName,
    pitchClass,
    octave,
    solfege,
    solfegeOctaveOffset,
    displayLabel: useSolfege ? solfegeWithOct : noteName,
    cents,
  };
}

export function midiToLabel(midi: number, keyRoot = 0, useSolfege = false): string {
  return midiToNoteInfo(midi, keyRoot, useSolfege).displayLabel;
}

export function formatSpanLabel(minMidi: number, maxMidi: number): string {
  if (!Number.isFinite(minMidi) || !Number.isFinite(maxMidi) || maxMidi <= 0 || minMidi <= 0 || maxMidi < minMidi) {
    return '--';
  }
  const low = midiToNoteInfo(minMidi).noteName;
  const high = midiToNoteInfo(maxMidi).noteName;
  const semitones = Math.round(maxMidi - minMidi);
  const octaves = Math.floor(semitones / 12);
  const rem = semitones % 12;
  return `${low} – ${high} (${octaves}八度${rem > 0 ? rem + '半音' : ''})`;
}

export const VOCAL_EXERCISES: VocalExercise[] = [
  {
    id: 'five-tone',
    name: '五度连音开声',
    category: '基础热身',
    description: '1-2-3-4-5-4-3-2-1 均匀连唱，感受气息托住音高不抖动',
    defaultBpm: 96,
    defaultRootMidi: 55, // G3
    steps: [
      { semitoneOffset: 0, beats: 1 },
      { semitoneOffset: 2, beats: 1 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 5, beats: 1 },
      { semitoneOffset: 7, beats: 1.5 },
      { semitoneOffset: 5, beats: 1 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 2, beats: 1 },
      { semitoneOffset: 0, beats: 2 },
    ],
  },
  {
    id: 'major-triad',
    name: '大三和弦分解',
    category: '音准强化',
    description: '1-3-5-3-1 精准跨度跳跃，稳固和声听觉与音高落点',
    defaultBpm: 88,
    defaultRootMidi: 57, // A3
    steps: [
      { semitoneOffset: 0, beats: 1 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 7, beats: 1.5 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 0, beats: 2 },
    ],
  },
  {
    id: 'octave-arpeggio',
    name: '八度琶音衔接',
    category: '真假衔接',
    description: '1-3-5-i-5-3-1 跨越换声区，训练真声到混声/头声平滑过渡',
    defaultBpm: 92,
    defaultRootMidi: 55,
    steps: [
      { semitoneOffset: 0, beats: 1 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 7, beats: 1 },
      { semitoneOffset: 12, beats: 2 },
      { semitoneOffset: 7, beats: 1 },
      { semitoneOffset: 4, beats: 1 },
      { semitoneOffset: 0, beats: 2 },
    ],
  },
  {
    id: 'passaggio-hop',
    name: '换声区轻跳音',
    category: '声区平衡',
    description: '5-i-5-i-5 短促弹性发声，避免拉扯喉位并找准头声芯子',
    defaultBpm: 108,
    defaultRootMidi: 58, // Bb3
    steps: [
      { semitoneOffset: 0, beats: 0.75 },
      { semitoneOffset: 5, beats: 0.75 },
      { semitoneOffset: 0, beats: 0.75 },
      { semitoneOffset: 5, beats: 0.75 },
      { semitoneOffset: 0, beats: 1.5 },
    ],
  },
  {
    id: 'nine-tone',
    name: '九度音阶延展',
    category: '混声拓展',
    description: '1-3-5-i-2-i-5-3-1 向上延伸一个全音，巩固高音区闭合与共鸣',
    defaultBpm: 98,
    defaultRootMidi: 53, // F3
    steps: [
      { semitoneOffset: 0, beats: 0.75 },
      { semitoneOffset: 4, beats: 0.75 },
      { semitoneOffset: 7, beats: 0.75 },
      { semitoneOffset: 12, beats: 0.75 },
      { semitoneOffset: 14, beats: 1.5 },
      { semitoneOffset: 12, beats: 0.75 },
      { semitoneOffset: 7, beats: 0.75 },
      { semitoneOffset: 4, beats: 0.75 },
      { semitoneOffset: 0, beats: 2 },
    ],
  },
  {
    id: 'sustained-breath',
    name: '长音气息稳定',
    category: '控制与颤音',
    description: '1-5-1 每音持续 4 拍，练习音高直音控制与自然均匀颤音',
    defaultBpm: 68,
    defaultRootMidi: 57,
    steps: [
      { semitoneOffset: 0, beats: 4 },
      { semitoneOffset: 7, beats: 4 },
      { semitoneOffset: 0, beats: 4 },
    ],
  },
];
