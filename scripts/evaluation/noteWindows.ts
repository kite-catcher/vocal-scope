/** 按人工指定的秒数截取互不重叠的半秒，避免把过渡段当成整段的标签。 */
export function noteWindows(x:Float32Array,rate:number,args:string[]) {
  if (!args.length) return [];
  if (args[0]!=='--note-starts' || args.length<2 || ![16000,22050,44100,48000].includes(rate)) {
    throw Error('请用 --note-starts 指定至少一个起点，采样率限 16、22.05、44.1 或 48 kHz');
  }
  let previousEnd=0;
  return args.slice(1).map(value=>{
    const start=Math.round(Number(value)*rate);
    const end=start+rate/2;
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isSafeInteger(start) || start<previousEnd || end>x.length) {
      throw Error('起点须按时间顺序排列，每段保留完整半秒，不能重叠');
    }
    previousEnd=end;
    return {startSec:start/rate,samples:x.slice(start,end)};
  });
}
