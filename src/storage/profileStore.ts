import { openDB } from 'idb';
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
  const raw = localStorage.getItem(PROFILES_KEY);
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

const lastSlider = new WeakMap<CalibrationProfile, Partial<CalibrationProfile>>();
function mergeProfile(current:CalibrationProfile, base:CalibrationProfile, edit:CalibrationProfile, control?:ProfileControl) {
  if (control === 'reset') {
    if (!same(current,base)) throw new ProfileConflict();
    return edit;
  }
  const result = {...current};
  const keys = new Set([...Object.keys(base), ...Object.keys(edit)] as (keyof CalibrationProfile)[]);
  if (referenceKeys.some(key => !same(base[key],edit[key]))) mergeReferences(result,base,edit);
  for (const key of referenceKeys) keys.delete(key);
  keys.delete('id');
  keys.delete('updatedAt');
  const previous = lastSlider.get(base);
  for (const key of keys) {
    if (key!==control && same(base[key],edit[key])) continue;
    // 同一渲染周期的连续滑动可能共享基值，只承认本页已提交的上一个值。
    const expected = key===control && previous && key in previous ? previous[key] : base[key];
    if (!same(current[key],expected) && !same(current[key],edit[key])) throw new ProfileConflict();
    Object.assign(result, {[key]:edit[key]});
  }
  if (result.maxMidi-result.minMidi<6 || result.passaggioHighMidi<=result.passaggioLowMidi) throw new ProfileConflict();
  result.updatedAt = Math.max(current.updatedAt, edit.updatedAt);
  return result;
}

async function withProfileLock<T>(work:()=>T):Promise<T> {
  if (navigator.locks) return navigator.locks.request('vocalscope-profile-writer', work);
  // 不支持 Web Locks 的 WebView 使用同源读写事务排队，不迁移档案或改动录音库。
  const db = await openDB('vocalscope-profile-lock', 1, {upgrade:db=>{db.createObjectStore('writer');}});
  try {
    const tx = db.transaction('writer','readwrite');
    const [result] = await Promise.all([tx.store.get('lock').then(work), tx.done]);
    return result;
  } finally { db.close(); }
}

let tail = Promise.resolve();
export function saveProfile(base:CalibrationProfile, edit:CalibrationProfile, control?:ProfileControl) {
  const operation = tail.then(()=>withProfileLock(()=>{
    const latest = readProfiles();
    const index = latest.findIndex(p=>p.id===base.id);
    if (index<0 || base.id!==edit.id) throw new ProfileConflict();
    const merged = mergeProfile(latest[index],base,edit,control);
    latest[index] = merged;
    saveProfiles(latest);
    if (control && control!=='reset') {
      lastSlider.set(base, {...lastSlider.get(base), [control]:merged[control]});
    }
    return latest;
  }));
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
