// 仅在独立的本地命令行进程内使用，复用应用的离线 Worker，同一时间只允许一个请求。
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {getPresetByVoiceType} from '../../src/audio/dsp/registerClassifier';
import type { WorkerRequest, WorkerResponse } from '../../src/audio/workers/pitchWorker';

let resolve: (msg:WorkerResponse)=>void;
let reject: (err:Error)=>void;
const scope = {
  onmessage: (_event: {data:WorkerRequest}) => {throw Error('missing worker');},
  postMessage(msg:WorkerResponse) {
    if (msg.type === 'error') reject(new Error(msg.message));
    if (msg.type === 'ready' || msg.type === 'offline_result') resolve(msg);
  }
};
const send = (data:WorkerRequest) => new Promise<WorkerResponse>((ok, fail) => {
  resolve=ok; reject=fail; scope.onmessage({data});
});
Object.assign(globalThis,{self:scope,fetch:async (url:string)=>new Response(fs.readFileSync(new URL(url)))});
await import('../../src/audio/workers/pitchWorker');
const ready = await send({type:'init',profile:getPresetByVoiceType('male'),baseUrl:pathToFileURL(path.resolve('public')+path.sep).href,a4Hz:440,confidenceThreshold:.5});
if (ready.type!=='ready'||ready.engine!=='swiftf0') throw Error('SwiftF0 required');

let busy = false;
export async function analyzeOffline(samples:Float32Array, sampleRate:number, preset:'male'|'female', gateDb:number) {
  if (busy) throw Error('评测必须串行执行');
  busy = true;
  try {
    const profile=getPresetByVoiceType(preset);
    const res = await send({type:'analyze_offline',requestId:'bench', samples,sampleRate,profile,gateDb});
    if (res.type!=='offline_result' || res.engine!=='swiftf0') throw Error('missing SwiftF0 analysis');
    return res.frames;
  } finally { busy = false; }
}
