import { describe, expect, it } from 'vitest';
import { buildCalibrationFromSamples, DEFAULT_CALIBRATION_PROFILES, RegisterClassifier, referencePairs, removeCalibrationTarget } from '../dsp/registerClassifier';
import { calibrationRun, slideTransition, hasNoiseInterference } from '../dsp/calibration';
import { VocalAcousticAnalyzer } from '../dsp/vocalAcoustics';
import type { PitchFrame } from '../types';

const preset = DEFAULT_CALIBRATION_PROFILES[0];
const empty = new VocalAcousticAnalyzer().analyze(new Float32Array(4096),48000,0);
const vowel = (strength:number) => ({
  ...empty,rmsDb:-18,hnrDb:16+strength*8,cppDb:1+strength*2,h1h2RobustDb:16-strength*17,
  harmonicEnergyRatioDb:-12+strength*18,upperHarmonicRatioDb:-24+strength*18,spectralTiltDbPerOct:-14+strength*10,
});
const sustain = (strength:number, midiFloat=60) => Array.from({length:55},(_,i)=>({
  midiFloat, acoustics:vowel(strength), timeSec:i*.016
}));
const glide = Array.from({length:80},(_,i)=>({
  midiFloat:57+i*.15, timeSec:i*.016, acoustics:vowel(i<40?1:0)
}));
const classify = (s:number) => new RegisterClassifier(preset).classify(vowel(s),60,.96,true);
const frames:PitchFrame[] = sustain(1).map(f => ({
  ...f, voiced:true, confidence:.94,frequencyHz:262,noteName:'C4',cents:0,loudnessDb:-18,
  engine:'swiftf0',register:classify(1),
}));

describe('个人校准',()=>{
  it('排除示范、低置信度、削波与输入缺口，只取连续稳态音',()=>{
    const stream=frames.map((f,i)=>({...f,confidence:i===25?.42:.94,acoustics:{...f.acoustics,clipped:i===31}}));
    expect(calibrationRun(stream,.32,60)).toHaveLength(23);
    expect(calibrationRun(frames,.32,64)).toHaveLength(0);
    expect(calibrationRun(frames,.32,60)).toHaveLength(35);
    expect(calibrationRun([...frames.slice(0,12),...frames.slice(28)],0,60)).toHaveLength(27);
  });
  it('同音校准保留已有音域，个人混声须与两端可分',()=>{
    const prev={...preset, minMidi:39,maxMidi:82};
    const result=buildCalibrationFromSamples(prev,[-62],sustain(1),sustain(0),[],sustain(.5));
    expect(result.accepted).toBe(true);
    expect(result.profile).toMatchObject({minMidi:39,maxMidi:82,paired:true});
    expect(result.profile.mixRef?.midi).toBe(60);
    const c=new RegisterClassifier(result.profile);
    expect(c.classify(vowel(.5),60,.98,true).register).toMatch(/mix/);
    const bad=buildCalibrationFromSamples(prev,[],sustain(1),sustain(0),[],sustain(1));
    expect(bad.profile.mixRef).toBeUndefined();
    expect(bad.warnings.join('')).toContain('混声');
  });
  it('音高本身不能强制把明亮真声标成强混',()=>{
    expect(new RegisterClassifier(preset).classify(vowel(1),72,.95,true).register).toBe('chest');
  });
  it('遇到削波或相互矛盾的声学线索，标为待确认',()=>{
    const c=new RegisterClassifier(preset);
    expect(c.classify({...vowel(1),clipped:true},60,.96,true).uncertain).toBe(true);
    expect(c.classify({...vowel(1),cppDb:.4,hnrDb:10},60,.96,true).uncertain).toBe(true);
  });
  it('沿时间查找持续的上行换声，排除跳进、断点和单帧噪声',()=>{
    expect(slideTransition(glide)).toBeCloseTo(63,0);
    expect(slideTransition(glide.map((s,i)=>({...s, timeSec:s.timeSec+(i>=40?2:0)})))).toBeNull();
    expect(slideTransition(glide.map((s,i)=>({...s, midiFloat:s.midiFloat+(i>=40?12:0)})))).toBeNull();
    expect(slideTransition(glide.map((s,i)=>({...s,acoustics:vowel(i===40?0:1)})))).toBeNull();
    expect(slideTransition([...glide].reverse())).toBeNull();
  });
  it('滑音不一致时保留原换声区，重复过渡后才更新',()=>{
    const run=(second:typeof glide)=>buildCalibrationFromSamples(preset,[],sustain(1),sustain(0),glide,[],second);
    expect(run(glide).profile.passaggioSource).toBe('repeated');
    expect(run(glide.map(f=>({...f,midiFloat:f.midiFloat+5}))).profile.passaggioLowMidi).toBe(preset.passaggioLowMidi);
  });
});

describe('V1.5 声区稳定性', () => {
  it('相同信号跨采样率保持谐波、周期性和倒谱一致', () => {
    const analyzer = new VocalAcousticAnalyzer();
    for (const hz of [146.83, 261.63, 392]) {
      const data = [48000, 44100, 22050].map(rate => {
        const x = Float32Array.from({length: Math.round(rate * .08)}, (_, i) => {
          let sample = 0;
          for (let k = 1; k <= 10; k++) sample += .22 * Math.sin(2*Math.PI*hz*k*i/rate) / k;
          return sample + .001*Math.sin(2*Math.PI*1717*i/rate);
        });
        return analyzer.analyze(x, rate, hz);
      });
      for (const key of ['cppDb','hnrDb','harmonicEnergyRatioDb','upperHarmonicRatioDb'] as const) {
        const values = data.map(v => v[key]);
        expect(Math.max(...values) - Math.min(...values), key + ' ' + hz + ' ' + values).toBeLessThan(.5);
      }
    }
  });

  it('低音区保持强谐波和弱谐波的区分，不能仅凭低音判断真声', () => {
    const analyzer = new VocalAcousticAnalyzer();
    for (const hz of [82.41,110,146.83,196]) {
      for (const amps of [[1, .95,.8,.6,.4,.3,.2,.16],[1,.16,.04,.015,.008]]) {
        const x=Float32Array.from({length:4096},(_,i)=>amps.reduce((v,a,j) =>
          v+.16*a*Math.sin(2*Math.PI*(j+1)*hz*i/48000),0));
        const ac=analyzer.analyze(x,48000,hz);
        const estimate=new RegisterClassifier(preset).classify(ac,69+12*Math.log2(hz/440),.95,true);
        expect(estimate.register, String(hz)).toBe(amps[1]>.5?'chest':'falsetto');
        expect(ac.hnrDb, '无噪声谐波信号 '+hz).toBeGreaterThan(20);
      }
    }
  });

  it('录入顺序不会改变两个参考音之间的判断，旧档案仍可追加', () => {
    function add(p:typeof preset, midi:number, chest:number, falsetto:number) {
      return buildCalibrationFromSamples(p,[],sustain(chest,midi),sustain(falsetto,midi),[]).profile;
    }
    const a = add(add(preset,60,1,0),67,.8,.2);
    const b = add(add(preset,67,.8,.2),60,1,0);
    for (const n of [60,62.5,65,67]) {
      const test=(p:typeof preset)=>new RegisterClassifier(p).classify(vowel(.6),n,.94,true);
      expect(test(a).chestRatio).toBeCloseTo(test(b).chestRatio,5);
    }
    expect(a.otherPairs).toHaveLength(1);
    expect(add(a,60,1,0).otherPairs).toHaveLength(1);
  });

  it('背景噪声掩盖谐波时不确认混声，低音高置信度同样降级', () => {
    const p=buildCalibrationFromSamples(preset,[],sustain(1),sustain(0),[],sustain(.5)).profile;
    const clf=new RegisterClassifier(p);
    const masked={...vowel(.5),noiseRatioDb:-18,hnrDb:7};
    expect(clf.classify(masked,60,.95,true)).toMatchObject({personalMix:false,uncertain:true});
    expect(clf.classify(vowel(.5),60,.6,true)).toMatchObject({personalMix:false,uncertain:true});
  });

  it('单个归一化峰不当作削波，连续平顶才触发', () => {
    const x = new Float32Array(4096);
    const analyzer = new VocalAcousticAnalyzer();
    x[2048] = 1;
    expect(analyzer.analyze(x,48000,220).clipped).toBe(false);
    x.fill(-1,2047,2050);
    expect(analyzer.analyze(x,48000,220).clipped).toBe(true);
  });

  it('新音高保留旧的同音校准与混声，原音高重新采集只替换该点', () => {
    const a=buildCalibrationFromSamples(preset,[],sustain(1),sustain(0),[],sustain(.5)).profile;
    const b=buildCalibrationFromSamples(a,[],sustain(.8,67),sustain(.1,67),[]).profile;
    expect(new RegisterClassifier(b).classify(vowel(.5),60,.95,true).personalMix).toBe(true);
    expect(new RegisterClassifier(b).classify(vowel(.5),67,.95,true).personalMix).toBe(false);
    const c=buildCalibrationFromSamples(b,[],sustain(1),sustain(0),[]).profile;
    expect(new RegisterClassifier(c).classify(vowel(.5),60,.95,true).personalMix).toBe(false);
  });

  it('不能将真假声交替片段的中位数作为混声，也不能确认削波或相互冲突的帧', () => {
    const make=(mix:typeof glide)=>buildCalibrationFromSamples(preset,[],sustain(1),sustain(0),[],mix);
    expect(make([...sustain(1),...sustain(0)]).profile.mixRef).toBeUndefined();
    const c=new RegisterClassifier(make(sustain(.5)).profile);
    expect(c.classify({...vowel(.5),clipped:true},60,.95,true).personalMix).toBe(false);
    expect(c.classify({...vowel(.5),harmonicEnergyRatioDb:7,upperHarmonicRatioDb:-26,
      h1h2RobustDb:17,spectralTiltDbPerOct:-4},60,.95,true).personalMix).toBe(false);
  });

  it('同音高两组声音关键信号无法分离时不覆盖已有档案', () => {
    const weak=sustain(0).map(f=>({...f,acoustics:{...vowel(1),harmonicEnergyRatioDb:-13}}));
    expect(buildCalibrationFromSamples(preset,[],sustain(1),weak,[]).accepted).toBe(false);
  });

  it('接受下行复核，拒绝短时音色波动、均匀渐变和相反的过渡方向', () => {
    const down=glide.map((s,i)=>({...glide[79-i],timeSec:s.timeSec}));
    const result=buildCalibrationFromSamples(preset,[],sustain(1),sustain(0),glide,[],down);
    expect(result.profile.passaggioSource).toBe('repeated');
    expect(slideTransition(glide.map((f,i)=>({...f,acoustics:vowel(i>=36 && i<46 ? 0 : 1)})))).toBeNull();
    expect(slideTransition(glide.map((f,i)=>({...f,acoustics:vowel(1-i/79)})))).toBeNull();
    expect(slideTransition(glide.map((f,i)=>({...f,acoustics:vowel(i<40?0:1)})))).toBeNull();
  });
});

describe('V1.5.2 多音高校准保护', () => {
  const add = (p: typeof preset, target: number, chest = target, falsetto = chest, mix?: number) =>
    buildCalibrationFromSamples(p, [], sustain(1, chest), sustain(0, falsetto), [],
      mix === undefined ? [] : sustain(.5, mix), [], target);
  const sharp = add(preset, 61, 61, 61, 61).profile;
  const profile = add(sharp, 60, 60.31).profile;

  it.each([[60.6, 60.6, undefined], [60, 59.5, undefined], [59.5, 60, undefined], [60, 60, 60.5]])(
    '偏离目标半音时不替换相邻的混声参考（真声 %s、假声 %s）', (a, b, m) => {
      const bad = add(sharp, 60, a, b, m);
      expect(bad.accepted).toBe(false);
      expect(bad.profile).toBe(sharp);
      expect(bad.warnings.join('')).toContain('重采');
    });

  it('按所选音替换，保留实测音高与相邻音的混声', () => {
    const saved = add(profile, 60, 59.52, 60.25);
    expect(saved.accepted).toBe(true);
    expect(saved.profile).toMatchObject({targetMidi: 60, chestRef: {midi: 59.52}});
    expect(referencePairs(saved.profile).map(p => p.targetMidi)).toEqual([60,61]);
    expect(saved.profile.otherPairs?.[0].mixRef).toEqual(sharp.mixRef);
  });

  it('旧档可继续校准，声学距离按实测音高计算', () => {
    const legacy = {...profile, targetMidi: undefined, otherPairs: [{...sharp, targetMidi: undefined}]};
    const read = referencePairs(legacy);
    expect(read.map(p => p.targetMidi)).toEqual([60,61]);
    expect(read[0].chestRef.midi).toBe(60.31);
    expect(add(legacy,61).profile.otherPairs?.[0]).toMatchObject({targetMidi:60});
    const measured = (p: typeof preset) => new RegisterClassifier(p).classify(vowel(.3), 60.2, .95, true);
    expect(measured(profile)).toEqual(measured({...profile, targetMidi: 59}));
  });

  it('删除单音只影响该组，删除最后一组回退到预设音色，保留底噪、偏移与音域', () => {
    const withEdit = {...profile, minMidi:39, registerBias:.08, noiseFloorDb:-73};
    const left = removeCalibrationTarget(withEdit, 60);
    expect(left).toMatchObject({targetMidi:61, paired:true, mixRef:sharp.mixRef});
    expect(referencePairs(withEdit)).toHaveLength(2);
    expect(removeCalibrationTarget(withEdit, 61)).toMatchObject({targetMidi:60, otherPairs:[]});
    expect(removeCalibrationTarget(withEdit, 67)).toBe(withEdit);
    const reset = removeCalibrationTarget(left, 61);
    expect(reset).toMatchObject({minMidi:39, registerBias:.08, noiseFloorDb:-73,
      paired:false, calibrated:false, chestRef:preset.chestRef, falsettoRef:preset.falsettoRef});
    expect(reset.mixRef).toBeUndefined();
    expect(referencePairs(reset)).toHaveLength(0);
  });
});

describe('底噪采集', () => {
  const silence = frames.map(f => ({...f, voiced:false, frequencyHz:0, midiFloat:0, loudnessDb:-65}));
  it('不因孤立片段或不连续的有声帧中止', () => {
    expect(hasNoiseInterference(silence.map((f,i) => i%2 ? f : frames[i]))).toBe(false);
    expect(hasNoiseInterference([...frames.slice(0,6), ...frames.slice(31,37)])).toBe(false);
  });
  it.each([100,120])('%d Hz 稳定嗡声不会锁死采集', hz => {
    const wave = Float32Array.from({length:4096},(_,i) => {
      const t=2*Math.PI*hz*i/48000;
      return .018*(Math.sin(t)+.18*Math.sin(2*t)+.06*Math.sin(3*t));
    });
    const acoustics = new VocalAcousticAnalyzer().analyze(wave,48000,hz);
    const buzz = frames.map(f=>({...f,frequencyHz:hz,midiFloat:69+12*Math.log2(hz/440),
      loudnessDb:acoustics.rmsDb, acoustics}));
    expect(hasNoiseInterference(buzz)).toBe(false);
  });
  it('持续发声时提示重测，兼顾低沉男声、弱声起音与持续稳定元音', () => {
    const low = frames.map((f,i) => ({...f,frequencyHz:87.3,midiFloat:41+.1*Math.sin(i),
      loudnessDb:-47,acoustics:vowel(.25)}));
    expect(hasNoiseInterference([...silence.slice(0,31), ...low.slice(31)])).toBe(true);
    expect(hasNoiseInterference(frames)).toBe(true);
  });
});
