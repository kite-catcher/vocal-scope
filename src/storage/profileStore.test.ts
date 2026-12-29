// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { loadProfiles, saveProfile, saveProfiles, ProfileSyncError, PROFILES_KEY } from './profileStore';
import { referencePairs, removeCalibrationTarget } from '../audio/dsp/registerClassifier';

const guard = vi.hoisted(() => new Map<string,string>());
const completion = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('idb', () => ({
  openDB: async () => ({
    close() {},
    transaction: () => {
      const before = new Map(guard);
      return {
        store: {
          get: async (key:string) => guard.get(key),
          put: async (digest:string, key:string) => guard.set(key,digest),
        },
        abort() {
          guard.clear();
          before.forEach((v,k) => guard.set(k,v));
        },
        done: completion(),
      };
    },
  }),
}));

beforeEach(() => {
  guard.clear();
  completion.mockResolvedValue(undefined);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('navigator', { locks:{request:async (_:string, work:()=>unknown) => work()} });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

// 锁已交给下一页，但该页的 localStorage 视图要到 storage 事件时才收到上一笔写入。
function delayProfileView(oldValue: string | null) {
  const value = localStorage.getItem(PROFILES_KEY);
  const get = Storage.prototype.getItem;
  let stale = true;
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this:Storage, key:string) {
    if (key !== PROFILES_KEY || !stale) return get.call(this, key);
    queueMicrotask(() => {
      stale = false;
      window.dispatchEvent(new StorageEvent('storage', {key, oldValue, newValue:value}));
    });
    return oldValue;
  });
}

it('两页从同一基值同时改不同声部，锁内读到旧数组也要保留两笔', async () => {
  const initial = loadProfiles();
  initial[0].registerBias = .07;
  initial[1].registerBias = .13;
  saveProfiles(initial);
  const [a,b] = loadProfiles();
  const old = localStorage.getItem(PROFILES_KEY);
  await saveProfile(a, {...a, registerBias:-.09}, 'registerBias');
  delayProfileView(old);
  const result = await saveProfile(b, {...b, registerBias:-.11}, 'registerBias');
  expect(result.slice(0,2).map(p=>p.registerBias)).toEqual([-.09,-.11]);
  expect(loadProfiles()).toEqual(result);
});

it('另一页首次保存尚未可见，同声部不同字段仍保留', async () => {
  const [a] = loadProfiles();
  const [b] = loadProfiles();
  await saveProfile(a, {...a, registerBias:.09}, 'registerBias');
  delayProfileView(null);
  await saveProfile(b, {...b, minMidi:44}, 'minMidi');
  expect(loadProfiles()[0]).toMatchObject({registerBias:.09, minMidi:44});
});

it('旧视图不能绕过同字段冲突检测', async () => {
  const [a] = loadProfiles();
  const [b] = loadProfiles();
  await saveProfile(a, {...a, registerBias:.13}, 'registerBias');
  delayProfileView(null);
  await expect(saveProfile(b, {...b, registerBias:.07}, 'registerBias')).rejects.toThrow('其他页面');
  expect(loadProfiles()[0].registerBias).toBe(.13);
});

it('兼容旧档，校验只存一条摘要，写入失败不推进校验或连续微调基值', async () => {
  const profiles = loadProfiles();
  profiles[1].registerBias = .13;
  saveProfiles(profiles);
  const a = profiles[0];
  await saveProfile(a, {...a, registerBias:.07}, 'registerBias');
  const first = [...guard.values()];
  expect(first).toHaveLength(1);
  expect(first[0]).toMatch(/^[a-f0-9]{64}$/);
  vi.spyOn(Storage.prototype,'setItem').mockImplementationOnce(()=>{throw new Error('空间不足');});
  await expect(saveProfile(a, {...a, registerBias:.08}, 'registerBias')).rejects.toThrow('空间不足');
  expect([...guard.values()]).toEqual(first);
  await saveProfile(a, {...a, registerBias:.09}, 'registerBias');
  expect(guard.size).toBe(1);
  expect([...guard.values()]).not.toEqual(first);
  expect(loadProfiles().slice(0,2).map(p=>p.registerBias)).toEqual([.09,.13]);
});

it('校验不一致且没有收到新值时拒绝整表写入', async () => {
  const [a] = loadProfiles();
  await saveProfile(a, {...a, registerBias:.13});
  const original = localStorage.getItem(PROFILES_KEY);
  const other = loadProfiles();
  other[1].registerBias = .17;
  saveProfiles(other);
  const write = vi.spyOn(Storage.prototype,'setItem');
  await expect(saveProfile(other[0], {...other[0], minMidi:44})).rejects.toThrow('同步');
  expect(write).not.toHaveBeenCalled();
  expect(loadProfiles()[1].registerBias).toBe(.17);
  if (original === null) throw new Error('首次保存失败');
  localStorage.setItem(PROFILES_KEY, original);
  await saveProfile(other[0], {...other[0], minMidi:44});
  expect(loadProfiles()[0].minMidi).toBe(44);
});

it('跨页保存不同声部、同声部不同字段均保留，过期的同字段不能覆盖', async () => {
  const [a,b] = loadProfiles();
  const [stale] = loadProfiles();
  await saveProfile(b, {...b, registerBias:.13});
  await saveProfile(a, {...a, registerBias:.07});
  await saveProfile(stale, {...stale, minMidi:45});
  await expect(saveProfile(stale, {...stale, registerBias:-.12})).rejects.toThrow('其他页面');
  expect(loadProfiles()[0]).toMatchObject({registerBias:.07, minMidi:45});
  expect(loadProfiles()[1].registerBias).toBe(.13);
});

it('恢复预设必须核对整个档案，不能清除另一页刚完成的调整', async () => {
  const [a] = loadProfiles();
  await saveProfile(a, {...a, registerBias:.09});
  await expect(saveProfile(a, a, 'reset')).rejects.toThrow('其他页面');
  const [fresh] = loadProfiles();
  await saveProfile(fresh,a,'reset');
  expect(loadProfiles()[0].registerBias).toBe(0);
});

it('恢复预设已写入原键但事务最终失败，核对后可重试同一个目标', async () => {
  const [preset] = loadProfiles();
  const [base] = await saveProfile(preset, {...preset, registerBias:.09});
  const edit = {...preset, updatedAt:1234};
  const previous = new Map(guard);
  let failCommit: (reason:Error) => void;
  completion.mockImplementationOnce(() => new Promise((_,reject) => {failCommit = reject;}));
  const set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(function (this:Storage,k,v) {
    set.call(this,k,v);
    guard.clear();
    previous.forEach((digest,key)=>guard.set(key,digest));
    failCommit(new Error('提交被中止'));
  });
  await expect(saveProfile(base,edit,'reset')).rejects.toThrow('提交被中止');
  expect(loadProfiles()[0]).toEqual(edit);
  const failure = await saveProfile(base,edit,'reset').catch((e:unknown) => e);
  if (!(failure instanceof ProfileSyncError) || !failure.mismatch) throw new Error('缺少可核对的重试');
  await saveProfile(base,edit,'reset',failure.mismatch);
  expect(loadProfiles()[0]).toEqual(edit);
  expect([...guard.values()]).not.toEqual([...previous.values()]);
});

it('同页连续移动滑块可返回起点，不覆盖另一页刚调整的音域', async () => {
  const [a] = loadProfiles();
  const [other] = loadProfiles();
  await Promise.all([
    saveProfile(a, {...a, registerBias:.09}, 'registerBias'),
    saveProfile(other, {...other, minMidi:44}),
    saveProfile(a, {...a, registerBias:.18}, 'registerBias'),
    saveProfile(a, {...a, registerBias:0}, 'registerBias'),
  ]);
  expect(loadProfiles()[0]).toMatchObject({registerBias:0, minMidi:44});
});

it('连续滑动中途重绘，第一笔返回的档案仍能接续第二笔，但不能跨过外页修改', async () => {
  const [start] = loadProfiles();
  const first = saveProfile(start, {...start,registerBias:.01}, 'registerBias');
  const second = saveProfile(start, {...start,registerBias:.02}, 'registerBias');
  const [rendered] = await first;
  const third = saveProfile(rendered, {...rendered,registerBias:.03}, 'registerBias');
  await Promise.all([second, third]);
  expect(loadProfiles()[0].registerBias).toBe(.03);
  const [other] = loadProfiles();
  await saveProfile(other, {...other,registerBias:.14}, 'registerBias');
  await expect(saveProfile(rendered, {...rendered,registerBias:.04}, 'registerBias')).rejects.toThrow('其他页面');
  expect(loadProfiles()[0].registerBias).toBe(.14);
});

it('不同目标音的删除可合并，撤销不能覆盖后来重新采集的同音', async () => {
  const profiles = loadProfiles();
  const a = profiles[0];
  const ref = (midi:number) => ({targetMidi:midi, chestRef:{...a.chestRef,midi}, falsettoRef:{...a.falsettoRef,midi}});
  const start = {...a,...ref(60),paired:true,calibrated:true,otherPairs:[ref(61),ref(62)]};
  saveProfiles([start, ...profiles.slice(1)]);
  const removed = removeCalibrationTarget(start,61);
  await saveProfile(start, removed);
  await saveProfile(start, removeCalibrationTarget(start,62));
  const [latest] = loadProfiles();
  expect(referencePairs(latest).map(p=>p.targetMidi)).toEqual([60]);
  const before = localStorage.getItem(PROFILES_KEY);
  await saveProfile(latest, {...latest, otherPairs:[{...ref(61), mixRef:a.chestRef}]});
  delayProfileView(before);
  await expect(saveProfile(removed, start)).rejects.toThrow('其他页面');
  expect(referencePairs(loadProfiles()[0])[1].mixRef).toBeDefined();
});

it('读取失败或档案损坏时不将默认值写回，失败不阻塞下次保存', async () => {
  const [a] = loadProfiles();
  localStorage.setItem(PROFILES_KEY, '{');
  await expect(saveProfile(a, {...a, registerBias:.1})).rejects.toThrow();
  expect(localStorage.getItem(PROFILES_KEY)).toBe('{');
  localStorage.removeItem(PROFILES_KEY);
  vi.spyOn(Storage.prototype,'setItem').mockImplementationOnce(()=>{throw new Error('空间不足');});
  await expect(saveProfile(a, {...a, registerBias:.1})).rejects.toThrow('空间不足');
  await saveProfile(a, {...a, registerBias:.1});
  expect(loadProfiles()[0].registerBias).toBe(.1);
});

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
