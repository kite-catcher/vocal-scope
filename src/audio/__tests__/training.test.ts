import { answerFrames, makeTargets } from '../practice';
import { VOCAL_EXERCISES } from '../musicTheory';
import { scoreNote, assessNote } from '../dsp/scoreNote';
import { describe, expect, it } from 'vitest';
import { buildCalibrationFromSamples, DEFAULT_CALIBRATION_PROFILES, UNVOICED_ESTIMATION } from '../dsp/registerClassifier';
import { VocalAcousticAnalyzer } from '../dsp/vocalAcoustics';
import { analyzeRecordingReport, summarizeFrames } from '../../storage/recordingStore';
import type { PitchFrame } from '../types';

const profile = DEFAULT_CALIBRATION_PROFILES[0];
const acoustics = new VocalAcousticAnalyzer().analyze(new Float32Array(4096), 48000, 0);
const sample = { midiFloat: 55, acoustics: { ...acoustics, rmsDb: -18 } };
const many = Array(15).fill(sample);

describe('校准质量', () => {
  it('直接跳到滑音不能用预设值冒充个人校准', () => {
    const result = buildCalibrationFromSamples(profile, [], [], [], many);
    expect(result.profile.calibrated).toBe(false);
    expect(result.separationScore).toBeNull();
  });
  it('滤去低于噪声门限的样本后不能重新引入它们', () => {
    const quiet = { ...sample, acoustics: { ...sample.acoustics, rmsDb: -49, harmonicEnergyRatioDb: 14 } };
    const result = buildCalibrationFromSamples(profile, [-40], Array(24).fill(quiet), many, []);
    expect(result.profile).toEqual(profile);
    expect(result.separationScore).toBeNull();
  });
  it('相同样本不能覆盖已有个人档案', () => {
    const old = { ...profile, calibrated: true, updatedAt: 123 };
    const result = buildCalibrationFromSamples(old, [], many, many, []);
    expect(result.profile).toEqual(old);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

function sequence(midis: number[]): PitchFrame[] {
  return midis.map((midiFloat, i) => ({
    timeSec: i * 0.016, midiFloat, voiced: midiFloat > 0, confidence: 0.9,
    frequencyHz: midiFloat ? 440 * 2 ** ((midiFloat - 69) / 12) : 0, noteName: '', cents: 0,
    loudnessDb: -18, register: { ...UNVOICED_ESTIMATION, register: midiFloat ? 'chest' : 'unvoiced' },
    acoustics, engine: 'swiftf0',
  }));
}

describe('按引导音的时间窗评分', () => {
  const note = { startSec: 0, endSec: 0.5, midi: 55 };
  it('示范不进入独唱窗口，区分缺帧、漏唱、低电平、周期性不足与低八度', () => {
    const answer = { ...note, startSec: 1, endSec: 1.5 };
    const demo = sequence(Array(32).fill(55));
    expect(assessNote(demo, answer, -36).status).toBe('missing');
    const silence = sequence(Array(96).fill(0)).map(f => ({...f, loudnessDb: -100}));
    expect(assessNote(silence, answer, -36).status).toBe('silent');
    expect(assessNote(silence.map(f => ({...f, loudnessDb:-41})), answer, -36).status).toBe('quiet');
    expect(assessNote(sequence(Array(96).fill(0)), answer, -36).status).toBe('unclear');
    expect(assessNote(sequence(Array(96).fill(43)), answer, -36)).toEqual({status:'miss', cents:-1200});
  });
  it('整轮回采只发生在示范时，独唱静音为 0/9，标准为 9/9，错一个为 8/9', () => {
    const plan = makeTargets(VOCAL_EXERCISES[0],55,96,0);
    const start = 8.448;
    const toneAt = (t: number) => plan.find(n => t >= n.startSec && t < n.endSec)?.midi ?? 0;
    for (const [mode,expected] of [['silent',0],['ok',9],['wrong',8],['late',8]] as const) {
      const stream = sequence(Array.from({length:950},(_,i) => {
        const t = i*.016;
        if (t < start) return toneAt(t);
        if (mode === 'silent' || (mode === 'late' && t < start+.625)) return 0;
        const answer = toneAt(t-start);
        return mode === 'wrong' && answer === 62 ? 61 : answer;
      }));
      const response = answerFrames(stream,start,plan[8].endSec);
      expect(response[0].timeSec).toBeCloseTo(0,4);
      expect(plan.filter(n => scoreNote(response,n)).length).toBe(expected);
    }
  });
  it('按各自音高评估连续九个音，不复用第一帧', () => {
    const notes = [55,57,59,60,62,60,59,57,55];
    const frames = sequence(notes.flatMap(m => Array(32).fill(m)));
    for (const [i, midi] of notes.entries()) {
      expect(scoreNote(frames, { startSec: i * 0.512, endSec: (i + 1) * 0.512, midi })).toBe(true);
    }
  });
  it('未采集不能评分，漏唱和瞬间碰到目标音均不算命中', () => {
    expect(scoreNote([], note)).toBeNull();
    expect(scoreNote(sequence(Array(32).fill(0)), note)).toBe(false);
    const frames = sequence(Array(32).fill(57));
    frames[16].midiFloat = 55;
    expect(scoreNote(frames, note)).toBe(false);
  });
});

describe('持续音域', () => {
  it('短暂的次谐波和换气尖峰不会影响音域或定位', () => {
    const frames = sequence([...Array(12).fill(49),37,37,38,...Array(12).fill(60),90,90,90,90,...Array(12).fill(55)]);
    expect(summarizeFrames(frames)).toMatchObject({minMidi:49,maxMidi:60,chestMaxMidi:60});
    const report = analyzeRecordingReport(frames);
    expect(report.peakLowFrame?.midiFloat).toBe(49);
    expect(report.peakHighFrame?.midiFloat).toBe(60);
  });
  it('静音、低置信度或时间缺口会截断窗口', () => {
    for (const reason of ['silent','confidence','gap']) {
      const frames = sequence(Array(11).fill(55));
      if (reason === 'silent') frames[5].voiced = false;
      if (reason === 'confidence') frames[5].confidence = 0.4;
      if (reason === 'gap') frames.slice(5).forEach(f=> f.timeSec += 1);
      expect(summarizeFrames(frames)).toMatchObject({minMidi:0,maxMidi:0,chestMaxMidi:0});
      expect(analyzeRecordingReport(frames).peakLowFrame).toBeNull();
    }
  });
});
