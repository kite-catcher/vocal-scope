import {digest} from './audit';
import {validate} from './manifest';
import type {Segment} from './metrics';
import type {reviewWindows} from './review';

type Window = ReturnType<typeof reviewWindows>['windows'][number];

export function makeReviewKit(samples:Float32Array, rate:number, windows:Window[], previous:unknown) {
  if (!windows.length || !previous || typeof previous!=='object' || !('windows' in previous) ||
      JSON.stringify(previous.windows)!==JSON.stringify(windows)) {
    throw Error('复算窗口与原清单不一致，请检查录音和评测版本');
  }
  let last = 0;
  const clips = windows.map(({start,end,frames})=>{
    if (start<last || end<=start || Math.abs(end-start-.016*frames)>.0001 || end*rate>samples.length+.001) {
      throw Error('核听窗口超出录音范围');
    }
    last = end;
    const offset = Math.max(0,Math.round((start-.8)*rate));
    const size = Math.min(samples.length,Math.round((end+.8)*rate))-offset;
    const pcm = Buffer.alloc(size*2);
    for(let i=0; i<size; i++) pcm.writeInt16LE(Math.round(samples[offset+i]*32768),2*i);
    return {start,end,frames,offset,size,pcm:pcm.toString('base64')};
  });
  const audio = digest(Buffer.from(samples.buffer,samples.byteOffset,samples.byteLength));
  return {format:'vs-review-1',id:digest(JSON.stringify({rate,audio,windows})),audio,rate,clips};
}

function object(value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value);
}

// Recompute from the same recording; never trust a free-standing timestamp array.
export function attachReview(base:unknown,kit:ReturnType<typeof makeReviewKit>,progress:unknown,exported:unknown) {
  const rows=validate(base);
  if(rows.length!==1||rows[0].source!=='personal'||rows[0].split!=='dev'||rows[0].segments)
    throw Error('只允许单份未标注的个人开发样本');
  if(!object(progress)||progress.id!==kit.id||!Array.isArray(progress.answers)||progress.answers.length!==kit.clips.length)
    throw Error('核听进度不属于这份原声或任务版本');
  const segments:Segment[]=[];
  for(const [i,a] of progress.answers.entries()){
    if(!object(a))throw Error('进度损坏');
    if(a.certainty!=='high'||a.register===undefined||a.breath===undefined)continue;
    const {start,end}=kit.clips[i];
    const s:Segment={start,end};
    if(a.register==='chest'||a.register==='mix'||a.register==='falsetto')s.register=a.register;
    else if(a.register!=='skip')throw Error('声区标签无效');
    if(a.breath==='yes'||a.breath==='no')s.breathy=a.breath==='yes';
    else if(a.breath!=='unknown')throw Error('气声标签无效');
    if(s.register||s.breathy!==undefined)segments.push(s);
  }
  if(!segments.length||JSON.stringify(exported)!==JSON.stringify(segments))
    throw Error('无高把握标签或导出版本已过期，请复核进度并重新导出');
  return validate([{...rows[0],segments}]);
}
