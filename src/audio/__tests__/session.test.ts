import { describe, expect, it } from 'vitest';
import { captureGate, fileGate, reviewGate, shortcutFor, nativeSample, archiveDuration } from '../session';
import { VocalAudioEngine } from '../audioEngine';
import { makeTargets } from '../practice';
import { VOCAL_EXERCISES } from '../musicTheory';

describe('采集和存档', () => {
  it('44.1 kHz 连续裁剪 60 秒不累积取整误差', () => {
    let dropped = 0;
    for (let i = 0; i < 3750; i++) dropped += nativeSample(i+1, 44100) - nativeSample(i, 44100);
    expect(dropped).toBe(44100 * 60);
  });
  it('录制中换设备时各段保留时长，清屏不影响 WAV', async () => {
    const engine = new VocalAudioEngine();
    engine.startRecording();
    engine.appendRecording(new Float32Array(48000).fill(.25),48000);
    engine.stopMic(true);
    engine.appendRecording(new Float32Array(22050).fill(.5),44100);
    engine.appendRecording(new Float32Array(22050).fill(.5),44100);
    expect(engine.recordingTime()).toBeCloseTo(2,4);
    const wav = engine.stopRecording();
    expect(wav?.durationSec).toBeCloseTo(2,4);
    expect(wav?.sampleRate).toBe(48000);
    if (!wav) throw Error('WAV 缺失');
    const bytes = new DataView(await wav.audioBlob.arrayBuffer());
    expect(bytes.getUint32(40,true)).toBe(wav.audioBlob.size-44);
    expect(bytes.getInt16(44+60000*2,true)).toBe(16383);
  });
  it('旧版自录 WAV 时间轴损坏时仍使用原音频长度', () => {
    const audioBlob = new Blob([new Uint8Array(44 + 96000)]);
    expect(archiveDuration({ id: 'live-1', durationSec: -14, audioBlob, sampleRate: 48000 })).toBe(1);
    expect(archiveDuration({ id: 'rec-1', durationSec: 2, audioBlob, sampleRate: 48000 })).toBe(2);
  });
  it('复盘默认复用门限，用户可单独增强弱声', () => {
    const gate = captureGate(-42, 6);
    expect(gate).toBe(-36);
    expect(reviewGate(gate, false)).toBe(-36);
    expect(reviewGate(gate, true)).toBe(-60);
    expect(reviewGate(-64, true)).toBe(-64);
  });
  it('导入按文件估计门限，连续人声或静音不被当作高底噪', () => {
    const samples = new Float32Array(48000);
    expect(fileGate(samples, 48000)).toBe(-60);
    samples.fill(0.01);
    expect(fileGate(samples, 48000)).toBe(-60);
    samples.fill(0.002, 0, 12000);
    expect(fileGate(samples, 48000)).toBeCloseTo(-48, 0);
  });
});
describe('快捷键与练习', () => {
  it('复制、刷新、输入法、长按和按钮的空格都不触发', () => {
    for (const extra of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{isComposing:true},{repeat:true},{defaultPrevented:true},{target:{tagName:'TEXTAREA'}}]) {
      expect(shortcutFor({key:'c', ...extra})).toBeNull();
    }
    expect(shortcutFor({key:' ',target:{tagName:'BUTTON'}})).toBeNull();
    expect(shortcutFor({key:'c'})).toBe('clear');
    expect(shortcutFor({key:'r'})).toBe('record');
  });
  it('只使用开唱后的采样时间，错音重练保留原音长和音高', () => {
    const targets = makeTargets(VOCAL_EXERCISES[0],55,120,12);
    expect(targets).toHaveLength(9);
    expect(targets[0].startSec).toBe(12);
    expect(targets[8].endSec).toBe(17.25);
    expect(makeTargets(VOCAL_EXERCISES[0],55,120,0,4)).toEqual([{midi:62,startSec:0,endSec:0.75}]);
  });
});
