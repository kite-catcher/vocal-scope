import type { CalibrationProfile, UserSettings } from '../audio/types';
import {
  DEFAULT_CALIBRATION_PROFILES,
  normalizeProfile,
} from '../audio/dsp/registerClassifier';

const PROFILES_KEY = 'vocalscope_profiles_v1';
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

export function loadProfiles(): CalibrationProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return DEFAULT_CALIBRATION_PROFILES.map((p) => normalizeProfile({ ...p }));
    const parsed = JSON.parse(raw) as CalibrationProfile[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_CALIBRATION_PROFILES.map((p) => normalizeProfile({ ...p }));
    }
    return parsed.map((p) => normalizeProfile(p));
  } catch {
    return DEFAULT_CALIBRATION_PROFILES.map((p) => normalizeProfile({ ...p }));
  }
}

export function saveProfiles(profiles: CalibrationProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // 忽略配额限制
  }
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
