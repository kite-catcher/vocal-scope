import fs from 'node:fs';
import path from 'node:path';
import {fileGate} from '../../src/audio/session';
import {readWav, describeInput} from './audio';
import {inspect, readEntry, resolveSeal, verifySeal, digest} from './audit';
import {combine, rates, score, type Counts} from './metrics';
import {reviewWindows} from './review';
import {makeReviewKit, attachReview} from './reviewKit';
import {approve, discover, makeRoster} from './importers';
import {describe, distribution, vowelReport, type ProfileRow} from './distribution';
import {singerKey, validate, localFile} from './manifest';

const [command, root, manifest, output, lock] = process.argv.slice(2);
const json = (file:string):unknown => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function save(file:string, data:unknown) {
  fs.writeFileSync(file, JSON.stringify(data,null,2)+'\n',{flag:'wx'});
}

type ResultRow = ProfileRow & {source:string; group:string; counts:Counts; hit:boolean|null};
function summary(entries: ResultRow[]) {
  const counts = combine(entries.map(r=>r.counts));
  const labelled = entries.filter(r=>r.hit!==null);
  const bySinger = new Map<string, Counts[]>();
  for (const r of entries) {
    const id = singerKey(r.singer);
    if (!id) continue;
    const group = bySinger.get(id) ?? [];
    group.push(r.counts);
    bySinger.set(id,group);
  }
  const groups = Array.from(bySinger.values(),rows=>rates(combine(rows)));
  const macro = Object.fromEntries(Object.keys(rates(counts)).map(key=>{
    const values = groups.map(r=>r[key as keyof typeof r]).filter(v=>v!==null);
    return [key,{singers:values.length,mean:values.length ? values.reduce((a,b)=>a+b,0)/values.length : null}];
  }));
  return {samples:entries.length,singers:groups.length,filesWithLabel:labelled.length,
    filesCorrect:labelled.length ? labelled.filter(e=>e.hit).length : null, counts, rates:rates(counts), macro,
    distribution:describe(entries.map(r=>r.profile))};
}

async function run() {
  if (root && manifest && (command==='roster'||(command==='import'&&output))) {
    const {entries,excluded}=discover(root);
    if(command==='roster'){
      save(manifest,{...makeRoster(entries),excluded});
      return console.log('待复核',entries.length,'条，已排除',excluded.length,'条非目标录音');
    }
    const list=approve(entries,json(manifest));
    inspect(root,list);
    save(output,list);
    return console.log('清单已验证',list.length,'条。盲测锁须单独生成。');
  }
  if (command==='attach-review' && root && manifest && output && lock) {
    const rows=validate(json(manifest));
    if(rows.length!==1 || rows[0].source!=='personal'||rows[0].split!=='dev')throw Error('需要一份个人开发样本');
    const {samples,sampleRate}=readEntry(root,rows[0]);
    const {analyzeOffline}=await import('./runner');
    const windows=reviewWindows(await analyzeOffline(samples,sampleRate,'male',-54));
    const kit=makeReviewKit(samples,sampleRate,windows.windows,json(localFile(root,'review-pitch-factor.json')));
    const list=attachReview(rows,kit,json(localFile(root,'核听进度.json')),json(output));
    save(lock,list);
    return console.log('已核验个人开发区间',list[0].segments?.length);
  }
  if (command==='index-history' && root && manifest) {
    const rows = ['test','validation'].flatMap(group=>fs.readdirSync(path.join(root,group)).sort().flatMap(name=>{
      const match = name.match(/^(\d+)_([mf])_(chest|falsetto)\.wav$/);
      if (!match) return [];
      return [{id:group+'-'+match[1], source:'ccmusic', permission:'CC-BY-NC-ND-4.0',
        split:'history',singer:'unknown',device:'unknown',audio:group+'/'+name,
        condition:group,preset:match[2]==='m'?'male':'female',fileLabel:match[3]}];
    }));
    save(manifest,validate(rows));
    return console.log('历史清单',rows.length);
  }
  if (command==='pair' && root && manifest && output) {
    const describe = (file:string) => {
      const {samples,sampleRate} = readWav(fs.readFileSync(file));
      return describeInput(samples,sampleRate);
    };
    const system = describe(root), app = describe(manifest);
    const diff = (a:number|null,b:number|null)=>a===null || b===null ? null : b-a;
    const result = {system,app,appMinusSystemDb:{
      rms:diff(system.rmsDb,app.rmsDb), band2to4k:diff(system.band2to4kDb,app.band2to4kDb),
      band4to8k:diff(system.band4to8kDb,app.band4to8kDb)}};
    save(output,result);
    return console.table(result.appMinusSystemDb);
  }
  if ((command==='review' || (command==='review-kit' && output)) && root && manifest) {
    const {samples,sampleRate}=readWav(fs.readFileSync(root==='-'?0:root));
    const {analyzeOffline} = await import('./runner');
    const windows=reviewWindows(await analyzeOffline(samples,sampleRate,'male',-54));
    if (command==='review-kit') save(output,makeReviewKit(samples,sampleRate,windows.windows,json(manifest)));
    else save(manifest, windows);
    return console.log('中高音总帧数',windows.eligible,'候选帧',windows.selected,'连续区间',windows.windows.length);
  }
  if (!['check','seal','dev','holdout','history'].includes(command) || !root || !manifest ||
      (!output && command!=='check') || (command==='holdout' && !lock)) {
    throw Error('用法见 docs/alpha-evaluation.md 和 docs/phase2.md。输出须为新文件。');
  }
  const entries = inspect(root, json(manifest));
  const fingerprint = digest(JSON.stringify(entries));
  const retainedHistoryDuplicates = entries.length - new Set(entries.map(e=>e.digest)).size;
  if (command==='check') return console.log({samples:entries.length, fingerprint, retainedHistoryDuplicates});
  if (command==='seal') return save(output, resolveSeal(entries));
  if (command==='holdout') verifySeal(entries,json(lock));
  const selected = entries.filter(e=>e.split===command);
  if (!selected.length) throw Error('所选分组没有样本');
  if (fs.existsSync(output)) throw Error('报告文件已存在');
  const {analyzeOffline} = await import('./runner');
  const evaluations: ResultRow[] = [];
  for (const item of selected) {
    const audio=readEntry(root,item);
    if (audio.digest!==item.digest || audio.f0Digest!==item.f0Digest || audio.sampleRate!==item.sampleRate) {
      throw Error('分析期间输入已改变 ' + item.id);
    }
    const {samples,sampleRate,reference} = audio;
    const gate = command==='history' ? -60 : fileGate(samples,sampleRate);
    const frames=await analyzeOffline(samples,sampleRate,item.preset,gate);
    const counts=score(frames,reference,item.segments??[]);
    if (item.segments?.some(s=>!frames.some(f=>f.timeSec>=s.start && f.timeSec<s.end))) {
      throw Error('标注区间未覆盖任何输出帧 ' + item.id);
    }
    const votes = new Map<string,number>();
    for (const f of frames) if (f.voiced) votes.set(f.register.register,(votes.get(f.register.register)??0)+1);
    const winner = [...votes].sort((a,b)=>b[1]-a[1])[0]?.[0];
    const hit = item.fileLabel ? winner===item.fileLabel : null;
    const singer = command==='history'||item.source==='synthetic' ? '' : item.singer;
    const group = [item.source,item.condition ?? 'all',item.preset].join('/');
    evaluations.push({group,counts,singer,hit,source:item.source,preset:item.preset,
      condition:item.condition??'all',profile:distribution(frames)});
  }
  const groups = Object.fromEntries([...new Set(evaluations.map(r=>r.group))].sort().map(group=>
    [group,summary(evaluations.filter(r=>r.group===group))]));
  const model = digest(fs.readFileSync('public/models/swiftf0.onnx'));
  const vocalSet=evaluations.filter(r=>r.source==='vocalset');
  const result = {protocol:'alpha.1',version:JSON.parse(fs.readFileSync('package.json','utf8')).version,
    command,fingerprint,retainedHistoryDuplicates,model,engine:'swiftf0',a4Hz:440,confidence:.5,
    gate:command==='history' ? -60 : 'fileGate',overall:summary(evaluations), groups,
    vocalSet:vocalSet.length?vowelReport(vocalSet):undefined};
  save(output,result);
  console.log(command, result.overall.samples, 'samples',result.overall.singers,'singers');
  console.table(Object.entries(groups).map(([group,r])=>({group,files:r.samples,hits:r.filesCorrect,
    pitch:r.rates.pitchAccuracy,register:r.rates.registerAccuracy,uncertain:r.rates.uncertainRate})));
}

await run();
