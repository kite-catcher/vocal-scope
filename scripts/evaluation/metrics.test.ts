import { describe, it, expect } from 'vitest';
import { parseF0, score, rates, type Observation } from './metrics';

const observed = (timeSec: number, frequencyHz: number): Observation => ({
  timeSec, frequencyHz, voiced: frequencyHz > 0,
  register: {register: 'falsetto', uncertain: false, confidence: .95, breathinessScore: 83},
});

describe('alpha 评测口径', () => {
  it('按参考时间就近匹配，缺失计漏检，重复八度不计音准命中', () => {
    const frames = [observed(0, 220), observed(.016, 440), observed(.032, 0), observed(.048, 110)];
    const ref = parseF0('0.001,220\n0.015,220\n0.032,220\n0.048,0\n0.064,440');
    const result = score(frames, ref, []);
    expect(result).toMatchObject({pitched:4, correctPitch:1, missed:2, octave:1, silent:1, falseVoice:1});
    expect(rates(result)).toMatchObject({pitchAccuracy:.25, missedRate:.5, falseAlarm:1, registerAccuracy:null});
  });
  it('无音高真值不生成精度，气声可以和声区并存，区间左闭右开', () => {
    const report = score([observed(0, 220), observed(.016, 220), observed(.032, 220)], [], [
      {start:0,end:.016,register:'chest',breathy:true}, {start:.016,end:.032,breathy:false},
    ]);
    expect(report).toMatchObject({labelled:1, correctRegister:0, strong:1, wrongStrong:1,
      breathPositive:1, breathDetected:1, breathNegative:1, breathFalse:1});
    expect(rates(report)).toMatchObject({pitchAccuracy:null, highConfidenceError:1});
  });
  it('混声两种亚型合并评估，待确认不进高置信分母', () => {
    const f = observed(0, 300);
    f.register.register = 'light_mix';
    f.register.uncertain = true;
    const result = score([f], [], [{start:0,end:.02,register:'mix'}]);
    expect(result).toMatchObject({correctRegister:1, uncertain:1, strong:0});
    expect(rates(result).highConfidenceError).toBeNull();
  });
  it.each(['', '0,220\n0,221','0,-1','0,','0,NaN','0,440,extra','-1,20','1,55\n0,60'])('拒绝损坏标注 %s', data => {
    expect(() => parseF0(data)).toThrow();
  });
});
