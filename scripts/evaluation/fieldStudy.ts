// 本地父进程只发送实验类型、预设、采样率和 PCM。标签与分组保留在外层。
import { createInterface } from 'node:readline';
import { fileGate } from '../../src/audio/session';
import { summarize, type Probe } from './acousticCandidates';
import { roomComparison, weakComparison } from './fieldCandidates';
import { analyzeOffline } from './runner';
import { reviewNote } from './noteReview';

for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const [kind,voice,sr,pcm]=line.split(' ');
  const rate=Number(sr);
  if (!['room','weak','vowel','personal','note'].includes(kind) || (voice!=='male' && voice!=='female') ||
      ![16000,22050,44100,48000].includes(rate)) throw Error('输入条件无效');
  const preset=voice;
  const buf=Buffer.from(pcm,'base64');
  if (!buf.length || buf.length%4) throw Error('无效 PCM');
  const x=new Float32Array(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length));
  if(kind==='note') {
    const frames=await analyzeOffline(x,rate,preset,-60);
    process.stdout.write(JSON.stringify(reviewNote(x,rate,frames,preset))+'\n');
    continue;
  }
  const gate=kind==='room' ? -60 : kind==='personal' ? -54 : fileGate(x,rate);
  const run=(y:Float32Array)=>analyzeOffline(y,rate,preset,gate);
  const base=await run(x);
  const record=(p:Probe[])=>({...summarize(p),hz:kind==='weak'?p.map(f=>f.voiced?f.frequencyHz:0):undefined});
  const arms:Record<string,ReturnType<typeof record>>={base:record(base)};
  let gain=0, local=false;
  if(kind!=='weak') {
    const room=roomComparison(x,rate,base,preset);
    arms.r1=record(room.r1);
    arms.r2=record(room.r2);
    arms.guard=record(room.guard);
  }
  if(kind!=='room') {
    const weak=await weakComparison(x,rate,base,run);
    gain=weak.gain;
    local=weak.local;
    arms.safe=record(weak.r1);
    arms.segment=record(weak.r2);
  }
  process.stdout.write(JSON.stringify({gate,gain,local,arms})+'\n');
}
