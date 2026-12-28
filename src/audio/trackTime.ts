export type PlaybackAnchor = { takeSec: number; backingSec: number; rate: number };

function validRate(rate: number) {
  if (!(rate > 0 && Number.isFinite(rate))) throw new RangeError('播放速率必须为有限正数');
  return rate;
}

export function backingAt(t:number,a:PlaybackAnchor) {
  return a.backingSec + (t-a.takeSec)*validRate(a.rate);
}
export function takeAt(b:number,a:PlaybackAnchor) {
  return a.takeSec + (b-a.backingSec)/validRate(a.rate);
}

// 正偏移表示延后伴奏。越出源文件的部分静音。
export function audiblePosition(t:number,a:PlaybackAnchor,duration:number,delay=0) {
  const source=backingAt(t-delay,a);
  return source>=0 && source<duration ? source : null;
}
