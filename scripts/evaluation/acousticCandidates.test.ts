import { expect, it } from 'vitest';
import { gainForWeakFile, recoverWeak, reviewRoom, summarize, type Probe } from './acousticCandidates';

function probes(n=30):Probe[] {
  return Array.from({length:n},(_,i)=>({
    frequencyHz:260+Math.sin(i), voiced:true, confidence:.98,
    register:{register:'falsetto', uncertain:i===4, confidence:.92},
    acoustics:{rmsDb:-24+3*Math.cos(i),cppDb:1.12,cppBandHz:8000,hnrDb:22,
      harmonicsDb:[-20,-28+Math.sin(i),-31-Math.sin(i),-33,-35,-36],noiseRatioDb:-38}
  }));
}
const rich=Float32Array.from({length:22050},(_,i)=>{
  let x=0;
  for (let k=1;k<=28;k++) x+=.01*Math.sin(2*Math.PI*i*k*260/44100);
  return x;
});
it('不靠音高或电平把纯音变为胸声，保留原标签和待确认',()=>{
  const input=probes();
  const pure=rich.map((_,i)=>.1*Math.sin(2*Math.PI*i*260/44100));
  expect(summarize(reviewRoom(input,pure,44100,'male','harmonics')).pred).toBe('falsetto');
  const votes=reviewRoom(input,rich,44100,'male','harmonics');
  expect(summarize(votes)).toMatchObject({pred:'chest',strong:0,uncertain:1});
  expect(input[0].register.register).toBe('falsetto');
  expect(input[0].register.confidence).toBe(.92);
});
it('避开窄带、削波、噪声、气声和不稳定边界，不跨静音拼接短音',()=>{
  const run=(p:Probe[],rate=44100)=>summarize(reviewRoom(p,rich,rate,'female','harmonics')).counts;
  expect(run(probes(),8000).chest).toBeUndefined();
  const split=probes(23);
  split[11].voiced=false;
  expect(run(split).chest).toBeUndefined();
  for(const patch of [{clipped:true},{noiseRatioDb:-6},{cppDb:.2},{rmsDb:-30}]) {
    const p=probes();
    for(const f of p) Object.assign(f.acoustics,patch);
    expect(run(p).chest).toBeUndefined();
  }
  const p=probes();
  p[6].register.register='breathy';
  expect(run(p).breathy).toBe(1);
  for (const [i,f] of p.entries()) f.frequencyHz=200+10*i;
  expect(run(p).chest).toBeUndefined();
});
it('弱输入增益有上限，规避短脉冲、静音、满幅瞬变和正常电平',()=>{
  const weak=rich.map((x,i)=>x*.01*(1+.25*Math.sin(i*.0005)));
  const copy=weak.slice();
  expect(gainForWeakFile(weak,44100)).toBeGreaterThan(12);
  expect(gainForWeakFile(weak,44100)).toBeLessThanOrEqual(24);
  expect(weak).toEqual(copy);
  expect(gainForWeakFile(weak.subarray(0,900),44100)).toBe(0);
  expect(gainForWeakFile(rich,44100)).toBe(0);
  expect(gainForWeakFile(new Float32Array(22050),44100)).toBe(0);
  weak[40]=1;
  expect(gainForWeakFile(weak,44100)).toBe(0);
});
it('仅有转速起伏的稳态机械声不触发补检',()=>{
  const motor=Float32Array.from({length:12000},(_,i)=>{
    const t=i/16000, p=2*Math.PI*120*t+.45*Math.sin(5*Math.PI*t);
    return .0008*(Math.sin(p)+.5*Math.sin(2*p)+.33*Math.sin(3*p));
  });
  expect(gainForWeakFile(motor,16000)).toBe(0);
});
it('只补连续可信的漏检，保护原有频率并抑制恒音和缺少泛音的干扰',()=>{
  const before=probes();
  for(const f of before) f.voiced=false;
  before[3].voiced=true;
  before[3].frequencyHz=261;
  const after=probes();
  const rescued=recoverWeak(before,after);
  expect(summarize(rescued).voiced).toBe(30);
  expect(rescued[3]).toBe(before[3]);
  expect(before[0].voiced).toBe(false);
  for(const f of after) f.frequencyHz=200;
  expect(summarize(recoverWeak(before,after)).voiced).toBe(1);
  const sine=probes();
  for(const f of sine) f.acoustics.harmonicsDb=[-24,-85,-85,-85];
  expect(summarize(recoverWeak(before,sine)).voiced).toBe(1);
  expect(()=>recoverWeak(before,[])).toThrow();
});
it('振幅调制的机械声即便出现音高波动，谐波相对形状固定时也不补帧',()=>{
  const before=probes(), boosted=probes();
  for (const f of before) f.voiced=false;
  for(const [i,f] of boosted.entries()) {
    f.acoustics.harmonicsDb=[-21,-27,-30,-33].map(x=>x+3*Math.sin(i));
  }
  expect(summarize(recoverWeak(before,boosted)).voiced).toBe(0);
});
it('按有声原始类别投票，平票按首次出现，空文件单列',()=>{
  const p=probes(3);
  p[1].register.register='chest';
  p[2].voiced=false;
  expect(summarize(p)).toMatchObject({pred:'falsetto',voiced:2,frames:3});
  expect(summarize([]).pred).toBe('missing');
});
