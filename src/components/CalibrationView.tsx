import type { ProfileControl, SaveProfile } from '../storage/profileStore';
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
  Trash2,
  Undo2,
  ChevronDown,
} from 'lucide-react';
import type { CalibrationProfile, PitchFrame, ReferencePair } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import {
  buildCalibrationFromSamples, calibrationFloor, referencePairs, registerLabel,
  DEFAULT_CALIBRATION_PROFILES, calibrationTarget, removeCalibrationTarget,
  type CalibrationSampleInput,
} from '../audio/dsp/registerClassifier';
import { formatSpanLabel, midiToNoteInfo } from '../audio/musicTheory';
import { calibrationRun, hasNoiseInterference, slideTransition } from '../audio/dsp/calibration';
import { vocalAudioEngine } from '../audio/audioEngine';
import { pianoSynth } from '../audio/pianoSynth';

interface CalibrationViewProps {
  profiles: CalibrationProfile[];
  activeProfile: CalibrationProfile;
  onSelectProfile: (id: string) => void;
  onSaveProfile: SaveProfile;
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
  const [target,setTarget] = useState(() => activeProfile.paired ? calibrationTarget(activeProfile) :
    activeProfile.voiceType.startsWith('male') ? 60 : 65);
  const [feedback,setFeedback] = useState('');
  const [demo,setDemo] = useState(false);
  const [pending,setPending] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [separationScore, setSeparationScore] = useState<number | null>(null);
  const [finishedBanner, setFinishedBanner] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [deletion, setDeletion] = useState<{
    before: CalibrationProfile; after: CalibrationProfile; note: string;
  } | null>(null);
  const savedPairs = referencePairs(activeProfile);
  const selectedPair = savedPairs.find(pair => pair.targetMidi === target);
  const targetName = midiToNoteInfo(target).noteName;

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

  const saveCalibration = async (next: CalibrationProfile, base=activeProfile, reset=false) => {
    setPending(true);
    const saved = await onSaveProfile(next, reset ? 'reset' : undefined, base);
    setPending(false);
    if (!saved) {
      setFinishedBanner(false);
      setWarnings(['保存失败，请核对档案和可用空间后重试。']);
      return false;
    }
    setDeletion(null);
    return true;
  };

  const saveSlider = async (next:CalibrationProfile, control:ProfileControl) => {
    if (await onSaveProfile(next,control,activeProfile)) setDeletion(null);
  };

  const removeTarget = async () => {
    const after = removeCalibrationTarget(activeProfile, target);
    if (after === activeProfile || !await saveCalibration(after)) return;
    setDeletion({before:activeProfile, after, note:targetName});
    setWarnings([]);
    setFinishedBanner(false);
  };

  const undoRemoval = async () => {
    if (!deletion || deletion.after.id !== activeProfile.id) return;
    // 用删除后的快照核对原参考音，保留其他页面后来写入的微调。
    if (await saveCalibration(deletion.before, deletion.after)) setWarnings([]);
  };

  const finalizeCalibration = async () => {
    const {chest,falsetto,slide,repeat,mix}=takes.current;
    const res = buildCalibrationFromSamples(activeProfile, phaseDone.noise ? noiseRef.current : [], chest, falsetto,
      phaseDone.slide ? slide : [], phaseDone.mix ? mix : [], phaseDone.repeat ? repeat : [], target);
    setWarnings(res.warnings);
    setSeparationScore(res.separationScore);
    if (!res.accepted || !res.profile.paired) {
      if (res.accepted) setWarnings(['两组音高差别太大，请对照同一参考音重新采集。']);
      setFinishedBanner(false);
      return;
    }
    if (selectedPair) {
      const mixNote = selectedPair.mixRef && !res.profile.mixRef ? '原有的混声参考也将被移除。' : '';
      if (!window.confirm(`要替换 ${targetName} 已保存的整组参考吗？${mixNote}其他音高会保留。`)) {
        setWarnings([]);
        return;
      }
    }
    if (await saveCalibration(res.profile)) setFinishedBanner(true);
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
        if (hasNoiseInterference(recent)) {
          stopCapture(); setWarnings(['检测到持续发声，请保持安静后重新测量底噪。']); return;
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
        Math.abs(latest.midiFloat-target)>=.5 ? (latest.midiFloat>target?'请稍降音高':'请稍升音高') : '保持当前音高');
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

  const resetToPreset = async () => {
    if (!window.confirm('恢复当前声部的预设？已保存的所有参考音、底噪和手动微调将被清除。')) return;
    stopCapture();
    const preset =
      DEFAULT_CALIBRATION_PROFILES.find((p) => p.voiceType === activeProfile.voiceType) ??
      DEFAULT_CALIBRATION_PROFILES[0];
    if (await saveCalibration({
      ...preset,
      id: activeProfile.id,
      name: activeProfile.name,
      calibrated: false,
      registerBias: 0,
      updatedAt: Date.now(),
    }, activeProfile, true)) discardTakes();
  };

  const biasPct = Math.round((activeProfile.registerBias ?? 0) * 100);
  const canFinalizeEarly = phaseDone.chest && phaseDone.falsetto;
  const busy = !!capturing || pending || demo;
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
      hint: '保持安静 2 秒。稳定的风扇声与空调声可作为环境底噪记录。',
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
  const coreSteps = steps.filter(s => !s.optional);
  const advancedSteps = steps.filter(s => s.optional);
  const advancedVisible = showAdvanced || advancedSteps.some(s => capturing === s.key || phaseDone[s.key]);

  const renderStepRow = (item: (typeof steps)[number], idx: number) => {
    const active = capturing === item.key;
    const done = phaseDone[item.key];
    return (
      <div
        key={item.key}
        className={`py-3.5 transition first:pt-2 last:pb-1 ${
          active ? '-mx-3 rounded-2xl bg-[#f2f7ff] px-3' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {done ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#e6f6ec] text-[#177a42]">
                <CheckCircle2 className="h-3.5 w-3.5" />
              </span>
            ) : active ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                <Mic className="h-3.5 w-3.5 animate-pulse" />
              </span>
            ) : (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f0f2f7] text-xs font-semibold text-muted tabular-nums">
                {idx + 1}
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-semibold text-foreground">
                  {item.title.replace(/^\d+\.\s*/, '')}
                </span>
                {item.badge && (
                  <span className="rounded-full bg-[#f0f2f7] px-2 py-0.5 text-[11px] font-medium text-muted">
                    {item.badge}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.hint}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 pl-8 sm:pl-0">
            {item.demoMidi !== undefined && (
              <button
                type="button"
                disabled={busy}
                aria-label={item.title + '试听'}
                title="试听参考音"
                onClick={playReference}
                className="flex h-9 w-9 min-h-9 min-w-9 items-center justify-center rounded-full text-brand hover:bg-[#edf4ff]"
              >
                <Volume2 className="h-4 w-4" />
              </button>
            )}
            {item.key === 'mix' && done && !busy && (
              <button
                type="button"
                className="rounded-full px-2.5 py-1 text-xs text-muted hover:bg-bg hover:text-foreground"
                onClick={() => {
                  takes.current.mix = [];
                  setPhaseDone(p => ({ ...p, mix: false }));
                  setCounts(p => ({ ...p, mix: 0 }));
                  setFinishedBanner(false);
                }}
              >
                清除
              </button>
            )}
            {active ? (
              <button
                type="button"
                onClick={() => conclude(item.key)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#fce4e3] px-3.5 py-1.5 text-xs font-semibold text-[#bb151b]"
              >
                <Square className="h-3 w-3 fill-current" />
                结束采集
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || (item.optional && !canFinalizeEarly) || (item.key === 'repeat' && !phaseDone.slide)}
                aria-label={item.title + '采集'}
                onClick={() => void startPhase(item.key)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  done
                    ? 'bg-[#e8f6ed] text-[#15733d] hover:bg-[#daf0e2]'
                    : 'bg-[#e7f1ff] text-[#0058c4] hover:bg-[#d8e8ff]'
                }`}
              >
                <Play className="h-3 w-3" />
                {done ? '重采' : isListening ? '开始采集' : '开麦并采集'}
              </button>
            )}
            <span className="min-w-[38px] text-right font-mono text-[11px] text-muted tabular-nums">
              {item.key === 'noise'
                ? `${counts.noise} 样`
                : `${counts[item.key]}/${TARGET_SAMPLES[item.key]}`}
            </span>
          </div>
        </div>
        {active && <p className="mt-2 pl-8 text-xs font-medium text-brand" role="status">{feedback}</p>}
        {active && (
          <div className="mt-2 flex flex-col gap-1.5 pl-8">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#dfe6f5]">
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-75"
                style={{ width: `${Math.round(phaseProgress * 100)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-muted tabular-nums">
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
                    className="h-full bg-[#28b45a] transition-[width] duration-75"
                    style={{ width: `${dbPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <header className="page-header">
        <div>
          <h1>校准与音域</h1>
          <p>用自己的声音校准，让声区判断更贴合你的音色。</p>
        </div>
      </header>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* 左侧：Apple 分组列表式校准向导 */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
        <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">个人声区校准</h2>
            <span className="text-xs text-muted">真假声均唱「啊」，距离相近</span>
          </div>

          {/* 参考音选择槽 */}
          <div className="mt-3.5 rounded-2xl bg-[#f5f6fa] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-2 text-xs font-medium text-muted">
                  共同参考音
                  <select className="min-h-10 rounded-xl border border-[#e0e3ec] bg-white pl-3 text-sm font-semibold text-brand shadow-xs"
                    value={target} disabled={busy} onChange={e=>{setTarget(Number(e.target.value)); discardTakes();}}>
                    {Array.from({length:43},(_,i)=>i+42).map(n=><option key={n} value={n}>{midiToNoteInfo(n).noteName}</option>)}
                  </select>
                </label>
                <button type="button" disabled={busy}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-brand shadow-xs hover:bg-[#eef5ff]"
                  onClick={playReference}>
                  <Volume2 size={15} aria-hidden="true" />
                  {demo ? '等待余音结束' : '试听 ' + targetName}
                </button>
              </div>
              {selectedPair && (
                <button type="button" disabled={busy} onClick={removeTarget}
                  className="inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[#c52432] hover:bg-[#fff0ef]">
                  <Trash2 size={13} aria-hidden="true" />删除 {targetName} 参考
                </button>
              )}
            </div>
            {savedPairs.length > 0 && (
              <div role="group" className="mt-3 flex flex-wrap items-center gap-2 text-xs" aria-label="已保存的参考音">
                <span className="text-muted">已校准</span>
                {savedPairs.map(p => (
                  <button type="button" key={p.targetMidi} disabled={busy}
                    aria-pressed={p.targetMidi === target}
                    onClick={() => {
                      if (p.targetMidi !== target) {
                        setTarget(p.targetMidi);
                        discardTakes();
                      }
                    }}
                    className="inline-flex min-h-10 min-w-[60px] items-center justify-center rounded-full border border-border bg-white px-3.5 font-medium text-foreground aria-pressed:border-[#0066d6] aria-pressed:bg-[#e4f0ff] aria-pressed:text-[#004da8]">
                    {midiToNoteInfo(p.targetMidi).noteName}{p.mixRef ? ' · 含混声' : ''}
                  </button>
                ))}
              </div>
            )}
            {deletion?.after.id === activeProfile.id && (
              <div role="status" className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-1 text-xs shadow-xs">
                <span>已删除 {deletion.note} 参考</span>
                <button type="button" disabled={busy} onClick={undoRemoval}
                  className="inline-flex min-h-9 items-center gap-1 font-medium text-brand">
                  <Undo2 size={14} aria-hidden="true" />撤销删除
                </button>
              </div>
            )}
            <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
              {selectedPair ? '重新应用会替换此音整组参考。' : '完成真声与假声采集即可保存。'}偏离目标达 50 音分需重采。
            </p>
          </div>

          {/* 核心三步：iOS 细线分组列表，彻底消除“框中框” */}
          <div className="mt-3 divide-y divide-[#eceef3]">
            {coreSteps.map((item, idx) => renderStepRow(item, idx))}
          </div>

          {/* 进阶可选三步：默认柔和折叠，点击展开 */}
          <div className="mt-2 border-t border-[#eceef3] pt-2">
            <button
              type="button"
              aria-expanded={advancedVisible}
              onClick={() => setShowAdvanced(v => !v)}
              className="flex w-full items-center justify-between rounded-xl px-1 py-2 text-xs font-medium text-muted hover:text-foreground"
            >
              <span>进阶校准 · 个人混声与滑音换声区（可选，3 项）</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${advancedVisible ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {advancedVisible && (
              <div className="divide-y divide-[#eceef3] pt-1">
                {advancedSteps.map((item, idx) => renderStepRow(item, coreSteps.length + idx))}
              </div>
            )}
          </div>

          <button type="button" disabled={!canFinalizeEarly || busy} onClick={finalizeCalibration}
            className={`mt-4 min-h-11 w-full rounded-full px-4 py-3 text-sm font-semibold transition ${
              canFinalizeEarly && !busy
                ? 'bg-brand text-white shadow-sm hover:bg-[#005abd]'
                : 'bg-[#ebedf2] text-[#86868b] !opacity-100'
            }`}>
            {canFinalizeEarly ? '应用校准结果' : '先完成真声和假声采集'}
          </button>
          {!finishedBanner && warnings.length > 0 && (
            <div role="alert" className="mt-3 rounded-xl bg-[#fff3db] p-3 text-sm text-[#7e4600]">
              档案未更改。{warnings.join(' ')}
            </div>
          )}
          {finishedBanner && (
            <div role="status" className="mt-4 rounded-xl bg-[#e8f7ec] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#136c3b]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>校准已生效。可在下方试唱，检查切换时的读数。</span>
                </div>
                {separationScore !== null && (
                  <span className="rounded-lg bg-bg px-2 py-0.5 font-mono text-xs text-[#136c3b] tabular-nums">
                    样本差异 {separationScore}/100（非准确率）
                  </span>
                )}
              </div>
              {warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-[#915000]">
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
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-foreground">试唱与微调</h3>
              <p className="text-xs text-muted">
                现在直接唱一句真声或假声，若感觉整体偏严或偏松，可拖动滑块实时微调。
              </p>
            </div>
            <div className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 ${regMeta.bgClass}`}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: regMeta.color }} />
              <span className={`font-mono text-xs font-semibold ${regMeta.textClass}`}>
                {voiced && latestFrame
                  ? `${midiToNoteInfo(latestFrame.midiFloat).noteName} · ${registerLabel(latestFrame)} · ${latestFrame.register.subLabelZh}`
                  : isListening
                  ? '请发声测试…'
                  : '未开启麦克风'}
              </span>
            </div>
          </div>
          <div className="rounded-xl bg-bg p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">当前偏移</span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {biasPct > 0 ? `+${biasPct}%（偏假声）` : biasPct < 0 ? `${biasPct}%（偏真声）` : '0%（中立）'}
              </span>
            </div>
            <input
              type="range"
              aria-label="真假声判定微调"
              min={-25}
              max={25}
              step={1}
              value={biasPct}
              onChange={(e) =>
                void saveSlider({
                  ...activeProfile,
                  registerBias: Number(e.target.value) / 100,
                }, 'registerBias')
              }
              className="w-full cursor-pointer"
            />
            <div className="mt-2 flex items-center justify-between text-xs text-muted">
              <span className="whitespace-nowrap">偏真声</span>
              <span className="whitespace-nowrap">偏假声</span>
            </div>
          </div>
        </div>
      </div>

      {/* 右侧：声部档案切换、指纹对比与手动微调 */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-semibold text-foreground">声部预设与档案</h3>
            <button
              type="button"
              disabled={busy} onClick={resetToPreset}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#0066cc] hover:bg-overlay"
            >
              <RotateCcw className="h-3 w-3" />
              恢复预设
            </button>
          </div>
          <div className="voice-profiles grid grid-cols-1 gap-2 sm:grid-cols-2">
            {profiles.map((p) => {
              const selected = p.id === activeProfile.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy} aria-pressed={selected} onClick={() => onSelectProfile(p.id)}
                  className={`cursor-pointer flex flex-col rounded-2xl p-3.5 text-left transition ${
                    selected
                      ? 'bg-white ring-2 ring-brand/85 shadow-sm'
                      : 'bg-[#f4f5f9] hover:bg-[#eceef5]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${selected ? 'text-brand' : 'text-foreground'}`}>{p.name}</span>
                    {p.calibrated && (
                      <span className="shrink-0 rounded-full bg-[#e6f6ec] px-2 py-0.5 text-[11px] font-medium text-[#15733d]">
                        已校
                      </span>
                    )}
                  </div>
                  <span className="mt-1 font-mono text-[11.5px] text-muted tabular-nums">
                    {midiToNoteInfo(p.minMidi).noteName}–{midiToNoteInfo(p.maxMidi).noteName} · 换声{' '}
                    {midiToNoteInfo(p.passaggioLowMidi).noteName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <section aria-label="个人声学参考" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-foreground">个人声学参考 · {targetName}</h3>
            <span className="text-xs text-muted">
              {selectedPair ? '已个人校准' : savedPairs.length ? '未采集' : '常规参考'}
            </span>
          </div>
          {!selectedPair && (
            <p className="my-3 text-sm leading-relaxed text-muted">
              {targetName} 尚未保存个人参考。{savedPairs.length ? '可切换到已校准的音查看数据。' : '以下为当前声部的常规参考值。'}
            </p>
          )}
          {(selectedPair || !savedPairs.length) && (
            <>
              <ReferenceTable pair={selectedPair ?? activeProfile} />
              <p className="mt-1 text-xs leading-relaxed text-muted">
                谐波比值单位为 dB，谱倾斜单位为 dB/倍频程。
                {selectedPair && !selectedPair.mixRef && '此音未采集个人混声。'}
              </p>
            </>
          )}
          <div className="mt-4 flex flex-wrap justify-between gap-2 rounded-xl bg-bg p-3 text-xs text-muted tabular-nums">
            <div className="w-full leading-relaxed">
              {activeProfile.passaggioSource==='repeated' && activeProfile.slideCenters && (
                <div className="mt-2 text-[#136c3b]">
                  两次过渡约在 {midiToNoteInfo(activeProfile.slideCenters[0]).noteName} 和 {midiToNoteInfo(activeProfile.slideCenters[1]).noteName}，
                  相差 {Math.abs(activeProfile.slideCenters[0]-activeProfile.slideCenters[1]).toFixed(1)} 半音
                </div>
              )}
              换声区来源：{activeProfile.passaggioSource==='repeated'?'两次滑音复核':activeProfile.passaggioSource==='manual'?'手动调整':activeProfile.calibrated?'沿用原设置':'声部预设'}
            </div>
            <span>音域：{formatSpanLabel(activeProfile.minMidi, activeProfile.maxMidi)}</span>
            <span>底噪门限：{activeProfile.noiseFloorDb.toFixed(1)} dB</span>
          </div>
        </section>

        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground">
            <Sliders className="h-4 w-4 text-brand" />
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
                void saveSlider({
                  ...activeProfile,
                  minMidi: Math.min(v, activeProfile.maxMidi - 6),
                }, 'minMidi')
              }
            />
            <RangeSlider
              label="最高音边界"
              min={60}
              max={92}
              value={activeProfile.maxMidi}
              display={midiToNoteInfo(activeProfile.maxMidi).noteName}
              onChange={(v) =>
                void saveSlider({
                  ...activeProfile,
                  maxMidi: Math.max(v, activeProfile.minMidi + 6),
                }, 'maxMidi')
              }
            />
            <RangeSlider
              label="换声区起点"
              min={48}
              max={78}
              value={activeProfile.passaggioLowMidi}
              display={midiToNoteInfo(activeProfile.passaggioLowMidi).noteName}
              onChange={(v) =>
                void saveSlider({
                  ...activeProfile,
                  passaggioSource: 'manual', slideCenters: undefined,
                  passaggioLowMidi: Math.min(v, activeProfile.passaggioHighMidi - 1),
                }, 'passaggioLowMidi')
              }
            />
            <RangeSlider
              label="换声区上限"
              min={52}
              max={84}
              value={activeProfile.passaggioHighMidi}
              display={midiToNoteInfo(activeProfile.passaggioHighMidi).noteName}
              onChange={(v) =>
                void saveSlider({
                  ...activeProfile,
                  passaggioSource: 'manual', slideCenters: undefined,
                  passaggioHighMidi: Math.max(v, activeProfile.passaggioLowMidi + 1),
                }, 'passaggioHighMidi')
              }
            />
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};

function ReferenceTable({pair}: {pair: ReferencePair}) {
  const columns = [
    {name:'真声', ref:pair.chestRef, dot:'#F59E0B'},
    {name:'假声', ref:pair.falsettoRef, dot:'#38BDF8'},
    ...(pair.mixRef ? [{name:'混声', ref:pair.mixRef, dot:'#A855F7'}] : []),
  ];
  const rows = [
    ['HER', 'herDb'], ['H1–H2', 'h1h2Db'], ['UHR', 'uhrDb'], ['谱倾斜', 'spectralTilt'],
  ] as const;

  return (
    <table aria-label="各声区参考值" className="w-full text-right text-xs tabular-nums">
      <thead>
        <tr>
          <th scope="col" className="py-2 text-left font-medium text-muted">实测</th>
          {columns.map(c => (
            <th key={c.name} scope="col" className="py-2 font-semibold text-foreground">
              <span className="inline-flex items-center justify-end gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.dot }} />
                {c.name}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        <tr>
          <th scope="row" className="py-2 text-left font-medium text-muted">音高</th>
          {columns.map(c => {
            const {noteName, cents} = midiToNoteInfo(c.ref.midi);
            return <td key={c.name} className="py-2 font-semibold">
              {noteName}
              <span className="block font-normal text-muted">{cents>0?'+':''}{cents} 音分</span>
            </td>;
          })}
        </tr>
        {rows.map(([label, field]) => (
          <tr key={field}>
            <th scope="row" className="py-2.5 text-left font-medium text-muted">{label}</th>
            {columns.map(c => <td key={c.name}>{c.ref[field]?.toFixed(1) ?? '—'}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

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
      aria-label={label}
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full cursor-pointer"
    />
  </div>
);
