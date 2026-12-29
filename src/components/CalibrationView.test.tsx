// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalibrationView } from './CalibrationView';
import { DEFAULT_CALIBRATION_PROFILES, RegisterClassifier, referencePairs } from '../audio/dsp/registerClassifier';
import { VocalAcousticAnalyzer } from '../audio/dsp/vocalAcoustics';
import { midiToHz, midiToNoteInfo } from '../audio/musicTheory';
import type { CalibrationProfile, PitchFrame } from '../audio/types';

vi.mock('../audio/audioEngine', () => ({
  vocalAudioEngine: { updateConfig: vi.fn(), captureTime: () => 0 },
}));
vi.mock('../audio/pianoSynth', () => ({pianoSynth:{stopGuide:vi.fn()}}));

const preset = DEFAULT_CALIBRATION_PROFILES[0];
const saved: CalibrationProfile = {
  ...preset, calibrated:true, paired:true, targetMidi:60,
  chestRef:{...preset.chestRef,midi:60.12}, falsettoRef:{...preset.falsettoRef,midi:60},
  otherPairs:[{
    chestRef:{...preset.chestRef,midi:61}, falsettoRef:{...preset.falsettoRef,midi:61},
    mixRef:{...preset.chestRef,midi:61},
  }],
};
let root: Root;
let container: HTMLDivElement;
const framesRef: {current:PitchFrame[]} = {current:[]};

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
  vi.useRealTimers();
});

async function mount(allowWrite = true) {
  const save = vi.fn((_: CalibrationProfile) => allowWrite);
  function Host() {
    const [profile, setProfile] = useState(saved);
    return <CalibrationView profiles={[profile]} activeProfile={profile}
      onSelectProfile={() => {}} isListening onEnsureMic={async () => true}
      framesRef={framesRef} latestFrame={null} latestLevelDb={-60} a4Hz={440}
      onSaveProfile={async p => {
        await Promise.resolve();
        if (!save(p)) return false;
        setProfile(p);
        return true;
      }} />;
  }
  await act(async () => root.render(<Host />));
  return save;
}

async function click(name: string) {
  const button = Array.from(container.querySelectorAll('button')).find(b =>
    b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
  if (!button || button.disabled) throw new Error('找不到可操作按钮 ' + name);
  await act(async () => button.click());
}

it('切换到含混声的旧参考音，删除后可撤销且不改动其他音', async () => {
  const save = await mount();
  const details = () => container.querySelector('[aria-label="个人声学参考"]')?.textContent;
  expect(details()).toContain('C4');
  expect(details()).toContain('+12');
  await click('C#4 · 含混声');
  expect(details()).toContain('C#4');
  expect(details()).toContain('混声');
  await click('删除 C#4 参考');
  expect(referencePairs(save.mock.calls[0][0]).map(p => p.targetMidi)).toEqual([60]);
  expect(details()).toContain('尚未');
  await click('撤销删除');
  expect(save.mock.calls[1][0]).toEqual(saved);
  expect(details()).toContain('混声');
});

it('已恢复预设后，旧的撤销按钮不再生效', async () => {
  vi.spyOn(window,'confirm').mockReturnValue(true);
  await mount();
  await click('删除 C4 参考');
  await click('恢复预设');
  expect(container.textContent).not.toContain('撤销删除');
});

it('保存失败时不报告删除成功，原参考仍可操作', async () => {
  await mount(false);
  await click('删除 C4 参考');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('保存失败');
  expect(container.textContent).not.toContain('撤销删除');
  expect(container.textContent).toContain('删除 C4 参考');
});

async function capture(phase: string, strength: number, midi = 60) {
  const acoustics = {...new VocalAcousticAnalyzer().analyze(new Float32Array(4096),48000,0),
    rmsDb:-18, hnrDb:16+strength*8, cppDb:1+strength*2, h1h2RobustDb:16-strength*17,
    harmonicEnergyRatioDb:-12+strength*18, upperHarmonicRatioDb:-24+strength*18,
    spectralTiltDbPerOct:-14+strength*10};
  const register = new RegisterClassifier(preset).classify(acoustics,midi,.95,true);
  framesRef.current = Array.from({length:62}, (_,i) => ({
    timeSec:.25+i*.016,midiFloat:midi,frequencyHz:midiToHz(midi),voiced:true,
    ...midiToNoteInfo(midi),confidence:.95,loudnessDb:-18,engine:'swiftf0',acoustics,register,
  }));
  await click(phase);
  await act(async () => {vi.advanceTimersToNextTimer();});
}

it('已有目标音必须先确认覆盖，取消后仍可保存，写入失败不显示校准成功', async () => {
  vi.useFakeTimers();
  const dialog = vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const save = await mount(false);
  await capture('2. 舒适真声采集',1);
  await capture('3. 轻柔假声采集',0);
  await click('应用校准结果');
  expect(dialog).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  await click('应用校准结果');
  expect(save).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('保存失败');
  expect(container.textContent).not.toContain('校准已生效');
});

it('选 C4 实际唱高 60 音分时提示重采，不询问覆盖也不写入', async () => {
  vi.useFakeTimers();
  const dialog = vi.spyOn(window,'confirm').mockReturnValue(true);
  const save = await mount();
  await capture('2. 舒适真声采集',1,60.6);
  await capture('3. 轻柔假声采集',0,60.6);
  await click('应用校准结果');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('50 音分');
  expect(dialog).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(container.textContent).toContain('C#4 · 含混声');
});

it('删除后微调成功会使此前的撤销记录失效', async () => {
  const save = await mount();
  await click('删除 C4 参考');
  const slider = container.querySelector<HTMLInputElement>('input[aria-label="真假声判定微调"]');
  if (!slider) throw new Error('缺少微调控件');
  await act(async () => {
    // 通过浏览器原生 setter 模拟用户操作，交给 React 处理 input 事件。
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(slider,'8');
    slider.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect(save.mock.calls[1][0]).toMatchObject({registerBias:.08, targetMidi:61});
  expect(container.textContent).not.toContain('撤销删除');
});
