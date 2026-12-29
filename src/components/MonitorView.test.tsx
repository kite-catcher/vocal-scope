// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MonitorView } from './MonitorView';
import { DEFAULT_CALIBRATION_PROFILES } from '../audio/dsp/registerClassifier';
import type { PitchFrame, UserSettings } from '../audio/types';

vi.mock('./PitchRollCanvas', () => ({
  PitchRollCanvas: () => <div data-testid="pitch-roll-stub" />,
}));
vi.mock('./VocalDashboard', () => ({
  VocalDashboard: () => <div data-testid="vocal-dashboard-stub" />,
}));

const initialSettings: UserSettings = {
  a4Hz: 440,
  keyRoot: 0,
  useSolfedge: false,
  showHarmonics: true,
  rawMicMode: true,
  micDeviceId: '',
  noiseGateOffsetDb: 6,
  confidenceThreshold: 0.5,
  activeProfileId: DEFAULT_CALIBRATION_PROFILES[0].id,
  professional: true,
};

let root: Root;
let container: HTMLDivElement;
const framesRef: { current: PitchFrame[] } = { current: [] };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(override?: Partial<UserSettings>) {
  const onUpdateSettings = vi.fn();
  const onSelectProfile = vi.fn();
  function Host() {
    const [settings, setSettings] = useState<UserSettings>({ ...initialSettings, ...override });
    const [profileId, setProfileId] = useState(DEFAULT_CALIBRATION_PROFILES[0].id);
    const active = DEFAULT_CALIBRATION_PROFILES.find(p => p.id === profileId) ?? DEFAULT_CALIBRATION_PROFILES[0];
    return (
      <MonitorView
        framesRef={framesRef}
        latestFrame={null}
        vibrato={{ active: false, rateHz: 0, extentCents: 0, regularity: 0, pitchStabilityCents: 0 }}
        sessionStats={{ minMidi: 0, maxMidi: 0, chestMaxMidi: 0 }}
        profiles={DEFAULT_CALIBRATION_PROFILES}
        profile={active}
        onSelectProfile={(id) => {
          onSelectProfile(id);
          setProfileId(id);
        }}
        onUpdateProfile={async () => true}
        onOpenCalibration={() => {}}
        micDevices={[
          { deviceId: 'mic-1', groupId: 'g1', kind: 'audioinput', label: '外接 USB 电容麦', toJSON: () => ({}) },
        ]}
        settings={settings}
        onUpdateSettings={(patch) => {
          onUpdateSettings(patch);
          setSettings(prev => ({ ...prev, ...patch }));
        }}
        isListening={false}
        inferenceMs={0}
        clearSignal={0}
        onClearCanvas={() => {}}
        onResetStats={() => {}}
      />
    );
  }
  await act(async () => root.render(<Host />));
  return { onUpdateSettings, onSelectProfile };
}

it('专业模式分组卡片默认折叠摘要，点击展开后可操作开关、分段控件与下拉项', async () => {
  const { onUpdateSettings, onSelectProfile } = await mount();
  const card = container.querySelector<HTMLElement>('.pro-settings');
  expect(card?.dataset.open).toBe('false');

  const summaryBtn = container.querySelector<HTMLButtonElement>('.pro-summary');
  expect(summaryBtn?.getAttribute('aria-expanded')).toBe('false');
  expect(summaryBtn?.textContent).toContain('标准男声');
  expect(summaryBtn?.textContent).toContain('原始人声');
  expect(summaryBtn?.textContent).toContain('+6 dB');
  expect(summaryBtn?.textContent).toContain('440 Hz');

  await act(async () => summaryBtn?.click());
  expect(card?.dataset.open).toBe('true');
  expect(summaryBtn?.getAttribute('aria-expanded')).toBe('true');

  // 原始人声模式 iOS Switch
  const rawSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="原始人声模式"]');
  expect(rawSwitch?.getAttribute('aria-checked')).toBe('true');
  await act(async () => rawSwitch?.click());
  expect(rawSwitch?.getAttribute('aria-checked')).toBe('false');
  expect(onUpdateSettings).toHaveBeenCalledWith({ rawMicMode: false });
  expect(summaryBtn?.textContent).toContain('降噪兼容');

  // 音高显示分段控件 -> 简谱 1 后应显示首调调号
  expect(container.querySelector('select[aria-label="首调调号"]')).toBeNull();
  const solfegeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.pro-seg button'))
    .find(b => b.textContent?.trim() === '简谱 1');
  await act(async () => solfegeBtn?.click());
  expect(onUpdateSettings).toHaveBeenCalledWith({ useSolfedge: true });
  expect(container.querySelector('select[aria-label="首调调号"]')).not.toBeNull();

  // 谐波示波器 iOS Switch
  const harmSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="谐波示波器"]');
  expect(harmSwitch?.getAttribute('aria-checked')).toBe('true');
  await act(async () => harmSwitch?.click());
  expect(onUpdateSettings).toHaveBeenCalledWith({ showHarmonics: false });

  // 声部档案与基准频率下拉切换
  const profileSelect = container.querySelector<HTMLSelectElement>('select[aria-label="快捷切换声部档案"]');
  const secondId = DEFAULT_CALIBRATION_PROFILES[1].id;
  await act(async () => {
    if (profileSelect) {
      profileSelect.value = secondId;
      profileSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  expect(onSelectProfile).toHaveBeenCalledWith(secondId);
});

it('简洁模式下不渲染专业模式参数卡片', async () => {
  await mount({ professional: false });
  expect(container.querySelector('.pro-settings')).toBeNull();
});
