/** Offline diagnostics only. Provide a folder of isolated labelled PCM16 WAV files.
 * node_modules/.bin/vite-node scripts/benchmark-register.ts <folder> <report.json>
 */
import {resampleOffline} from '../src/audio/dsp/resampler';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {getPresetByVoiceType} from '../src/audio/dsp/registerClassifier';
import type { WorkerRequest, WorkerResponse } from '../src/audio/workers/pitchWorker';

const [folder, report, rate, scenario] = process.argv.slice(2);
if (scenario && scenario!=='room') throw new Error('Optional scenario: room');

// 固定反射与 20 dB 信噪比，只在内存中生成扰动。两版本可使用相同输入复测。
function room(samples: Float32Array, rate: number) {
  let state = 17;
  const rms = Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length);
  const delay = Math.round(.023 * rate);
  return samples.map((v,i)=>{
    state = (Math.imul(state,1664525)+1013904223) >>> 0;
    const noise = (state/4294967296-.5)*Math.sqrt(12)*rms*.1;
    return .75*(v + .22*(samples[i-delay]??0) + .09*(samples[i-delay*3]??0) + noise);
  });
}
if (!folder || !report || fs.existsSync(report)) throw Error('请指定输入目录和新的报告文件。');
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
await import('../src/audio/workers/pitchWorker');
const ready = await send({type:'init',profile:getPresetByVoiceType('male'),baseUrl:pathToFileURL(path.resolve('public')+path.sep).href,a4Hz:440,confidenceThreshold:.5});
if (ready.type!=='ready'||ready.engine!=='swiftf0') throw Error('SwiftF0 required');
const results=[];
for (const name of fs.readdirSync(folder).sort()) {
  const match = name.match(/_([mf])_(chest|falsetto)\.wav$/);
  if (!match) continue;
  const b = fs.readFileSync(path.join(folder,name));
  if (b.readUInt16LE(20)!==1||b.readUInt16LE(22)!==1||b.readUInt16LE(34)!==16||b.toString('ascii',36,40)!=='data') throw Error(name);
  const sampleRate = b.readUInt32LE(24);
  if (rate && ![44100,48000].includes(Number(rate))) throw Error('Use 44100 or 48000');
  const samples = Float32Array.from({length:b.readUInt32LE(40)/2},(_,i)=>b.readInt16LE(44+2*i)/32768);
  const profile = getPresetByVoiceType(match[1]==='m'?'male':'female');
  const hz = rate ? Number(rate) : sampleRate;
  const input = rate ? resampleOffline(samples,sampleRate,hz) : samples;
  const res = await send({type:'analyze_offline',requestId:name,
    samples:scenario==='room' ? room(input,hz) : input,sampleRate:hz,profile,gateDb:-60});
  if (res.type!=='offline_result') throw Error('missing analysis');
  const frames=res.frames.filter(f=>f.voiced);
  const med=(v:number[])=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)];
  const counts: Record<string,number> = {};
  for(const f of frames) {
    const key=f.register.register;
    counts[key]=(counts[key]??0)+1;
  }
  const prediction=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0]??'missing';
  const uncertain=frames.filter(f=>f.register.uncertain).length;
  results.push({name,sampleRate,noiseRatioDb:med(frames.map(f=>f.acoustics.noiseRatioDb ?? -100)),uncertain,sex:match[1],label:match[2],prediction,counts,frames:frames.length,
    midi:med(frames.map(f=>f.midiFloat)),chest:med(frames.map(f=>f.register.chestRatio)),
    features:['harmonicEnergyRatioDb','h1h2RobustDb','upperHarmonicRatioDb','spectralTiltDbPerOct','hnrDb','cppDb','alphaRatioDb'].map(k=>med(frames.map(f=>Reflect.get(f.acoustics,k))))});
}
if(!results.length) throw Error('no test input');
fs.writeFileSync(report,JSON.stringify(results));
console.log({files:results.length,correct:results.filter(v=>v.label===v.prediction).length});
