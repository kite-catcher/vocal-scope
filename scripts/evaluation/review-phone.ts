// 在获准使用的本地 WAV 上标出需要人工复核的时间段。原声不会写回或上传。
import fs from 'node:fs';
import path from 'node:path';
import { fileGate } from '../../src/audio/session';
import { localFile } from './manifest';
import { readWav } from './audio';
import { summarize } from './acousticCandidates';
import { roomComparison, weakComparison } from './fieldCandidates';
import { reviewNote } from './noteReview';
import { noteWindows } from './noteWindows';

const [directory,name,voice,dest,...options]=process.argv.slice(2);
if (!directory || !name || (voice!=='male' && voice!=='female') || !dest?.endsWith('.json')) {
  throw Error('用法为 外部数据根目录 相对WAV路径 male或female 数据目录下的新报告.json');
}
function inside(root:string,folder:string) {
  const rel=path.relative(root,folder);
  return rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
}
const root=fs.realpathSync(directory);
const output=fs.realpathSync(path.dirname(dest));
const repo=fs.realpathSync('.');
if (!inside(root,output) || inside(repo,output) || fs.existsSync(dest)) {
  throw Error('需在外部数据目录中指定未使用的文件名');
}
const {samples,sampleRate}=readWav(fs.readFileSync(localFile(root,name)));
const windows=noteWindows(samples,sampleRate,options);
const preset=voice;
const gate=fileGate(samples,sampleRate);
const {analyzeOffline}=await import('./runner');
const run=(pcm:Float32Array)=>analyzeOffline(pcm,sampleRate,preset,gate);
const base=await run(samples);
const weak=await weakComparison(samples,sampleRate,base,run);
const room=roomComparison(samples,sampleRate,base,preset);
const changes=[];
for (const [i,f] of base.entries()) {
  const added=!f.voiced && weak.r2[i].voiced;
  const was=f.register.register, now=room.guard[i].register.register;
  if (added || was!==now) changes.push({
    timeSec:f.timeSec,addedHz:added ? weak.r2[i].frequencyHz : null,
    source:added ? (weak.local?'local':'whole') : 'register',
    before:f.voiced ? was : null, after:f.voiced ? now : null,
    uncertain:f.voiced ? !!room.guard[i].register.uncertain : null,
  });
}
// 与本地单音实验保持相同的独立推理与门限，不从全段补检继承标签。
const notes=[];
for (const clip of windows) {
  const frames=await analyzeOffline(clip.samples,sampleRate,preset,-60);
  notes.push({startSec:clip.startSec,durationSec:.5,gate:-60,...reviewNote(clip.samples,sampleRate,frames,preset)});
}
const report={sampleRate,seconds:samples.length/sampleRate,preset,gate,notes:notes.length?notes:undefined,
  wholeGainDb:weak.gain,localPass:weak.local,base:summarize(base),
  whole:summarize(weak.r1),segment:summarize(weak.r2),
  originalRoomRule:summarize(room.r1),maleRule:summarize(room.r2),
  conservative:summarize(room.guard),changes};
fs.writeFileSync(dest,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log('原有声帧',report.base.voiced,'补帧',report.segment.voiced-report.base.voiced,
  '保守声区改票',changes.filter(c=>c.source==='register').length);
