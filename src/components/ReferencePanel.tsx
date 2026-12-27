import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, Upload, X } from 'lucide-react';
import { vocalAudioEngine } from '../audio/audioEngine';
import { makeMelody, overlap, type ReferenceMelody } from '../audio/referenceMelody';
import type { CalibrationProfile } from '../audio/types';
import { loadAudio, loadRecording, type RecordingMeta } from '../storage/recordingStore';

interface Props {
  takeId: string;
  duration: number;
  recordings: RecordingMeta[];
  profile: CalibrationProfile;
  tuning: number;
  threshold: number;
  reference: ReferenceMelody | null;
  onChange: (value: ReferenceMelody | null) => void;
  playing: boolean;
  onPlay: () => void;
}

const control = 'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-xl px-2.5 text-xs font-medium text-[#0058c4] hover:bg-[#e7f1ff] disabled:cursor-default disabled:text-muted disabled:opacity-60';
const signed = (n:number, places=0) => (n > 0 ? '+' : '') + n.toFixed(places);

export function ReferencePanel({
  takeId, duration, recordings, profile, tuning, threshold, reference, onChange, playing, onPlay,
}: Props) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [lastShift, setLastShift] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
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
        result = { title: saved.title, points, audio, durationSec: saved.durationSec, semitones: 0, offsetSec: 0 };
      }
      if (request !== generation.current) return;
      if (!overlap(duration, result.durationSec, 0)) throw Error('录音时长异常，请先重解析。');
      setLastShift(0);
      onChange(result);
    } catch (err) {
      if (request === generation.current) setError('参考加载失败。' + (err instanceof Error ? err.message : String(err)));
    } finally {
      if (request === generation.current) setProgress(null);
    }
  }

  const busy = progress !== null;
  const options = recordings.filter(item => item.id !== takeId && item.frameCount > 0);
  const shift = reference?.semitones ?? 0;
  const offset = reference?.offsetSec ?? 0;
  const changeShift = (n:number) => {
    if (!reference || n < -12 || n > 12) return;
    if (n !== 0) setLastShift(n);
    onChange({...reference, semitones:n});
  };
  const changeTime = (n:number) => {
    const value = Math.round(n*100)/100;
    if (reference && overlap(duration, reference.durationSec, value)) onChange({...reference, offsetSec:value});
  };
  const summary = reference && (shift ? signed(shift)+' 半音' : '原调') + ' · ' + signed(offset,2) + ' 秒';

  return (
    <section ref={panel} aria-label="参考旋律对照" className="min-w-0 scroll-mt-20 rounded-2xl border border-border bg-card px-3">
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" aria-expanded={open} aria-controls="reference-options"
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs font-semibold"
          onClick={() => setOpen(!open)}>
          {open ? <ChevronUp className="h-4 w-4 shrink-0"/> : <ChevronDown className="h-4 w-4 shrink-0"/>}
          <span className="shrink-0">参考旋律</span>
          <span className="truncate font-normal text-muted">{busy ? `读取中 ${Math.round(progress*100)}%` : summary || '导入清唱或选择存档'}</span>
        </button>
        {reference && <>
          {reference.audio && <button type="button" className={control+' bg-[#e7f1ff]'} onClick={onPlay}
            aria-label={playing ? '暂停参考' : '试听参考'}>
            {playing ? <Pause size={14}/> : <Play size={14}/>}<span>{playing ? '暂停' : '试听'}<span className="hidden sm:inline">参考</span></span>
          </button>}
          <button type="button" aria-label="移除参考" className={control} onClick={() => {
            generation.current++;
            setProgress(null);
            setError('');
            onChange(null);
          }}><X size={17}/></button>
        </>}
      </div>
      {error && <p role="alert" className="mb-2 break-words text-xs text-red-700">{error}</p>}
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
              <button type="button" className={control} aria-label="参考提前 0.05 秒" disabled={offset-.05<=-reference.durationSec}
                onClick={()=>changeTime(offset-.05)}>−</button>
              <span className="w-16 text-center font-semibold tabular-nums">{signed(offset,2)} 秒</span>
              <button type="button" className={control} aria-label="参考延后 0.05 秒" disabled={offset+.05>=duration}
                onClick={()=>changeTime(offset+.05)}>＋</button>
              <button type="button" className={control} disabled={!offset} onClick={()=>changeTime(0)}>归零</button>
            </div>
          </div>
          <input type="range" aria-label="平移参考时间" className="h-6 w-full cursor-pointer accent-brand"
            min={-Math.max(0,Math.ceil(reference.durationSec*20)-1)/20} max={Math.max(0,Math.ceil(duration*20)-1)/20}
            step={.05} value={offset} onChange={e=>changeTime(Number(e.target.value))}/>
          <p className="text-xs text-muted">向右延后参考。移调只改变虚线，{reference.audio ? '试听保留原音。' : '此存档无原声。'}</p>
        </> : <p className="mt-2 text-xs text-muted">请选择单人清唱。参考仅用于本次复盘，不会写入存档。</p>}
      </div>
    </section>
  );
}
