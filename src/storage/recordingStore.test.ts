import { describe, expect, it, vi } from 'vitest';
import { saveRecording, summarizeFrames } from './recordingStore';

const mocks = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock('idb', () => ({ openDB: async () => mocks }));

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
});
