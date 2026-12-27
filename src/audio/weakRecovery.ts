import type { AcousticFeatures, PitchFrame } from './types';

// 与离线评测共用 R1/R2 判据。调用方负责保留原声电平和完整帧。
type WeakFrame = Pick<PitchFrame, 'voiced' | 'frequencyHz' | 'confidence'> & {
  acoustics: Pick<AcousticFeatures, 'clipped' | 'hnrDb' | 'harmonicsDb'>;
};

export function quantile(data:number[],q=.5) {
  const a=data.slice().sort((x,y)=>x-y);
  const i=(a.length-1)*q, j=Math.floor(i);
  return a[j]+(a[Math.ceil(i)]-a[j])*(i-j);
}

// SwiftF0 步长 16 ms。只在连续的稳定发声内比较，不跨越低置信、静音或大跳。
export function* spans<T extends Pick<PitchFrame, 'frequencyHz'>>(frames:T[],usable:(f:T)=>boolean) {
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
export function recoverWeak<T extends WeakFrame>(before:T[],boosted:T[],mask?:Uint8Array) {
  if (before.length!==boosted.length) throw Error('两次分析帧数不一致');
  const result=before.slice();
  const valid=(f:T)=>f.voiced && !f.acoustics.clipped && f.confidence>=.65 && f.acoustics.hnrDb>=6;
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
      if ((!mask || mask[start+i]) && !before[start+i].voiced) result[start+i]=f;
    });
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

/** 最多准备一次复检。全段不宜增益时，只尝试连续弱音区。 */
export function prepareWeakInput(samples: Float32Array, rate: number, frameCount: number) {
  const gain = gainForWeakFile(samples, rate);
  if (gain > 0) {
    const factor = 10 ** (gain / 20);
    return { samples: samples.map(v => v * factor), gain, mask: undefined };
  }
  const mask = new Uint8Array(frameCount);
  const boosted = localGain(samples, rate, mask);
  return boosted ? { samples: boosted, gain, mask } : null;
}
