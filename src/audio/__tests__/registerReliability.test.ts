import { describe, expect, it } from 'vitest';
import { getPresetByVoiceType, RegisterClassifier, registerLabel } from '../dsp/registerClassifier';
import { VocalAcousticAnalyzer } from '../dsp/vocalAcoustics';

const roomVoice = {
  ...new VocalAcousticAnalyzer().analyze(new Float32Array(4096),48000,0),
  rmsDb:-18, harmonicEnergyRatioDb:-2, h1h2RobustDb:5, upperHarmonicRatioDb:-14,
  spectralTiltDbPerOct:-10.5, hnrDb:13, cppDb:.5, cppBandHz:8000, noiseRatioDb:-46,
};

function estimate(midi:number, changes:Partial<typeof roomVoice>={}) {
  return new RegisterClassifier(getPresetByVoiceType('male')).classify({...roomVoice,...changes},midi,.95,true);
}

describe('家用麦克风与声区证据',()=>{
  it.each([52,55])('较低倒谱峰仍保留低阶谐波支持的真声倾向，MIDI %i',midi=>{
    const result = estimate(midi);
    expect(result.register).toBe('chest');
    expect(result.uncertain).toBe(false);
  });

  it('上方谐波衰减时不会仅因低 CPP 就自信地判为假声',()=>{
    const result=estimate(60,{harmonicEnergyRatioDb:0,h1h2RobustDb:3,
      upperHarmonicRatioDb:-19,spectralTiltDbPerOct:-13,cppDb:.65,hnrDb:14});
    expect(result.register).not.toBe('falsetto');
    expect(result.confidence).toBeLessThan(.8);
  });

  it.each([52,55,60])('同一房间的弱谐波信号仍能判为假声，MIDI %i',midi=>{
    expect(estimate(midi,{harmonicEnergyRatioDb:-10,h1h2RobustDb:14,
      upperHarmonicRatioDb:-26,spectralTiltDbPerOct:-15}).register).toBe('falsetto');
  });

  it('滚降下的短暂过渡不会一直覆盖随后稳定的低置信度倾向',()=>{
    const c=new RegisterClassifier(getPresetByVoiceType('male'));
    const steady={...roomVoice,harmonicEnergyRatioDb:-3,h1h2RobustDb:6.5};
    expect(c.classify({...steady,harmonicEnergyRatioDb:-5},55,.95,true).uncertain).toBe(true);
    for(let i=0;i<40;i++) c.classify(steady,55,.95,true);
    const held=c.classify(steady,55,.95,true);
    expect(held.register).toBe(estimate(55,steady).register);
    expect(held.confidence).toBeLessThan(.8);
  });

  it('低频偏暗且周期性较弱的女声假声不被低音先验推入混声',()=>{
    const ac={...roomVoice,harmonicEnergyRatioDb:-2,h1h2RobustDb:8,
      upperHarmonicRatioDb:-15,spectralTiltDbPerOct:-14,cppDb:.5,hnrDb:11};
    const result=new RegisterClassifier(getPresetByVoiceType('female')).classify(ac,57,.97,true);
    expect(result.register).toBe('falsetto');
  });

  it('高音只有少量低阶谐波时不把滚降当成真声证据',()=>{
    const ac={...roomVoice,harmonicEnergyRatioDb:0,h1h2RobustDb:4,
      upperHarmonicRatioDb:-26,spectralTiltDbPerOct:-15,cppDb:.42,hnrDb:12};
    const result=new RegisterClassifier(getPresetByVoiceType('female')).classify(ac,65,.96,true);
    expect(result.register).toBe('falsetto');
  });

  it('气声作为音色线索可见，低置信度、削波和掩蔽时优先待确认',()=>{
    const acoustics={...roomVoice,cppDb:.1,hnrDb:2};
    const register=estimate(55,acoustics);
    expect(register).toMatchObject({register:'breathy',uncertain:true});
    const frame={acoustics,register,confidence:.95};
    expect(registerLabel(frame)).toBe('气声倾向');
    expect(registerLabel({...frame,confidence:.5})).toBe('待确认');
    expect(registerLabel({...frame,acoustics:{...acoustics,clipped:true}})).toBe('待确认');
    expect(registerLabel({...frame,acoustics:{...acoustics,noiseRatioDb:-15}})).toBe('待确认');
  });

  it('削波和掩蔽仍然优先于倾向标签',()=>{
    expect(estimate(55,{clipped:true}).uncertain).toBe(true);
    expect(estimate(55,{noiseRatioDb:-17,hnrDb:8}).uncertain).toBe(true);
  });
});
