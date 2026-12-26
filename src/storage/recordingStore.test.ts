import { describe, expect, it, vi } from 'vitest';
import { saveRecording, summarizeFrames } from './recordingStore';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  put: vi.fn(),
}));
vi.mock('idb', () => ({ openDB: async () => mocks }));

describe('录音持久化', () => {
  it('申请严格写入，在事务提交失败时通知界面保留临时原声', async () => {
    const failure = new Error('transaction aborted');
    const put = vi.fn().mockResolvedValue('abc');
    mocks.transaction.mockImplementation(() => ({ store: { put }, done: Promise.reject(failure) }));
    const rec = {
      id: 'abc', title: 'test', note: '', createdAt: 0, sampleRate: 48000,
      frames: [], ...summarizeFrames([]), audioBlob: new Blob(['wav']),
    };
    await expect(saveRecording(rec)).rejects.toThrow('transaction aborted');
    expect(mocks.transaction).toHaveBeenCalledWith('recordings', 'readwrite', {durability: 'strict'});
    expect(put).toHaveBeenCalledWith(rec);
  });
});
