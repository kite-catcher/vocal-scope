import { describe, expect, it } from 'vitest';
import { compareMelodies, evaluatePitch } from '../melodyComparison';
import { mapTime, type MelodyPoint } from '../referenceMelody';

// Synthetic, uneven plateaus test timing independently of the pitch detector.
const levels = [62, 57, 64, 61, 67, 60, 58, 65, 62, 56];
function series(
  shift = 0, delay = 0, scale = 1, distort = 0,
  change: (i:number) => number | null = i => levels[i],
) {
  const points: MelodyPoint[] = [];
  const boundaries = levels.map((_, i) => delay + scale * (i * .72 + .3) + distort * Math.sin(i * 1.2));
  for (let j = 0; j * .016 < boundaries.at(-1)! + .65 * scale; j++) {
    const t = j * .016;
    let i = boundaries.length - 1;
    while (i >= 0 && t < boundaries[i]) i--;
    if (i < 0 || t - boundaries[i] < .07) continue;
    const midi = change(i);
    if (midi === null) continue;
    points.push({ timeSec:t, midi:midi + shift + .075*Math.sin(19*t), confidence:.95,
      start:!points.length || t - points[points.length-1].timeSec > .024 });
  }
  return points;
}
const ref = series();
function match(take:MelodyPoint[], reference=ref) {
  const m = compareMelodies(take, reference);
  if (!m.ok) throw Error(m.reason);
  const score = evaluatePitch(take,reference,m);
  if (!score) throw Error('缺少音准结果');
  return {m,score};
}

describe('参考旋律对齐', () => {
  it.each([-17,17])('超出原内部搜索边界的 %i 半音也不能挪动一个音冒充八度', delta=>{
    const reference=Array.from({length:240},(_,i)=>({
      timeSec:i*.016, midi:47+5*Math.floor(i/40),confidence:.98,start:i===0,
    }));
    const take=reference.map(p=>({...p,midi:p.midi+delta}));
    const m=compareMelodies(take,reference);
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.reason).toMatch(/范围|超出/);
    const control=match(reference.map(p=>({...p,midi:p.midi+Math.sign(delta)*12})),reference);
    expect(control.m.semitones).toBe(Math.sign(delta)*12);
    expect(control.score.adjusted).toBeGreaterThanOrEqual(.95);
  });

  for (const direction of [1,-1]) {
    it.each([-14,-13,-12,0,12,13,14])(`等距${direction>0?'上行':'下行'}整体移调 %i，不能用错位掩盖越界`, delta => {
      const reference=Array.from({length:400},(_,i)=>({
        midi:60+direction*(2*Math.floor(i/40)-9),timeSec:i*.016,confidence:.98,start:i%40===0,
      }));
      const take=reference.map(p=>({...p,midi:p.midi+delta}));
      if (Math.abs(delta)>12) {
        const m=compareMelodies(take,reference);
        expect(m.ok).toBe(false);
        if (!m.ok) expect(m.reason).toMatch(/范围|超出|多个/);
      } else {
        const {m,score}=match(take,reference);
        expect(m.semitones).toBe(delta);
        expect(Math.abs(m.offsetSec)).toBeLessThan(.08);
        expect(score.adjusted).toBeGreaterThanOrEqual(.95);
      }
    });
  }

  it.each([2,12,-2,-12])('连续有声、每音半段偏离 %i 半音，不能规整成整段移调', delta => {
    // 变换时值及偏离位置。start 同时涵盖音高大跳，不能把它等同于换气。
    for (const [length,offset] of [[48,24],[36,0],[56,14]]) {
      const reference = Array.from({length:levels.length*length},(_,i)=>({
        midi:levels[Math.floor(i/length)], timeSec:i*.016, confidence:.98, start:i%length===0,
      }));
      const take = reference.map((p,i)=>({...p,
        start:p.start || (Math.abs(delta)>=7 && i%length===offset),
        midi:p.midi+(i%length>=offset && i%length<offset+length/2 ? delta : 0),
      }));
      expect(evaluatePitch(take,reference,{offsetSec:0,semitones:0})?.original).toBeCloseTo(.5,5);
      const m=compareMelodies(take,reference);
      if (!m.ok) {
        expect(m.reason).toBeTruthy();
        continue;
      }
      expect(m.semitones).toBe(0);
      const result=evaluatePitch(take,reference,m);
      expect(result?.adjusted).toBeGreaterThanOrEqual(.45);
      expect(result?.adjusted).toBeLessThanOrEqual(.55);
    }
  });

  it.each([-12,-4,0,5,12])('起唱慢 0.8 秒，调差 %i，保留绝对八度', shift => {
    const {m,score} = match(series(shift,.8));
    expect(m.semitones).toBe(shift);
    expect(m.offsetSec).toBeCloseTo(.8,1);
    expect(score.adjusted).toBeGreaterThan(.97);
    expect(score.original).toBe(shift===0 ? 1 : 0);
    expect(score.coverage).toBeGreaterThan(.97);
    expect(Math.abs(score.biasCents - shift*100)).toBeLessThan(12);
  });

  it('允许整体速度差和局部松紧；播放时间正反向一致', () => {
    const {m,score}=match(series(-4,.62,1.11,.17));
    expect(m.semitones).toBe(-4);
    expect(score.adjusted).toBeGreaterThan(.85);
    expect(score.coverage).toBeGreaterThan(.9);
    for (let t=0; t<10; t+=.053) {
      const mapped = mapTime(t,m.warp);
      expect(mapTime(mapped,m.warp,true)).toBeCloseTo(t,6);
      expect(mapTime(t+.01,m.warp)).toBeGreaterThan(mapped);
    }
  });

  it('参考先有前奏，实唱可早于参考',()=>{
    const {m, score}=match(series(-3),series(0,1.4));
    expect(m.offsetSec).toBeCloseTo(-1.4,1);
    expect(m.semitones).toBe(-3);
    expect(score.adjusted).toBeGreaterThan(.95);
  });

  it('漏唱、局部八度错误都计入参考分母，手动调整重新计分',()=>{
    const take=series(-4,.32,1,0,i => i===2 || i===6 ? null : levels[i]+(i===4 ? 12 : 0));
    const {m,score}=match(take);
    expect(m.semitones).toBe(-4);
    expect(score.coverage).toBeGreaterThan(.73);
    expect(score.coverage).toBeLessThan(.86);
    expect(score.adjusted).toBeGreaterThan(.63);
    expect(score.adjusted).toBeLessThan(.76);
    expect(evaluatePitch(take,ref,{...m,semitones:0})?.adjusted).toBe(0);
    expect(evaluatePitch(take,ref,{...m,offsetSec:8})).toBeNull();
  });

  it('不能把局部降八度解释成整体降八度', () => {
    const {m,score}=match(series(0,0,1,0,i=>levels[i]-(i===3?12:0)));
    expect(m.semitones).toBe(0);
    expect(score.adjusted).toBeLessThan(.94);
  });

  it('两轨各有变化但只有一个长音吻合时，不能据此确定调差', () => {
    const held = series(0,0,1,0,i=>i<7 ? 60 : [65,63,68][i-7]);
    const other = series(-4,0,1,0,i=>i<7 ? 60 : [54,51,50][i-7]);
    expect(compareMelodies(other,held).ok).toBe(false);
  });

  it('50 音分计入命中，超出、低置信及尾部缺唱保留在分母内', () => {
    const reference = ref.slice(0,100).map(p=>({...p,midi:60}));
    const take = reference.slice(0,80).map((p,i)=>({...p,
      midi:i<40 ? 60.5 : i<60 ? 59.5 : 60.501, confidence:i<70 ? .9 : .2
    }));
    const score = evaluatePitch(take,reference,{offsetSec:0,semitones:0});
    expect(score?.coverage).toBe(.7);
    expect(score?.adjusted).toBe(.6);
  });

  it('较长片段的速度误差不会累积为末尾错位', () => {
    const long = (speed:number, shift:number) => Array.from({length:11000}, (_,i)=>({
      timeSec:.016*i, midi:levels[Math.floor(i*.016/speed/.72)%levels.length]+shift,
      confidence:.94, start:!i
    }));
    const {m,score}=match(long(.963,-5).slice(0,10593),long(1,0));
    expect(m.semitones).toBe(-5);
    expect(score.adjusted).toBeGreaterThan(.97);
    expect(mapTime(175,m.warp)+m.offsetSec).toBeCloseTo(175*.963,1);
  });

  it('不对空轨、过短、低置信、单音、错曲和调差冲突给出自动结果', () => {
    for (const take of [
      [],ref.slice(0,15),ref.map(f=>({...f,confidence:.2})),ref.map(f=>({...f,midi:61})),
      series(0,0,1,0,i=>[68,69,72,54,52,73,72,56,57,60][i]),
      series(0,0,1,0,i=>levels[i]+(i%2===0 ? -12 : 0))
    ]) expect(compareMelodies(take,ref).ok).toBe(false);
  });

  it('微小音准偏差不能被当成整数移调消除', () => {
    const {m,score} = match(series(-3.71,.48));
    expect(m.semitones).toBe(-4);
    expect(Math.abs(score.biasCents+371)).toBeLessThan(8);
    expect(score.adjusted).toBeGreaterThan(.94);
  });
});
