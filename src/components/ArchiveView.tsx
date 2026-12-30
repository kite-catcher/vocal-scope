import type { SaveProfile } from '../storage/profileStore';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Play,
  Pause,
  Download,
  Trash2,
  FileSpreadsheet,
  ArrowLeft,
  Save,
  Repeat,
  Loader2,
  RefreshCw,
  Check,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  BarChart3,
} from 'lucide-react';
import type {
  CalibrationProfile,
  PracticeRecording,
  UserSettings,
  VocalRegister,
} from '../audio/types';
import { REGISTER_META } from '../audio/types';
import { frameAt, reviewGate } from '../audio/session';
import { formatSpanLabel, midiToNoteInfo } from '../audio/musicTheory';
import { vocalAudioEngine } from '../audio/audioEngine';
import { ensureV2Acoustics, reclassifyFrames, registerLabel } from '../audio/dsp/registerClassifier';
import {
  analyzeRecordingReport,
  deleteRecording, loadAudio, loadRecording, updateRecordingNote,
  type RecordingMeta, type RecordingDetail,
  createRecording, newRecordingId, updateAnalysis,
  summarizeFrames,
} from '../storage/recordingStore';
import { PitchRollCanvas } from './PitchRollCanvas';
import { ReferencePanel } from './ReferencePanel';
import { mapTime, melodyPitch, overlap, type ReferenceMelody } from '../audio/referenceMelody';
import { initialLoop, loopPosition, playableRange } from '../audio/loopRange';

import { StoragePanel, type StoragePanelProps } from './StoragePanel';

import { MixControls, type MixMode } from './MixControls';
import type { MixTransport } from '../audio/mixPlayback';
import type { BackingSession } from '../audio/backingSession';

interface ArchiveViewProps extends StoragePanelProps {
  backing: BackingSession;
  stopReview: React.RefObject<(() => void) | null>;
  inputBusy: boolean;
  recordings: RecordingMeta[];
  exporting: boolean;
  onExport: (rec: PracticeRecording | RecordingMeta, format: 'csv' | 'wav') => Promise<void>;
  onRefresh: () => Promise<void>;
  profiles: CalibrationProfile[];
  profile: CalibrationProfile;
  onUpdateProfile: SaveProfile;
  settings: UserSettings;
  onError: (msg: string) => void;
  initialOpenId?: string | null;
  onConsumeInitialOpen?: () => void;
}

const REG_ORDER: VocalRegister[] = ['chest', 'strong_mix', 'light_mix', 'falsetto', 'breathy'];

export const ArchiveView: React.FC<ArchiveViewProps> = ({
  backing, stopReview, inputBusy, recordings, storage, storageError, backupBlocked, fileResult, onBackup, onRestore,
  exporting,
  onExport,
  onRefresh,
  profiles,
  profile,
  onUpdateProfile,
  settings,
  onError,
  initialOpenId = null,
  onConsumeInitialOpen,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState(0);
  const [useCurrentProfile, setUseCurrentProfile] = useState(false);
  const [enhance, setEnhance] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [activeRec, setActiveRec] = useState<RecordingDetail | null>(null);
  const [opening, setOpening] = useState<string>();
  const generation = useRef(0);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // 复盘微调重算（5ms 实时生效）
  const [tuneProfileId, setTuneProfileId] = useState<string>(profile.id);
  const [tuneBiasPct, setTuneBiasPct] = useState<number>(Math.round((profile.registerBias ?? 0) * 100));
  const tuneBase = useRef<CalibrationProfile | undefined>(undefined);
  const [tuneDirty, setTuneDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showAcoustics, setShowAcoustics] = useState(true);

  // 复盘播放器状态
  const [playing, setPlaying] = useState<'take' | 'reference' | null>(null);
  const [reference, setReference] = useState<ReferenceMelody | null>(null);
  const alignedDuration = reference ? mapTime(reference.durationSec, reference.warp) : 0;
  const guidePoints = useMemo(() => {
    if (!reference?.warp) return reference?.points;
    return reference.points.map(p => ({ ...p, timeSec: mapTime(p.timeSec, reference.warp) }));
  }, [reference?.points, reference?.warp]);
  const guide = useMemo(() => reference && guidePoints ? { ...reference, points:guidePoints } : null,
    [reference, guidePoints]);
  const referenceAudio = useRef<HTMLAudioElement>(null);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [mixMode,setMixMode] = useState<MixMode>('solo');
  const mix = useRef<MixTransport | null>(null);
  const showReference = useRef<(() => void) | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopRange, setLoopRange] = useState<[number, number] | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [overviewSignal, setOverviewSignal] = useState(0);

  const audioRef = useRef<HTMLAudioElement>(null);
  const drawMap = useRef<() => void>(() => {});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => () => { generation.current++; }, []);

  const openRecording = useCallback(async (id: string) => {
    const request = ++generation.current;
    setOpening(id);
    try {
      const record = await loadRecording(id);
      if (request !== generation.current) return;
      const audioBlob = record.audioId ? await loadAudio(record.audioId) : undefined;
      if (request === generation.current) setActiveRec({ ...record, audioBlob });
    } catch (error) {
      if (request === generation.current) onError('打开录音失败。' + String(error));
    } finally {
      if (request === generation.current) setOpening(undefined);
    }
  }, [onError]);

  useEffect(() => {
    if (!initialOpenId) return;
    void openRecording(initialOpenId);
    onConsumeInitialOpen?.();
  }, [initialOpenId, openRecording, onConsumeInitialOpen]);

  // 切换打开录音时重置微调预览与音频 URL，并自动贴合音域
  useEffect(() => {
    window.scrollTo(0, 0);
    setMixMode('solo');
    setUseCurrentProfile(false);
    setEnhance(activeRec?.analysis?.enhanced ?? false);
    const savedProfile = activeRec?.analysis?.profile ?? profile;
    setTuneProfileId(savedProfile.id);
    setTuneBiasPct(Math.round((savedProfile.registerBias ?? 0) * 100));
    setTuneDirty(false);
    setSavedNotice(false);
    setPlayheadSec(0);
    setPlaying(null);
    setReference(null);
    setLoopRange(null);
    setOverviewSignal(0);

    if (activeRec?.audioBlob) {
      const url = URL.createObjectURL(activeRec.audioBlob);
      setAudioUrl(url);
      return () => {
        URL.revokeObjectURL(url);
      };
    }
    setAudioUrl(null);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRec?.id]);

  useEffect(() => {
    const voice = audioRef.current;
    return () => { voice?.pause(); };
  }, [audioUrl]);

  const changeMix = useCallback((next:MixMode) => {
    setMixMode(next);
    if (next !== 'solo') {
      if (!mix.current) referenceAudio.current?.pause();
      setPlaying(current=>current==='reference' ? null : current);
    }
  }, []);

  useEffect(() => {
    const el = referenceAudio.current;
    if (!el || !reference?.audio) return;
    const url = URL.createObjectURL(reference.audio);
    el.src = url;
    return () => {
      el.pause();
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    };
  }, [reference?.audio]);

  const previewProfile = useMemo(() => {
    if (!tuneDirty && activeRec?.analysis) return activeRec.analysis.profile;
    const base = profiles.find((p) => p.id === tuneProfileId) ?? profile;
    return { ...base, registerBias: tuneBiasPct / 100 };
  }, [profiles, profile, tuneProfileId, tuneBiasPct, activeRec, tuneDirty]);

  // 5ms 毫秒级实时重算整曲声区（未拖动调整时沿用录音本身已存结果）
  const previewFrames = useMemo(() => {
    if (!activeRec) return [];
    if (!tuneDirty) return activeRec.frames;
    return reclassifyFrames(activeRec.frames, previewProfile);
  }, [activeRec, tuneDirty, previewProfile]);


  const report = useMemo(() => analyzeRecordingReport(previewFrames), [previewFrames]);
  const previewSummary = useMemo(() => summarizeFrames(previewFrames), [previewFrames]);

  // 绘制全曲缩略声区导览条
  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas || !activeRec || previewFrames.length === 0) return;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(36, Math.floor(rect.height));
      if (canvas.width !== Math.floor(w * dpr)) canvas.width = w * dpr;
      if (canvas.height !== Math.floor(h * dpr)) canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = '#0B0E1A';
      ctx.fillRect(0, 0, w, h);

      const dur = Math.max(0.1, activeRec.durationSec);
      let mLo = Infinity;
      let mHi = -Infinity;
      for (const f of previewFrames) {
        if (f.voiced && f.midiFloat > 0) {
          if (f.midiFloat < mLo) mLo = f.midiFloat;
          if (f.midiFloat > mHi) mHi = f.midiFloat;
        }
      }
      if (!Number.isFinite(mLo) || !Number.isFinite(mHi)) return;
      const span = Math.max(8, mHi - mLo + 4);
      const minM = mLo - 2;

      // 换声参考带
      const pyTop = h - ((previewProfile.passaggioHighMidi - minM) / span) * h;
      const pyBot = h - ((previewProfile.passaggioLowMidi - minM) / span) * h;
      if (pyBot > 0 && pyTop < h) {
        ctx.fillStyle = 'rgba(236, 72, 153, 0.12)';
        ctx.fillRect(0, Math.max(0, pyTop), w, Math.min(h, pyBot) - Math.max(0, pyTop));
      }

      // 整曲轨迹点
      for (const f of previewFrames) {
        if (!f.voiced || f.midiFloat <= 0) continue;
        const x = (f.timeSec / dur) * w;
        const y = h - ((f.midiFloat - minM) / span) * h;
        ctx.fillStyle = REGISTER_META[f.register.register]?.color ?? '#38BDF8';
        ctx.fillRect(x, y - 1.5, Math.max(1.8, (0.02 / dur) * w), 3);
      }

      // AB 循环高亮
      if (loopRange) {
        const lx1 = (loopRange[0] / dur) * w;
        const lx2 = (loopRange[1] / dur) * w;
        ctx.fillStyle = 'rgba(34, 197, 94, 0.18)';
        ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), h);
      }
    };
    drawMap.current = draw;
    draw();
    return () => { drawMap.current = () => {}; };
  }, [activeRec, previewFrames, loopRange, previewProfile.passaggioLowMidi, previewProfile.passaggioHighMidi]);

  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => drawMap.current());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [activeRec?.id]);

  useEffect(() => {
    if (!playing) return;
    const isRef = playing === 'reference';
    const offset = isRef ? reference?.offsetSec ?? 0 : 0;
    const duration = activeRec?.durationSec ?? 0;
    const el = isRef ? referenceAudio.current : audioRef.current;
    const range = playableRange(duration,loopRange,isRef ? overlap(duration,alignedDuration,offset) : undefined);
    if (!el || !range) {
      el?.pause();
      setPlaying(null);
      return;
    }
    const [begin,end] = range;
    let raf = 0;
    let active = true;
    // 媒体自然结束会先暂停。帧回调和 ended 共用同一边界检查，忽略过期事件。
    const sync = () => {
      if (!active || el.seeking) return;
      const t = isRef ? mapTime(el.currentTime,reference?.warp)+offset : el.currentTime;
      if (loopRange && (el.ended || t>=end || t<begin-.001)) {
        const restart = el.ended;
        el.currentTime = isRef ? mapTime(begin-offset,reference?.warp,true) : begin;
        setPlayheadSec(begin);
        if (restart) void el.play().catch(error => {
          if (!active || error.name==='AbortError') return;
          setPlaying(null);
          onError('循环播放失败。'+String(error));
        });
      } else if (el.ended || (isRef && alignedDuration+offset>duration && t>=end)) {
        el.pause();
        setPlaying(null);
        setPlayheadSec(end);
      } else {
        setPlayheadSec(t);
      }
    };
    const tick = () => {
      sync();
      raf = requestAnimationFrame(tick);
    };
    el.addEventListener('ended',sync);
    raf = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      el.removeEventListener('ended',sync);
    };
  }, [playing, loopRange, activeRec?.durationSec, reference, alignedDuration, onError]);

  const handleImportFile = async (file: File) => {
    const request = generation.current;
    setAnalyzing(true);
    setAnalyzeProgress(0);
    try {
      const res = await vocalAudioEngine.analyzeAudioFile(
        file,
        profile,
        settings.a4Hz,
        settings.confidenceThreshold,
        (p) => setAnalyzeProgress(p)
      );
      const summary = summarizeFrames(res.frames);
      const rec: PracticeRecording = {
        id: newRecordingId('rec'),
        analysis: { originalGateDb: res.gateDb, enhanced: false, profile, a4Hz: settings.a4Hz, confidenceThreshold: settings.confidenceThreshold },
        title: file.name.replace(/\.[^.]+$/, '') || '导入音频分析',
        note: `离线 ${res.engine === 'swiftf0' ? 'SwiftF0 AI' : 'YIN'} 分析 · ${res.sampleRate} Hz`,
        createdAt: Date.now(),
        sampleRate: res.sampleRate,
        ...summary,
        durationSec: res.durationSec,
        frames: res.frames,
        audioBlob: res.audioBlob,
      };
      const saved = await createRecording(rec);
      await onRefresh();
      if (request === generation.current) await openRecording(saved.id);
    } catch (err) {
      onError(`音频文件分析失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAnalyzing(false);
      setAnalyzeProgress(0);
    }
  };

  const handleReanalyzeWithLatestEngine = async () => {
    if (!activeRec?.audioBlob) return;
    const anchor = backing.anchor(activeRec.id);
    const request = generation.current;
    setReanalyzing(true);
    setAnalyzeProgress(0);
    try {
      const previous = activeRec.analysis;
      const originalGateDb = previous?.originalGateDb ?? -60;
      const analysis = {
        originalGateDb, enhanced: enhance,
        profile: useCurrentProfile && !tuneDirty ? profile : previewProfile,
        a4Hz: previous?.a4Hz ?? settings.a4Hz,
        confidenceThreshold: previous?.confidenceThreshold ?? settings.confidenceThreshold,
      };
      const res = await vocalAudioEngine.analyzeAudioFile(
        activeRec.audioBlob, analysis.profile, analysis.a4Hz, analysis.confidenceThreshold,
        setAnalyzeProgress, reviewGate(originalGateDb, enhance), enhance
      );
      const updated: RecordingDetail = {
        ...activeRec,
        audioBlob: undefined,
        id: newRecordingId('review'),
        createdAt: Date.now(),
        title: activeRec.title.replace(/ · (弱声增强|重解析)$/, '') + (enhance ? ' · 弱声增强' : ' · 重解析'),
        analysis: { ...analysis, recoveredFrames: res.recoveredFrames },
        ...summarizeFrames(res.frames),
        durationSec: res.durationSec,
        frames: res.frames,
      };
      const saved = await createRecording(updated);
      if (anchor && saved.audioId && saved.audioId === activeRec.audioId && backing.anchor(activeRec.id) === anchor) {
        backing.link(saved.id,anchor);
      }
      await onRefresh();
      if (request === generation.current) await openRecording(saved.id);
    } catch (err) {
      onError(`重解析失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReanalyzing(false);
      setAnalyzeProgress(0);
    }
  };

  const handleSaveTunedToProfile = async () => {
    // 仅允许保存用户主动调整的当前档案，防止旧录音快照覆盖多音高校准。
    if (!activeRec || !tuneDirty) return;
    const request = generation.current;
    const nextProfile = { ...previewProfile, updatedAt: Date.now() };
    const updatedRec: RecordingDetail = {
      ...activeRec,
      ...previewSummary,
      analysis: activeRec.analysis && {...activeRec.analysis, profile: nextProfile},
      durationSec: activeRec.durationSec,
      frames: previewFrames,
    };
    let saved: RecordingMeta;
    try {
      saved = await updateAnalysis(updatedRec);
    } catch (err) {
      onError('微调保存失败，当前档案未更改。' + String(err));
      return;
    }
    const base = tuneBase.current ?? profiles.find(p=>p.id===nextProfile.id);
    const profileSaved = base && await onUpdateProfile({
      ...base, registerBias:nextProfile.registerBias, updatedAt:nextProfile.updatedAt,
    }, 'registerBias', base);
    await onRefresh();
    if (request !== generation.current) return;
    setActiveRec({ ...updatedRec, ...saved });
    if (!profileSaved) {
      onError('此录音的微调已保存，个人档案写入失败。请核对当前档案后重试。');
      return;
    }
    setTuneDirty(false);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  const stopPlayback = useCallback(() => {
    audioRef.current?.pause();
    mix.current?.stop();
    referenceAudio.current?.pause();
    setPlaying(null);
  }, []);
  useEffect(() => {
    stopReview.current = () => {
      stopPlayback();
      backing.player.pause();
      setMixMode('solo');
    };
    return () => { stopReview.current = null; };
  }, [stopReview, stopPlayback, backing]);

  const togglePlayback = (source: 'take' | 'reference') => {
    const isRef = source === 'reference';
    const el = isRef ? referenceAudio.current : audioRef.current;
    if (!el || !activeRec || inputBusy) return;
    stopPlayback();
    if (isRef) {
      // 先解除联动再复用参考播放器，防止延迟清理打断单听。
      mix.current?.dispose();
      setMixMode('solo');
    }
    if (playing === source) return;
    const offset = isRef ? reference?.offsetSec ?? 0 : 0;
    const range = playableRange(activeRec.durationSec,loopRange,
      isRef ? overlap(activeRec.durationSec,alignedDuration,offset) : undefined);
    if (!range) {
      onError(isRef && loopRange ? '参考与循环段没有重叠，请调整参考时间或关闭循环。' : '没有可播放的音频区间。');
      return;
    }
    const start = loopPosition(playheadSec,range);
    el.currentTime = isRef ? mapTime(start - offset, reference?.warp, true) : start;
    el.playbackRate = playbackRate;
    setPlayheadSec(start);
    setPlaying(source);
    void el.play().catch(error => {
      if (!isRef) mix.current?.stop();
      if (error instanceof DOMException && error.name === 'AbortError' && el.paused) return;
      setPlaying(null);
      onError('无法播放音频。' + String(error));
    });
    if (!isRef) mix.current?.play();
  };

  const seekTo = useCallback((sec: number) => {
    const duration = activeRec?.durationSec ?? 0;
    const range = playableRange(duration,loopRange,playing==='reference' && reference
      ? overlap(duration,alignedDuration,reference.offsetSec) : undefined);
    const clamped = loopRange && range ? loopPosition(sec,range) : Math.max(0, Math.min(duration, sec));
    setPlayheadSec(clamped);
    if (playing === 'reference' && reference && referenceAudio.current) {
      const time = mapTime(clamped - reference.offsetSec, reference.warp, true);
      if (time < 0 || time >= reference.durationSec) {
        referenceAudio.current.pause();
        setPlaying(null);
      } else referenceAudio.current.currentTime = time;
    } else if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  }, [activeRec?.durationSec, playing, reference, alignedDuration, loopRange]);

  const handleSaveNote = async (rec: RecordingMeta) => {
    try {
      await updateRecordingNote(rec.id, noteDraft);
      await onRefresh();
      setEditingNoteId(null);
    } catch (err) {
      onError('保存备注失败。' + String(err));
    }
  };

  const handleDelete = async (rec: RecordingMeta) => {
    if (!window.confirm('删除「' + rec.title + '」？删除后只能从备份恢复。')) return;
    try {
      await deleteRecording(rec.id);
      await onRefresh();
    } catch (err) {
      onError('删除录音失败。' + String(err));
    }
  };

  // 当前播放头对应的帧
  const uncertainFrames = useMemo(() => previewFrames.filter(f => f.voiced && f.register.uncertain).length, [previewFrames]);
  const damaged = useMemo(() => previewFrames.some((f,i,a) =>
    f.timeSec < 0 || (i > 0 && f.timeSec <= a[i-1].timeSec)), [previewFrames]);
  const currentFrame = frameAt(previewFrames, playheadSec);
  const currentAc = currentFrame ? ensureV2Acoustics(currentFrame.acoustics) : null;
  const curVoiced = Boolean(currentFrame?.voiced && currentFrame.midiFloat > 0);
  const curMeta = currentFrame ? REGISTER_META[currentFrame.register.register] : REGISTER_META.unvoiced;
  const targetPitch = reference ? melodyPitch(reference.points,
    mapTime(playheadSec - reference.offsetSec, reference.warp, true), reference.semitones) : null;

  if (activeRec) {
    const recToExport: PracticeRecording = {
      ...activeRec,
      ...previewSummary,
      durationSec: activeRec.durationSec,
      frames: previewFrames,
    };
    return (
      <div className="flex flex-col gap-3.5">
        {/* 二级复盘导航头 + 精简操作栏 */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1">
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  generation.current++;
                  setActiveRec(null);
                }}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full bg-bg px-3 py-2 text-xs font-medium text-[#0058c4] hover:bg-[#e7f1ff]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回列表
              </button>
              <h2 title={activeRec.title} className="truncate text-base font-bold tracking-tight text-foreground sm:text-lg">{activeRec.title}</h2>
              <div className="col-span-2 space-y-0.5 text-xs leading-5 text-muted tabular-nums">
                  {activeRec.frames.length === 0 && <p>暂无曲线，可重解析</p>}
                  {damaged && <p>旧曲线有时间错位，请重解析</p>}
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span>时长 {activeRec.durationSec.toFixed(1)}s</span>
                    <span>音域 {formatSpanLabel(previewSummary.minMidi, previewSummary.maxMidi)}</span>
                    <span title="距最近半音的平均距离，不是跟唱评分">距半音均值 {previewSummary.avgStabilityCents}¢</span>
                  </p>
                  {activeRec.analysis?.recoveredFrames !== undefined && (
                    <span className="block font-medium text-brand">
                      {activeRec.analysis.recoveredFrames > 0
                        ? `智能补检新增 ${(activeRec.analysis.recoveredFrames * 0.016).toFixed(2)} 秒音高`
                        : '智能补检未发现可补音高'}
                    </span>
                  )}
              </div>
            </div>

            <div className={`grid gap-2 lg:min-w-[380px] ${activeRec.audioBlob ? 'grid-cols-[1.35fr_1fr_1fr]' : 'grid-cols-1'}`}>
              {activeRec.audioBlob && (
                <button
                  type="button"
                  disabled={reanalyzing}
                  onClick={() => void handleReanalyzeWithLatestEngine()}
                  title="重新分析原音频并保留原存档"
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-full bg-[#e7f1ff] px-3 py-2 text-xs font-semibold text-[#0058c4] hover:bg-[#d8e8ff] disabled:opacity-50"
                >
                  {reanalyzing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>{reanalyzing ? `重解析 ${Math.round(analyzeProgress * 100)}%` : '重解析并另存'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={exporting}
                onClick={() => void onExport(recToExport, 'csv')}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border bg-white px-2.5 py-2 text-xs font-medium text-foreground hover:bg-bg disabled:cursor-wait disabled:opacity-50"
              >
                <FileSpreadsheet className="hidden h-3.5 w-3.5 text-muted min-[380px]:block" />
                导出 CSV
              </button>
              {activeRec.audioBlob && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void onExport(activeRec, 'wav')}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border bg-white text-xs font-medium text-foreground hover:bg-bg disabled:cursor-wait disabled:opacity-50"
                >
                  <Download className="hidden h-3.5 w-3.5 text-muted min-[380px]:block" />
                  导出 WAV
                </button>
              )}
            </div>
          </div>
          {fileResult && (
            <p role="status" aria-live="polite" className="mt-2.5 text-xs font-medium text-[#0058c4]">{fileResult}</p>
          )}

          {activeRec.audioBlob && (
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#eceef2] pt-3 text-xs">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={enhance}
                  aria-label="增强弱声"
                  disabled={reanalyzing}
                  className="ios-switch ios-switch-sm"
                  onClick={() => setEnhance(v => !v)}
                >
                  <span className="ios-switch-track" aria-hidden="true">
                    <span className="ios-switch-thumb" />
                  </span>
                </button>
                <span className="shrink-0 font-medium text-foreground">增强弱声</span>
                <span className="text-muted tabular-nums">
                  {enhance ? '智能补检 · 可能收环境声' : `门限 ${activeRec.analysis?.originalGateDb ?? -60} dBFS`}
                  {!activeRec.analysis && '（旧档）'}
                </span>
              </div>

              {!tuneDirty ? (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={useCurrentProfile}
                    aria-label="用当前校准重解析"
                    disabled={reanalyzing}
                    className="ios-switch ios-switch-sm"
                    onClick={() => setUseCurrentProfile(v => !v)}
                  >
                    <span className="ios-switch-track" aria-hidden="true">
                      <span className="ios-switch-thumb" />
                    </span>
                  </button>
                  <span className="font-medium text-foreground">用当前校准重解析</span>
                </div>
              ) : (
                <span className="rounded-full bg-[#e7f1ff] px-2.5 py-1 text-xs font-medium text-[#0058c4]">
                  重解析将应用右侧微调预览
                </span>
              )}
            </div>
          )}
        </div>

        {/* 主复盘工作区：左侧画布+导览+播放器，右侧同步声带状态+5ms 微调重算 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="flex flex-col gap-2.5 lg:col-span-8 xl:col-span-9">
            <ReferencePanel key={`reference-${activeRec.id}`} takeId={activeRec.id} duration={activeRec.durationSec}
              takeFrames={activeRec.frames} takeAudioId={activeRec.audioId}
              recordings={recordings} profile={previewProfile} tuning={activeRec.analysis?.a4Hz ?? settings.a4Hz}
              threshold={activeRec.analysis?.confidenceThreshold ?? settings.confidenceThreshold}
              reference={reference} showOptions={showReference} onChange={next => {
                if (next?.audio !== reference?.audio) {
                  setMixMode(mode=>mode==='trio' ? 'backing' : mode);
                }
                if (next?.audio !== reference?.audio || (!mix.current &&
                    (next?.offsetSec !== reference?.offsetSec || next?.warp !== reference?.warp))) {
                  referenceAudio.current?.pause();
                  setPlaying(current => current === 'reference' ? null : current);
                }
                setReference(next);
              }} playbackBlocked={inputBusy} playing={playing === 'reference'} onPlay={() => togglePlayback('reference')} />
            <PitchRollCanvas
              keysDisabled={!!playing || inputBusy}
              key={activeRec.id}
              frames={previewFrames}
              reference={guide}
              takeDuration={activeRec.durationSec}
              isLive={false}
              profile={previewProfile}
              keyRoot={settings.keyRoot}
              useSolfege={settings.useSolfedge}
              a4Hz={activeRec.analysis?.a4Hz ?? settings.a4Hz}
              showHarmonics={settings.showHarmonics}
              playheadSec={playheadSec}
              onSeek={seekTo}
              loopRange={loopRange}
              maxTimeSpanSec={Math.max(60, activeRec.durationSec + 2)}
              overviewSignal={overviewSignal}
              heightClass="h-[clamp(420px,56dvh,580px)] sm:h-[480px]"
            />

            {/* 全曲缩略声区导览条 */}
            <div className="rounded-xl border border-border bg-card p-2">
              <div className="mb-1 flex items-center justify-between text-[10px] text-muted">
                <span>全曲声区导览 · 点击跳转</span>
                <button
                  type="button"
                  onClick={() => setOverviewSignal((s) => s + 1)}
                  className="min-h-11 shrink-0 cursor-pointer whitespace-nowrap font-medium text-[#0058c4] hover:underline"
                >
                  画布一屏看全曲
                </button>
              </div>
              <div className="relative overflow-hidden rounded-lg">
                <canvas
                  ref={minimapRef}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    seekTo(ratio * activeRec.durationSec);
                  }}
                  className="block h-11 w-full cursor-pointer rounded-lg border border-border/60"
                />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 bg-white"
                  style={{ left: `clamp(0px, ${100 * playheadSec / Math.max(.1, activeRec.durationSec)}%, 100% - 2px)` }} />
              </div>
            </div>

            {/* 播放器控制条（Apple 语音备忘录风） */}
            <div className="rounded-2xl border border-border bg-card p-3.5">
              {audioUrl && (
                <audio
                  ref={audioRef}
                  src={audioUrl}
                  className="hidden"
                />
              )}
              {reference?.audio && (
                <audio ref={referenceAudio} preload={mixMode==='trio' ? 'metadata' : 'none'} className="hidden" aria-label="参考原声"/>
              )}
              {audioUrl && <MixControls key={activeRec.id} id={activeRec.id} session={backing} take={audioRef}
                takeAudioId={activeRec.audioId} reference={reference} referenceAudio={referenceAudio} transport={mix}
                onChooseReference={()=>showReference.current?.()} blocked={inputBusy}
                mode={mixMode} onMix={changeMix} onError={onError}/>}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!audioUrl || inputBusy}
                  onClick={() => togglePlayback('take')}
                  className="cursor-pointer flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-sm transition hover:bg-[#005abd] disabled:cursor-not-allowed disabled:bg-[#e5e7ee] disabled:text-muted"
                  aria-label={playing === 'take' ? '暂停播放' : '播放录音'}
                >
                  {playing === 'take' ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                </button>

                <div className="flex min-w-[160px] flex-1 flex-col gap-1.5">
                  <input
                    type="range"
                    aria-label="播放进度"
                    min={0}
                    max={Math.max(0.1, activeRec.durationSec)}
                    step={0.05}
                    value={playheadSec}
                    onChange={(e) => seekTo(Number(e.target.value))}
                    className="w-full cursor-pointer"
                  />
                  <div className="flex justify-between font-mono text-[11px] text-muted tabular-nums">
                    <span>{playheadSec.toFixed(2)}s</span>
                    {curVoiced && currentFrame ? (
                      <span className={curMeta.textClass}>
                        {midiToNoteInfo(currentFrame.midiFloat, settings.keyRoot, settings.useSolfedge).displayLabel}{' '}
                        · {registerLabel(currentFrame)}{registerLabel(currentFrame) === '气声倾向' && ' · 声区待确认'}
                      </span>
                    ) : (
                      <span>无声/辅音/换气</span>
                    )}
                    <span>{activeRec.durationSec.toFixed(2)}s</span>
                  </div>
                  {reference && <span className="text-xs font-medium text-amber-800">
                    参考导轨 {targetPitch === null ? '—' : midiToNoteInfo(targetPitch, settings.keyRoot, settings.useSolfedge).displayLabel}
                  </span>}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <select
                    aria-label="播放倍速"
                    value={playbackRate}
                    onChange={(e) => {
                      const r = Number(e.target.value);
                      setPlaybackRate(r);
                      if (audioRef.current) audioRef.current.playbackRate = r;
                      if (referenceAudio.current && mixMode !== 'trio') referenceAudio.current.playbackRate = r;
                    }}
                    className="cursor-pointer rounded-xl border border-[#e2e4ec] bg-[#f5f6f9] pl-2.5 py-1.5 font-mono text-xs text-foreground outline-none"
                  >
                    <option value={0.5}>0.5x</option>
                    <option value={0.75}>0.75x</option>
                    <option value={1}>1.0x</option>
                  </select>

                  <button
                    type="button"
                    disabled={!loopRange && ((!audioUrl && !reference?.audio) || !initialLoop(playheadSec,activeRec.durationSec))}
                    onClick={() => setLoopRange(loopRange ? null : initialLoop(playheadSec,activeRec.durationSec))}
                    className={`cursor-pointer inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      loopRange
                        ? 'bg-[#e7f1ff] text-[#0058c4]'
                        : 'border border-border bg-white text-muted hover:bg-bg hover:text-foreground'
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    <span>
                      {loopRange
                        ? `循环 ${loopRange[0].toFixed(1)}–${loopRange[1].toFixed(1)}s`
                        : 'AB 循环'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 右侧：同步声带仪表盘 + 5ms 实时声区精调重算 */}
          <aside className="flex flex-col gap-3 lg:col-span-4 xl:col-span-3">
            {/* 复盘声区精调卡 */}
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">复盘声区精调</span>
                {tuneDirty ? (
                  <span className="rounded-full bg-[#e7f1ff] px-2 py-0.5 text-[11px] font-medium text-[#0058c4]">
                    预览中
                  </span>
                ) : (
                  <span className="text-[11px] text-muted">实时重算</span>
                )}
              </div>
              <p className="mb-3 text-xs leading-relaxed text-muted">
                拖动滑块实时重算整曲声区。声区与闭合倾向均为声学估计。
              </p>

              <select
                aria-label="复盘参考声部档案"
                value={tuneProfileId}
                onChange={(e) => {
                  const id = e.target.value;
                  setTuneProfileId(id);
                  const found = profiles.find((p) => p.id === id);
                  tuneBase.current = found;
                  if (found) setTuneBiasPct(Math.round((found.registerBias ?? 0) * 100));
                  setTuneDirty(true);
                }}
                className="mb-3 w-full cursor-pointer rounded-[10px] border border-[#e2e4ec] bg-[#f5f6f9] pl-3 py-2 text-xs text-foreground outline-none"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.calibrated ? `✓ ${p.name}` : p.name}
                  </option>
                ))}
              </select>

              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-muted">判定偏移</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {tuneBiasPct > 0 ? `+${tuneBiasPct}%（偏假声）` : tuneBiasPct < 0 ? `${tuneBiasPct}%（偏真声）` : '0%（中立）'}
                </span>
              </div>
              <input
                type="range"
                aria-label="复盘判定倾向微调"
                min={-25}
                max={25}
                step={1}
                value={tuneBiasPct}
                onChange={(e) => {
                  if (!tuneDirty) tuneBase.current = profiles.find(p=>p.id===tuneProfileId) ?? profile;
                  setTuneBiasPct(Number(e.target.value));
                  setTuneDirty(true);
                }}
                className="w-full cursor-pointer"
              />
              <div className="mb-3.5 mt-1.5 flex items-center justify-between text-[11px] text-muted">
                <span>偏真声</span>
                <span>偏假声</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!tuneDirty || reanalyzing}
                  onClick={() => void handleSaveTunedToProfile()}
                  className={`cursor-pointer flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition ${
                    tuneDirty && !reanalyzing
                      ? 'bg-brand text-white hover:bg-[#005abd]'
                      : 'bg-[#e8eaef] text-[#7c808d] !opacity-100'
                  }`}
                >
                  {savedNotice && <Check className="h-3.5 w-3.5" />}
                  <span>{savedNotice ? '已保存到档案' : '保存到我的档案'}</span>
                </button>
                {tuneDirty && (
                  <button
                    type="button"
                    onClick={() => {
                      const saved = activeRec.analysis?.profile ?? profile;
                      setTuneProfileId(saved.id);
                      setTuneBiasPct(Math.round((saved.registerBias ?? 0) * 100));
                      setTuneDirty(false);
                    }}
                    title="重置微调预览"
                    aria-label="重置微调预览"
                    className="cursor-pointer rounded-full border border-border bg-white p-2 text-muted hover:bg-bg hover:text-foreground"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* 播放头同步声带状态 */}
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">当前播放帧状态</span>
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${curMeta.bgClass} ${curMeta.textClass}`}>
                  {curVoiced && currentFrame ? registerLabel(currentFrame) : '无声'}
                </span>
              </div>
              <div className="mb-2.5 flex items-baseline justify-between">
                <span className="font-mono text-2xl font-bold" style={{ color: curVoiced ? 'var(--blue)' : '#60636c' }}>
                  {curVoiced && currentFrame
                    ? midiToNoteInfo(currentFrame.midiFloat, settings.keyRoot, settings.useSolfedge).displayLabel
                    : '--'}
                </span>
                <span className="font-mono text-xs text-muted tabular-nums">
                  {curVoiced && currentFrame ? `${currentFrame.frequencyHz.toFixed(1)} Hz · ${currentFrame.cents >= 0 ? '+' : ''}${currentFrame.cents}¢` : '--'}
                </span>
              </div>
              <div className="relative mb-3 h-2.5 w-full overflow-hidden rounded-full bg-overlay">
                <div
                  className="absolute inset-0 opacity-35"
                  style={{ background: 'linear-gradient(90deg, #F59E0B 0%, #EC4899 45%, #A855F7 70%, #38BDF8 100%)' }}
                />
                {curVoiced && currentFrame && (
                  <div
                    className="absolute top-1/2 h-4 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-white shadow-sm"
                    style={{ left: `${Math.max(4, Math.min(96, Math.round(currentFrame.register.headRatio * 100)))}%` }}
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="flex items-center justify-between rounded-xl bg-bg px-2.5 py-2">
                  <span className="text-muted">闭合倾向</span>
                  <span className="font-mono font-semibold text-foreground">{curVoiced && currentFrame ? currentFrame.register.closureScore : '--'}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-bg px-2.5 py-2">
                  <span className="text-muted">气声程度</span>
                  <span className="font-mono font-semibold text-foreground">{curVoiced && currentFrame ? currentFrame.register.breathinessScore : '--'}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowAcoustics((v) => !v)}
                className="cursor-pointer mt-2.5 flex w-full items-center justify-between border-t border-[#eceef2] pt-2.5 text-xs text-muted hover:text-foreground"
              >
                <span>当前帧声学依据</span>
                {showAcoustics ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showAcoustics && (
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] tabular-nums">
                  {[
                    ['HER', curVoiced && currentAc ? `${currentAc.harmonicEnergyRatioDb.toFixed(1)} dB` : '--'],
                    ['UHR', curVoiced && currentAc ? `${currentAc.upperHarmonicRatioDb.toFixed(1)} dB` : '--'],
                    ['H1–H2', curVoiced && currentAc ? `${currentAc.h1h2RobustDb.toFixed(1)} dB` : '--'],
                    ['谱倾斜', curVoiced && currentAc ? currentAc.spectralTiltDbPerOct.toFixed(1) : '--'],
                    ['HNR', curVoiced && currentAc ? `${currentAc.hnrDb.toFixed(1)} dB` : '--'],
                    ['CPP', curVoiced && currentAc ? `${currentAc.cppDb.toFixed(1)} dB` : '--'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between rounded-lg bg-bg px-2 py-1">
                      <span className="text-muted">{k}</span>
                      <span className="font-mono text-foreground">{v}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>

        <ArchiveReport report={report} previewSummary={previewSummary} uncertainFrames={uncertainFrames} seekTo={seekTo} />
      </div>
    );
  }

  return (
    <div className="archive-list flex flex-col gap-4">
      <header className="page-header !mb-1">
        <div>
          <h1>存档与复盘</h1>
          <p>所有录音与逐帧音高分析均仅保存在本机，不上传云端。</p>
        </div>
      </header>
      {/* 导入音频文件离线全精度分析区 */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && !analyzing && !exporting && !opening) void handleImportFile(f);
        }}
        className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-dashed border-[#d4d9e6] bg-white/80 px-5 py-5 text-center transition hover:border-brand/50 hover:bg-white sm:flex-row sm:px-6 sm:text-left"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportFile(f);
            e.target.value = '';
          }}
        />
        {analyzing ? (
          <div className="flex w-full flex-col items-center gap-2.5 py-2">
            <Loader2 className="h-6 w-6 animate-spin text-brand" />
            <div className="text-sm font-medium text-foreground">
              正在运行全精度 SwiftF0 离线分析… {Math.round(analyzeProgress * 100)}%
            </div>
            <div className="h-2 w-full max-w-md overflow-hidden rounded-full bg-overlay">
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-150"
                style={{ width: `${Math.round(analyzeProgress * 100)}%` }}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#e9f2ff] text-brand">
                <Upload className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground">导入清唱录音，离线逐帧复盘</div>
                <p className="mt-0.5 text-xs text-muted">
                  拖入或选择 WAV、MP3、M4A、OGG 或 FLAC，全程在本机完成音高与声区分析。
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={exporting || !!opening}
              onClick={() => fileInputRef.current?.click()}
              className="cursor-pointer shrink-0 rounded-full bg-brand px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#005abd]"
            >
              选择音频文件分析
            </button>
          </>
        )}
      </div>

      <StoragePanel storage={storage} storageError={storageError} onBackup={onBackup} onRestore={onRestore}
        fileResult={fileResult} backupBlocked={backupBlocked || exporting || analyzing || !!opening} />

      {/* 历史录音列表 */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-foreground">
            本地存档与分析记录（{recordings.length}）
          </h2>
          <span className="text-xs text-muted">仅保存在本机</span>
        </div>

        {recordings.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted">
            暂无录音记录。可在「实时检测」点击「录制」保存练唱片段，或在上方导入本地干声音频进行分析。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {recordings.map((rec) => {
              const totalVoiced = REG_ORDER.reduce((acc, k) => acc + (rec.registerDistribution[k] ?? 0), 0);
              return (
                <div
                  key={rec.id}
                  className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4 transition-all duration-200 hover:-translate-y-[1px] hover:shadow-md"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-foreground">{rec.title}</h3>
                      <div className="mt-0.5 text-[11px] text-muted tabular-nums">
                        {new Date(rec.createdAt).toLocaleString('zh-CN')} · {rec.durationSec.toFixed(1)}s
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={opening === rec.id || analyzing || exporting}
                      aria-busy={opening === rec.id}
                      onClick={() => void openRecording(rec.id)}
                      className="cursor-pointer shrink-0 rounded-full bg-[#e7f1ff] px-3.5 py-1.5 text-xs font-semibold text-[#0058c4] transition hover:bg-[#d8e8ff]"
                    >
                      {opening === rec.id ? '读取中…' : '逐帧复盘'}
                    </button>
                  </div>

                  {/* 声区分布纤细彩色条 */}
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#e6e8ef]">
                    {totalVoiced > 0 &&
                      REG_ORDER.map((k) => {
                        const pct = ((rec.registerDistribution[k] ?? 0) / totalVoiced) * 100;
                        if (pct <= 0.5) return null;
                        return (
                          <div
                            key={k}
                            title={`${REGISTER_META[k].shortLabel} ${pct.toFixed(1)}%`}
                            style={{ width: `${pct}%`, backgroundColor: REGISTER_META[k].color }}
                          />
                        );
                      })}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                    <span>音域：{formatSpanLabel(rec.minMidi, rec.maxMidi)}</span>
                    <span>
                      真声/强混最高：{rec.chestMaxMidi > 0 ? midiToNoteInfo(rec.chestMaxMidi).noteName : '--'}
                    </span>
                    <span>平均偏差 {rec.avgStabilityCents}¢</span>
                  </div>

                  {/* 备注编辑 */}
                  {editingNoteId === rec.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="写下发声感受或换声点笔记…"
                        className="flex-1 rounded-xl border border-border bg-bg px-3 py-1.5 text-xs text-foreground outline-none focus:border-brand"
                      />
                      <button
                        type="button"
                        aria-label="保存备注"
                        disabled={exporting}
                        onClick={() => void handleSaveNote(rec)}
                        className="cursor-pointer rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#005abd]"
                      >
                        <Save className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNoteId(rec.id);
                        setNoteDraft(rec.note);
                      }}
                      className="cursor-pointer text-left text-xs text-muted hover:text-foreground"
                    >
                      {rec.note || '点击添加练唱备注…'}
                    </button>
                  )}

                  <div className="flex items-center justify-end gap-1.5 border-t border-[#eceef2] pt-2">
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void onExport(rec, 'csv')}
                      className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-muted hover:bg-bg hover:text-foreground"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      CSV
                    </button>
                    {rec.audioId && (
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => void onExport(rec, 'wav')}
                        className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-muted hover:bg-bg hover:text-foreground"
                      >
                        <Download className="h-3.5 w-3.5" />
                        WAV
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={exporting || !!opening}
                      onClick={() => void handleDelete(rec)}
                      className="cursor-pointer inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-[#c52432] hover:bg-[#fff0ef]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const ArchiveReport = React.memo(function ArchiveReport({ report, previewSummary, uncertainFrames, seekTo }: {
  report: ReturnType<typeof analyzeRecordingReport>;
  previewSummary: ReturnType<typeof summarizeFrames>;
  uncertainFrames: number;
  seekTo: (seconds: number) => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-brand" />
          <h3 className="text-sm font-semibold text-foreground">本曲声区分布与过渡参考</h3>
        </div>
        <span className="text-xs text-muted tabular-nums">
          有效发声 {report.voicedDurationSec}s（共 {report.totalVoicedFrames} 帧）
        </span>
      </div>

      <p className="mb-3.5 text-xs leading-relaxed text-muted">
        {uncertainFrames > 0 && <>含 {uncertainFrames} 帧待确认估计（保留音高与候选标签）。</>}
        过渡位置仅供回听定位，不能直接替代个人换声区校准。
      </p>
      {/* 快捷跳转指标卡 */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          disabled={!report.peakLowFrame}
          onClick={() => report.peakLowFrame && seekTo(report.peakLowFrame.timeSec)}
          className="cursor-pointer rounded-xl border border-border bg-bg p-3 text-left transition hover:border-brand/45 hover:bg-[#eef5ff] disabled:cursor-default"
        >
          <div className="text-[11px] text-muted">稳定最低音 · 点跳转</div>
          <div className="mt-1 font-mono text-base font-bold text-brand tabular-nums">
            {report.peakLowFrame
              ? `${midiToNoteInfo(report.peakLowFrame.midiFloat).noteName} @ ${report.peakLowFrame.timeSec.toFixed(1)}s`
              : '--'}
          </div>
        </button>
        <button
          type="button"
          disabled={!report.peakHighFrame}
          onClick={() => report.peakHighFrame && seekTo(report.peakHighFrame.timeSec)}
          className="cursor-pointer rounded-xl border border-border bg-bg p-3 text-left transition hover:border-brand/45 hover:bg-[#eef5ff] disabled:cursor-default"
        >
          <div className="text-[11px] text-muted">稳定最高音 · 点跳转</div>
          <div className="mt-1 font-mono text-base font-bold text-brand tabular-nums">
            {report.peakHighFrame
              ? `${midiToNoteInfo(report.peakHighFrame.midiFloat).noteName} @ ${report.peakHighFrame.timeSec.toFixed(1)}s`
              : '--'}
          </div>
        </button>
        <div className="rounded-xl border border-border bg-bg p-3">
          <div className="text-[11px] text-muted">声区分布变化（参考）</div>
          <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
            {report.detectedPassaggioMidi !== null
              ? midiToNoteInfo(report.detectedPassaggioMidi).noteName
              : '未检出明显切换'}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-bg p-3">
          <div className="text-[11px] text-muted">真声/强混最高音</div>
          <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
            {previewSummary.chestMaxMidi > 0
              ? midiToNoteInfo(previewSummary.chestMaxMidi).noteName
              : '--'}
          </div>
        </div>
      </div>

      {/* Apple 储存空间式堆叠声区占比条 + 紧凑横向图例（彻底替代 2+2+1 零值卡片） */}
      <div className="mb-4 rounded-xl bg-bg p-3.5">
        <div className="mb-2.5 flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-[#e3e5ec]">
          {REG_ORDER.map((key) => {
            const stat = report.perRegister[key];
            if (stat.pct <= 0) return null;
            return (
              <div
                key={key}
                title={`${REGISTER_META[key].shortLabel} ${stat.pct}% (${stat.seconds}s)`}
                style={{ width: `${stat.pct}%`, backgroundColor: REGISTER_META[key].color }}
              />
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs tabular-nums">
          {REG_ORDER.map((key) => {
            const meta = REGISTER_META[key];
            const stat = report.perRegister[key];
            return (
              <div key={key} className={`flex items-center gap-1.5 ${stat.pct === 0 ? 'opacity-50' : ''}`}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
                <span className="text-muted">{meta.shortLabel}</span>
                <span className="font-mono font-semibold text-foreground">{stat.pct}%</span>
                <span className="font-mono text-[11px] text-muted">({stat.seconds}s)</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 音高-声区堆叠分布柱状图 */}
      {report.pitchBins.length > 0 && (() => {
        const maxTotal = Math.max(...report.pitchBins.map((b) => b.total), 1);
        return (
          <div>
            <div className="mb-2 text-xs text-muted">
              各音高上的声区分布（从左到右音高递增，便于定位混声/假声切入音高）
            </div>
            <div className="flex items-end gap-2 overflow-x-auto rounded-xl border border-border/70 bg-bg p-3.5 pb-2.5">
              {report.pitchBins.map((bin) => {
                const barH = Math.max(16, Math.round((bin.total / maxTotal) * 92));
                return (
                  <div key={bin.midi} className="flex shrink-0 flex-col items-center gap-1" style={{ minWidth: 28 }}>
                    <div
                      className="flex w-5 flex-col-reverse overflow-hidden rounded-t-md bg-overlay"
                      style={{ height: barH }}
                      title={`${bin.noteName}: ${bin.total} 帧`}
                    >
                      {REG_ORDER.map((rk) => {
                        const c = bin.counts[rk];
                        if (!c) return null;
                        return (
                          <div
                            key={rk}
                            style={{
                              height: `${(c / bin.total) * 100}%`,
                              backgroundColor: REGISTER_META[rk].color,
                            }}
                          />
                        );
                      })}
                    </div>
                    <span className="font-mono text-[10px] text-muted">{bin.noteName}</span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
    </div>
  );
});
