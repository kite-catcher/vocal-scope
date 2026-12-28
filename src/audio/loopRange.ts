type Range = [number,number];

export function initialLoop(at:number, duration:number): Range | null {
  if (!Number.isFinite(at) || !Number.isFinite(duration) || duration < .05) return null;
  const a=Math.max(0, Math.min(at,duration-2));
  return [a, Math.min(duration,a+6)];
}

// 全部范围均使用实唱秒。未传交集表示实唱，显式 null 表示参考没有可播部分。
export function playableRange(duration:number, loop:Range|null, source:Range|null=[0,duration]): Range|null {
  if (!source || !Number.isFinite(duration) || duration<=0) return null;
  const [a,b]=loop ?? [0,duration];
  if (!(a>=0 && a<b && b<=duration)) return null;
  const start=Math.max(a,source[0]), end=Math.min(b,source[1]);
  return end>start ? [start,end] : null;
}

export function loopPosition(at:number, [a,b]:Range) {
  return at>=a && at<b ? at : a;
}
