import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CALIBRATION_PROFILES, UNVOICED_ESTIMATION } from '../audio/dsp/registerClassifier';
import { VocalAcousticAnalyzer } from '../audio/dsp/vocalAcoustics';
import type { PitchFrame } from '../audio/types';
import { encodeBackup, type Snapshot } from './recordingBackup';
import { restoreRecordingBackup, saveRecording, summarizeFrames, type RecordingMeta } from './recordingStore';

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), get: vi.fn() }));
vi.mock('idb', () => ({ openDB: async () => mocks }));

function makeBackupFixture() {
  const frame: PitchFrame = {
    voiced: false, confidence: .1, timeSec: 0, frequencyHz: 0, midiFloat: 0, noteName: '--',
    cents: 0, loudnessDb: -80, engine: 'swiftf0', register: UNVOICED_ESTIMATION,
    acoustics: new VocalAcousticAnalyzer().analyze(new Float32Array(4096), 48000, 0),
  };
  const frames = new Blob([JSON.stringify([frame])], { type: 'application/json' });
  const profile = DEFAULT_CALIBRATION_PROFILES[0];
  const makeMeta = (id: string, audioId: string, audioBytes: number): RecordingMeta => ({
    ...summarizeFrames([frame]), id, title: id, note: '', createdAt: 1,
    sampleRate: 48000, frameCount: 1, audioId, frameBytes: frames.size, audioBytes,
    analysis: { originalGateDb: -54, a4Hz: 440, confidenceThreshold: .5, enhanced: false, profile },
  });
  return { frames, makeMeta };
}

function makeMemoryDb(initialMeta: RecordingMeta[] = [], initialAudio: [string, Blob][] = []) {
  const metaMap = new Map(initialMeta.map(m => [m.id, m]));
  const frameMap = new Map<string, Blob>();
  const audioMap = new Map<string, Blob>(initialAudio);
  const abort = vi.fn();
  mocks.get.mockImplementation(async (store: string, key: string) =>
    store === 'recordings_audio' ? audioMap.get(key) : undefined);
  mocks.transaction.mockImplementation(() => {
    const stores = {
      recordings_meta: {
        getKey: vi.fn(async (k: string) => metaMap.has(k) ? k : undefined),
        add: vi.fn(async (v: RecordingMeta) => { metaMap.set(v.id, v); return v.id; }),
      },
      recordings_frames: {
        add: vi.fn(async (v: Blob, k: string) => { frameMap.set(k, v); return k; }),
      },
      recordings_audio: {
        getKey: vi.fn(async (k: string) => audioMap.has(k) ? k : undefined),
        add: vi.fn(async (v: Blob, k: string) => { audioMap.set(k, v); return k; }),
      },
    };
    return {
      objectStore: (name: keyof typeof stores) => stores[name],
      abort,
      done: Promise.resolve(),
    };
  });
  return { metaMap, frameMap, audioMap, abort };
}

describe('录音持久化', () => {
  it('另存原声引用时不得忽略同时传入的新 WAV', async () => {
    await expect(saveRecording({
      id:'review-next', title:'另存', note:'', createdAt:1, sampleRate:48000,
      frames:[], ...summarizeFrames([]), audioId:'first', audioBlob:new Blob(['second']),
    })).rejects.toThrow('不能同时');
  });

  it('即使调用方传入重复主键，也不能将新曲线写给旧原声', async () => {
    const old = { id:'live-same', audioId:'first', audioBytes:3 };
    const meta = { get:vi.fn().mockResolvedValue(old), put:vi.fn(), add:vi.fn() };
    const data = { put:vi.fn(), add:vi.fn() };
    const abort = vi.fn();
    mocks.transaction.mockImplementation(() => ({
      objectStore:(name:string) => name === 'recordings_meta' ? meta : data,
      abort, done:Promise.resolve(),
    }));
    await expect(saveRecording({
      id:old.id, title:'第二次', note:'', createdAt:0, sampleRate:48000,
      frames:[], ...summarizeFrames([]), audioBlob:new Blob(['second']),
    })).rejects.toThrow('录音编号');
    expect(abort).toHaveBeenCalledOnce();
    for (const write of [meta.put, meta.add, data.put, data.add]) expect(write).not.toHaveBeenCalled();
  });

  it('申请严格写入，在事务提交失败时通知界面保留临时原声', async () => {
    const failure = new Error('transaction aborted');
    const meta = { get: vi.fn().mockResolvedValue(undefined), add: vi.fn().mockResolvedValue('abc') };
    const frames = { add: vi.fn().mockResolvedValue('abc') };
    const audio = { add: vi.fn().mockResolvedValue('audio') };
    const stores = { recordings_meta: meta, recordings_frames: frames, recordings_audio: audio };
    mocks.transaction.mockImplementation(() => ({
      objectStore: (name: keyof typeof stores) => stores[name],
      // 所有请求均成功，仅提交时失败。
      done: new Promise((_, reject) => queueMicrotask(() => reject(failure))),
      error: failure,
    }));
    const rec = {
      id: 'abc', title: 'test', note: '', createdAt: 0, sampleRate: 48000,
      frames: [], ...summarizeFrames([]), audioBlob: new Blob(['wav']),
    };
    await expect(saveRecording(rec)).rejects.toThrow('transaction aborted');
    expect(mocks.transaction).toHaveBeenCalledWith(Object.keys(stores), 'readwrite', {durability: 'strict'});
    expect(meta.add).toHaveBeenCalledWith(expect.objectContaining({id:'abc', audioBytes:3, frameCount:0}));
    expect(audio.add).toHaveBeenCalledWith(rec.audioBlob, meta.add.mock.calls[0][0].audioId);
    expect(frames.add).toHaveBeenCalledWith(expect.any(Blob), 'abc');
  });

  it('恢复包含共享原声与不同长度原声的备份，重复恢复跳过已有 ID', async () => {
    const { frames, makeMeta } = makeBackupFixture();
    const audioA = new Blob(['short-wav'], { type: 'audio/wav' });
    const audioB = new Blob(['much-longer-wav-payload'], { type: 'audio/wav' });
    const snap: Snapshot = {
      records: [
        { meta: makeMeta('rec-1', 'aud-a', audioA.size), frames },
        { meta: makeMeta('rec-2', 'aud-a', audioA.size), frames },
        { meta: makeMeta('rec-3', 'aud-b', audioB.size), frames },
      ],
      audio: new Map([['aud-a', audioA], ['aud-b', audioB]]),
    };
    const backup = await encodeBackup(snap);
    const db = makeMemoryDb();

    expect(await restoreRecordingBackup(backup)).toEqual({ restored: 3, skipped: 0 });
    expect(db.audioMap.size).toBe(2);
    expect(db.metaMap.get('rec-1')?.audioId).toBe(db.metaMap.get('rec-2')?.audioId);
    expect(db.metaMap.get('rec-3')?.audioId).not.toBe(db.metaMap.get('rec-1')?.audioId);
    expect(await db.audioMap.get(db.metaMap.get('rec-1')!.audioId!)?.text()).toBe('short-wav');
    expect(await db.audioMap.get(db.metaMap.get('rec-3')!.audioId!)?.text()).toBe('much-longer-wav-payload');

    // 重复恢复跳过全部已有记录，不增加原声副本
    expect(await restoreRecordingBackup(backup)).toEqual({ restored: 0, skipped: 3 });
    expect(db.audioMap.size).toBe(2);
  });

  it('同原声 ID 不同音频时改派新 ID 不覆盖旧原声；同录音 ID 不同音频时跳过', async () => {
    const { frames, makeMeta } = makeBackupFixture();
    const existingAudio = new Blob(['old-audio'], { type: 'audio/wav' });
    const newDifferentAudio = new Blob(['new-audio-diff'], { type: 'audio/wav' });
    const db = makeMemoryDb(
      [makeMeta('existing-rec', 'aud-1', existingAudio.size)],
      [['aud-1', existingAudio]],
    );

    // 新记录引用同名 audioId 但内容不同 -> 分配新 audioId；旧记录 ID 碰撞 -> 跳过保留原件
    const snap: Snapshot = {
      records: [
        { meta: makeMeta('existing-rec', 'aud-1', newDifferentAudio.size), frames },
        { meta: makeMeta('fresh-rec', 'aud-1', newDifferentAudio.size), frames },
      ],
      audio: new Map([['aud-1', newDifferentAudio]]),
    };
    const res = await restoreRecordingBackup(await encodeBackup(snap));
    expect(res).toEqual({ restored: 1, skipped: 1 });
    expect(db.audioMap.size).toBe(2);
    expect(await db.audioMap.get('aud-1')?.text()).toBe('old-audio');
    const assigned = db.metaMap.get('fresh-rec')?.audioId;
    expect(assigned).toBeTruthy();
    expect(assigned).not.toBe('aud-1');
    expect(await db.audioMap.get(assigned!)?.text()).toBe('new-audio-diff');
  });

  it('恢复写入中止时显式回滚事务并抛出原始错误', async () => {
    const { frames, makeMeta } = makeBackupFixture();
    const audio = new Blob(['wav-data'], { type: 'audio/wav' });
    const snap: Snapshot = {
      records: [{ meta: makeMeta('rec-abort', 'aud-x', audio.size), frames }],
      audio: new Map([['aud-x', audio]]),
    };
    const backup = await encodeBackup(snap);
    const abort = vi.fn();
    mocks.get.mockResolvedValue(undefined);
    mocks.transaction.mockImplementation(() => {
      const stores = {
        recordings_meta: { getKey: vi.fn().mockResolvedValue(undefined), add: vi.fn().mockResolvedValue('rec-abort') },
        recordings_frames: { add: vi.fn().mockRejectedValue(new DOMException('空间不足', 'QuotaExceededError')) },
        recordings_audio: { getKey: vi.fn().mockResolvedValue(undefined), add: vi.fn().mockResolvedValue('aud-x') },
      };
      return {
        objectStore: (name: keyof typeof stores) => stores[name],
        abort,
        done: Promise.resolve(),
      };
    });

    await expect(restoreRecordingBackup(backup)).rejects.toThrow('空间不足');
    expect(abort).toHaveBeenCalledOnce();
  });
});
