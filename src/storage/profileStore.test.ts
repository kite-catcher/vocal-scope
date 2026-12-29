// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProfiles, saveProfile, saveProfiles, PROFILES_KEY } from './profileStore';
import { referencePairs, removeCalibrationTarget } from '../audio/dsp/registerClassifier';

beforeEach(() => {
  vi.stubGlobal('navigator', { locks:{request:async (_:string, work:()=>unknown) => work()} });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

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
  await saveProfile(latest, {...latest, otherPairs:[{...ref(61), mixRef:a.chestRef}]});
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
