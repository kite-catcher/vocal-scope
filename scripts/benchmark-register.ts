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
const suite = rate === 'suite';
if (!suite && scenario && !['room','reverb'].includes(scenario)) throw new Error('Optional scenario: room or reverb');

// 确定性的房间早期反射 + 两级 5 kHz 低通，不叠加白噪。
function reverb(samples: Float32Array, rate: number) {
  const delays = [.009,.023,.041].map(t => Math.round(t*rate));
  const alpha = 1 - Math.exp(-2*Math.PI*5000/rate);
  let first = 0, second = 0;
  return samples.map((v,i) => {
    const x = .60*(v + .34*(samples[i-delays[0]]??0) - .21*(samples[i-delays[1]]??0) + .12*(samples[i-delays[2]]??0));
    first += alpha*(x-first);
    second += alpha*(first-second);
    return second;
  });
}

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
function readWav(b: Buffer) {
  const size = b.length>=44 ? b.readUInt32LE(40) : 0;
  if (!size || size%2 || size>b.length-44 || b.toString('ascii',0,4)!=='RIFF' ||
      b.toString('ascii',8,16)!=='WAVEfmt ' || b.readUInt32LE(16)!==16 || b.readUInt16LE(20)!==1 ||
      b.readUInt16LE(22)!==1 || b.readUInt16LE(34)!==16 || b.toString('ascii',36,40)!=='data')
    throw Error('需要 44 字节文件头的单声道 PCM16 WAV');
  const sampleRate = b.readUInt32LE(24);
  if (sampleRate<8000 || sampleRate>192000) throw Error('Unsupported sample rate');
  return {sampleRate, samples:Float32Array.from({length:size/2},(_,i)=>b.readInt16LE(44+2*i)/32768)};
}

async function analyze(samples: Float32Array, sampleRate: number, sex='m', gateDb=-60) {
  const profile = getPresetByVoiceType(sex==='m'?'male':'female');
  const res = await send({type:'analyze_offline',requestId:'bench', samples,sampleRate,profile,gateDb});
  if (res.type!=='offline_result' || res.engine!=='swiftf0') throw Error('missing SwiftF0 analysis');
  return res.frames.filter(f=>f.voiced);
}

async function evaluate(folder:string, rate?:string, scenario?:string) {
  const results=[];
  for (const name of fs.readdirSync(folder).sort()) {
    const match = name.match(/_([mf])_(chest|falsetto)\.wav$/);
    if (!match) continue;
    const {samples,sampleRate} = readWav(fs.readFileSync(path.join(folder,name)));
    if (rate && ![44100,48000].includes(Number(rate))) throw Error('Use 44100 or 48000');
    const hz = rate ? Number(rate) : sampleRate;
    const input = rate ? resampleOffline(samples,sampleRate,hz) : samples;
    const frames = await analyze(scenario==='room' ? room(input,hz) :
      scenario==='reverb' ? reverb(input,hz) : input,hz,match[1]);
    const med=(v:number[])=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)];
    const counts: Record<string,number> = {};
    for(const f of frames) {
      const key=f.register.register;
      counts[key]=(counts[key]??0)+1;
    }
    const prediction=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0]??'missing';
    const uncertain=frames.filter(f=>f.register.uncertain).length;
    const strong = frames.filter(f=>!f.register.uncertain && f.register.confidence>=.8);
    results.push({name,sampleRate,strong:strong.length,wrongStrong:strong.filter(f=>f.register.register!==match[2]).length,noiseRatioDb:med(frames.map(f=>f.acoustics.noiseRatioDb ?? -100)),uncertain,sex:match[1],label:match[2],prediction,counts,frames:frames.length,
      midi:med(frames.map(f=>f.midiFloat)),chest:med(frames.map(f=>f.register.chestRatio)),
      features:['harmonicEnergyRatioDb','h1h2RobustDb','upperHarmonicRatioDb','spectralTiltDbPerOct','hnrDb','cppDb','alphaRatioDb'].map(k=>med(frames.map(f=>Reflect.get(f.acoustics,k))))});
  }
  if(!results.length) throw Error('no test input');
  return results;
}

async function runSuite() {
  const start = performance.now();
  const signals = [];
  for (const hz of [110,196,220,293.665,311.127,440,659.255]) {
    for (const sr of [44100,48000]) {
      const x = Float32Array.from({length: Math.round(sr*1.6)},(_,i)=>
        [1,.5,.35,.2,.14,.1].reduce((v,a,k)=>v+.3*a*Math.sin(2*Math.PI*hz*(k+1)*i/sr),0));
      const frames = (await analyze(x,sr)).filter(f=>f.timeSec>=.32 && f.timeSec<1.28);
      const cents = frames.map(f=>Math.abs(1200*Math.log2(f.frequencyHz/hz))).sort((a,b)=>a-b);
      signals.push({hz,sr,detected:frames.length,median:cents[Math.floor(cents.length/2)]??null,
        octave:cents.filter(v=>Math.abs(v-1200)<50).length});
    }
  }
  const take = async () => {
    if (!scenario) return null;
    const {samples,sampleRate}=readWav(fs.readFileSync(scenario==='-' ? 0 : scenario));
    const frames=await analyze(samples,sampleRate,'m',-54);
    function summary(group:typeof frames) {
      const count=(r:string)=>group.filter(f=>f.register.register===r).length;
      return {voiced:group.length,uncertain:group.filter(f=>f.register.uncertain).length,
        chest:count('chest'),falsetto:count('falsetto'),breathy:count('breathy'),
        mix:count('strong_mix')+count('light_mix')};
    }
    return {sampleRate,seconds:samples.length/sampleRate,gateDb:-54,all:summary(frames),
      belowBb3:summary(frames.filter(f=>f.midiFloat<58)),above:summary(frames.filter(f=>f.midiFloat>=58))};
  };
  const recording=await take();
  console.log('Recording',recording);
  type Rows=Awaited<ReturnType<typeof evaluate>>;
  const test=path.join(folder,'test'),validation=path.join(folder,'validation');
  function stats(rows:Rows) {
    const sum=(key:'uncertain'|'strong'|'wrongStrong'|'frames')=>rows.reduce((n,f)=>n+f[key],0);
    return {files:rows.length,correct:rows.filter(f=>f.label===f.prediction).length,
      voiced:sum('frames'),uncertain:sum('uncertain'),strong:sum('strong'),wrongStrong:sum('wrongStrong')};
  }
  const original=await evaluate(test);
  const at48=await evaluate(test,'48000');
  const metrics={original:stats(original),at48:stats(at48),
    inconsistent:original.filter((v,i)=>v.prediction!==at48[i].prediction).length,
    room:stats(await evaluate(validation,'48000','room')),
    reverb:stats(await evaluate(validation,'48000','reverb'))};
  console.table(metrics);
  return {signals, recording,metrics,elapsedMs:Math.round(performance.now()-start),peakRssKiB:process.resourceUsage().maxRSS};
}

const result=suite ? await runSuite() : await evaluate(folder,rate,scenario);
fs.writeFileSync(report,JSON.stringify(result,null,suite?2:0),{flag:'wx'});
if (Array.isArray(result)) console.log({files:result.length,correct:result.filter(v=>v.label===v.prediction).length});
