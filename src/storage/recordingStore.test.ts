import { describe, expect, it, vi } from 'vitest';
import { saveRecording, summarizeFrames } from './recordingStore';

const mocks = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock('idb', () => ({ openDB: async () => mocks }));

describe('录音持久化', () => {
  it('申请严格写入，在事务提交失败时通知界面保留临时原声', async () => {
    const failure = new Error('transaction aborted');
    const meta = { get: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue('abc') };
    const frames = { put: vi.fn().mockResolvedValue('abc') };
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
    expect(meta.put).toHaveBeenCalledWith(expect.objectContaining({id:'abc', audioBytes:3, frameCount:0}));
    expect(audio.add).toHaveBeenCalledWith(rec.audioBlob, meta.put.mock.calls[0][0].audioId);
    expect(frames.put).toHaveBeenCalledWith(expect.any(Blob), 'abc');
  });
});
