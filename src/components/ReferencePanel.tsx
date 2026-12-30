import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, Upload, X } from 'lucide-react';
import { vocalAudioEngine } from '../audio/audioEngine';
import { makeMelody, mapTime, overlap, sameSource, type MelodyPoint, type ReferenceMelody } from '../audio/referenceMelody';
import { evaluatePitch, type Match } from '../audio/melodyComparison';
import type { MelodyRequest } from '../audio/workers/melodyWorker';
import type { CalibrationProfile, PitchFrame } from '../audio/types';
import { loadAudio, loadRecording, type RecordingMeta } from '../storage/recordingStore';

interface Props {
  takeId: string;
  takeAudioId?: string;
  takeFrames: readonly PitchFrame[];
  duration: number;
  recordings: RecordingMeta[];
  profile: CalibrationProfile;
  tuning: number;
  threshold: number;
  reference: ReferenceMelody | null;
  onChange: (value: ReferenceMelody | null) => void;
  playbackBlocked: boolean;
  playing: boolean;
  onPlay: () => void;
  showOptions: RefObject<(() => void) | null>;
}

const control = 'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-xl px-2.5 text-xs font-medium text-[#0058c4] hover:bg-[#e7f1ff] disabled:cursor-default disabled:text-muted disabled:opacity-60';
const signed = (n:number, places=0) => (n > 0 ? '+' : '') + n.toFixed(places);
const percent = (n:number) => Math.round(n*100) + '%';

function describeShift(n:number) {
  if (n === 0) return '实唱接近原调';
  const direction = n < 0 ? '低' : '高';
  return Math.abs(n) === 12 ? `实唱${direction} 1 个八度` : `实唱${direction} ${Math.abs(n)} 个半音`;
}

export function ReferencePanel({
  takeId, takeAudioId, takeFrames, duration, recordings, profile, tuning, threshold, reference, onChange, playbackBlocked, playing, onPlay, showOptions,
}: Props) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [lastShift, setLastShift] = useState(0);
  const [comparison, setComparison] = useState<{take:MelodyPoint[]; match:Match} | null>(null);
  const worker = useRef<Worker | null>(null);
  const match = comparison?.match;
  const score = useMemo(() => comparison?.match.ok && reference
    ? evaluatePitch(comparison.take, reference.points, reference) : null, [comparison,reference]);
  const fileRef = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useImperativeHandle(showOptions,()=>()=>{
    setOpen(true);
    toggle.current?.focus({preventScroll:true});
    panel.current?.scrollIntoView({block:'start'});
  },[]);
  const generation = useRef(0);
  useEffect(() => () => {
    generation.current++;
    worker.current?.terminate();
  }, []);
  useEffect(() => {
    if (reference && window.matchMedia('(max-width: 639px)').matches) {
      panel.current?.scrollIntoView({ block: 'start' });
    }
  }, [reference?.points]);

  async function select(source: File | RecordingMeta) {
    const request = ++generation.current;
    setError('');
    setProgress(0);
    try {
      let result: ReferenceMelody;
      if (source instanceof File) {
        const track = await vocalAudioEngine.analyzeAudioFile(source, profile, tuning, threshold, p => {
          if (request === generation.current) setProgress(p);
        });
        result = {
          title: source.name, points: makeMelody(track.frames, tuning), audio: track.audioBlob,
          durationSec: track.durationSec, semitones: 0, offsetSec: 0,
        };
      } else {
        const saved = await loadRecording(source.id);
        const points = makeMelody(saved.frames, tuning);
        const audio = saved.audioId ? await loadAudio(saved.audioId) : undefined;
        result = { title: saved.title, points, audio, audioId:saved.audioId,
          durationSec: saved.durationSec, semitones: 0, offsetSec: 0 };
      }
      if (request !== generation.current) return;
      if (!overlap(duration, result.durationSec, 0)) throw Error('录音时长异常，请先重解析。');
      let take: MelodyPoint[] = [];
      let estimate: Match;
      try {
        take = makeMelody(takeFrames, tuning);
        if (!result.points.some(p => (p.confidence ?? 1) >= .6)) {
          throw Error('参考音高置信度不足。');
        }
        setProgress(-1);
        const job = new Worker(new URL('../audio/workers/melodyWorker.ts', import.meta.url), {type:'module'});
        worker.current = job;
        estimate = await new Promise<Match>((resolve,reject) => {
          job.onmessage = (e:MessageEvent<Match>) => resolve(e.data);
          job.onerror = e => reject(Error(e.message || '自动对齐线程启动失败。'));
          job.onmessageerror = () => reject(Error('无法读取对齐结果。'));
          job.postMessage({ take, reference: result.points } satisfies MelodyRequest);
        });
      } catch (err) {
        estimate = {ok:false,reason:'自动对齐不可用。' + (err instanceof Error ? err.message : String(err))};
      } finally {
        if (generation.current === request) {
          worker.current?.terminate();
          worker.current = null;
        }
      }
      if (request !== generation.current) return;
      setComparison({take,match:estimate});
      if (estimate.ok) {
        result = { ...result, offsetSec:estimate.offsetSec, semitones:estimate.semitones, warp:estimate.warp };
        if (window.matchMedia('(max-width: 639px)').matches) setOpen(false);
      }
      setLastShift(result.semitones);
      onChange(result);
    } catch (err) {
      if (request === generation.current) {
        setError('参考加载失败。' + (err instanceof Error ? err.message : String(err)) +
          (reference ? '已保留之前的参考。' : ''));
      }
    } finally {
      if (request === generation.current) setProgress(null);
    }
  }

  const busy = progress !== null;
  const options = recordings.filter(item => item.id !== takeId && item.frameCount > 0);
  const shift = reference?.semitones ?? 0;
  const offset = reference?.offsetSec ?? 0;
  const alignedDuration = reference ? mapTime(reference.durationSec, reference.warp) : 0;
  const automatic = match?.ok && reference?.warp===match.warp && offset===match.offsetSec && shift===match.semitones;
  const changeShift = (n:number) => {
    if (!reference || n < -12 || n > 12) return;
    if (n !== 0) setLastShift(n);
    onChange({...reference, semitones:n});
  };
  const changeTime = (n:number) => {
    const value = Math.round(n*100)/100;
    if (reference && overlap(duration, alignedDuration, value)) onChange({...reference, offsetSec:value});
  };
  const summary = reference && (shift ? signed(shift)+' 半音' : '原调') + ' · ' + signed(offset,2) + 's';

  return (
    <section ref={panel} aria-label="参考旋律对照" className="min-w-0 rounded-2xl border border-border bg-card px-3">
      <div className="flex min-w-0 items-center gap-1">
        <button ref={toggle} type="button" aria-expanded={open} aria-controls="reference-options"
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs font-semibold"
          onClick={() => setOpen(!open)}>
          {open ? <ChevronUp className="h-4 w-4 shrink-0"/> : <ChevronDown className="h-4 w-4 shrink-0"/>}
          <span className="shrink-0">参考旋律</span>
          <span className="truncate font-normal text-muted">{busy ? progress<0 ? '自动对齐中…' : `读取中 ${Math.round(progress*100)}%` : summary || '导入清唱或选择存档'}</span>
        </button>
        {reference && <>
          {reference.audio && <button type="button" className={control+' bg-[#e7f1ff]'} disabled={playbackBlocked} onClick={onPlay}
            aria-label={playing ? '暂停参考' : '试听参考'}>
            {playing ? <Pause size={14}/> : <Play size={14}/>}<span>{playing ? '暂停' : '试听'}<span className="hidden sm:inline">参考</span></span>
          </button>}
          <button type="button" aria-label="移除参考" className={control} onClick={() => {
            generation.current++;
            worker.current?.terminate();
            worker.current = null;
            setComparison(null);
            setProgress(null);
            setError('');
            onChange(null);
          }}><X size={17}/></button>
        </>}
      </div>
      {error && <p role="alert" className="mb-2 break-words text-xs text-red-700">{error}</p>}
      {sameSource(takeAudioId, reference?.audioId) && (
        <p role="status" className="mb-2 rounded-lg bg-amber-50 px-2 py-1.5 text-xs leading-5 text-amber-900">
          <strong>同一原声 · 分析对照</strong>，不计入练习进步。
        </p>
      )}
      {reference && match && (
        <div className="border-t border-border pb-2 text-xs" aria-label="音准评价" role="region" aria-live="polite">
          {match.ok ? <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 py-1">
              <div>
                <strong className="block text-sm">{describeShift(match.semitones)}</strong>
                <span className="text-muted">{automatic ? '自动对齐 · 匹配度'+match.strength : '已手动调整'}</span>
              </div>
              {automatic && !open ? <button type="button" className={control} onClick={()=>setOpen(true)}>手动微调</button>
                : <button type="button" className={control} disabled={automatic || busy} onClick={() => {
                setLastShift(match.semitones);
                onChange({ ...reference, offsetSec:match.offsetSec, semitones:match.semitones, warp:match.warp });
              }}>恢复自动</button>}
            </div>
            {score ? <>
              <dl className="grid grid-cols-3 divide-x divide-border rounded-xl bg-bg py-2 text-center tabular-nums">
                <div><dt className="text-muted">原调命中</dt><dd className="text-base font-semibold">{percent(score.original)}</dd></div>
                <div><dt className="text-muted">当前调命中</dt><dd className="text-base font-semibold text-[#0058c4]">{percent(score.adjusted)}</dd></div>
                <div><dt className="text-muted">有效覆盖</dt><dd className="text-base font-semibold">{percent(score.coverage)}</dd></div>
              </dl>
              <p className="mt-1 flex flex-wrap gap-x-3 text-muted tabular-nums">
                <span>原调偏差 {signed(score.biasCents)} 音分</span>
                {shift !== 0 && <span>当前偏差 {signed(score.biasCents-shift*100)} 音分</span>}
              </p>
              {open && <p className="mt-1 text-muted">偏差取中位数。±50 音分内算命中，漏唱计入总数。</p>}
            </> : <p className="text-muted">有效重叠不足，暂不评分。请恢复自动或微调时间。</p>}
          </> : <p className="pt-2 text-muted">{match.reason} 暂不评分，可手动对照。</p>}
        </div>
      )}
      <div id="reference-options" hidden={!open} className="border-t border-border pb-2 pt-2">
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" className="hidden" accept="audio/*,.wav" aria-label="导入参考清唱"
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file && !busy) void select(file);
            }}/>
          <button type="button" className={control+' shrink-0 bg-[#e7f1ff]'} disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={15}/>导入清唱
          </button>
          <select aria-label="选择参考存档" className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-xl border border-border bg-bg px-2 text-xs"
            disabled={busy || !options.length} value="" onChange={e => {
              const selected = options.find(item => item.id === e.target.value);
              if (selected) void select(selected);
            }}>
            <option value="" disabled>{options.length ? '选择参考存档' : '暂无其他存档'}</option>
            {options.map(r => <option key={r.id} value={r.id}>{r.title} · {r.durationSec.toFixed(1)}s</option>)}
          </select>
        </div>
        {reference ? <>
          <div className="mt-2 truncate text-xs font-medium" title={reference.title}>
            <span aria-hidden="true" className="mr-1.5 inline-block w-6 align-middle border-t-2 border-dashed border-amber-600"/>
            参考虚线 · {reference.title}
          </div>
          <div className="mt-1 grid gap-x-4 sm:grid-cols-2">
            <div className="flex items-center justify-between text-xs">
              <span>导轨移调</span>
              <button type="button" className={control} aria-label="参考降低半音" disabled={shift<=-12} onClick={()=>changeShift(shift-1)}>−</button>
              <span className="w-14 text-center font-semibold tabular-nums">{signed(shift)} 半音</span>
              <button type="button" className={control} aria-label="参考升高半音" disabled={shift>=12} onClick={()=>changeShift(shift+1)}>＋</button>
              <button type="button" className={control} disabled={!shift && !lastShift} onClick={()=>changeShift(shift ? 0 : lastShift)}>
                {!shift && lastShift ? '还原移调' : '原调'}
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span>参考时间</span>
              <button type="button" className={control} aria-label="参考提前 0.05 秒" disabled={offset-.05<=-alignedDuration}
                onClick={()=>changeTime(offset-.05)}>−</button>
              <span className="w-16 text-center font-semibold tabular-nums">{signed(offset,2)} 秒</span>
              <button type="button" className={control} aria-label="参考延后 0.05 秒" disabled={offset+.05>=duration}
                onClick={()=>changeTime(offset+.05)}>＋</button>
              <button type="button" className={control} disabled={!offset} onClick={()=>changeTime(0)}>归零</button>
            </div>
          </div>
          <input type="range" aria-label="平移参考时间" className="h-6 w-full cursor-pointer accent-brand"
            min={-Math.max(0,Math.ceil(alignedDuration*20)-1)/20} max={Math.max(0,Math.ceil(duration*20)-1)/20}
            step={.05} value={offset} onChange={e=>changeTime(Number(e.target.value))}/>
          {match?.ok && <button type="button" className={control} aria-pressed={!reference.warp} onClick={() => {
            onChange({ ...reference, offsetSec:reference.warp ? 0 : match.offsetSec,
              warp:reference.warp ? undefined : match.warp });
          }}>{reference.warp ? '关闭自动对齐' : '应用自动对齐'}</button>}
          <p className="text-xs text-muted">右移延后参考。移调影响导轨和评分，{reference.audio ? '试听用原音。' : '此存档无原声。'}</p>
        </> : <p className="mt-2 text-xs text-muted">请选择单人清唱。参考仅用于本次复盘，不会写入存档。</p>}
      </div>
    </section>
  );
}
