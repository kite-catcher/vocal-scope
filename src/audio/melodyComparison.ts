import { firstVisible, mapTime, type Alignment, type MelodyPoint, type TimeKnot } from './referenceMelody';

export type Match = ({ ok:true; strength:'较高'|'一般' } & Alignment) | { ok:false; reason:string };
type Track = readonly MelodyPoint[];

// 参考和实唱都用 SwiftF0 的 16 ms 时间栅格。不能跨越换气或丢失的片段取邻帧。
const hop = .016;
const minPoints = Math.ceil(.8 / hop);
const usable = (p:MelodyPoint) => (p.confidence ?? 1) >= .6 && Number.isFinite(p.midi);

function nearest(points:Track, time:number) {
  const i = firstVisible(points, time);
  const left = points[i-1], right = points[i];
  const p = !right || (left && time-left.timeSec < right.timeSec-time) ? left : right;
  return p && Math.abs(p.timeSec-time) <= hop/2 + 1e-6 && usable(p) ? p.midi : null;
}

function median(values:number[]) {
  values.sort((a,b)=>a-b);
  const i = Math.floor(values.length/2);
  return (values[i] + values[Math.floor((values.length-1)/2)]) / 2;
}

// 拟合只看有邻帧支持的音高。实际计分不排除实唱中跑偏的帧。
function stable(track:Track) {
  return track.filter((p,i) => {
    if (!usable(p) || !i || i+1===track.length) return false;
    const a=track[i-1], b=track[i+1];
    return usable(a) && usable(b) && !p.start && !b.start &&
      b.timeSec-a.timeSec <= .04 && Math.abs(p.midi-a.midi)<1 && Math.abs(p.midi-b.midi)<1;
  });
}

function varied(pitches:number[]) {
  const sorted = pitches.sort((a,b)=>a-b);
  return sorted[Math.floor(.9*sorted.length)] - sorted[Math.floor(.1*sorted.length)] >= 1.5;
}

function sample(points:Track, limit:number) {
  if (points.length <= limit) return points;
  return Array.from({length:limit}, (_,i)=>points[Math.floor(i*points.length/limit)]);
}

// 同时寻找起点、速度和整数调差。投票保留绝对音高，不能对 12 取模。
// 控制候选数和每次匹配样本数，使长录音也能在手机上运行。
function coarse(take:Track, ref:Track) {
  const first = ref[0].timeSec;
  const span = ref[ref.length-1].timeSec-first;
  const start = take[0].timeSec;
  const end = take[take.length-1].timeSec;
  const ratio = (end-start)/span;
  const scales = new Set([1, .8, .85, .9, .95, 1.05, 1.1, 1.15, 1.2, 1.25]);
  if (ratio>=.8 && ratio<=1.25) scales.add(ratio);
  const probes = sample(ref,420);
  const votes = new Float64Array(25);
  let best = { merit: -1, scale:1, origin:start, shift:0 };
  function consider(scale:number, origin:number) {
    votes.fill(0);
    for (const p of probes) {
      const pitch=nearest(take,origin + (p.timeSec-first)*scale);
      if (pitch===null) continue;
      const delta=pitch-p.midi;
      const center=Math.round(delta);
      for (let n=center-1; n<=center+1; n++) {
        if (n>=-12 && n<=12) votes[n+12]+=Math.max(0,1-Math.abs(delta-n));
      }
    }
    const edgePenalty = .012 * (Math.min(2,Math.abs(origin-start)) + Math.min(2,Math.abs(origin+span*scale-end)));
    for (let i=0;i<votes.length;i++) {
      const merit=votes[i]/probes.length-edgePenalty-.008*Math.abs(1-scale);
      if (merit>best.merit) best={merit,scale,origin,shift:i-12};
    }
  }
  for (const scale of scales) {
    const anchors = [start, end-span*scale, (start+end-span*scale)/2];
    for (const a of anchors) {
      for (let k=-10;k<=10;k++) consider(scale,a+k*.12);
    }
  }
  const seed=best;
  for (let s=-5;s<=5;s++) {
    const scale=seed.scale + s*Math.min(.005,.24/span);
    if (scale<.8 || scale>1.25) continue;
    for (let k=-6;k<=6;k++) consider(scale,seed.origin+k*hop);
  }
  return best;
}

// 窄带动态时间规整。路径仅可走 (1,1)、(1,2)、(2,1)，不能把漏唱折叠成一个点。
// 每个格子只保存前驱方向，代价仅使用三行。限制局部时间漂移及非匀速步数。
function timePath(take:Track, ref:Track, fit:ReturnType<typeof coarse>) {
  const first=ref[0].timeSec;
  const span=ref[ref.length-1].timeSec-first;
  const steps=Math.min(8000,Math.max(1,Math.ceil(span/.064)));
  const step=span/steps;
  const radius=Math.max(1,Math.floor(Math.min(.72,span*.1)/step));
  const width=radius*2+1;
  const directions=new Uint8Array((steps+1)*width);
  const rows=Array.from({length:3},()=>new Float64Array(width).fill(Infinity));
  const target=Array.from({length:steps+width},(_,i)=>nearest(take,fit.origin+(i-radius)*step*fit.scale));
  for (let i=0;i<=steps;i++) {
    const pitch=nearest(ref,first+i*step);
    const row=rows[i%3], prev=rows[(i+2)%3], prev2=rows[(i+1)%3];
    for (let k=0;k<width;k++) {
      const actual=target[i+k];
      const diff=pitch===null || actual===null ? (actual===pitch ? 0 : .85)
        : Math.min(1.5,Math.abs(actual-pitch-fit.shift));
      let cost=i ? prev[k] : .35*Math.abs(k-radius);
      let dir=1;
      if (i && k && prev[k-1]+.48 < cost) {
        cost=prev[k-1]+.48;
        dir=2;
      }
      if (i>=2 && k+1<width && prev2[k+1]+.48 < cost) {
        cost=prev2[k+1]+.48;
        dir=3;
      }
      row[k]=cost+diff+.045*Math.abs(k-radius);
      directions[i*width+k]=dir;
    }
  }
  const final=rows[steps%3];
  let k=radius;
  for (let j=0;j<width;j++) if (final[j]<final[k]) k=j;
  const knots:TimeKnot[]=[];
  for (let i=steps; i>=0;) {
    knots.push({source:first+i*step, aligned:first+(i+k-radius)*step*fit.scale});
    const dir=directions[i*width+k];
    i-=dir===3 ? 2 : 1;
    k+=dir===2 ? -1 : dir===3 ? 1 : 0;
  }
  knots.reverse();
  const shift=knots[0].aligned-first;
  for (const p of knots) p.aligned-=shift;
  return { warp:knots, offsetSec:fit.origin-first+shift };
}

function differences(take:Track, ref:Track, timing:Pick<Alignment,'offsetSec'|'warp'>) {
  const values:number[]=[];
  const pitches:number[]=[];
  let total=0;
  for (const p of ref) {
    if (!usable(p)) continue;
    total++;
    const pitch=nearest(take, mapTime(p.timeSec,timing.warp)+timing.offsetSec);
    if (pitch!==null) {
      values.push(pitch-p.midi);
      pitches.push(p.midi);
    }
  }
  return {values,total,pitches};
}

export function compareMelodies(take:Track, reference:Track): Match {
  const a=stable(take), b=stable(reference);
  if (Math.min(a.length,b.length)<minPoints) return {ok:false, reason:'有效演唱太短，请选择有连续音高的同一句清唱。'};
  if (!varied(a.map(p=>p.midi)) || !varied(b.map(p=>p.midi))) return {ok:false, reason:'音高变化太少，无法可靠对齐。请选有多个不同音的乐句。'};
  const fit=coarse(a,b);
  const timing=timePath(a,b,fit);
  const {values,total,pitches}=differences(a,b,timing);
  if (values.length<minPoints || values.length<total*.45) return {ok:false, reason:'有效重叠不足，请检查是否为同一乐句。'};
  const semitones=Math.round(median(values.slice())) || 0;
  // 只有一个长音碰巧对上，不能证明两段是同一旋律。
  const matching=pitches.filter((_,i)=>Math.abs(values[i]-semitones)<=.8);
  const agree=matching.length/values.length;
  if (Math.abs(semitones)>12 || Math.abs(fit.shift-semitones)>1 ||
      agree<.6 || fit.merit<.28 || !varied(matching)) {
    return {ok:false, reason:'旋律或调差不稳定，请核对选段，或改用手动对照。'};
  }
  const strength = agree>=.8 && values.length/total>=.75 ? '较高' : '一般';
  return {ok:true,...timing,semitones,strength};
}

export function evaluatePitch(take:Track, ref:Track, alignment:Alignment) {
  const {values,total}=differences(take,ref,alignment);
  if (values.length<minPoints || values.length<total*.45) return null;
  // 所有有效参考帧进入分母。未唱、低置信、移到片段外均不能算命中。
  const hits=(shift:number)=>values.filter(v=>Math.abs(v-shift)<=.5).length/total;
  return {
    coverage:values.length/total, original:hits(0), adjusted:hits(alignment.semitones),
    biasCents:Math.round(median(values)*100),
  };
}
