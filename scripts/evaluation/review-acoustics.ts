/** Compare one authorised local PCM16 WAV. Keep room and weak-input candidates independent. */
import fs from 'node:fs';
import path from 'node:path';
import { fileGate } from '../../src/audio/session';
import { gainForWeakFile, recoverWeak, reviewRoom, summarize } from './acousticCandidates';
import { readWav } from './audio';
import { localFile } from './manifest';

const [root,name,preset,report,manual]=process.argv.slice(2);
if (!root || !name || !['male','female'].includes(preset) || !/^[a-zA-Z0-9_-]+\.json$/.test(report)) {
  throw Error('需要外部数据根目录、相对 WAV 路径、male/female、全新报告名和可选门限');
}
const out=fs.realpathSync(root);
const relative=path.relative(fs.realpathSync('.'),out);
if (!relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative)) {
  throw Error('报告只能写入外部数据目录');
}
const dest=path.join(out,report);
if (fs.existsSync(dest)) throw Error('请使用全新的报告名');
const {samples,sampleRate}=readWav(fs.readFileSync(localFile(out,name)));
const gate=manual===undefined ? fileGate(samples,sampleRate) : Number(manual);
if (!Number.isFinite(gate) || gate>0 || gate< -100) throw Error('无效门限');

const {analyzeOffline}=await import('./runner');
const run=(y:Float32Array)=>analyzeOffline(y,sampleRate,preset==='female'?'female':'male',gate);
const base=await run(samples);
const room=reviewRoom(base,samples,sampleRate,preset==='female'?'female':'male','harmonics');
const gain=gainForWeakFile(samples,sampleRate);
const weak=gain>0 ? recoverWeak(base,await run(samples.map(x=>x*10**(gain/20)))) : base;
const changes=base.flatMap((f,i)=>{
  const added=!f.voiced && weak[i].voiced;
  if (!added && f.register.register===room[i].register.register) return [];
  return [{timeSec:f.timeSec,addedHz:added ? weak[i].frequencyHz : null,
    original:f.voiced ? f.register.register : null, room:f.voiced ? room[i].register.register : null,
    uncertain:f.voiced ? !!room[i].register.uncertain : null}];
});
const summary={sampleRate,preset,gate,gain,base:summarize(base),room:summarize(room),weak:summarize(weak)};
fs.writeFileSync(dest,JSON.stringify({...summary,changes},null,2)+'\n',{flag:'wx'});
console.log('voiced',summary.base.voiced,'extra',summary.weak.voiced-summary.base.voiced,'changed',changes.length);
