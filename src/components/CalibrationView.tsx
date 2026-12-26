import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Play,
  RotateCcw,
  Sliders,
  Volume2,
  AlertTriangle,
  Mic,
  Square,
} from 'lucide-react';
import type { CalibrationProfile, PitchFrame } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import {
  buildCalibrationFromSamples, calibrationFloor, referencePairs,
  DEFAULT_CALIBRATION_PROFILES,
  type CalibrationSampleInput,
} from '../audio/dsp/registerClassifier';
import { formatSpanLabel, midiToNoteInfo } from '../audio/musicTheory';
import { calibrationRun, slideTransition } from '../audio/dsp/calibration';
import { vocalAudioEngine } from '../audio/audioEngine';
import { pianoSynth } from '../audio/pianoSynth';

interface CalibrationViewProps {
  profiles: CalibrationProfile[];
  activeProfile: CalibrationProfile;
  onSelectProfile: (id: string) => void;
  onSaveProfile: (profile: CalibrationProfile) => void;
  isListening: boolean;
  onEnsureMic: () => Promise<boolean>;
  framesRef: React.RefObject<PitchFrame[]>;
  latestFrame: PitchFrame | null;
  latestLevelDb: number;
  a4Hz: number;
}

type CalibPhase = 'noise' | 'chest' | 'falsetto' | 'mix' | 'slide' | 'repeat';
const TARGET_SAMPLES = { chest: 62, falsetto: 62, mix: 62, slide: 190, repeat: 190 };
const blankCounts = { noise:0, chest:0, falsetto:0, mix:0, slide:0, repeat:0 };
const blankDone = { noise:false, chest:false, falsetto:false, mix:false, slide:false, repeat:false };
const emptyTakes = (): Record<Exclude<CalibPhase,'noise'>,CalibrationSampleInput[]> =>
  ({chest:[],falsetto:[],mix:[],slide:[],repeat:[]});

export const CalibrationView: React.FC<CalibrationViewProps> = ({
  profiles,
  activeProfile,
  onSelectProfile,
  onSaveProfile,
  isListening,
  onEnsureMic,
  framesRef,
  latestFrame,
  latestLevelDb,
  a4Hz,
}) => {
  const [capturing, setCapturing] = useState<CalibPhase | null>(null);
  const [phaseProgress, setPhaseProgress] = useState(0);
  const [phaseDone, setPhaseDone] = useState(blankDone);
  const [counts, setCounts] = useState(blankCounts);
  const [target,setTarget] = useState(() => activeProfile.paired ? Math.round(activeProfile.chestRef.midi) :
    activeProfile.voiceType.startsWith('male') ? 60 : 65);
  const [feedback,setFeedback] = useState('');
  const [demo,setDemo] = useState(false);
  const [pending,setPending] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [separationScore, setSeparationScore] = useState<number | null>(null);
  const [finishedBanner, setFinishedBanner] = useState(false);

  const noiseRef = useRef<number[]>([]);
  const takes = useRef(emptyTakes());
  const timerRef = useRef<number | null>(null);
  const demoTimer = useRef<number | null>(null);
  const request = useRef(0);
  const playReference = () => {
    if (demo || capturing || pending) return;
    pianoSynth.playGuide(target,1.2,.72,a4Hz);
    vocalAudioEngine.markGuide(1.2);
    setDemo(true);
    demoTimer.current=window.setTimeout(()=>setDemo(false),1700);
  };
  useEffect(() => () => {
    vocalAudioEngine.updateConfig({ calibrationFloorDb: null });
    request.current++;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    if (demoTimer.current !== null) window.clearTimeout(demoTimer.current);
    pianoSynth.stopGuide();
  }, []);

  const stopCapture = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    vocalAudioEngine.updateConfig({ calibrationFloorDb: null });
    setCapturing(null);
    setPhaseProgress(0);
  };

  const finalizeCalibration = () => {
    const {chest,falsetto,slide,repeat,mix}=takes.current;
    const res = buildCalibrationFromSamples(activeProfile,noiseRef.current,chest,falsetto,
      phaseDone.slide ? slide : [],phaseDone.mix ? mix : [],phaseDone.repeat ? repeat : []);
    setWarnings(res.warnings);
    setSeparationScore(res.separationScore);
    if (!res.accepted || !res.profile.paired) {
      if (res.accepted) setWarnings(['两组音高差别太大，请对照同一参考音重新采集。']);
      setFinishedBanner(false);
      return;
    }
    onSaveProfile(res.profile);
    setFinishedBanner(true);
  };

  useEffect(() => {
    if (capturing && !isListening) {
      stopCapture();
      setWarnings(['麦克风已关闭，请重新采集该步骤。']);
    }
  }, [capturing, isListening]);

  const conclude = (phase:CalibPhase) => {
    stopCapture();
    const slide = phase==='slide'||phase==='repeat';
    const valid=phase==='noise' ? noiseRef.current.length>=100 :
      slide ? slideTransition(takes.current[phase], phase==='repeat')!==null : takes.current[phase].length>=40;
    setPhaseDone(prev=>({...prev,[phase]:valid}));
    if(!valid) setWarnings([slide ? '未找到持续的声区变化。请保持同一元音连贯滑音，也可以直接应用真、假声校准。'
      : phase==='noise' ? '安静采样不足，请重新采集。' : '稳定样本不足，请连续保持同一个音，或选择更舒适的参考音。']);
  };

  const startPhase = async (phase: CalibPhase) => {
    const token=++request.current;
    setPending(true);
    const ok=await onEnsureMic();
    if (request.current!==token) return;
    setPending(false);
    if (!ok) return;
    stopCapture();
    setFinishedBanner(false);
    setWarnings([]);
    setSeparationScore(null);
    if (phase==='noise') noiseRef.current=[];
    else takes.current[phase]=[];
    setCounts(prev=>({...prev,[phase]:0}));
    setPhaseDone(prev=>({...prev,[phase]:false,...(phase==='slide'?{repeat:false}:{})}));
    // 仅在这一轮采集时覆盖门限，结束、切页、超时或中断均恢复原档案。
    if (phase !== 'noise' && phaseDone.noise) {
      vocalAudioEngine.updateConfig({
        calibrationFloorDb: calibrationFloor(noiseRef.current, activeProfile.noiseFloorDb),
      });
    }
    setCapturing(phase);
    setFeedback('准备采集…');
    const start=vocalAudioEngine.captureTime()+.25;
    const started=performance.now();
    timerRef.current=window.setInterval(()=>{
      const stream=framesRef.current;
      const latest=stream.at(-1);
      if (document.hidden || performance.now()-started>10000) {
        stopCapture();
        setWarnings(['采集中断或超时，请检查输入和参考音后再试。']);
        return;
      }
      if(!latest || latest.timeSec<start) return;
      if(phase==='noise'){
        const recent=stream.filter(f=>f.timeSec>=start);
        if(recent.some(f=>f.voiced)) {
          stopCapture(); setWarnings(['底噪中检测到有音高的声音，请保持安静后重试。']); return;
        }
        noiseRef.current=recent.map(f=>f.loudnessDb);
        setFeedback('保持安静');
        setCounts(prev=>({...prev,noise:recent.length}));
        setPhaseProgress(Math.min(1,recent.length/125));
        if(recent.length>=125) conclude(phase);
        return;
      }
      const sliding=phase==='slide'||phase==='repeat';
      const run=calibrationRun(stream,start,sliding ? undefined : target);
      const limit=TARGET_SAMPLES[phase];
      takes.current[phase]=run.slice(0,limit);
      const count=takes.current[phase].length;
      setCounts(prev=>({...prev,[phase]:count}));
      setPhaseProgress(Math.min(1,count/limit));
      setFeedback(latest.acoustics.clipped ? '输入过强，请离麦克风远一点' :
        !latest.voiced ? '等待持续发声' : latest.confidence<.65 ? '音高暂不稳定' :
        sliding ? (phase==='repeat' ? '连贯上行或下行，完成后点结束采集' : '持续上行，完成后可点结束采集') :
        Math.abs(latest.midiFloat-target)>.85 ? (latest.midiFloat>target?'请稍降音高':'请稍升音高') : '保持当前音高');
      if(count>=limit || (sliding && count>=50 && latest.timeSec-run[count-1].timeSec>.35)) conclude(phase);
    },65);
  };

  const discardTakes = () => {
    takes.current=emptyTakes();
    noiseRef.current=[];
    setPhaseDone(blankDone);
    setCounts(blankCounts);
    setWarnings([]);
    setSeparationScore(null);
    setFinishedBanner(false);
  };

  const resetToPreset = () => {
    stopCapture();
    const preset =
      DEFAULT_CALIBRATION_PROFILES.find((p) => p.voiceType === activeProfile.voiceType) ??
      DEFAULT_CALIBRATION_PROFILES[0];
    onSaveProfile({
      ...preset,
      id: activeProfile.id,
      name: activeProfile.name,
      calibrated: false,
      registerBias: 0,
      updatedAt: Date.now(),
    });
    discardTakes();
  };

  const biasPct = Math.round((activeProfile.registerBias ?? 0) * 100);
  const canFinalizeEarly = phaseDone.chest && phaseDone.falsetto;
  const busy = !!capturing || pending || demo;
  const savedPairs = referencePairs(activeProfile);
  const replacing = savedPairs.some(p => Math.round(p.chestRef.midi) === target);
  const targetName = midiToNoteInfo(target).noteName;
  const voiced = Boolean(latestFrame?.voiced && latestFrame.midiFloat > 0);
  const regMeta = latestFrame ? REGISTER_META[latestFrame.register.register] : REGISTER_META.unvoiced;

  const steps: Array<{
    key: CalibPhase;
    title: string;
    hint: string;
    demoMidi?: number;
    badge?: string;
    optional?: boolean;
  }> = [
    {
      key: 'noise',
      title: '1. 环境底噪检测',
      hint: '保持安静 2 秒，自动建立环境噪音门限，过滤风扇/空调底噪。',
    },
    {
      key: 'chest',
      title: '2. 舒适真声',
      hint: '用接近说话的音色唱「啊」，平稳保持约一秒。',
      demoMidi: target,
    },
    {
      key:'falsetto', title:'3. 轻柔假声',
      hint:'保持同一音高和元音，换成轻柔假声。两种声音都轻松时再采集。',
      demoMidi:target,
    },
    {
      key:'mix', title:'4. 个人混声参考', optional:true, badge:'可选',
      hint:'如果能稳定发出混声，用同一音高唱「啊」。不确定时可以跳过。',
      demoMidi:target,
    },
    {
      key:'slide', title:'5. 上行滑音', optional:true,badge:'可选',
      hint:'约三秒从舒适低音滑到轻松高音。尽量连贯，不必冲高音。',
    },
    {
      key:'repeat', title:'6. 滑音复核', optional:true,badge:'复核',
      hint:'可从高到低滑回，也可重复上行。两次过渡位置相差不超过两个半音才更新换声区。',
    },
  ];

  const db = Math.max(-70, Math.min(0, latestLevelDb));
  const dbPct = Math.round(((db + 70) / 70) * 100);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* 左侧：分步抗污染校准向导 */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">个人声区校准</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                选真声、假声都能轻松唱出的音。两次都唱「啊」，保持相近的音量和麦克风距离。
              </p>
            </div>
          </div>
          <div className="mt-4 rounded-xl bg-bg p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-3 text-sm text-muted">共同参考音
                <select className="rounded-lg border border-border bg-overlay px-3 text-base font-semibold text-emerald-300"
                  value={target} disabled={busy} onChange={e=>{setTarget(Number(e.target.value)); discardTakes();}}>
                  {Array.from({length:43},(_,i)=>i+42).map(n=><option key={n} value={n}>{midiToNoteInfo(n).noteName}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy} className="rounded-lg bg-overlay px-3 text-sm" onClick={playReference}>
                {demo ? '等待余音结束' : '试听 ' + targetName}
              </button>
            </div>
            {savedPairs.length>0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" aria-label="已保存的参考音">
                <span className="text-muted">已校准</span>
                {savedPairs.map(p => (
                  <button type="button" key={p.chestRef.midi} disabled={busy}
                    aria-pressed={Math.round(p.chestRef.midi)===target}
                    onClick={() => {
                      if (Math.round(p.chestRef.midi)!==target) {
                        setTarget(Math.round(p.chestRef.midi));
                        discardTakes();
                      }
                    }}
                    className="min-h-11 rounded-lg border border-border px-3 text-sky-200 aria-pressed:border-emerald-400 aria-pressed:text-emerald-300">
                    {midiToNoteInfo(p.chestRef.midi).noteName}{p.mixRef ? ' · 含混声' : ''}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {replacing ? '应用后将替换这个音的参考，包括混声。' : '完成同音真假声采集后点应用，即可保存这个音。'}
              换音会清空本轮未保存的采样，其他已保存的音会保留。可选另一个舒适的音补充校准。
            </p>
          </div>
          <div className="mt-4 flex flex-col gap-2.5">
            {steps.map((item) => {
              const active = capturing === item.key;
              const done = phaseDone[item.key];
              return (
                <div
                  key={item.key}
                  className={`rounded-xl border p-3.5 transition ${
                    active
                      ? 'border-sky-400/70 bg-sky-500/10 shadow-[0_0_20px_rgba(56,189,248,0.12)]'
                      : done
                      ? 'border-emerald-400/40 bg-emerald-500/5'
                      : 'border-border bg-overlay/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : active ? (
                        <Mic className="h-4 w-4 animate-pulse text-sky-400" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-slate-500" />
                      )}
                      <span className="text-sm font-medium text-foreground">{item.title}</span>
                      {item.badge && (
                        <span className="rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.demoMidi !== undefined && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={item.title+'试听'}
                          onClick={playReference}
                          className="cursor-pointer flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] text-sky-300 hover:bg-overlay"
                        >
                          <Volume2 className="h-3 w-3" />
                          听示范音
                        </button>
                      )}
                      {item.key==='mix' && done && !busy && (
                        <button type="button" className="px-2 text-xs text-muted" onClick={()=>{
                          takes.current.mix=[]; setPhaseDone(p=>({...p,mix:false})); setCounts(p=>({...p,mix:0}));
                          setFinishedBanner(false);
                        }}>清除混声</button>
                      )}
                      {active ? (
                        <button
                          type="button"
                          onClick={() => conclude(item.key)}
                          className="cursor-pointer flex items-center gap-1 rounded-lg border border-red-400/50 bg-red-500/20 px-2.5 py-1 text-[11px] font-medium text-red-300"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          结束采集
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || (item.optional && !canFinalizeEarly) || (item.key==='repeat' && !phaseDone.slide)}
                          aria-label={item.title+'采集'}
                          onClick={() => void startPhase(item.key)}
                          className="cursor-pointer flex min-h-11 items-center gap-1 rounded-lg bg-sky-500/20 px-3 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 font-medium text-sky-200 border border-sky-400/40 hover:bg-sky-500/30"
                        >
                          <Play className="h-3 w-3" />
                          {done ? '重采' : isListening ? '开始采集' : '开麦并采集'}
                        </button>
                      )}
                      <span className="min-w-[42px] text-right font-mono text-[11px] text-muted tabular-nums">
                        {item.key === 'noise'
                          ? `${counts.noise} 样`
                          : `${counts[item.key]}/${TARGET_SAMPLES[item.key]}`}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{item.hint}</p>
                  {active && <p className="mt-1 text-sm text-emerald-300" role="status">{feedback}</p>}
                  {active && (
                    <div className="mt-2.5 flex flex-col gap-1.5">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-bg">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-[width] duration-75"
                          style={{ width: `${Math.round(phaseProgress * 100)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted tabular-nums">
                        <span>
                          当前识别：
                          {voiced && latestFrame
                            ? `${midiToNoteInfo(latestFrame.midiFloat).noteName} (${latestFrame.frequencyHz.toFixed(0)} Hz)`
                            : '请持续发声…'}
                        </span>
                        <div className="flex items-center gap-2">
                          <span>电平 {db.toFixed(0)} dB</span>
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-bg">
                            <div
                              className="h-full bg-emerald-400 transition-[width] duration-75"
                              style={{ width: `${dbPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <p className="mt-4 text-xs leading-relaxed text-muted">
            混声需本人确认后采集。未采集或特征冲突时，过渡音色只作为线索。校准不会改变已记录的音域边界。
          </p>
          <button type="button" disabled={!canFinalizeEarly || busy} onClick={finalizeCalibration}
            className="mt-4 w-full rounded-xl bg-emerald-400 px-3 py-3 text-sm font-bold text-slate-950">
            {canFinalizeEarly ? '应用校准结果' : '先完成真声和假声采集'}
          </button>
          {!finishedBanner && warnings.length > 0 && (
            <div role="alert" className="mt-3 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              档案未更改。{warnings.join(' ')}
            </div>
          )}
          {finishedBanner && (
            <div className="mt-4 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>校准已生效。可在下方试唱，检查切换时的读数。</span>
                </div>
                {separationScore !== null && (
                  <span className="rounded-lg bg-bg px-2 py-0.5 font-mono text-xs text-emerald-300 tabular-nums">
                    样本差异 {separationScore}/100（非准确率）
                  </span>
                )}
              </div>
              {warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-300">
                  {warnings.map((w, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* 即时试唱验证 + 真假声判定倾向微调 */}
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">试唱与微调</h3>
              <p className="text-[11px] text-muted">
                现在直接唱一句真声或假声，若感觉整体偏严或偏松，可拖动滑块实时微调。
              </p>
            </div>
            <div className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 ${regMeta.bgClass}`}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: regMeta.color }} />
              <span className={`font-mono text-xs font-semibold ${regMeta.textClass}`}>
                {voiced && latestFrame
                  ? `${midiToNoteInfo(latestFrame.midiFloat).noteName} · ${latestFrame.register.uncertain ? '待确认' : regMeta.shortLabel} · ${latestFrame.register.subLabelZh}`
                  : isListening
                  ? '请发声测试…'
                  : '未开启麦克风'}
              </span>
            </div>
          </div>
          <div className="rounded-xl bg-overlay/60 p-3.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="text-amber-300">← 更容易判真声</span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                当前偏移：{biasPct > 0 ? `+${biasPct}% 偏假` : biasPct < 0 ? `${biasPct}% 偏真` : '0% 中立'}
              </span>
              <span className="text-sky-300">更容易判假声 →</span>
            </div>
            <input
              type="range"
              aria-label="真假声判定微调"
              min={-25}
              max={25}
              step={1}
              value={biasPct}
              onChange={(e) =>
                onSaveProfile({
                  ...activeProfile,
                  registerBias: Number(e.target.value) / 100,
                })
              }
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-bg accent-pink-400"
            />
          </div>
        </div>
      </div>

      {/* 右侧：声部档案切换、指纹对比与手动微调 */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">声部预设与档案</h3>
            <button
              type="button"
              disabled={busy} onClick={resetToPreset}
              className="cursor-pointer flex items-center gap-1 rounded-lg border border-border bg-overlay px-2 py-1 text-[11px] text-muted hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" />
              恢复预设
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {profiles.map((p) => {
              const selected = p.id === activeProfile.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy} onClick={() => onSelectProfile(p.id)}
                  className={`cursor-pointer flex flex-col rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-sky-400/60 bg-sky-500/10'
                      : 'border-border bg-overlay/50 hover:bg-overlay'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">{p.name}</span>
                    {p.calibrated && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        已校
                      </span>
                    )}
                  </div>
                  <span className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                    {midiToNoteInfo(p.minMidi).noteName}–{midiToNoteInfo(p.maxMidi).noteName} · 换声{' '}
                    {midiToNoteInfo(p.passaggioLowMidi).noteName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 个人声学指纹对比卡 */}
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">个人声学参考</h3>
            <span className="text-[11px] text-muted">
              {activeProfile.calibrated ? '已个人校准' : '默认先验'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/5 p-3">
              <div className="mb-1.5 text-xs font-semibold text-amber-300">真声参考</div>
              <div className="space-y-1 font-mono text-[11px] text-muted tabular-nums">
                <div>音高：{midiToNoteInfo(activeProfile.chestRef.midi).noteName}</div>
                <div>HER：{(activeProfile.chestRef.herDb ?? 4.5).toFixed(1)} dB</div>
                <div>H1-H2：{activeProfile.chestRef.h1h2Db.toFixed(1)} dB</div>
                <div>UHR：{(activeProfile.chestRef.uhrDb ?? -7.5).toFixed(1)} dB</div>
                <div>倾斜：{activeProfile.chestRef.spectralTilt.toFixed(1)}</div>
              </div>
            </div>
            <div className="rounded-xl border border-sky-400/30 bg-sky-500/5 p-3">
              <div className="mb-1.5 text-xs font-semibold text-sky-300">假声参考</div>
              <div className="space-y-1 font-mono text-[11px] text-muted tabular-nums">
                <div>音高：{midiToNoteInfo(activeProfile.falsettoRef.midi).noteName}</div>
                <div>HER：{(activeProfile.falsettoRef.herDb ?? -8.8).toFixed(1)} dB</div>
                <div>H1-H2：{activeProfile.falsettoRef.h1h2Db.toFixed(1)} dB</div>
                <div>UHR：{(activeProfile.falsettoRef.uhrDb ?? -21.5).toFixed(1)} dB</div>
                <div>倾斜：{activeProfile.falsettoRef.spectralTilt.toFixed(1)}</div>
              </div>
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap justify-between gap-2 text-[11px] text-muted tabular-nums">
            <div className="w-full text-xs leading-relaxed">
              {activeProfile.paired ? '同音校准 · ' + midiToNoteInfo(activeProfile.chestRef.midi).noteName : '常规参考'}
              　·　{activeProfile.mixRef ? '已采集个人混声' : '无个人混声参考'}
              {activeProfile.passaggioSource==='repeated' && activeProfile.slideCenters && (
                <div className="mt-2 text-emerald-300">
                  两次过渡约在 {midiToNoteInfo(activeProfile.slideCenters[0]).noteName} 和 {midiToNoteInfo(activeProfile.slideCenters[1]).noteName}，
                  相差 {Math.abs(activeProfile.slideCenters[0]-activeProfile.slideCenters[1]).toFixed(1)} 半音
                </div>
              )}
              <br/>换声区来源　{activeProfile.passaggioSource==='repeated'?'两次滑音复核':activeProfile.passaggioSource==='manual'?'手动调整':activeProfile.calibrated?'沿用原设置':'声部预设'}
            </div>
            <span>音域：{formatSpanLabel(activeProfile.minMidi, activeProfile.maxMidi)}</span>
            <span>底噪门限：{activeProfile.noiseFloorDb.toFixed(1)} dB</span>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sliders className="h-4 w-4 text-purple-400" />
            <span>手动微调音域与换声区</span>
          </div>
          <div className="space-y-3.5 text-xs">
            <RangeSlider
              label="最低音边界"
              min={36}
              max={64}
              value={activeProfile.minMidi}
              display={midiToNoteInfo(activeProfile.minMidi).noteName}
              onChange={(v) =>
                onSaveProfile({
                  ...activeProfile,
                  minMidi: Math.min(v, activeProfile.maxMidi - 6),
                })
              }
            />
            <RangeSlider
              label="最高音边界"
              min={60}
              max={92}
              value={activeProfile.maxMidi}
              display={midiToNoteInfo(activeProfile.maxMidi).noteName}
              onChange={(v) =>
                onSaveProfile({
                  ...activeProfile,
                  maxMidi: Math.max(v, activeProfile.minMidi + 6),
                })
              }
            />
            <RangeSlider
              label="换声区起点"
              min={48}
              max={78}
              value={activeProfile.passaggioLowMidi}
              display={midiToNoteInfo(activeProfile.passaggioLowMidi).noteName}
              onChange={(v) =>
                onSaveProfile({
                  ...activeProfile,
                  passaggioSource: 'manual', slideCenters: undefined,
                  passaggioLowMidi: Math.min(v, activeProfile.passaggioHighMidi - 1),
                })
              }
            />
            <RangeSlider
              label="换声区上限"
              min={52}
              max={84}
              value={activeProfile.passaggioHighMidi}
              display={midiToNoteInfo(activeProfile.passaggioHighMidi).noteName}
              onChange={(v) =>
                onSaveProfile({
                  ...activeProfile,
                  passaggioSource: 'manual', slideCenters: undefined,
                  passaggioHighMidi: Math.max(v, activeProfile.passaggioLowMidi + 1),
                })
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const RangeSlider: React.FC<{
  label: string;
  min: number;
  max: number;
  value: number;
  display: string;
  onChange: (val: number) => void;
}> = ({ label, min, max, value, display, onChange }) => (
  <div>
    <div className="mb-1 flex items-center justify-between">
      <span className="text-muted">{label}</span>
      <span className="font-mono font-semibold text-foreground">{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-overlay accent-sky-400"
    />
  </div>
);
