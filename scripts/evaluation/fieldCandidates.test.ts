import { it, expect } from 'vitest';
import { conservativeReview, guardMale, localGain, type FieldFrame } from './fieldCandidates';
import { gainForWeakFile, summarize } from './acousticCandidates';

function phrase():FieldFrame[] {
  return Array.from({length:28},(_,i)=>({
    voiced:true, frequencyHz:330+Math.sin(i), confidence:.97,
    register:{register:'chest',confidence:.96,uncertain:i===2},
    acoustics:{rmsDb:-28+3*Math.sin(i),cppDb:1.4,cppBandHz:8000,hnrDb:23,
      noiseRatioDb:-32,h1h2RobustDb:6, harmonicEnergyRatioDb:-1,upperHarmonicRatioDb:-14,
      harmonicsDb:[-20,-28,-33,-39]}
  }));
}

it('稳定男声以基频为主且高次谐波偏弱时复核胸声，保留待确认与输入',()=>{
  const p=phrase();
  expect(summarize(guardMale(p,p,'male'))).toMatchObject({pred:'falsetto',uncertain:1,strong:0});
  expect(summarize(p)).toMatchObject({pred:'chest',strong:27});
  expect(guardMale(p,p,'female')).toEqual(p);
  expect(()=>guardMale(p,[],'male')).toThrow();
});

it('音高或电平不单独决定声区，不覆盖混声、气声和不连续帧',()=>{
  for (const patch of [{h1h2RobustDb:-5},{hnrDb:6},{harmonicEnergyRatioDb:8},
    {upperHarmonicRatioDb:0},{noiseRatioDb:-5},{clipped:true},{rmsDb:-65}]) {
    const p=phrase();
    for (const f of p) Object.assign(f.acoustics,patch);
    expect(guardMale(p,p,'male')).toEqual(p);
  }
  const p=phrase();
  p[2].register.register='strong_mix';
  p[4].register.register='breathy';
  const out=guardMale(p,p,'male');
  expect(out[2]).toEqual(p[2]);
  expect(out[4]).toEqual(p[4]);
  for(let i=0;i<p.length;i+=8) p[i].voiced=false;
  expect(guardMale(p,p,'male')).toEqual(p);
});

it('整段含强音时局部弱音可单独提升，强音、静音、原始采样和长度不变',()=>{
  const x=Float32Array.from({length:48000},(_,i)=>Math.sin(2*Math.PI*220*i/16000)*
    (i<16000 ? .1 : i<32000 ? .001*(1+.4*Math.sin(i/1200)) : 0));
  const original=x.slice();
  expect(gainForWeakFile(x,16000)).toBe(0);
  const y=localGain(x,16000);
  expect(y).not.toBeNull();
  if(!y) throw Error('没有得到候选输入');
  expect(y.length).toBe(x.length);
  expect(y.slice(0,16000)).toEqual(x.slice(0,16000));
  expect(y.slice(32000)).toEqual(x.slice(32000));
  expect(Math.abs(y[24100])).toBeGreaterThan(Math.abs(x[24100])*3);
  expect(x).toEqual(original);
});

it('保守复核保护男声高置信假声，胸声只在整段存在冲突时重判',()=>{
  const a=phrase();
  const flipped=phrase();
  for (const f of flipped) f.register.register='falsetto';
  expect(conservativeReview(a,flipped,'male')).toEqual(a);
  for (const f of a.slice(0,10)) f.register.uncertain=true;
  expect(conservativeReview(a,flipped,'male')[1].register.register).toBe('falsetto');
  const safe=conservativeReview(flipped,a,'male');
  expect(safe[0].register.register).toBe('falsetto');
  expect(safe[2].register.register).toBe('chest');
  expect(conservativeReview(flipped,a,'female')).toEqual(a);
});
it('孤立脉冲、极短片段、恒定谐波干扰、强输入均不放大',()=>{
  const click=new Float32Array(44100);
  click[22050]=.01;
  expect(localGain(click,44100)).toBeNull();
  expect(localGain(click.subarray(0,300),44100)).toBeNull();
  for (const a of [.1,.001]) {
    expect(localGain(click.map((_,i)=>a*Math.sin(2*Math.PI*i*200/44100)),44100)).toBeNull();
  }
});
