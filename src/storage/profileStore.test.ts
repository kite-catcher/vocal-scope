// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { loadProfiles, saveProfiles } from './profileStore';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it('本地写入失败应向调用方报错，不覆盖上一次保存的档案', () => {
  const original = loadProfiles();
  saveProfiles(original);
  const error = new DOMException('空间已满', 'QuotaExceededError');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw error; });
  let failure: unknown;
  try { saveProfiles([]); } catch (cause) { failure = cause; }
  expect(failure).toBe(error);
  expect(loadProfiles().map(p => p.id)).toEqual(original.map(p => p.id));
});
