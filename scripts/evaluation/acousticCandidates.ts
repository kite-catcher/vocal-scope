// 仅供离线对照。没有文件名、设备、位置或真值输入，也不返回可存入录音库的 PitchFrame。
import { RealFFT } from '../../src/audio/dsp/fft';
import type { AcousticFeatures, PitchFrame, RegisterEstimation, VocalRegister } from '../../src/audio/types';

export type Probe = Pick<PitchFrame,'voiced'|'frequencyHz'|'confidence'> & {
  register: Pick<RegisterEstimation,'register'|'confidence'|'uncertain'>;
  acoustics: Pick<AcousticFeatures,'clipped'|'rmsDb'|'cppDb'|'cppBandHz'|'hnrDb'|'harmonicsDb'|'noiseRatioDb'>;
};

function quantile(data:number[],q=.5) {
  const a=data.slice().sort((x,y)=>x-y);
  const i=(a.length-1)*q, j=Math.floor(i);
  return a[j]+(a[Math.ceil(i)]-a[j])*(i-j);
}

export function summarize(frames:Probe[]) {
  const v=frames.filter(f=>f.voiced);
  const tally=new Map<VocalRegister,number>();
  const strongCounts:Partial<Record<VocalRegister,number>>={};
  let strong=0;
  for (const {register:r} of v) {
    tally.set(r.register,(tally.get(r.register)??0)+1);
    if (!r.uncertain && r.confidence>=.8) {
      strong++;
      strongCounts[r.register]=(strongCounts[r.register]??0)+1;
    }
  }
  const pred=[...tally].sort((a,b)=>b[1]-a[1])[0]?.[0]??'missing';
  const hz=v.map(f=>f.frequencyHz).sort((a,b)=>a-b);
  return {pred,counts:Object.fromEntries(tally),frames:frames.length,voiced:v.length,
    uncertain:v.filter(f=>f.register.uncertain).length,strong,strongCounts,medianHz:hz[hz.length>>1]??null};
}

// SwiftF0 步长 16 ms。只在连续的稳定发声内比较，不跨越低置信、静音或大跳。
function* spans(frames:Probe[],usable:(f:Probe)=>boolean) {
  let start=0;
  while(start<frames.length) {
    if (!usable(frames[start])) {start++; continue;}
    let end=start+1;
    while(end<frames.length && end-start<32 && usable(frames[end]) &&
      Math.abs(Math.log2(frames[end].frequencyHz/frames[start].frequencyHz))<1/12) end++;
    yield {start,part:frames.slice(start,end)};
    start=end;
  }
}

// 比较各谐波与其两侧间隙，减少对基频绝对强度或个别共振峰的依赖。
function upperPeaks(y:Float32Array,rate:number,hz:number) {
  const n=2**Math.round(Math.log2(rate*.093));
  const limit=Math.min(7900,rate/2-5*rate/n);
  const last=Math.floor(limit/(1.07*hz))-1;
  if (last<8 || hz*n/rate<16) return false;
  const fft=new RealFFT(n);
  const bins=new Float64Array(n/2+1), power=new Float64Array(n/2+1);
  const levels:number[][]=[], contrasts:number[][]=[];
  const db=(i:number)=>10*Math.log10(Math.max(power[i],1e-14));
  const peak=(center:number,radius=3)=>{
    let best=Math.round(center);
    for(let i=Math.max(1,Math.ceil(center-radius));i<=Math.min(n/2,center+radius);i++) {
      if(power[i]>power[best]) best=i;
    }
    return best;
  };
  for (let i=0;i+n<=y.length;i+=Math.floor(n/5)) {
    fft.analyzeMagnitude(y.subarray(i,i+n),bins,power);
    const expected=hz*n/rate;
    let step=expected, best=-Infinity;
    for(let k=1;k<=3;k++) {
      const index=peak(k*expected,k*expected*.065);
      if (db(index)>best) {best=db(index);step=index/k;}
    }
    const level=[],contrast=[];
    for(let k=2;k<=last;k++) {
      const at=db(peak(Math.round(k*step)));
      const gap=(db(peak(Math.round((k-.5)*step)))+db(peak(Math.round((k+.5)*step))))/2;
      level.push(at);
      contrast.push(at-gap);
    }
    levels.push(level);
    contrasts.push(contrast);
  }
  if (levels.length<4) return false;
  const low=[], high=[], prominence=[];
  for(let k=2;k<=last;k++) {
    const level=quantile(levels.map(row=>row[k-2]));
    if (k*hz<=3500) low.push(level);
    else {
      high.push(level);
      prominence.push(quantile(contrasts.map(row=>row[k-2])));
    }
  }
  if (!low.length || high.length<4) return false;
  const mean=prominence.reduce((a,b)=>a+b,0)/prominence.length;
  return mean>=14 || (mean>=11 && quantile(high)-quantile(low)>=-12);
}

export function reviewRoom(frames:Probe[],samples:Float32Array,rate:number,preset:'male'|'female',
  mode:'cpp'|'harmonics') {
  const result=frames.slice();
  if (rate<16000) return result;
  const valid=(f:Probe)=>f.voiced && f.confidence>=.65 && !f.acoustics.clipped &&
    f.acoustics.cppBandHz===8000 && (f.acoustics.noiseRatioDb??0)<-18;
  for(const {start,part} of spans(frames,valid)) {
    if (part.length<14 || !part.some(f=>f.register.register==='falsetto')) continue;
    const levels=part.map(f=>f.acoustics.rmsDb);
    if (quantile(levels,.75)-quantile(levels,.25)<1.5) continue;
    const cpp=quantile(part.map(f=>f.acoustics.cppDb))/(preset==='male'?1.2:.95);
    if (cpp<(mode==='cpp' ? .85 : .8)) continue;
    if (mode==='harmonics') {
      const window=samples.subarray(Math.round(start*.016*rate),Math.round((start+part.length)*.016*rate));
      if (!upperPeaks(window,rate,quantile(part.map(f=>f.frequencyHz)))) continue;
    }
    part.forEach((f,i)=>{
      if(f.register.register==='falsetto') {
        result[start+i]={...f,register:{...f.register,register:'chest',confidence:Math.min(.65,f.register.confidence)}};
      }
    });
  }
  return result;
}

export function gainForWeakFile(samples:Float32Array,rate:number) {
  const width=Math.max(1,Math.round(rate*.04)), levels=[];
  let peak=0, energy=0;
  for (let i=0;i<samples.length;i++) {
    peak=Math.max(peak,Math.abs(samples[i]));
    energy+=samples[i]**2;
    if ((i+1)%width===0) {
      levels.push(10*Math.log10(Math.max(energy/width,1e-12)));
      energy=0;
    }
  }
  if (levels.length<5 || !peak) return 0;
  const db=quantile(levels,.9);
  if (db>=-48 || db< -80) return 0;
  // 100 ms 覆盖整周期工频。剔除长时间保持同一能量的机械声和谐波干扰。
  const step=Math.max(1,Math.round(rate*.02)), envelope=[];
  let windowPower=0;
  for (let i=0;i<samples.length;i++) {
    windowPower+=samples[i]**2;
    if (i>=5*step) windowPower-=samples[i-5*step]**2;
    if (i+1>=5*step && (i+1)%step===0) envelope.push(10*Math.log10(Math.max(1e-12,windowPower/(5*step))));
  }
  if (envelope.length<2 || quantile(envelope,.75)-quantile(envelope,.25)<.15) return 0;
  return Math.max(0,Math.min(24,-40-db,20*Math.log10(.95/peak)));
}

// 原分析结果优先。二次分析只在存在连续周期和多个泛音时补充空帧。
export function recoverWeak(before:Probe[],boosted:Probe[]) {
  if (before.length!==boosted.length) throw Error('两次分析帧数不一致');
  const result=before.slice();
  const valid=(f:Probe)=>f.voiced && !f.acoustics.clipped && f.confidence>=.65 && f.acoustics.hnrDb>=6;
  for (const {start,part} of spans(boosted,valid)) {
    if (part.length<7) continue;
    const pitch=part.map(f=>f.frequencyHz);
    const swing=1200*Math.log2(quantile(pitch,.9)/quantile(pitch,.1));
    if (swing<5) continue;
    const supported=part.filter(f=>{
      const h=f.acoustics.harmonicsDb;
      const top=Math.max(...h);
      return h.filter(x=>x>=top-32).length>=3;
    });
    if (supported.length<part.length*.6) continue;
    // 振幅和转速都可变化。去掉共用电平后，前三阶的相对形状仍完全固定时不补帧。
    const shapes=part.map(f=>{
      const h=f.acoustics.harmonicsDb.slice(0,3);
      const mean=h.reduce((s,x)=>s+x,0)/3;
      return h.map(x=>x-mean);
    });
    const spread=[0,1,2].map(i=>{
      const level=shapes.map(h=>h[i]);
      return quantile(level,.75)-quantile(level,.25);
    });
    if (!(quantile(spread)>=.25)) continue;
    part.forEach((f,i)=>{
      if (!before[start+i].voiced) result[start+i]=f;
    });
  }
  return result;
}
