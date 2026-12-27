import { expect, it } from 'vitest';
import { summarize, type Probe } from './acousticCandidates';
import { decide, reviewNote, spectrum } from './noteReview';

const thin={drop:15, contrast:8, change:-10, peakTilt:-23, tilt:-16};
const full={drop:16, contrast:15, change:-2, peakTilt:-15, tilt:-6};

it('双向复核要求多项证据，缺证据时保留原票',()=>{
  expect(decide('chest', thin)).toBe('falsetto');
  expect(decide('falsetto', full)).toBe('chest');
  // 窄峰相对噪声突出，但与低频相比能量仍弱。两种谱倾斜证据冲突时保留原票。
  expect(decide('falsetto',{...full,peakTilt:-30})).toBe('falsetto');
  expect(decide('chest',{...thin,tilt:-6})).toBe('chest');
  for(const patch of [{drop:11},{change:-7},{peakTilt:-19}])
    expect(decide('chest',{...thin,...patch})).toBe('chest');
  for(const patch of [{contrast:11},{change:-4},{tilt:-10}])
    expect(decide('falsetto',{...full,...patch})).toBe('falsetto');
  expect(decide(summarize([]).pred,full)).toBe('missing');
  for(const label of ['light_mix','strong_mix','breathy'] as const)
    for(const features of [thin,full]) expect(decide(label,features)).toBe(label);
});

function waveform(rate:number) {
  return Float32Array.from({length:rate/2},(_,i)=>{
    let x=0;
    for(let k=1;k<=22;k++) x+=Math.sin(2*Math.PI*320*i*k/rate)/k;
    return x*.15;
  });
}

it('相对谐波谱在不同电平下保持一致，并拒绝越界和静音',()=>{
  for(const rate of [16000,22050,44100,48000]){
    const x=waveform(rate);
    const a=spectrum(x,rate,320), b=spectrum(x.map(v=>v*.25),rate,320);
    expect(a?.drop).toBeCloseTo(20*Math.log10(3),0);
    expect(a?.contrast).toBeGreaterThan(15);
    expect(b?.tilt).toBeCloseTo(a!.tilt,3);
    expect(spectrum(x,rate,950)).toBeNull();
    expect(spectrum(x.subarray(0,100),rate,320)).toBeNull();
    expect(spectrum(x.fill(0),rate,320)).toBeNull();
  }
});

function note():Probe[]{
  return Array.from({length:31},()=>({
    voiced:true,frequencyHz:320,confidence:.93,register:{register:'chest',confidence:.8},
    acoustics:{cppBandHz:8000,noiseRatioDb:-33,cppDb:1,hnrDb:20,harmonicsDb:[],rmsDb:-20}
  }));
}

it('只复核男声稳定单音，原帧与音频不变',()=>{
  const x=waveform(44100), p=note();
  expect(reviewNote(x,44100,p,'male').features).not.toBeNull();
  expect(reviewNote(x,44100,p,'female').features).toBeNull();
  expect(p).toEqual(note());
  expect(x).toEqual(waveform(44100));
  for(const edit of [
    (f:Probe)=>{ f.voiced=false; },
    (f:Probe)=>{ f.acoustics.clipped=true; },
    (f:Probe)=>{ f.frequencyHz=350; },
    (f:Probe)=>{ f.confidence=.4; },
    (f:Probe)=>{ f.acoustics.noiseRatioDb=-12; }
  ]){
    const broken=note();
    edit(broken[15]);
    expect(reviewNote(x,44100,broken,'male').features).toBeNull();
  }
  p.slice(0,16).forEach(f=>{ f.register.register='light_mix'; });
  expect(reviewNote(x,44100,p,'male').features).toBeNull();
});
