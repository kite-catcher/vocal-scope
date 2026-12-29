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
  // 只为观测到的相邻整数分配票桶。任意固定上限都可能丢掉超界的真实解。
  const votes = new Map<number,number>();
  let best = { merit: -1, scale:1, origin:start, shift:0 };
  const candidates: (typeof best)[]=[];
  function consider(scale:number, origin:number) {
    votes.clear();
    for (const p of probes) {
      const pitch=nearest(take,origin + (p.timeSec-first)*scale);
      if (pitch===null) continue;
      const delta=pitch-p.midi;
      const lower=Math.floor(delta), fraction=delta-lower;
      votes.set(lower,(votes.get(lower) ?? 0)+1-fraction);
      if (fraction) votes.set(lower+1,(votes.get(lower+1) ?? 0)+fraction);
    }
    const edgePenalty = .012 * (Math.min(2,Math.abs(origin-start)) + Math.min(2,Math.abs(origin+span*scale-end)));
    for (const [shift,weight] of votes) {
      const merit=weight/probes.length-edgePenalty-.008*Math.abs(1-scale);
      if (merit<best.merit-.03) continue;
      const candidate={merit,scale,origin,shift};
      candidates.push(candidate);
      if (merit>best.merit) best=candidate;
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
  const endAt=(c:typeof best)=>c.origin+span*c.scale;
  const alternative=candidates.filter(c=>c.shift!==best.shift &&
    Math.max(Math.abs(c.origin-best.origin),Math.abs(endAt(c)-endAt(best)))>.24)
    .sort((a,b)=>b.merit-a.merit)[0];
  return {...best,alternative};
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
  const mismatch=(pitch:number|null, actual:number|null)=>pitch===null || actual===null
    ? (actual===pitch ? 0 : .85) : Math.min(1.5,Math.abs(actual-pitch-fit.shift));
  let previous:number|null=null;
  for (let i=0;i<=steps;i++) {
    const pitch=nearest(ref,first+i*step);
    const row=rows[i%3], prev=rows[(i+2)%3], prev2=rows[(i+1)%3];
    for (let k=0;k<width;k++) {
      const actual=target[i+k];
      const diff=mismatch(pitch,actual);
      let cost=i ? prev[k] : .35*Math.abs(k-radius);
      let dir=1;
      // 禁止连续伸缩。跨过的有声点同样参与代价，不能直接跳过跑偏帧。
      if (i && k && directions[(i-1)*width+k-1]===1) {
        const skipped=target[i+k-1];
        const stretch=prev[k-1]+.48+Math.min(mismatch(previous,skipped),mismatch(pitch,skipped));
        if (stretch<cost) { cost=stretch; dir=2; }
      }
      if (i>=2 && k+1<width && directions[(i-2)*width+k+1]===1) {
        const compress=prev2[k+1]+.48+Math.min(mismatch(previous,target[i+k-1]),mismatch(previous,actual));
        if (compress<cost) { cost=compress; dir=3; }
      }
      row[k]=cost+diff+.045*Math.abs(k-radius);
      directions[i*width+k]=dir;
    }
    previous=pitch;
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

function linearTime(points:Track, origin:number, scale:number) {
  const first=points[0].timeSec, last=points[points.length-1].timeSec;
  return {offsetSec:origin-first, warp:[
    {source:first, aligned:first}, {source:last, aligned:first+(last-first)*scale},
  ]};
}

// 只看原轨的时间缺口。稳定帧筛选、大跳或八度错误都会制造假的音符边界。
function onsets(track:Track) {
  return track.filter((p,i)=>i>0 && p.timeSec-track[i-1].timeSec>=hop*3 && usable(p));
}

function onsetError(take:Track, ref:Track, timing:Pick<Alignment,'warp'|'offsetSec'>) {
  let error=0, j=0;
  for (const p of ref) {
    const t=mapTime(p.timeSec,timing.warp)+timing.offsetSec;
    while (j<take.length && take[j].timeSec<t-.35) j++;
    const gap=j<take.length ? Math.abs(take[j].timeSec-t) : Infinity;
    error+=Math.min(.35,gap);
    if (gap<.35) j++;
  }
  return error;
}

// 两组相隔至少一个全音的调差都占很大比例时，单纯移动时间不应消除其中一组。
function competingShifts(values:number[]) {
  const counts=new Map<number,number>();
  for (const d of values) {
    const shift=Math.round(d);
    counts.set(shift,(counts.get(shift) ?? 0)+1);
  }
  const [first, second]=[...counts].sort((a,b)=>b[1]-a[1]);
  return !!second && Math.abs(first[0]-second[0])>=2 &&
    second[1]>=values.length*.30 && second[1]>=first[1]*.72;
}

export function compareMelodies(take:Track, reference:Track): Match {
  const a=stable(take), b=stable(reference);
  if (Math.min(a.length,b.length)<minPoints) return {ok:false, reason:'有效演唱太短，请选择有连续音高的同一句清唱。'};
  if (!varied(a.map(p=>p.midi)) || !varied(b.map(p=>p.midi))) return {ok:false, reason:'音高变化太少，无法可靠对齐。请选有多个不同音的乐句。'};
  const fit=coarse(a,b);
  if (Math.abs(fit.shift)>12) {
    return {ok:false, reason:'整体调差可能超出 ±12 半音范围，请核对参考选段。'};
  }
  if (fit.alternative && fit.merit-fit.alternative.merit<.03) {
    return {ok:false, reason:'多个起唱位置对应不同调差，无法可靠估计。'};
  }
  const linear=linearTime(b,fit.origin,fit.scale);
  const base=differences(take,reference,linear);
  const local=timePath(a,b,fit);
  const warped=differences(take,reference,local);
  const starts=onsets(take), targets=onsets(reference);
  const linearError=onsetError(starts,targets,linear);
  const localError=onsetError(starts,targets,local);
  const supported=starts.length>0 && targets.length>0 && localError+hop < linearError;
  // 首尾给出的速度和起唱时间不依赖音高。多数停顿都支持它时，
  // 粗平移和局部规整都不能为了抬高音准命中率而挪动整句。
  const ratio=(a[a.length-1].timeSec-a[0].timeSec)/(b[b.length-1].timeSec-b[0].timeSec);
  const edges=linearTime(b,a[0].timeSec,ratio);
  if (targets.length>=3 && starts.length>=3 && ratio>=.8 && ratio<=1.25) {
    const edgeError=onsetError(starts,targets,edges);
    const chosenError=supported ? localError : linearError;
    if (edgeError<=targets.length*hop*2 && chosenError-edgeError>targets.length*hop*5) {
      return {ok:false, reason:'音高匹配与多处停顿的时间不一致，无法可靠对齐。请手动核对起唱位置。'};
    }
  }
  if (!supported) {
    if (competingShifts(base.values) || (ratio>=.8 && ratio<=1.25 &&
        competingShifts(differences(take,reference,edges).values))) {
      return {ok:false, reason:'存在多个相近的调差候选，请手动核对旋律。'};
    }
  }
  const timing=supported ? local : linear;
  const {values,total,pitches}=supported ? warped : base;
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
