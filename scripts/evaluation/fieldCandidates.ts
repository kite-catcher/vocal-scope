// 离线 R2 复核。继续使用 R1 的弱音条件和补帧约束，不写回 PitchFrame。
import type { AcousticFeatures } from '../../src/audio/types';
import { gainForWeakFile, recoverWeak, reviewRoom, type Probe } from './acousticCandidates';

export type FieldFrame = Probe & {
  acoustics: Pick<AcousticFeatures,'h1h2RobustDb'|'harmonicEnergyRatioDb'|'upperHarmonicRatioDb'>;
};

function quantile(values:number[],p=.5) {
  const sorted=values.slice().sort((a,b)=>a-b);
  const i=(values.length-1)*p, j=Math.floor(i);
  return sorted[j]+(sorted[Math.ceil(i)]-sorted[j])*(i-j);
}

export function guardMale(source:FieldFrame[],r1:Probe[],preset:'male'|'female') {
  if (source.length!==r1.length) throw Error('声区候选帧数不一致');
  if (preset!=='male') return r1;
  const result=r1.slice();
  const usable=(f:FieldFrame)=>f.voiced && f.confidence>=.65 && !f.acoustics.clipped &&
    f.acoustics.cppBandHz===8000 && (f.acoustics.noiseRatioDb??0)<-18;
  for(let start=0,end=0;start<source.length;start=end) {
    end=start+1;
    if (!usable(source[start])) continue;
    while(end<source.length && end-start<32 && usable(source[end]) &&
      Math.abs(Math.log2(source[end].frequencyHz/source[start].frequencyHz))<1/12) end++;
    if (end-start<14) continue;
    const part=source.slice(start,end);
    // 只在原判胸声占多数的稳定段内检查，不把混声或气声整段抹平。
    if (part.filter(f=>f.register.register==='chest').length<=part.length/2) continue;
    const levels=part.map(f=>f.acoustics.rmsDb);
    if (quantile(levels,.75)-quantile(levels,.25)<1.5) continue;
    // 男声预设换声区下界 D4。周期强不等于胸声，要求多种相对谐波指标同时支持。
    if (quantile(part.map(f=>f.frequencyHz))<440*2**(-7/12) ||
        quantile(part.map(f=>f.acoustics.hnrDb))<20 ||
        quantile(part.map(f=>f.acoustics.h1h2RobustDb))<2 ||
        quantile(part.map(f=>f.acoustics.harmonicEnergyRatioDb))>2 ||
        quantile(part.map(f=>f.acoustics.upperHarmonicRatioDb))> -6) continue;
    for(let i=start;i<end;i++) {
      const f=r1[i];
      if (f.register.register==='chest') {
        result[i]={...f,register:{...f.register,register:'falsetto',confidence:Math.min(.65,f.register.confidence)}};
      }
    }
  }
  return result;
}

// 40 ms 分块寻找整段弱音。每块仍需通过 R1 的峰值与能量波动检查。
// 在局部区域两端各用 20 ms 过渡，保留前后正常电平的原采样。
function regions(x:Float32Array,rate:number) {
  const width=Math.round(.04*rate), eligible=[];
  if (width<1) throw Error('采样率无效');
  let start=-1;
  for (let i=0;i<=x.length;i+=width) {
    let power=0;
    const full=i+width<=x.length;
    if (full) for (let j=i;j<i+width;j++) power+=x[j]*x[j];
    const db=10*Math.log10(power/width);
    if (db>=-80 && db< -48) {
      if (start<0) start=i;
    } else if (start>=0) {
      const gain=gainForWeakFile(x.subarray(start,i),rate);
      if (gain>0) eligible.push({start,end:i,gain});
      start=-1;
    }
  }
  return eligible;
}

export function localGain(x:Float32Array,rate:number,mask?:Uint8Array) {
  const zones=regions(x,rate);
  if (!zones.length) return null;
  const result=x.slice();
  for (const {start,end,gain} of zones) {
    const factor=10**(gain/20);
    for(let i=start;i<end;i++) {
      const weight=Math.min(1,(i-start)/(.02*rate),(end-i-1)/(.02*rate));
      result[i]*=1+weight*(factor-1);
    }
    // 仅允许局部增益内部补帧，避免推理上下文影响相邻声音。
    if (mask) mask.fill(1,Math.ceil((start/rate+.02)/.016),Math.ceil((end/rate-.02)/.016));
  }
  return result;
}

export async function weakComparison(x:Float32Array,rate:number,base:Probe[],run:(y:Float32Array)=>Promise<Probe[]>) {
  const gain=gainForWeakFile(x,rate);
  if (gain>0) {
    const multiplier=10**(gain/20);
    const r1=recoverWeak(base,await run(x.map(v=>v*multiplier)));
    return {r1,r2:r1,gain,local:false};
  }
  const mask=new Uint8Array(base.length);
  const boosted=localGain(x,rate,mask);
  if (!boosted) return {r1:base,r2:base,gain,local:false};
  const added=recoverWeak(base,await run(boosted));
  return {r1:base,r2:base.map((f,i)=>mask[i] ? added[i] : f),gain,local:true};
}

/** 只把原本证据不足的男声假声帧交给 R1，胸声需在同音段内已有冲突。 */
export function conservativeReview(base:Probe[],candidate:Probe[],preset:'male'|'female') {
  if (base.length!==candidate.length) throw Error('保守复核帧数不一致');
  if (preset!=='male') return candidate;
  const result=base.slice();
  for(let i=0,j=0;i<base.length;i=j) {
    j=i+1;
    if (!base[i].voiced) continue;
    while(j<base.length && j-i<32 && base[j].voiced &&
      Math.abs(Math.log2(base[i].frequencyHz/base[j].frequencyHz))<1/12) j++;
    const conflicting=base.slice(i,j).filter(f=>f.register.uncertain ||
      f.register.register==='light_mix' || f.register.register==='strong_mix').length;
    for (let k=i;k<j;k++) {
      const r=base[k].register;
      if (r.register===candidate[k].register.register) continue;
      if (r.register==='falsetto' && (r.uncertain || r.confidence<.65)) result[k]=candidate[k];
      if (r.register==='chest' && j-i>=14 && conflicting>=.2*(j-i)) result[k]=candidate[k];
    }
  }
  return result;
}

export function roomComparison(x:Float32Array,rate:number,base:FieldFrame[],preset:'male'|'female') {
  const r1=reviewRoom(base,x,rate,preset,'harmonics');
  const r2=guardMale(base,r1,preset);
  return {r1,r2,guard:conservativeReview(base,r2,preset)};
}
