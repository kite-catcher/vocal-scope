import { describe, expect, it } from 'vitest';
import { DEFAULT_CALIBRATION_PROFILES, UNVOICED_ESTIMATION } from '../audio/dsp/registerClassifier';
import { VocalAcousticAnalyzer } from '../audio/dsp/vocalAcoustics';
import { decodeBackup, encodeBackup, type Snapshot } from './recordingBackup';
import { summarizeFrames } from './recordingStore';
import type { PitchFrame } from '../audio/types';

function fixture() {
  const frame: PitchFrame = {
    voiced: false, confidence: .1, timeSec: 0, frequencyHz: 0, midiFloat: 0, noteName: '--',
    cents: 0, loudnessDb: -80, engine: 'swiftf0', register: UNVOICED_ESTIMATION,
    acoustics: new VocalAcousticAnalyzer().analyze(new Float32Array(4096), 48000, 0),
  };
  const frames = new Blob([JSON.stringify([frame])]);
  const profile = DEFAULT_CALIBRATION_PROFILES[0];
  const meta = {
    ...summarizeFrames([frame]), id: 'one', title: '参考', note: '第一版', createdAt: 1,
    sampleRate: 48000, frameCount: 1, audioId: 'shared', frameBytes: frames.size, audioBytes: 4,
    analysis: { originalGateDb: -54, a4Hz: 440, confidenceThreshold: .5, enhanced: false, profile },
  };
  const snapshot: Snapshot = {
    records: [{ meta, frames }, { meta: { ...meta, id: 'two' }, frames }],
    audio: new Map([['shared', new Blob(['test'])]]),
  };
  return { snapshot, frame };
}

describe('录音备份格式', () => {
  it('保留中文备注、校准快照、无声帧及共享原声', async () => {
    const { snapshot, frame } = fixture();
    const result = await decodeBackup(await encodeBackup(snapshot));
    expect(result.records.map(r => r.meta)).toEqual(snapshot.records.map(r => r.meta));
    expect(JSON.parse(await result.records[0].frames.text())).toEqual([frame]);
    expect(result.audio.size).toBe(1);
    expect(await result.audio.get('shared')?.text()).toBe('test');
  });
  it('旧档与智能补检档共用原声，拒绝超过帧数的补检计数', async () => {
    const { snapshot } = fixture();
    const meta = snapshot.records[1].meta;
    if (!meta.analysis) throw Error('缺少测试快照');
    meta.analysis = { ...meta.analysis, enhanced: true, recoveredFrames: 0 };
    const restored = await decodeBackup(await encodeBackup(snapshot));
    expect(restored.records.map(r => r.meta.analysis?.recoveredFrames)).toEqual([undefined, 0]);
    expect(restored.audio.size).toBe(1);
    meta.analysis.recoveredFrames = 2;
    await expect(decodeBackup(await encodeBackup(snapshot))).rejects.toThrow();
  });
  it('从系统文件恢复时，原声与曲线脱离文件提供方，能独立落盘', async () => {
    const { snapshot } = fixture();
    const file = new File([await encodeBackup(snapshot)], '录音.vsbackup');
    const external = new WeakSet<Blob>();
    const slice = file.slice.bind(file);
    file.slice = (...args) => {
      const piece = slice(...args);
      external.add(piece);
      return piece;
    };
    const result = await decodeBackup(file);
    for (const piece of [...result.records.map(r => r.frames), ...result.audio.values()]) {
      expect(external.has(piece)).toBe(false);
    }
    expect(await result.audio.get('shared')?.text()).toBe('test');
  });

  it('即使校验和正确，也拒绝曲线内无法显示的音名或声区', async () => {
    const { snapshot, frame } = fixture();
    for (const invalid of [
      { ...frame, noteName: '=2+3' },
      { ...frame, register: { ...frame.register, subLabelZh: { invalid: true } } },
      { ...frame, register: { ...frame.register, register: 'unknown' } },
    ]) {
      const frames = new Blob([JSON.stringify([invalid])]);
      snapshot.records[0].frames = frames;
      snapshot.records[0].meta.frameBytes = frames.size;
      await expect(decodeBackup(await encodeBackup(snapshot))).rejects.toThrow('曲线');
    }
  });
  it('拒绝重复存档 ID、缺失的音频引用及曲线数量异常', async () => {
    const { snapshot } = fixture();
    const item = snapshot.records[0];
    await expect(decodeBackup(await encodeBackup({ ...snapshot, records: [item, item] }))).rejects.toThrow('重复');
    await expect(decodeBackup(await encodeBackup({ ...snapshot, audio: new Map() }))).rejects.toThrow('原声');
    item.meta.frameCount = 2;
    await expect(decodeBackup(await encodeBackup(snapshot))).rejects.toThrow('曲线');
  });
});
