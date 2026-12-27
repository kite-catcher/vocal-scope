// acoustic_study.py 的本地子进程。每行一次请求，复用同一个真实离线 Worker。
import { createInterface } from 'node:readline';
import { room, reverb } from './simulation';
import { resampleOffline } from '../../src/audio/dsp/resampler';
import { fileGate } from '../../src/audio/session';
import { gainForWeakFile, recoverWeak, reviewRoom, summarize, type Probe } from './acousticCandidates';
import { analyzeOffline } from './runner';

const reader=createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of reader) {
  const [kind,preset,sr,simulation,pcm]=line.split(' ');
  let rate=Number(sr);
  if (!['room','phone','weak','personal'].includes(kind) || (preset!=='male' && preset!=='female') ||
      ![16000,22050,44100,48000].includes(rate)) throw Error('输入条件无效');
  const buf=Buffer.from(pcm,'base64');
  if (!buf.length || buf.length%4) throw Error('无效 PCM');
  let y:Float32Array=new Float32Array(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length));
  if (simulation!=='none') {
    if (simulation!=='echo' && simulation!=='noise' && simulation!=='dry48') throw Error('无效仿真');
    y=resampleOffline(y,rate,48000);
    rate=48000;
    if (simulation==='echo') y=reverb(y,rate);
    if (simulation==='noise') y=room(y,rate);
  }
  const gate=kind==='room' ? -60 : kind==='personal' ? -54 : fileGate(y,rate);
  const rawStart=performance.now();
  const before=await analyzeOffline(y,rate,preset,gate);
  const rawMs=performance.now()-rawStart;
  function describe(frames:Probe[]) {
    const hz=kind==='room'||kind==='personal' ? undefined : frames.map(f=>f.voiced ? f.frequencyHz : 0);
    return {...summarize(frames),hz};
  }
  const arms:Record<string,ReturnType<typeof describe>>={base:describe(before)};
  const gain=gainForWeakFile(y,rate);
  let extraMs=0;
  if (kind==='room'||kind==='personal') {
    arms.cpp=describe(reviewRoom(before,y,rate,preset,'cpp'));
    const start=performance.now();
    const harmonic=reviewRoom(before,y,rate,preset,'harmonics');
    extraMs=performance.now()-start;
    arms.harmonic=describe(harmonic);
  }
  if (kind!=='room') {
    const scale=(mult:number)=>y.map(x=>x*mult);
    if (kind==='phone'||kind==='weak') {
      let peak=0;
      for (const x of y) peak=Math.max(peak,Math.abs(x));
      const fixed=Math.max(1,Math.min(10**.6,.98/peak));
      arms.lower=describe(await analyzeOffline(y,rate,preset,gate-12));
      arms.fixed=describe(await analyzeOffline(scale(fixed),rate,preset,gate));
    }
    const start=performance.now();
    const boosted=gain>0 ? await analyzeOffline(scale(10**(gain/20)),rate,preset,gate) : before;
    const safe=gain>0 ? recoverWeak(before,boosted) : before;
    extraMs+=performance.now()-start;
    arms.boost=describe(boosted);
    arms.safe=describe(safe);
  }
  process.stdout.write(JSON.stringify({gate,gain,arms,rawMs,extraMs})+'\n');
}
