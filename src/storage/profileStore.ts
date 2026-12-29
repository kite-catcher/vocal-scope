import { openDB, type DBSchema } from 'idb';
import type { CalibrationProfile, UserSettings } from '../audio/types';
import {
  DEFAULT_CALIBRATION_PROFILES,
  calibrationTarget, normalizeProfile, referencePairs,
} from '../audio/dsp/registerClassifier';

export const PROFILES_KEY = 'vocalscope_profiles_v1';
const SETTINGS_KEY = 'vocalscope_settings_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  a4Hz: 440,
  keyRoot: 0, // C
  useSolfedge: false,
  rawMicMode: true,
  showHarmonics: true,
  confidenceThreshold: 0.5,
  activeProfileId: DEFAULT_CALIBRATION_PROFILES[0].id,
  micDeviceId: '',
  noiseGateOffsetDb: 6,
};

function defaults() {
  return DEFAULT_CALIBRATION_PROFILES.map(p => normalizeProfile({ ...p }));
}

// 首次打开可显示预设。写入时必须能读到实际内容，解析失败不能回写预设。
export function readProfiles(): CalibrationProfile[] {
  return parseProfiles(localStorage.getItem(PROFILES_KEY));
}

function parseProfiles(raw:string | null):CalibrationProfile[] {
  if (raw === null) return defaults();
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.length || parsed.some(p => !p?.id || !p.chestRef || !p.falsettoRef)
      || new Set(parsed.map(p => p.id)).size !== parsed.length) {
    throw new Error('校准档案无法读取');
  }
  return parsed.map(normalizeProfile);
}

export function loadProfiles() {
  try { return readProfiles(); } catch { return defaults(); }
}

export function saveProfiles(profiles: CalibrationProfile[]): void {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
}

export type ProfileControl = 'registerBias' | 'minMidi' | 'maxMidi' | 'passaggioLowMidi' | 'passaggioHighMidi' | 'reset';
export type SaveProfile = (edit:CalibrationProfile, control?:ProfileControl, base?:CalibrationProfile) => Promise<boolean>;
export class ProfileConflict extends Error {
  constructor() { super('其他页面已修改同一项校准，请核对后再保存。'); }
}

const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
const referenceKeys = ['paired','calibrated','targetMidi','chestRef','falsettoRef','mixRef','otherPairs'] as const;

// 顶层参考会随采集或删除而换位。按目标音合并，不能把 otherPairs 整组覆盖。
function mergeReferences(result:CalibrationProfile, base:CalibrationProfile, edit:CalibrationProfile) {
  const byNote = (p:CalibrationProfile) => new Map(referencePairs(p).map(pair => [pair.targetMidi,pair]));
  const before=byNote(base), after=byNote(edit), current=byNote(result);
  for (const note of new Set([...before.keys(), ...after.keys()])) {
    const was=before.get(note), wanted=after.get(note), actual=current.get(note);
    if (same(was,wanted)) continue;
    if (!same(actual,was) && !same(actual,wanted)) throw new ProfileConflict();
    if (wanted) current.set(note,wanted);
    else current.delete(note);
  }
  const top=current.get(calibrationTarget(edit)) ?? current.get(calibrationTarget(result)) ?? [...current.values()][0];
  if (!top) {
    if (after.size) throw new ProfileConflict();
    for (const key of referenceKeys) Object.assign(result, { [key]:edit[key] });
    return;
  }
  Object.assign(result, top, {paired:true, calibrated:true, otherPairs:[...current.values()].filter(p=>p!==top)});
}

type Slider = Exclude<ProfileControl,'reset'>;
const lastSlider = new WeakMap<CalibrationProfile, Map<Slider,{value:number | undefined}>>();
function mergeProfile(current:CalibrationProfile, base:CalibrationProfile, edit:CalibrationProfile, control?:ProfileControl) {
  if (control === 'reset') {
    // 原键已写入但校验事务被中止时，允许同一目标重试，仍须通过摘要核对。
    if (!same(current,base) && !same(current,edit)) throw new ProfileConflict();
    return edit;
  }
  const result = {...current};
  const keys = new Set([...Object.keys(base), ...Object.keys(edit)] as (keyof CalibrationProfile)[]);
  if (referenceKeys.some(key => !same(base[key],edit[key]))) mergeReferences(result,base,edit);
  for (const key of referenceKeys) keys.delete(key);
  keys.delete('id');
  keys.delete('updatedAt');
  const previous = control && lastSlider.get(base)?.get(control);
  for (const key of keys) {
    if (key!==control && same(base[key],edit[key])) continue;
    const expected = key===control && previous ? previous.value : base[key];
    if (!same(current[key],expected) && !same(current[key],edit[key])) throw new ProfileConflict();
    Object.assign(result, {[key]:edit[key]});
  }
  if (result.maxMidi-result.minMidi<6 || result.passaggioHighMidi<=result.passaggioLowMidi) throw new ProfileConflict();
  result.updatedAt = Math.max(current.updatedAt, edit.updatedAt);
  return result;
}

interface ProfileLockDB extends DBSchema {
  writer: {key:string; value:string};
}

export class ProfileSyncError extends Error {
  constructor(readonly mismatch?: {observed:string; expected:string}) {
    super('校准档案尚未同步，请关闭其他编辑页并核对当前档案后重试。');
  }
}

async function digest(raw:string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,'0')).join('');
}

// 只在确实收到不同内容时重新合并。超时只报错，绝不凭等待时间判定已同步。
function waitForChange(raw:string | null, mismatch:ProfileSyncError['mismatch']) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('storage', check);
      window.clearTimeout(timer);
    };
    const check = () => {
      try {
        if (localStorage.getItem(PROFILES_KEY) === raw) return;
        cleanup();
        resolve();
      } catch (error) { cleanup(); reject(error); }
    };
    const timer = window.setTimeout(() => { cleanup(); reject(new ProfileSyncError(mismatch)); }, 2000);
    window.addEventListener('storage', check);
    check();
  });
}

// 锁授予和 localStorage 跨进程通知并不同步。两条路径共用 writer 事务，
// 仅保留最后一次写入的摘要。旧档首次保存没有摘要，仍需校验原档及编辑基值。
async function commitProfile(base:CalibrationProfile, edit:CalibrationProfile, control?:ProfileControl,
    confirmed?:ProfileSyncError['mismatch']) {
  const db = await openDB<ProfileLockDB>('vocalscope-profile-lock', 1, {
    upgrade:db=>{db.createObjectStore('writer');},
  });
  try {
    for (;;) {
      const raw = localStorage.getItem(PROFILES_KEY);
      const latest = parseProfiles(raw);
      const index = latest.findIndex(p=>p.id===base.id);
      if (index<0 || base.id!==edit.id) throw new ProfileConflict();
      const merged = mergeProfile(latest[index],base,edit,control);
      latest[index] = merged;
      const next = JSON.stringify(latest);
      // Web Crypto 会让空闲的 IDB 事务自动提交，所以要在创建事务前算完摘要。
      const [before, after] = await Promise.all([raw === null ? null : digest(raw), digest(next)]);
      const tx = db.transaction('writer','readwrite');
      let mismatch:ProfileSyncError['mismatch'];
      const write = async () => {
        const last = await tx.store.get(PROFILES_KEY);
        if (localStorage.getItem(PROFILES_KEY) !== raw) return false;
        if (last !== undefined && last !== before) {
          // 旧版只写原键。明确核对后仅允许匹配这一对摘要的重试，不放行缺失的原档。
          if (!confirmed || confirmed.expected !== last || confirmed.observed !== before) {
            if (before && typeof last === 'string') mismatch = {observed:before, expected:last};
            return false;
          }
        }
        await tx.store.put(after, PROFILES_KEY);
        try {
          if (localStorage.getItem(PROFILES_KEY) !== raw) throw new ProfileSyncError();
          localStorage.setItem(PROFILES_KEY, next);
        } catch (error) {
          tx.abort();
          throw error;
        }
        return true;
      };
      const [written] = await Promise.all([write(), tx.done]);
      if (!written) {
        await waitForChange(raw, mismatch);
        continue;
      }
      if (control && control!=='reset') {
        // 拖动期间可能已渲染第一笔的结果，第二笔还在排队。只让本页该滑块
        // 返回的快照共享已提交的进度，外页重读的对象仍须按自己的基值核对。
        const sliders = lastSlider.get(base) ?? new Map<Slider,{value:number | undefined}>();
        const progress = sliders.get(control) ?? {value:undefined};
        progress.value = merged[control];
        sliders.set(control,progress);
        lastSlider.set(base,sliders);
        lastSlider.set(merged,new Map([[control,progress]]));
      }
      return latest;
    }
  } finally { db.close(); }
}

let tail = Promise.resolve();
export function saveProfile(base:CalibrationProfile, edit:CalibrationProfile, control?:ProfileControl,
    confirmed?:ProfileSyncError['mismatch']) {
  const write = () => commitProfile(base,edit,control,confirmed);
  const operation = tail.then(async () => {
    if (navigator.locks) return await navigator.locks.request('vocalscope-profile-writer', write);
    return write();
  });
  tail = operation.then(()=>undefined,()=>undefined);
  return operation;
}

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 忽略配额限制
  }
}
