import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  PitchFrame,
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
  deleteRecording,
  saveRecording,
  summarizeFrames,
} from '../storage/recordingStore';
import { PitchRollCanvas } from './PitchRollCanvas';

interface ArchiveViewProps {
  recordings: PracticeRecording[];
  exporting: boolean;
  onExport: (rec: PracticeRecording, format: 'csv' | 'wav') => Promise<void>;
  onRefresh: () => Promise<void>;
  profiles: CalibrationProfile[];
  profile: CalibrationProfile;
  onUpdateProfile: (profile: CalibrationProfile) => void;
  settings: UserSettings;
  onError: (msg: string) => void;
  initialOpenId?: string | null;
  onConsumeInitialOpen?: () => void;
}

const REG_ORDER: VocalRegister[] = ['chest', 'strong_mix', 'light_mix', 'falsetto', 'breathy'];

export const ArchiveView: React.FC<ArchiveViewProps> = ({
  recordings,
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
  const [activeRec, setActiveRec] = useState<PracticeRecording | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // 复盘微调重算（5ms 实时生效）
  const [tuneProfileId, setTuneProfileId] = useState<string>(profile.id);
  const [tuneBiasPct, setTuneBiasPct] = useState<number>(Math.round((profile.registerBias ?? 0) * 100));
  const [tuneDirty, setTuneDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showAcoustics, setShowAcoustics] = useState(true);

  // 复盘播放器状态
  const [playing, setPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopRange, setLoopRange] = useState<[number, number] | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [overviewSignal, setOverviewSignal] = useState(0);

  const audioRef = useRef<HTMLAudioElement>(null);
  const framesRef = useRef<PitchFrame[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!initialOpenId) return;
    const found = recordings.find((r) => r.id === initialOpenId);
    if (found) {
      setActiveRec(found);
      onConsumeInitialOpen?.();
    }
  }, [initialOpenId, recordings, onConsumeInitialOpen]);

  // 切换打开录音时重置微调预览与音频 URL，并自动贴合音域
  useEffect(() => {
    setUseCurrentProfile(false);
    setEnhance(activeRec?.analysis?.enhanced ?? false);
    const savedProfile = activeRec?.analysis?.profile ?? profile;
    setTuneProfileId(savedProfile.id);
    setTuneBiasPct(Math.round((savedProfile.registerBias ?? 0) * 100));
    setTuneDirty(false);
    setSavedNotice(false);
    setFitSignal((s) => s + 1);
    setOverviewSignal(0);

    if (activeRec?.audioBlob) {
      const url = URL.createObjectURL(activeRec.audioBlob);
      setAudioUrl(url);
      setPlayheadSec(0);
      setPlaying(false);
      setLoopRange(null);
      return () => {
        URL.revokeObjectURL(url);
      };
    }
    setAudioUrl(null);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRec?.id]);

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

  useEffect(() => {
    framesRef.current = previewFrames;
  }, [previewFrames]);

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
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [activeRec, previewFrames, loopRange, previewProfile.passaggioLowMidi, previewProfile.passaggioHighMidi]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        const t = el.currentTime;
        if (loopRange && t >= loopRange[1]) {
          el.currentTime = loopRange[0];
          setPlayheadSec(loopRange[0]);
        } else {
          setPlayheadSec(t);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loopRange]);

  const handleImportFile = async (file: File) => {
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
        id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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
      await saveRecording(rec);
      await onRefresh();
      setActiveRec(rec);
    } catch (err) {
      onError(`音频文件分析失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAnalyzing(false);
      setAnalyzeProgress(0);
    }
  };

  const handleReanalyzeWithLatestEngine = async () => {
    if (!activeRec?.audioBlob) return;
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
        setAnalyzeProgress, reviewGate(originalGateDb, enhance)
      );
      const updated: PracticeRecording = {
        ...activeRec,
        id: `review-${Date.now()}`,
        createdAt: Date.now(),
        title: activeRec.title.replace(/ · (弱声增强|重解析)$/, '') + (enhance ? ' · 弱声增强' : ' · 重解析'),
        analysis,
        ...summarizeFrames(res.frames),
        durationSec: res.durationSec,
        frames: res.frames,
      };
      await saveRecording(updated);
      await onRefresh();
      setActiveRec(updated);
      setTuneDirty(false);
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
    const nextProfile = { ...previewProfile, updatedAt: Date.now() };
    const updatedRec: PracticeRecording = {
      ...activeRec,
      ...previewSummary,
      analysis: activeRec.analysis && {...activeRec.analysis, profile: nextProfile},
      durationSec: activeRec.durationSec,
      frames: previewFrames,
    };
    try {
      await saveRecording(updatedRec);
    } catch (err) {
      onError('微调保存失败，当前档案未更改。' + String(err));
      return;
    }
    onUpdateProfile(nextProfile);
    await onRefresh();
    setActiveRec(updatedRec);
    setTuneDirty(false);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  const togglePlayback = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.playbackRate = playbackRate;
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    }
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(activeRec?.durationSec ?? 0, sec));
    setPlayheadSec(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const handleSaveNote = async (rec: PracticeRecording) => {
    const updated = { ...rec, note: noteDraft };
    await saveRecording(updated);
    await onRefresh();
    if (activeRec?.id === rec.id) setActiveRec(updated);
    setEditingNoteId(null);
  };

  const handleDelete = async (id: string) => {
    await deleteRecording(id);
    await onRefresh();
    if (activeRec?.id === id) setActiveRec(null);
  };

  // 当前播放头对应的帧
  const uncertainFrames = useMemo(() => previewFrames.filter(f => f.voiced && f.register.uncertain).length, [previewFrames]);
  const damaged = useMemo(() => previewFrames.some((f,i,a) =>
    f.timeSec < 0 || (i > 0 && f.timeSec <= a[i-1].timeSec)), [previewFrames]);
  const currentFrame = frameAt(previewFrames, playheadSec);
  const currentAc = currentFrame ? ensureV2Acoustics(currentFrame.acoustics) : null;
  const curVoiced = Boolean(currentFrame?.voiced && currentFrame.midiFloat > 0);
  const curMeta = currentFrame ? REGISTER_META[currentFrame.register.register] : REGISTER_META.unvoiced;

  if (activeRec) {
    const recToExport: PracticeRecording = {
      ...activeRec,
      ...previewSummary,
      durationSec: activeRec.durationSec,
      frames: previewFrames,
    };
    return (
      <div className="flex flex-col gap-3">
        {/* 顶部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                audioRef.current?.pause();
                setPlaying(false);
                setActiveRec(null);
              }}
              className="cursor-pointer flex shrink-0 items-center gap-1 rounded-xl border border-border bg-overlay px-3 py-1.5 text-xs text-muted hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回列表
            </button>
            <div>
              <h2 className="text-sm font-semibold text-foreground">{activeRec.title}</h2>
              <p className="text-[11px] text-muted tabular-nums">
                {activeRec.frames.length === 0 && '暂无曲线，可重解析 · '}
                {damaged && '旧曲线有时间错位，请重解析 · '}
                时长 {activeRec.durationSec.toFixed(1)}s · 稳定音域{' '}
                {formatSpanLabel(previewSummary.minMidi, previewSummary.maxMidi)} · 距最近半音平均{' '}
                {previewSummary.avgStabilityCents}¢（未比对原曲）
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRec.audioBlob && (
              <label className="flex flex-wrap items-center gap-2 text-xs text-muted min-h-11">
                <input type="checkbox" disabled={reanalyzing} checked={enhance} onChange={e => setEnhance(e.target.checked)} />
                增强弱声
                <span>重算门限 {reviewGate(activeRec.analysis?.originalGateDb ?? -60, enhance)} dBFS
                  {!activeRec.analysis && '（旧档默认）'}{enhance && ' · 可能引入环境声'}
                </span>
              </label>
            )}
            {activeRec.audioBlob && !tuneDirty && (
              <label className="flex min-h-11 items-center gap-2 text-xs text-sky-200">
                <input type="checkbox" disabled={reanalyzing} checked={useCurrentProfile}
                  onChange={e => setUseCurrentProfile(e.target.checked)} />
                用当前校准重解析
              </label>
            )}
            {activeRec.audioBlob && tuneDirty && (
              <span className="text-xs text-pink-200">重解析将使用微调预览</span>
            )}
            {activeRec.audioBlob && (
              <button
                type="button"
                disabled={reanalyzing}
                onClick={() => void handleReanalyzeWithLatestEngine()}
                title="重新分析原音频并保留原存档"
                className="cursor-pointer flex items-center gap-1 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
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
              className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer flex items-center gap-1 rounded-xl border border-border bg-overlay px-3 py-1.5 text-xs text-foreground hover:bg-border/60"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
              导出 CSV
            </button>
            {activeRec.audioBlob && (
              <button
                type="button"
                disabled={exporting}
                onClick={() => void onExport(activeRec, 'wav')}
                className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer flex items-center gap-1 rounded-xl border border-border bg-overlay px-3 py-1.5 text-xs text-foreground hover:bg-border/60"
              >
                <Download className="h-3.5 w-3.5 text-sky-400" />
                导出 WAV
              </button>
            )}
          </div>
        </div>

        {/* 主复盘工作区：左侧画布+导览+播放器，右侧同步声带状态+5ms 微调重算 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="flex flex-col gap-2.5 lg:col-span-8 xl:col-span-9">
            <PitchRollCanvas
              framesRef={framesRef}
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
              fitSignal={fitSignal}
              overviewSignal={overviewSignal}
              heightClass="h-[360px] sm:h-[430px]"
            />

            {/* 全曲缩略声区导览条 */}
            <div className="rounded-xl border border-border bg-card p-2">
              <div className="mb-1 flex items-center justify-between text-[10px] text-muted">
                <span>全曲声区导览（点击任意位置直跳，如副歌高音）</span>
                <button
                  type="button"
                  onClick={() => setOverviewSignal((s) => s + 1)}
                  className="cursor-pointer text-sky-300 hover:underline"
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

            {/* 播放器控制条 */}
            <div className="rounded-2xl border border-border bg-card p-3.5">
              {audioUrl && (
                <audio
                  ref={audioRef}
                  src={audioUrl}
                  onEnded={() => setPlaying(false)}
                  className="hidden"
                />
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!audioUrl}
                  onClick={togglePlayback}
                  className="cursor-pointer flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label={playing ? '暂停播放' : '播放录音'}
                >
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                </button>

                <div className="flex min-w-[180px] flex-1 flex-col gap-1">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.1, activeRec.durationSec)}
                    step={0.05}
                    value={playheadSec}
                    onChange={(e) => seekTo(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-overlay accent-emerald-400"
                  />
                  <div className="flex justify-between font-mono text-[11px] text-muted tabular-nums">
                    <span>{playheadSec.toFixed(2)}s</span>
                    {curVoiced && currentFrame ? (
                      <span style={{ color: curMeta.color }}>
                        {midiToNoteInfo(currentFrame.midiFloat, settings.keyRoot, settings.useSolfedge).displayLabel}{' '}
                        · {registerLabel(currentFrame)}{registerLabel(currentFrame) === '气声倾向' && ' · 声区待确认'}
                      </span>
                    ) : (
                      <span>无声/辅音/换气</span>
                    )}
                    <span>{activeRec.durationSec.toFixed(2)}s</span>
                  </div>
                </div>

                <select
                  aria-label="播放倍速"
                  value={playbackRate}
                  onChange={(e) => {
                    const r = Number(e.target.value);
                    setPlaybackRate(r);
                    if (audioRef.current) audioRef.current.playbackRate = r;
                  }}
                  className="cursor-pointer rounded-xl border border-border bg-overlay px-2.5 py-1.5 font-mono text-xs text-foreground outline-none"
                >
                  <option value={0.5}>0.5x</option>
                  <option value={0.75}>0.75x</option>
                  <option value={1}>1.0x</option>
                </select>

                <button
                  type="button"
                  onClick={() => {
                    if (loopRange) {
                      setLoopRange(null);
                    } else {
                      const a = Math.max(0, playheadSec);
                      const b = Math.min(
                        activeRec.durationSec,
                        a + Math.min(6, Math.max(2, activeRec.durationSec - a))
                      );
                      setLoopRange([a, b]);
                    }
                  }}
                  className={`cursor-pointer flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs transition ${
                    loopRange
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-border bg-overlay text-muted hover:text-foreground'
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

          {/* 右侧：同步声带仪表盘 + 5ms 实时声区精调重算 */}
          <aside className="flex flex-col gap-3 lg:col-span-4 xl:col-span-3">
            {/* 复盘声区精调卡 */}
            <div className="rounded-2xl border border-pink-400/30 bg-card p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-pink-300">复盘声区精调（实时重算）</span>
                {tuneDirty && (
                  <span className="rounded bg-pink-500/20 px-1.5 py-0.5 text-[10px] text-pink-200">
                    预览中
                  </span>
                )}
              </div>
              <p className="mb-2.5 text-[11px] leading-relaxed text-muted">
                拖动滑块可重算整曲声区。胸声、头声和闭合倾向均为声学估计，不能直接反映声带状态。
              </p>

              <select
                aria-label="复盘参考声部档案"
                value={tuneProfileId}
                onChange={(e) => {
                  const id = e.target.value;
                  setTuneProfileId(id);
                  const found = profiles.find((p) => p.id === id);
                  if (found) setTuneBiasPct(Math.round((found.registerBias ?? 0) * 100));
                  setTuneDirty(true);
                }}
                className="mb-2.5 w-full cursor-pointer rounded-lg border border-border bg-overlay px-2 py-1.5 text-xs text-foreground outline-none"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.calibrated ? `✓ ${p.name}` : p.name}
                  </option>
                ))}
              </select>

              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-amber-300">偏真声</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {tuneBiasPct > 0 ? `+${tuneBiasPct}% 偏假` : tuneBiasPct < 0 ? `${tuneBiasPct}% 偏真` : '0% 中立'}
                </span>
                <span className="text-sky-300">偏假声</span>
              </div>
              <input
                type="range"
                aria-label="复盘判定倾向微调"
                min={-25}
                max={25}
                step={1}
                value={tuneBiasPct}
                onChange={(e) => {
                  setTuneBiasPct(Number(e.target.value));
                  setTuneDirty(true);
                }}
                className="mb-3 h-2 w-full cursor-pointer appearance-none rounded-lg bg-overlay accent-pink-400"
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!tuneDirty || reanalyzing}
                  onClick={() => void handleSaveTunedToProfile()}
                  className="cursor-pointer flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {savedNotice ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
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
                    className="cursor-pointer rounded-xl border border-border bg-overlay p-1.5 text-muted hover:text-foreground"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* 播放头同步声带状态 */}
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-muted">当前播放帧状态</span>
                <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${curMeta.bgClass} ${curMeta.textClass}`}>
                  {curVoiced && currentFrame ? registerLabel(currentFrame) : '无声'}
                </span>
              </div>
              <div className="mb-2.5 flex items-baseline justify-between">
                <span className="font-mono text-2xl font-bold" style={{ color: curVoiced ? curMeta.color : '#64748B' }}>
                  {curVoiced && currentFrame
                    ? midiToNoteInfo(currentFrame.midiFloat, settings.keyRoot, settings.useSolfedge).displayLabel
                    : '--'}
                </span>
                <span className="font-mono text-xs text-muted tabular-nums">
                  {curVoiced && currentFrame ? `${currentFrame.frequencyHz.toFixed(1)} Hz · ${currentFrame.cents >= 0 ? '+' : ''}${currentFrame.cents}¢` : '--'}
                </span>
              </div>
              <div className="relative mb-2 h-2.5 w-full overflow-hidden rounded-full bg-overlay">
                <div
                  className="absolute inset-0 opacity-35"
                  style={{ background: 'linear-gradient(90deg, #F59E0B 0%, #EC4899 45%, #A855F7 70%, #38BDF8 100%)' }}
                />
                {curVoiced && currentFrame && (
                  <div
                    className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                    style={{ left: `${Math.max(4, Math.min(96, Math.round(currentFrame.register.headRatio * 100)))}%` }}
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                <div className="rounded-lg bg-overlay/60 px-2 py-1.5">
                  <span className="text-muted">闭合倾向（估计）：</span>
                  <span className="font-mono text-foreground">{curVoiced && currentFrame ? currentFrame.register.closureScore : '--'}</span>
                </div>
                <div className="rounded-lg bg-overlay/60 px-2 py-1.5">
                  <span className="text-muted">气声度：</span>
                  <span className="font-mono text-foreground">{curVoiced && currentFrame ? currentFrame.register.breathinessScore : '--'}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowAcoustics((v) => !v)}
                className="cursor-pointer mt-2.5 flex w-full items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted hover:text-foreground"
              >
                <span>当前帧声学依据</span>
                {showAcoustics ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showAcoustics && (
                <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[10px] text-muted tabular-nums">
                  <span>HER：{curVoiced && currentAc ? `${currentAc.harmonicEnergyRatioDb.toFixed(1)}dB` : '--'}</span>
                  <span>UHR：{curVoiced && currentAc ? `${currentAc.upperHarmonicRatioDb.toFixed(1)}dB` : '--'}</span>
                  <span>H1-H2：{curVoiced && currentAc ? `${currentAc.h1h2RobustDb.toFixed(1)}dB` : '--'}</span>
                  <span>倾斜：{curVoiced && currentAc ? `${currentAc.spectralTiltDbPerOct.toFixed(1)}` : '--'}</span>
                  <span>HNR：{curVoiced && currentAc ? `${currentAc.hnrDb.toFixed(1)}dB` : '--'}</span>
                  <span>CPP：{curVoiced && currentAc ? `${currentAc.cppDb.toFixed(1)}dB` : '--'}</span>
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* 本曲声区分布与过渡参考 */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-foreground">本曲声区分布与过渡参考</h3>
            </div>
            <span className="text-[11px] text-muted tabular-nums">
              有效发声 {report.voicedDurationSec}s（共 {report.totalVoicedFrames} 帧）
            </span>
          </div>

          <p className="mb-3 text-xs leading-relaxed text-muted">
            {uncertainFrames > 0 && <>含 {uncertainFrames} 帧待确认的声区估计，图中保留其音高和候选标签。</>}
            混声和过渡位置仅供回听定位，不能据此确定个人换声区。
          </p>
          {/* 快捷跳转指标卡 */}
          <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              disabled={!report.peakLowFrame}
              onClick={() => report.peakLowFrame && seekTo(report.peakLowFrame.timeSec)}
              className="cursor-pointer rounded-xl border border-border bg-overlay/50 p-3 text-left transition hover:border-amber-400/50 disabled:cursor-default"
            >
              <div className="text-[11px] text-muted">稳定最低音（点跳转）</div>
              <div className="mt-0.5 font-mono text-base font-bold text-amber-300 tabular-nums">
                {report.peakLowFrame
                  ? `${midiToNoteInfo(report.peakLowFrame.midiFloat).noteName} @ ${report.peakLowFrame.timeSec.toFixed(1)}s`
                  : '--'}
              </div>
            </button>
            <button
              type="button"
              disabled={!report.peakHighFrame}
              onClick={() => report.peakHighFrame && seekTo(report.peakHighFrame.timeSec)}
              className="cursor-pointer rounded-xl border border-border bg-overlay/50 p-3 text-left transition hover:border-sky-400/50 disabled:cursor-default"
            >
              <div className="text-[11px] text-muted">稳定最高音（点跳转）</div>
              <div className="mt-0.5 font-mono text-base font-bold text-sky-300 tabular-nums">
                {report.peakHighFrame
                  ? `${midiToNoteInfo(report.peakHighFrame.midiFloat).noteName} @ ${report.peakHighFrame.timeSec.toFixed(1)}s`
                  : '--'}
              </div>
            </button>
            <div className="rounded-xl border border-border bg-overlay/50 p-3">
              <div className="text-[11px] text-muted">声区分布变化（非个人换声点）</div>
              <div className="mt-0.5 font-mono text-base font-bold text-pink-300 tabular-nums">
                {report.detectedPassaggioMidi !== null
                  ? midiToNoteInfo(report.detectedPassaggioMidi).noteName
                  : '未检出明显切换'}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-overlay/50 p-3">
              <div className="text-[11px] text-muted">真声/强混最高音</div>
              <div className="mt-0.5 font-mono text-base font-bold text-foreground tabular-nums">
                {previewSummary.chestMaxMidi > 0
                  ? midiToNoteInfo(previewSummary.chestMaxMidi).noteName
                  : '--'}
              </div>
            </div>
          </div>

          {/* 五类声区精确占比 */}
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {REG_ORDER.map((key) => {
              const meta = REGISTER_META[key];
              const stat = report.perRegister[key];
              return (
                <div key={key} className="rounded-xl border border-border/70 bg-bg/60 p-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
                    <span>{meta.shortLabel}</span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-bold text-foreground">{stat.pct}%</span>
                    <span className="text-[10px] text-muted">{stat.seconds}s</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 音高-声区堆叠分布柱状图 */}
          {report.pitchBins.length > 0 && (
            <div>
              <div className="mb-2 text-xs text-muted">
                各音高上的声区分布（越往右音越高，直观找到自己开始切混声/假声的音高）
              </div>
              <div className="flex items-end gap-1.5 overflow-x-auto rounded-xl border border-border/70 bg-bg/70 p-3 pb-2">
                {report.pitchBins.map((bin) => {
                  const maxTotal = Math.max(...report.pitchBins.map((b) => b.total), 1);
                  const barH = Math.max(16, Math.round((bin.total / maxTotal) * 92));
                  return (
                    <div key={bin.midi} className="flex shrink-0 flex-col items-center gap-1" style={{ minWidth: 26 }}>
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
                      <span className="font-mono text-[9px] text-muted">{bin.noteName}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 导入音频文件离线全精度分析区 */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && !analyzing) void handleImportFile(f);
        }}
        className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/70 px-6 py-8 text-center transition hover:border-sky-400/50"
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
          <div className="flex w-full max-w-md flex-col items-center gap-3">
            <Loader2 className="h-7 w-7 animate-spin text-sky-400" />
            <div className="text-sm font-medium text-foreground">
              正在运行全精度 SwiftF0 离线分析… {Math.round(analyzeProgress * 100)}%
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-overlay">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-[width] duration-150"
                style={{ width: `${Math.round(analyzeProgress * 100)}%` }}
              />
            </div>
          </div>
        ) : (
          <>
            <Upload className="mb-2 h-8 w-8 text-sky-400" />
            <div className="text-sm font-semibold text-foreground">导入清唱录音，离线复盘</div>
            <p className="mt-1 max-w-lg text-xs text-muted">
              支持拖入或选择 .wav / .mp3 / .m4a / .ogg 音频。全程在本地浏览器 Worker 内使用 SwiftF0 批处理窗口提取音高曲线与真/假/混/气声分布，不上传任何音频。
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="cursor-pointer mt-4 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
            >
              选择音频文件分析
            </button>
          </>
        )}
      </div>

      {/* 历史录音列表 */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-foreground">
            本地存档与分析记录（{recordings.length}）
          </h2>
          <span className="text-xs text-muted">保存在浏览器本地 IndexedDB</span>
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
                  className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4"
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
                      onClick={() => setActiveRec(rec)}
                      className="cursor-pointer shrink-0 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30"
                    >
                      逐帧复盘
                    </button>
                  </div>

                  {/* 声区分布彩色条 */}
                  <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-overlay">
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

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted tabular-nums">
                    <span>稳定音域：{formatSpanLabel(rec.minMidi, rec.maxMidi)}</span>
                    <span>
                      真声/强混最高：{rec.chestMaxMidi > 0 ? midiToNoteInfo(rec.chestMaxMidi).noteName : '--'}
                    </span>
                    <span>距最近半音平均 {rec.avgStabilityCents}¢</span>
                  </div>

                  {/* 备注编辑 */}
                  {editingNoteId === rec.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="写下发声感受或换声点笔记…"
                        className="flex-1 rounded-lg border border-border bg-overlay px-2.5 py-1 text-xs text-foreground outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveNote(rec)}
                        className="cursor-pointer rounded-lg bg-sky-500 px-2.5 py-1 text-xs font-medium text-slate-950"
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
                      className="cursor-pointer text-left text-xs text-slate-400 hover:text-slate-200"
                    >
                      {rec.note || '点击添加练唱备注…'}
                    </button>
                  )}

                  <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-2">
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void onExport(rec, 'csv')}
                      className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted hover:bg-overlay hover:text-foreground"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      CSV
                    </button>
                    {rec.audioBlob && (
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => void onExport(rec, 'wav')}
                        className="min-h-10 disabled:opacity-50 disabled:cursor-wait cursor-pointer flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted hover:bg-overlay hover:text-foreground"
                      >
                        <Download className="h-3.5 w-3.5" />
                        WAV
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDelete(rec.id)}
                      className="cursor-pointer flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-red-400 hover:bg-red-500/15"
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
