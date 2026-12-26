import type { PitchFrame } from '../types';
import type { CalibrationSampleInput } from './registerClassifier';

// 只从音频分析帧取样，避开起音、长间隙与屏幕保持的音名。
export function calibrationRun(frames: readonly PitchFrame[], start: number, target?: number) {
  let run: PitchFrame[] = [];
  let best: PitchFrame[] = [];
  let first = frames.length;
  while (first > 0 && frames[first-1].timeSec >= start) first--;
  for (let i=first; i<frames.length; i++) {
    const f = frames[i];
    const prev = run.at(-1);
    if (prev && (f.timeSec <= prev.timeSec || f.timeSec-prev.timeSec > .025 ||
        Math.abs(f.midiFloat-prev.midiFloat) > (target === undefined ? 1.6 : .65))) run=[];
    if (!f.voiced || f.confidence < .65 || f.acoustics.clipped || f.loudnessDb < -60 ||
        (target !== undefined && Math.abs(f.midiFloat-target) > .85)) {
      run=[];
      continue;
    }
    run.push(f);
    if (run.length > best.length) best=run;
  }
  return best;
}

function median(values:number[]) {
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
}

// 短促杂音不会打断测量。持续的窄带嗡声即使被跟踪成音高，也不等同于人声。
// 按本轮较安静的 20% 估算环境响度，结合音高起伏、多个谐波和相对响度判断。
export function hasNoiseInterference(frames: readonly PitchFrame[]): boolean {
  const windowSize = 12; // 连续约 0.19 秒
  if (frames.length < windowSize) return false;
  const levels = frames.map(f => f.loudnessDb).sort((a,b) => a-b);
  const floor = levels[Math.floor(levels.length * .2)];
  let run = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const gap = i ? f.timeSec - frames[i-1].timeSec : 0;
    if (gap <= 0 || gap > .025) run = 0;
    if (!f.voiced || f.confidence < .65) {
      run = 0;
      continue;
    }
    if (++run < windowSize) continue;
    const segment = frames.slice(i + 1 - windowSize, i + 1);
    const pitch = segment.map(s => s.midiFloat).sort((a,b) => a-b);
    const moving = pitch[windowSize-2] - pitch[1] > .12;
    const prominent = median(segment.map(s => s.loudnessDb)) - floor > 6;
    const harmonics = median(segment.map(s => s.acoustics.harmonicEnergyRatioDb));
    const upper = median(segment.map(s => s.acoustics.upperHarmonicRatioDb));
    // 即使起始时已经在唱，强而丰富的泛音也可识别为持续发声。
    if (harmonics > -5 && upper > -17) return true;
    if (harmonics > -20 && upper > -32 && (moving || prominent)) return true;
  }
  return false;
}

// 首次上行。复核可下行，按音高从低到高对齐后比较两侧的持续变化。
export function slideTransition(samples: readonly CalibrationSampleInput[], review = false): number | null {
  if (samples.length < 24) return null;
  if (samples.some(s => !Number.isFinite(s.midiFloat) || s.acoustics.clipped)) return null;
  const delta = samples.at(-1)!.midiFloat - samples[0].midiFloat;
  const span = review ? Math.abs(delta) : delta;
  if (span < 4) return null;
  let travel = 0;
  for (let i=1;i<samples.length;i++) {
    const a=samples[i-1], b=samples[i];
    const step=Math.abs(a.midiFloat-b.midiFloat);
    if (step>1.6 || (a.timeSec!==undefined && b.timeSec!==undefined &&
      (b.timeSec<=a.timeSec || b.timeSec-a.timeSec>.04))) return null;
    travel+=step;
  }
  if (travel > span*2.5) return null;
  if (delta < 0) samples = [...samples].reverse();
  const w = Math.max(6,Math.min(22,Math.floor(samples.length*.16)));
  function features(slice:readonly CalibrationSampleInput[]) {
    const ac=slice.map(f=>f.acoustics);
    return [median(ac.map(a=>a.harmonicEnergyRatioDb)),
      -median(ac.map(a=>a.h1h2RobustDb)),median(ac.map(a=>a.upperHarmonicRatioDb))];
  }
  // 用更远的两侧检查持续性，抑制短暂的元音变化和贯穿全程的缓慢漂移。
  const low=features(samples.slice(0,w));
  const high=features(samples.slice(-w));
  let strongest=0;
  let center:number|null=null;
  for(let i=w;i<=samples.length-w;i++){
    const before=features(samples.slice(i-w,i)), after=features(samples.slice(i,i+w));
    const differences=before.map((n,j)=>n-after[j]);
    const evidence=median(differences);
    if (evidence<4 || samples[i+w-1].midiFloat-samples[i-w].midiFloat<.65) continue;
    const sustained = differences.filter((d,j) => {
      const total = low[j] - high[j];
      return d>=4 && total>=4 && d>=.35*total && d<=1.8*total;
    });
    if (sustained.length < 2) continue;
    const score=evidence/(1+Math.abs(i-samples.length/2)*.001);
    if(score>strongest) {
      strongest=score;
      center=(samples[i-1].midiFloat+samples[i].midiFloat)/2;
    }
  }
  return center;
}
