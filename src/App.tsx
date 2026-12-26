import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Sliders,
  Music,
  FolderArchive,
  Mic,
  MicOff,
  Circle,
  Square,
  AlertCircle,
  X,
  RefreshCw,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import type {
  CalibrationProfile,
  PitchEngineName,
  PitchFrame,
  PracticeRecording,
  UserSettings,
  VibratoMetrics,
} from './audio/types';
import { vocalAudioEngine } from './audio/audioEngine';
import { StableRange } from './audio/dsp/stableRange';
import { VibratoAnalyzer } from './audio/dsp/vibratoAnalyzer';
import { loadProfiles, loadSettings, saveProfiles, saveSettings } from './storage/profileStore';
import { exportRecordingCsv, exportRecordingWav, listRecordings, saveRecording, summarizeFrames } from './storage/recordingStore';
import { MonitorView } from './components/MonitorView';
import { CalibrationView } from './components/CalibrationView';
import { ArchiveView } from './components/ArchiveView';
import { captureGate, shortcutFor } from './audio/session';
import { PracticeControls } from './components/PracticeControls';

type AppTab = 'monitor' | 'calibrate' | 'practice' | 'archive';

const MAX_LIVE_FRAMES = 60 * 180; // 最多保留约 3 分钟实时帧，防内存膨胀

export const App: React.FC = () => {
  const [tab, setTab] = useState<AppTab>('monitor');
  const [profiles, setProfiles] = useState<CalibrationProfile[]>(() => loadProfiles());
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());
  const [recordings, setRecordings] = useState<PracticeRecording[]>([]);

  const [engineState, setEngineState] = useState<'loading' | PitchEngineName>('loading');
  const [engineWarning, setEngineWarning] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [isListening, setIsListening] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [latestFrame, setLatestFrame] = useState<PitchFrame | null>(null);
  const [clearSignal, setClearSignal] = useState(0);
  const [isHeldNote, setIsHeldNote] = useState(false);
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const [latestLevelDb, setLatestLevelDb] = useState(-70);
  const [inferenceMs, setInferenceMs] = useState(0);
  const [vibrato, setVibrato] = useState<VibratoMetrics>({
    active: false,
    rateHz: 0,
    extentCents: 0,
    regularity: 0,
    pitchStabilityCents: 0,
  });
  const [sessionStats, setSessionStats] = useState({ minMidi: 0, maxMidi: 0, chestMaxMidi: 0 });
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<number | null>(null);
  const [unsaved, setUnsaved] = useState<PracticeRecording | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportTake = async (rec: PracticeRecording, format: 'csv' | 'wav') => {
    if (exporting) return;
    setExporting(true);
    try {
      if (format === 'csv') await exportRecordingCsv(rec);
      else await exportRecordingWav(rec);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setExporting(false);
    }
  };
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  const [starting, setStarting] = useState(false);
  const micPending = useRef(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [savedToast, setSavedToast] = useState<{ id: string; title: string } | null>(null);
  const [openArchiveId, setOpenArchiveId] = useState<string | null>(null);

  const framesRef = useRef<PitchFrame[]>([]);
  const capture = useRef<PracticeRecording['analysis']>(undefined);
  const vibratoRef = useRef(new VibratoAnalyzer());
  const lastLevelRef = useRef(0);
  const lastUiSyncRef = useRef(0);
  const lastVoicedRef = useRef<{ frame: PitchFrame; atMs: number } | null>(null);
  const sessionStatsRef = useRef(new StableRange());

  const activeProfile =
    profiles.find((p) => p.id === settings.activeProfileId) ?? profiles[0];

  const refreshMicDevices = useCallback(async () => {
    const list = await vocalAudioEngine.listAudioInputs();
    setMicDevices(list);
  }, []);

  const refreshRecordings = useCallback(async () => {
    try {
      const list = await listRecordings();
      setRecordings(list);
    } catch {
      // 忽略首次环境限制
    }
  }, []);

  // 注册 PWA 更新检测横幅
  useEffect(() => {
    try {
      // APK 已携带完整资源，避免旧版 PWA 缓存跨安装更新残留。
      if (Capacitor.isNativePlatform()) {
        if ('serviceWorker' in navigator) {
          void navigator.serviceWorker.getRegistration().then(reg => reg?.unregister())
            .catch(() => setEngineWarning('旧版缓存未能清理，请关闭应用后再打开。'));
        }
        return;
      }
      const updateSW = registerSW({
        onNeedRefresh() {
          setNeedRefresh(true);
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // 非支持环境下忽略
    }
  }, []);

  // 录音计时器
  useEffect(() => {
    if (!isRecording) {
      setRecordSeconds(0);
      return undefined;
    }
    const timer = window.setInterval(() => {
      setRecordSeconds(Math.floor(vocalAudioEngine.recordingTime()));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  // 初始化后台 SwiftF0 Worker 与历史录音列表
  useEffect(() => {
    vocalAudioEngine.setCallbacks({
      onOfflineWarning: setEngineWarning,
      onReady: (engine, warning) => {
        setEngineState(engine);
        if (warning) setEngineWarning(warning);
      },
      onError: (msg) => {
        setErrorBanner(msg);
      },
      onLevelDb: (db) => {
        const now = performance.now();
        if (now - lastLevelRef.current >= 50) {
          lastLevelRef.current = now;
          setLatestLevelDb(db);
        }
      },
      onFrames: (newFrames, engine, inferMs) => {
        setEngineState(engine);
        const target = framesRef.current;
        for (const f of newFrames) {
          target.push(f);
          if (f.voiced && f.midiFloat > 0) {
            lastVoicedRef.current = { frame: f, atMs: performance.now() };
          }
          if (!vocalAudioEngine.inGuide(f.timeSec)) sessionStatsRef.current.push(f);
          const vib = vibratoRef.current.push(f.timeSec, f.midiFloat, f.voiced);
          const now = performance.now();
          // React 文本仪表盘节流到 ~18fps，Canvas 主画布独立 60fps
          if (now - lastUiSyncRef.current >= 55) {
            lastUiSyncRef.current = now;
            const held =
              !f.voiced &&
              lastVoicedRef.current !== null &&
              now - lastVoicedRef.current.atMs < 850;
            setLatestFrame(held ? lastVoicedRef.current!.frame : f);
            setIsHeldNote(held);
            setInferenceMs(inferMs);
            setVibrato(vib);
            setSessionStats(sessionStatsRef.current.snapshot());
          }
        }
        if (target.length > MAX_LIVE_FRAMES) {
          target.splice(0, target.length - MAX_LIVE_FRAMES);
        }
      },
    });

    vocalAudioEngine.initWorker(
      activeProfile,
      settings.a4Hz,
      settings.confidenceThreshold,
      settings.noiseGateOffsetDb
    );
    void refreshRecordings();
    void refreshMicDevices();

    return () => {
      vocalAudioEngine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 配置变更时同步到 Worker 并持久化
  useEffect(() => {
    saveSettings(settings);
    vocalAudioEngine.updateConfig({
      a4Hz: settings.a4Hz,
      confidenceThreshold: settings.confidenceThreshold,
      noiseGateOffsetDb: settings.noiseGateOffsetDb,
    });
  }, [settings]);

  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  // 录制前后沿用同一对象，不重复触发分类器重置。
  const realtimeProfile = capture.current?.profile ?? activeProfile;
  useEffect(() => {
    vocalAudioEngine.updateConfig({ profile: realtimeProfile });
  }, [realtimeProfile]);

  const setCeiling = useCallback((practiceCeiling: number) => {
    setSettings(prev => ({ ...prev, practiceCeiling }));
  }, []);

  const updateSettings = (patch: Partial<UserSettings>) => {
    const restart = isListening && (
      (patch.rawMicMode !== undefined && patch.rawMicMode !== settings.rawMicMode) ||
      (patch.micDeviceId !== undefined && patch.micDeviceId !== settings.micDeviceId)
    );
    if (micPending.current || (isRecording && (patch.activeProfileId !== undefined ||
        patch.a4Hz !== undefined || patch.noiseGateOffsetDb !== undefined || patch.confidenceThreshold !== undefined))) {
      setErrorBanner('请等麦克风连接完成，录音期间请保持分析参数不变。');
      return;
    }
    const next = { ...settings, ...patch };
    setSettings(next);
    if (restart) {
      vocalAudioEngine.stopMic(isRecording);
      setIsListening(false);
      void startInput(next).then(ok => {
        if (!ok && isRecording) void finishRecording();
      });
    }
  };

  const handleSaveProfile = (updated: CalibrationProfile) => {
    setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleClearCanvas = useCallback(() => {
    framesRef.current = [];
    setClearSignal(v => v + 1);
  }, []);

  const resetStats = useCallback(() => {
    sessionStatsRef.current = new StableRange();
    setSessionStats({ minMidi: 0, maxMidi: 0, chestMaxMidi: 0 });
  }, []);

  const resetMonitor = useCallback(() => {
    handleClearCanvas();
    resetStats();
    vibratoRef.current.reset();
    lastVoicedRef.current = null;
    setLatestFrame(null);
    setIsHeldNote(false);
  }, [handleClearCanvas, resetStats]);

  const startInput = useCallback(async (config: UserSettings) => {
    if (micPending.current) return false;
    micPending.current = true;
    setStarting(true);
    try {
      setErrorBanner(null);
      await vocalAudioEngine.startMic(config.rawMicMode, config.micDeviceId);
      resetMonitor();
      setIsListening(true);
      void refreshMicDevices();
      return true;
    } catch (err) {
      vocalAudioEngine.stopMic(!!capture.current);
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      micPending.current = false;
      setStarting(false);
    }
  }, [refreshMicDevices, resetMonitor]);

  const ensureMicStarted = useCallback(async () =>
    vocalAudioEngine.isActive() || (!saving && startInput(settings)), [saving, settings, startInput]);

  const toggleMic = async () => {
    if (isListening) {
      if (isRecording) {
        void finishRecording();
      }
      vocalAudioEngine.stopMic();
      setIsListening(false);
    } else {
      await ensureMicStarted();
    }
  };

  const finishRecording = async () => {
    setIsRecording(false);
    const wav = vocalAudioEngine.stopRecording();
    const analysis = capture.current;
    capture.current = undefined;
    if (!wav || !analysis) {
      setErrorBanner('没有收到录音数据，请检查麦克风。');
      return;
    }
    const rec: PracticeRecording = {
      id: `live-${Date.now()}`,
      title: `练唱录音 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
      note: '',
      createdAt: Date.now(),
      ...summarizeFrames([]),
      ...wav,
      analysis,
      frames: [],
    };
    await persistTake(rec);
  };

  const persistTake = async (rec: PracticeRecording) => {
    const { analysis, audioBlob } = rec;
    if (!analysis || !audioBlob) return;
    setSaving(true);
    setSaveProgress(null);
    setErrorBanner(null);
    try {
      // 先保存原声。曲线按 WAV 从零分析，独立于实时缓存、清屏和推理积压。
      await saveRecording(rec);
      setUnsaved(null);
      setSaveProgress(0);
      try {
        const result = await vocalAudioEngine.analyzeAudioFile(audioBlob, analysis.profile,
          analysis.a4Hz, analysis.confidenceThreshold, setSaveProgress, analysis.originalGateDb);
        await saveRecording({ ...rec, ...summarizeFrames(result.frames),
          durationSec: rec.durationSec, frames: result.frames });
      } catch (err) {
        setErrorBanner('原声已保存，曲线分析失败，可在存档中重解析。' + String(err));
      }
      await refreshRecordings();
    } catch (err) {
      setUnsaved(rec);
      setErrorBanner('本地保存失败，请检查存储空间。' + String(err));
      return;
    } finally {
      setSaving(false);
    }
    setSavedToast({ id: rec.id, title: rec.title });
    window.setTimeout(() => {
      setSavedToast((cur) => (cur?.id === rec.id ? null : cur));
    }, 6500);
  };

  // 常用练唱快捷键：Space 开始/停止检测、R 录制/保存、C 清空曲线
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = shortcutFor({
        key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey,
        repeat: e.repeat, defaultPrevented: e.defaultPrevented, isComposing: e.isComposing,
        target: e.target instanceof HTMLElement ? e.target : null,
      });
      if (!action || (action === 'clear' && tab !== 'monitor')) return;
      e.preventDefault();
      if (action === 'mic') void toggleMic();
      if (action === 'record') void toggleRecord();
      if (action === 'clear') handleClearCanvas();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const toggleRecord = async () => {
    if (saving || unsaved || micPending.current) return;
    if (!isRecording) {
      const ok = await ensureMicStarted();
      if (!ok) return;
      capture.current = {
        profile: activeProfile,
        originalGateDb: captureGate(activeProfile.noiseFloorDb, settings.noiseGateOffsetDb),
        enhanced: false,
        a4Hz: settings.a4Hz,
        confidenceThreshold: settings.confidenceThreshold,
      };
      setIsRecording(true);
      vocalAudioEngine.startRecording();
    } else {
      await finishRecording();
    }
  };

  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode }> = [
    { id: 'monitor', label: '实时检测', icon: <Activity className="h-4 w-4" /> },
    { id: 'calibrate', label: '校准与音域', icon: <Sliders className="h-4 w-4" /> },
    { id: 'practice', label: '开声练习', icon: <Music className="h-4 w-4" /> },
    { id: 'archive', label: '存档与复盘', icon: <FolderArchive className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-bg text-foreground flex flex-col">
      {/* 顶部栏 */}
      <header className="safe-pt sticky top-0 z-30 border-b border-border/80 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
          {/* 品牌标识 */}
          <div className="flex shrink-0 items-center gap-2.5">
            <img
              src="./icons/icon-192.svg"
              alt="VocalScope Logo"
              className="h-8 w-8 shrink-0 rounded-lg border border-border"
            />
            <div className="leading-tight whitespace-nowrap">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight sm:text-base">声域视界</span>
                <span
                  data-testid="engine-badge"
                  className={`hidden whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] sm:inline-block ${
                    engineState === 'swiftf0'
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : engineState === 'loading'
                      ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                      : 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {engineState === 'swiftf0'
                    ? 'SwiftF0 AI'
                    : engineState === 'loading'
                    ? '加载模型…'
                    : 'YIN 降级模式'}
                </span>
              </div>
              <span className="hidden text-[10px] text-muted xl:block">
                VocalScope · 音高与声区估计
              </span>
            </div>
          </div>

          {/* 桌面端导航 Tabs */}
          <nav className="hidden shrink-0 items-center gap-1 rounded-xl border border-border bg-card p-1 lg:flex">
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => { setTab(item.id); window.scrollTo(0, 0); }}
                  className={`cursor-pointer flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition lg:px-3 ${
                    active
                      ? 'bg-overlay text-foreground shadow-sm border border-border'
                      : 'text-muted hover:text-foreground'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 麦克风与录制主控按钮 */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={saving || starting || !!unsaved}
              aria-label={saving ? '正在保存' : isRecording ? '停止并保存录音' : '录制当前练唱'}
              onClick={() => void toggleRecord()}
              title={isRecording ? '停止并保存录音' : '录制当前练唱'}
              className={`cursor-pointer flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition ${
                isRecording
                  ? 'border-red-400/60 bg-red-500/20 text-red-300'
                  : 'border-border bg-card text-muted hover:text-foreground'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3.5 w-3.5 shrink-0 animate-pulse fill-current" />
                  <span className="font-mono tabular-nums">
                    {String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:
                    {String(recordSeconds % 60).padStart(2, '0')}
                  </span>
                </>
              ) : (
                <>
                  <Circle className="h-3.5 w-3.5 shrink-0 text-red-400 fill-red-400/70" />
                  <span>{saving ? '保存中' : '录制'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={starting || (saving && !isListening)}
              onClick={() => void toggleMic()}
              className={`cursor-pointer flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                isListening
                  ? 'bg-red-500/90 text-white hover:bg-red-500'
                  : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-4 w-4" />
                  <span>停止检测</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  <span>{starting ? '连接中' : '开始检测'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* PWA 新版本更新提示横幅 */}
      {exporting && <div role="status" className="mx-auto max-w-[1600px] px-4 pt-3 text-xs text-sky-300">正在导出文件，请保持应用打开…</div>}
      {needRefresh && !isRecording && !saving && !unsaved && !exporting && (
        <div className="mx-auto mt-2.5 w-full max-w-[1600px] px-3 sm:px-5">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs text-sky-200">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>检测到新版本 VocalScope，更新后即可体验最新准确度校准与功能。</span>
            </div>
            <button
              type="button"
              onClick={() => void updateSwRef.current?.(true)}
              className="cursor-pointer shrink-0 rounded-lg bg-sky-400 px-3 py-1 font-semibold text-slate-950 hover:bg-sky-300"
            >
              立即更新
            </button>
          </div>
        </div>
      )}

      {saving && (
        <div role="status" className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 pt-3 text-xs text-sky-200">
          {saveProgress === null ? '正在保存原声…' :
            saveProgress === 1 ? '正在保存曲线…' : `原声已保存 · 分析音高与声区 ${Math.floor(saveProgress * 100)}%`}
          <progress className="min-w-0 flex-1 accent-sky-400" max={1} value={saveProgress ?? undefined} />
        </div>
      )}
      {unsaved && !saving && (
        <section className="mx-auto mt-3 max-w-[1600px] rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100">
          <p role="alert">这段 {unsaved.durationSec.toFixed(1)} 秒的原声仅临时保留。关闭或刷新应用会丢失录音，请先保存或导出。</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button disabled={exporting} className="min-h-11 rounded-lg bg-amber-200 px-4 text-slate-950"
              onClick={() => void persistTake(unsaved)}>重新保存</button>
            <button disabled={exporting} className="min-h-11 rounded-lg border border-amber-300/50 px-4"
              onClick={() => void exportTake(unsaved, 'wav')}>{exporting ? '导出中…' : '导出 WAV'}</button>
            <button disabled={exporting} className="min-h-11 px-3" onClick={() => {
              if (window.confirm('确定放弃临时录音？未导出的原声将无法恢复。')) {
                setUnsaved(null);
                setErrorBanner(null);
              }
            }}>放弃临时录音</button>
          </div>
        </section>
      )}

      {/* 错误或降级提示条 */}
      {(errorBanner || engineWarning) && (
        <div className="mx-auto mt-2.5 w-full max-w-[1600px] px-3 sm:px-5">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorBanner || engineWarning}</span>
            </div>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => {
                setErrorBanner(null);
                setEngineWarning(null);
              }}
              className="cursor-pointer rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 录音保存成功 Toast */}
      {savedToast && (
        <div className="fixed bottom-20 right-4 z-40 flex items-center gap-3 rounded-xl border border-emerald-400/50 bg-overlay/95 px-4 py-2.5 text-xs shadow-xl backdrop-blur-md lg:bottom-5">
          <span className="text-emerald-300">已保存：{savedToast.title}</span>
          <button
            type="button"
            onClick={() => {
              setOpenArchiveId(savedToast.id);
              setSavedToast(null);
              setTab('archive');
            }}
            className="cursor-pointer rounded-lg bg-emerald-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-400"
          >
            立即复盘
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setSavedToast(null)}
            className="cursor-pointer text-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 主内容区 */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 py-3 pb-24 sm:px-5 lg:pb-6">
        {tab === 'practice' && (
          <PracticeControls settings={settings} onCeiling={setCeiling}
            gate={captureGate(activeProfile.noiseFloorDb, settings.noiseGateOffsetDb)}
            framesRef={framesRef} ensureMic={ensureMicStarted} isListening={isListening} />
        )}

        {tab === 'monitor' && (
          <MonitorView
            framesRef={framesRef}
            latestFrame={latestFrame}
            isHeldNote={isHeldNote}
            vibrato={vibrato}
            sessionStats={sessionStats}
            profiles={profiles}
            profile={activeProfile}
            onSelectProfile={(id) => updateSettings({ activeProfileId: id })}
            onUpdateProfile={handleSaveProfile}
            onOpenCalibration={() => setTab('calibrate')}
            micDevices={micDevices}
            settings={settings}
            onUpdateSettings={updateSettings}
            isListening={isListening}
            inferenceMs={inferenceMs}
            clearSignal={clearSignal}
            onClearCanvas={handleClearCanvas}
            onResetStats={resetStats}
          />
        )}

        {tab === 'calibrate' && (
          <CalibrationView
            key={activeProfile.id}
            framesRef={framesRef}
            profiles={profiles}
            activeProfile={activeProfile}
            onSelectProfile={(id) => updateSettings({ activeProfileId: id })}
            onSaveProfile={handleSaveProfile}
            isListening={isListening}
            onEnsureMic={ensureMicStarted}
            latestFrame={isHeldNote || !isListening ? null : latestFrame}
            latestLevelDb={latestLevelDb}
            a4Hz={settings.a4Hz}
          />
        )}

        {tab === 'archive' && (
          <ArchiveView
            recordings={recordings}
            exporting={exporting}
            onExport={exportTake}
            onRefresh={refreshRecordings}
            profiles={profiles}
            profile={activeProfile}
            onUpdateProfile={handleSaveProfile}
            settings={settings}
            onError={(msg) => setErrorBanner(msg)}
            initialOpenId={openArchiveId}
            onConsumeInitialOpen={() => setOpenArchiveId(null)}
          />
        )}
      </main>

      {/* 移动端/平板底部导航 */}
      <nav className="safe-pb fixed bottom-0 left-0 right-0 z-30 border-t border-border/80 bg-bg/95 px-2 pt-1.5 backdrop-blur-md lg:hidden">
        <div className="grid grid-cols-4 gap-1">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => { setTab(item.id); window.scrollTo(0, 0); }}
                className={`cursor-pointer flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium transition ${
                  active ? 'bg-overlay text-sky-300' : 'text-muted'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

export default App;
