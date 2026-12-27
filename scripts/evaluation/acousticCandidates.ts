// 仅供离线对照。没有文件名、设备、位置或真值输入，也不返回可存入录音库的 PitchFrame。
import { quantile, spans } from '../../src/audio/weakRecovery';
export { gainForWeakFile, recoverWeak } from '../../src/audio/weakRecovery';
import { RealFFT } from '../../src/audio/dsp/fft';
import type { AcousticFeatures, PitchFrame, RegisterEstimation, VocalRegister } from '../../src/audio/types';

export type Probe = Pick<PitchFrame,'voiced'|'frequencyHz'|'confidence'> & {
  register: Pick<RegisterEstimation,'register'|'confidence'|'uncertain'>;
  acoustics: Pick<AcousticFeatures,'clipped'|'rmsDb'|'cppDb'|'cppBandHz'|'hnrDb'|'harmonicsDb'|'noiseRatioDb'>;
};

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
