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

  it('同时保留两个不同长度原声与共享原声，且各条独立不串音', async () => {
    const { snapshot, frame } = fixture();
    const secondFrame = { ...frame, timeSec: .032 };
    const framesA = new Blob([JSON.stringify([frame])]);
    const framesB = new Blob([JSON.stringify([frame, secondFrame])]);
    const shortWav = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    const longWav = Uint8Array.from({ length: 1024 }, (_, i) => (i * 37 + 11) & 0xff);
    const base = snapshot.records[0].meta;
    const multi: Snapshot = {
      records: [
        { meta: { ...base, id: 'r1', audioId: 'a-shared', frameCount: 1, frameBytes: framesA.size, audioBytes: shortWav.byteLength }, frames: framesA },
        { meta: { ...base, id: 'r2', audioId: 'a-shared', frameCount: 1, frameBytes: framesA.size, audioBytes: shortWav.byteLength }, frames: framesA },
        { meta: { ...base, id: 'r3', audioId: 'a-long', frameCount: 2, frameBytes: framesB.size, audioBytes: longWav.byteLength }, frames: framesB },
      ],
      audio: new Map([
        ['a-shared', new Blob([shortWav], { type: 'audio/wav' })],
        ['a-long', new Blob([longWav], { type: 'audio/wav' })],
      ]),
    };
    const file = new File([await encodeBackup(multi)], 'multi.vsbackup');
    const result = await decodeBackup(file);
    expect(result.records.map(r => r.meta.id)).toEqual(['r1', 'r2', 'r3']);
    expect(result.audio.size).toBe(2);
    expect(new Uint8Array(await result.audio.get('a-shared')!.arrayBuffer())).toEqual(shortWav);
    expect(new Uint8Array(await result.audio.get('a-long')!.arrayBuffer())).toEqual(longWav);
    expect(JSON.parse(await result.records[2].frames.text())).toHaveLength(2);
  });

  it('跨 4 MiB 分块边界的原声经 File 和 Blob 恢复后逐字节一致', async () => {
    const { snapshot } = fixture();
    const boundary = 4 * 1024 * 1024;
    const big = new Uint8Array(boundary + 25000);
    for (let i = 0; i < big.length; i += 4093) big[i] = (i * 17 + 5) & 0xff;
    big[0] = 0x52;
    big[boundary - 1] = 0xaa;
    big[boundary] = 0x55;
    big[big.length - 1] = 0x7f;
    const base = snapshot.records[0].meta;
    const largeSnapshot: Snapshot = {
      records: [{ meta: { ...base, id: 'big-1', audioId: 'big-audio', audioBytes: big.byteLength }, frames: snapshot.records[0].frames }],
      audio: new Map([['big-audio', new Blob([big], { type: 'audio/wav' })]]),
    };
    const encoded = await encodeBackup(largeSnapshot);
    for (const input of [encoded, new File([encoded], 'big.vsbackup')]) {
      const restored = await decodeBackup(input);
      const out = new Uint8Array(await restored.audio.get('big-audio')!.arrayBuffer());
      expect(out.byteLength).toBe(big.byteLength);
      expect(out[0]).toBe(0x52);
      expect(out[boundary - 1]).toBe(0xaa);
      expect(out[boundary]).toBe(0x55);
      expect(out[out.length - 1]).toBe(0x7f);
      expect(Buffer.compare(out, big)).toBe(0);
    }
  });

  it('拒绝空原声块、空曲线块及截断的备份载荷', async () => {
    const { snapshot } = fixture();
    const encoded = await encodeBackup(snapshot);
    await expect(decodeBackup(encoded.slice(0, encoded.size - 1))).rejects.toThrow('校验失败');
    await expect(decodeBackup(encoded.slice(0, 12))).rejects.toThrow('无法识别');

    // 空原声块（0 字节）即使校验和正确也必须拒绝
    const emptyAudioSnap: Snapshot = {
      records: [{ meta: { ...snapshot.records[0].meta, audioBytes: 0 }, frames: snapshot.records[0].frames }],
      audio: new Map([['shared', new Blob([])]]),
    };
    await expect(decodeBackup(await encodeBackup(emptyAudioSnap))).rejects.toThrow('原声目录损坏');

    // 空曲线块（0 字节）拒绝
    const emptyFramesSnap: Snapshot = {
      records: [{ meta: { ...snapshot.records[0].meta, frameCount: 0, frameBytes: 0 }, frames: new Blob([]) }],
      audio: snapshot.audio,
    };
    await expect(decodeBackup(await encodeBackup(emptyFramesSnap))).rejects.toThrow('存档数据');

    // 清单声明长度超过实际载荷长度（截断）
    const truncatedMetaSnap: Snapshot = {
      records: [{ meta: { ...snapshot.records[0].meta, frameBytes: snapshot.records[0].frames.size + 100 }, frames: snapshot.records[0].frames }],
      audio: snapshot.audio,
    };
    await expect(decodeBackup(await encodeBackup(truncatedMetaSnap))).rejects.toThrow('截断');
  });
});
