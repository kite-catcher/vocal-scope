// 仅复核离线短单音的多数票，不修改帧、校准或应用显示。
import { RealFFT } from '../../src/audio/dsp/fft';
import { summarize, type Probe } from './acousticCandidates';

type Vote=ReturnType<typeof summarize>['pred'];
type Evidence={drop:number; contrast:number; change:number; peakTilt:number; tilt:number};

export function decide(original:Vote, e:Evidence):Vote {
  // 同时要求高低频带的代表峰和总体衰减一致。中间区间刻意留空。
  if (original==='chest' && e.drop>=12 && e.change<=-8 && e.peakTilt<=-20 && e.tilt<=-12) return 'falsetto';
  if (original==='falsetto' && e.contrast>=12 && e.change>=-3 && e.tilt>=-9 && e.peakTilt>=-18) return 'chest';
  return original;
}

const mean=(x:number[])=>x.reduce((sum,v)=>sum+v,0)/x.length;
function median(x:number[]) {
  const ordered=x.slice().sort((a,b)=>a-b);
  return (ordered[(x.length-1)>>1]+ordered[x.length>>1])/2;
}

// 约 93 ms 一窗。以低次谐波的峰校正每窗基频，分别比较谐波与两侧间隙。
// 限制最高频率，避免频谱边缘、低采样率的带宽及高音谐波不足导致无效比较。
export function spectrum(x:Float32Array,rate:number,hz:number):Evidence|null {
  if (![16000,22050,44100,48000].includes(rate) || !Number.isFinite(hz) || hz<=0) return null;
  const n=2**Math.round(Math.log2(.093*rate)), expected=hz*n/rate;
  const last=Math.floor(Math.min(7600,.45*rate)/hz/1.08-.5);
  if (expected<14 || last<10 || x.length<n) return null;
  const fft=new RealFFT(n);
  const mag=new Float64Array(n/2+1), power=new Float64Array(mag.length);
  const level=Array.from({length:last},()=>[] as number[]);
  const contrast=level.map(()=>[] as number[]);
  const db=(i:number)=>10*Math.log10(Math.max(power[i],1e-18));
  function peak(center:number, radius=3) {
    let best=Math.round(center);
    for (let j=best-radius,end=best+radius;j<=end;j++) if(power[j]>power[best]) best=j;
    return best;
  }
  for(let i=0;i+n<=x.length;i+=n/4) {
    fft.analyzeMagnitude(x.subarray(i,i+n),mag,power);
    let bin=0, harmonic=0;
    for(let k=1;k<=3;k++) {
      const b=peak(k*expected,Math.floor(.07*expected));
      if (!bin || power[b]>power[bin]) {bin=b; harmonic=k;}
    }
    if (!(power[bin]>1e-14)) continue;
    const l=db(bin-1), m=db(bin), r=db(bin+1);
    // 对数谱抛物线插值只在局部峰上有效，平坦或单调区不外推。
    const offset=m>=l && m>=r && 2*m>l+r ? .5*(l-r)/(l-2*m+r) : 0;
    const step=(bin+offset)/harmonic;
    if (Math.abs(step/expected-1)>.08 || (last+.5)*step+4>=power.length) continue;
    for(let k=1;k<=last;k++) {
      const at=db(peak(k*step));
      const gap=(db(peak((k-.5)*step))+db(peak((k+.5)*step)))/2;
      level[k-1].push(at);
      contrast[k-1].push(at-gap);
    }
  }
  if (level[0].length<5) return null;
  const p=level.map(median), c=contrast.map(median);
  const low=p.slice(1,Math.floor(3500/hz)), high=p.slice(Math.floor(3500/hz));
  const mid=c.slice(Math.floor(2000/hz),Math.floor(5000/hz)), upper=c.slice(Math.floor(5000/hz));
  if (!mid.length || !low.length || upper.length<3) return null;
  return {
    drop:Math.max(p[0],p[1])-Math.max(p[2],p[3]),
    contrast:mean(upper), change:mean(upper)-mean(mid),
    peakTilt:Math.max(...high)-Math.max(...low), tilt:median(high)-median(low)
  };
}

export function reviewNote(x:Float32Array,rate:number,frames:Probe[],preset:'male'|'female') {
  const base=summarize(frames);
  const fallback={base,features:null,pred:base.pred};
  if(preset!=='male' || x.length>rate || !base.medianHz ||
     (base.pred!=='falsetto' && base.pred!=='chest') ||
     (base.counts[base.pred]??0)<=base.voiced/2) return fallback;
  const hz=base.medianHz;
  const valid=(f:Probe)=>f.voiced && f.confidence>=.65 && !f.acoustics.clipped &&
    f.acoustics.cppBandHz===8000 && (f.acoustics.noiseRatioDb??0)<-18 &&
    Math.abs(Math.log2(f.frequencyHz/hz))<1/12;
  const start=frames.findIndex(valid);
  let end=frames.length;
  while(end>0 && !valid(frames[end-1])) end--;
  if (start<0 || end-start<14 || end-start<frames.length*.75 ||
      !frames.slice(start,end).every(valid)) return fallback;
  const samples=x.subarray(Math.round(start*.016*rate),Math.round(end*.016*rate));
  const features=spectrum(samples,rate,hz);
  return {base,features,pred:features ? decide(base.pred,features) : base.pred};
}
