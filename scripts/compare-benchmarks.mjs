import { readFileSync } from 'node:fs';

const [before, after] = process.argv.slice(2);
if (!before || !after) throw new Error('用法：node scripts/compare-benchmarks.mjs 旧报告.json 新报告.json');
const [base, next] = [before, after].map(file => JSON.parse(readFileSync(file,'utf8')));

function ratio(n, d) {
  return d ? (100*n/d).toFixed(2)+'%' : '无样本';
}

function summary(report) {
  const {signals, metrics, recording} = report;
  const medians = signals.map(s => s.median).filter(Number.isFinite);
  const rows = {
    '标准音检出帧': signals.reduce((n,s) => n+s.detected,0),
    '八度误判帧': signals.reduce((n,s) => n+s.octave,0),
    '最大组内中位误差（音分）': medians.length ? Math.max(...medians).toFixed(2) : '无样本',
    '跨采样率不一致（条）': metrics.inconsistent,
  };
  for (const key of ['original','at48','room','reverb']) {
    const m=metrics[key];
    rows[key+' 直接命中']=m.correct+'/'+m.files+' '+ratio(m.correct,m.files);
    rows[key+' 有声帧待确认']=ratio(m.uncertain,m.voiced);
    rows[key+' 高置信帧错误占比']=ratio(m.wrongStrong,m.strong);
  }
  if (recording) {
    const {all,belowBb3:low,above} = recording;
    rows['个人样本待确认']=ratio(all.uncertain,all.voiced);
    rows['个人样本假声候选']=ratio(all.falsetto,all.voiced);
    rows['低于 Bb3 的待确认']=ratio(low.uncertain,low.voiced);
    rows['Bb3 及以上的待确认']=ratio(above.uncertain,above.voiced);
    rows['低于 Bb3 的假声候选']=ratio(low.falsetto,low.voiced);
  }
  rows['评测总耗时（毫秒）']=report.elapsedMs;
  rows['进程峰值 RSS（MiB）']=(report.peakRssKiB/1024).toFixed(1);
  return rows;
}

const a=summary(base), b=summary(next);
console.table(Object.fromEntries(Object.keys(b).map(k=>[k, {基线:a[k],本次:b[k]}])));
const failures=[];
for (const key of ['original','at48','room','reverb']) {
  const count=['room','reverb'].includes(key) ? 256 : 257;
  const m=next.metrics[key];
  if (base.metrics[key].files!==count || m.files!==count) failures.push(key+' 样本数不符');
  if (count===257 && !(m.correct/count>=.75)) failures.push(key+' 命中率不足 75%');
}
if (!(next.metrics.inconsistent<=17)) failures.push('跨采样率差异超过 17 条');
if (next.signals.length!==14 || next.signals.some(s=>s.detected!==60 || s.octave!==0 ||
    !Number.isFinite(s.median) || s.median>=10)) failures.push('标准音回归');
if (next.recording || base.recording) {
  if (!next.recording || !base.recording ||
      ['seconds','sampleRate','gateDb'].some(k=>next.recording[k]!==base.recording[k])) {
    failures.push('请在两个版本中使用同一份实录与门限');
  } else {
    const {all,belowBb3:low}=next.recording;
    if (!(low.voiced>0 && low.falsetto/low.voiced<=.50)) {
      failures.push('参考实录低于 Bb3 的假声候选超过 50% 或该区无有声帧');
    }
    if (!(all.uncertain/all.voiced<=.30)) failures.push('参考实录待确认超过 30% 或无有声帧');
  }
} else console.warn('未提供个人样本，未检验实录目标。');
if (failures.length) {
  console.error(failures.join('，'));
  process.exitCode=1;
}
