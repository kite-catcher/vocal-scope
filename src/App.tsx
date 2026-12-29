import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AudioLines,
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
import { BackingPlayer } from './audio/backingPlayer';
import { BackingSession, type BackingMode } from './audio/backingSession';
import type { PlaybackAnchor } from './audio/trackTime';
import { BackingPanel } from './components/BackingPanel';
import { StableRange } from './audio/dsp/stableRange';
import { VibratoAnalyzer } from './audio/dsp/vibratoAnalyzer';
import { loadProfiles, loadSettings, PROFILES_KEY, ProfileConflict, ProfileSyncError, readProfiles, saveProfile,
  saveSettings, type ProfileControl } from './storage/profileStore';
import {
  exportRecordingBackup, exportRecordingCsv, exportRecordingWav, getRecordingStorage, listRecordings,
  restoreRecordingBackup, createRecording, newRecordingId, summarizeFrames, updateAnalysis, type RecordingMeta, type RecordingStorage,
} from './storage/recordingStore';
import { MonitorView } from './components/MonitorView';
import { CalibrationView } from './components/CalibrationView';
import { keepAwake, type CaptureStatus, type ScreenState } from './audio/captureStatus';
import { ArchiveView } from './components/ArchiveView';
import { captureGate, shortcutFor } from './audio/session';
import { PracticeControls, type PracticeSnapshot } from './components/PracticeControls';

type AppTab = 'monitor' | 'calibrate' | 'practice' | 'archive';

// 仅在导航内移动时更新高光，不经由 React 或音频帧循环。
function lightTabs(event: React.PointerEvent<HTMLElement>) {
  const bar = event.currentTarget;
  if (event.pointerType !== 'mouse' || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  bar.style.setProperty('--highlight', (event.clientX - bar.getBoundingClientRect().left) + 'px');
}

const MAX_LIVE_FRAMES = 60 * 180; // 最多保留约 3 分钟实时帧，防内存膨胀

export const App: React.FC = () => {
  const [tab, setTab] = useState<AppTab>('monitor');
  const [backing] = useState(() => new BackingSession(new BackingPlayer()));
  const transport = useSyncExternalStore(backing.subscribe,backing.view);
  const stopReview = useRef<(() => void) | null>(null);
  const [practice, setPractice] = useState<PracticeSnapshot>();
  const [profiles, setProfiles] = useState<CalibrationProfile[]>(() => loadProfiles());
  const [pendingProfiles, setPendingProfiles] = useState(0);
  const [profileDrafts, setProfileDrafts] = useState<{
    edit:CalibrationProfile; base:CalibrationProfile; control?:ProfileControl; message:string;
    mismatch?:ProfileSyncError['mismatch'];
  }[]>([]);
  const profileDraft = profileDrafts[0];
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());
  const [recordings, setRecordings] = useState<RecordingMeta[]>([]);
  const [storage, setStorage] = useState<RecordingStorage>();
  const refreshId = useRef(0);

  const [engineState, setEngineState] = useState<'loading' | PitchEngineName>('loading');
  const [engineWarning, setEngineWarning] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [isListening, setIsListening] = useState(false);
  const [inputStatus, setInputStatus] = useState<CaptureStatus | null>(null);
  const [inputLost, setInputLost] = useState(false);
  const [awake, setAwake] = useState(false);
  const [screen, setScreen] = useState<ScreenState>('pending');
  useEffect(() => {
    if (isListening && awake) {
      return keepAwake(document, navigator.wakeLock ? () => navigator.wakeLock.request('screen') : undefined, setScreen);
    }
  }, [isListening, awake]);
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
  type PendingTake = { rec:PracticeRecording; anchor?:PlaybackAnchor; track?:HTMLAudioElement };
  const [unsaved, setUnsaved] = useState<PendingTake | null>(null);
  const [fileTask, setFileTask] = useState('');
  const [fileResult, setFileResult] = useState('');
  const fileBusy = useRef(false);
  const exporting = !!fileTask;
  const runFileTask = async (label: string, task: () => Promise<string | void>) => {
    if (fileBusy.current) return;
    fileBusy.current = true;
    setFileTask(label);
    setFileResult('');
    try {
      setFileResult((await task()) || '');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorBanner((label === '正在校验并恢复录音' ? '备份恢复失败。' : '导出失败。') + message);
      window.scrollTo(0, 0);
    } finally {
      fileBusy.current = false;
      setFileTask('');
    }
  };
  const exportTake = (rec: RecordingMeta | PracticeRecording, format: 'csv' | 'wav') =>
    runFileTask('正在导出文件', () => format === 'csv' ? exportRecordingCsv(rec) : exportRecordingWav(rec));
  // 录制到首份 WAV 提交期间共用监听器，提交后的离线分析可以安全中断。
  const needsGuard = isRecording || !!unsaved || !!profileDraft || pendingProfiles > 0 || (saving && saveProgress === null);
  useEffect(() => {
    if (!needsGuard) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [needsGuard]);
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
    const request = ++refreshId.current;
    try {
      const list = await listRecordings();
      const stats = await getRecordingStorage(list);
      if (request !== refreshId.current) return;
      setRecordings(list);
      setStorage(stats);
    } catch (err) {
      if (request === refreshId.current) setErrorBanner('无法读取本机存档。' + String(err));
    }
  }, []);

  const backup = () => runFileTask('正在备份录音', async () =>
    await exportRecordingBackup() ? '已导出备份，请妥善保存。' : '已取消备份。');
  const restore = (file: File) => runFileTask('正在校验并恢复录音', async () => {
    const { restored, skipped } = await restoreRecordingBackup(file);
    await refreshRecordings();
    return `已恢复 ${restored} 条，跳过 ${skipped} 条已有记录。`;
  });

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
      onCapture: setInputStatus,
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
          if (backing.sample(f)) continue;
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

  // 录制前后沿用同一对象，不重复触发分类器重置。
  const realtimeProfile = capture.current?.profile ?? activeProfile;
  useEffect(() => {
    vocalAudioEngine.updateConfig({ profile: realtimeProfile });
  }, [realtimeProfile]);

  useEffect(() => {
    const player = backing.player;
    let previous = player.audio;
    const unsubscribe = player.subscribe(() => {
      if (previous !== player.audio) {
        backing.clearLinks();
        previous = player.audio;
      }
    });
    const interrupt = () => {
      const active = backing.view().mode || (player.audio && !player.audio.paused);
      stopReview.current?.();
      backing.stop();
      player.pause();
      backing.confirm(false);
      if (active) setErrorBanner('音频设备或页面状态已变化，伴奏已暂停。请重新确认耳机连接。');
    };
    const hidden = () => { if (document.hidden) interrupt(); };
    navigator.mediaDevices?.addEventListener('devicechange',interrupt);
    window.addEventListener('pagehide',interrupt);
    document.addEventListener('visibilitychange',hidden);
    return () => {
      unsubscribe();
      navigator.mediaDevices?.removeEventListener('devicechange',interrupt);
      window.removeEventListener('pagehide',interrupt);
      document.removeEventListener('visibilitychange',hidden);
      backing.stop();
      player.remove();
      backing.clearLinks();
    };
  }, [backing]);

  const changePage = (next: AppTab) => {
    if (next === tab) return;
    backing.stop();
    backing.player.pause();
    setTab(next);
  };

  const setCeiling = useCallback((practiceCeiling: number) => {
    setSettings(prev => ({ ...prev, practiceCeiling }));
  }, []);

  const updateSettings = (patch: Partial<UserSettings>) => {
    const restart = isListening && (
      (patch.rawMicMode !== undefined && patch.rawMicMode !== settings.rawMicMode) ||
      (patch.micDeviceId !== undefined && patch.micDeviceId !== settings.micDeviceId)
    );
    if (restart && backing.view().mode) {
      backing.stop();
      backing.confirm(false);
      setErrorBanner('伴奏已暂停，请确认耳机连接后重新选择输入设备。');
      return;
    }
    if (micPending.current || ((isRecording || backing.view().mode === 'record') && (patch.activeProfileId !== undefined ||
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

  useEffect(() => {
    const sync = (event:StorageEvent) => {
      if (event.key !== PROFILES_KEY && event.key !== null) return;
      try { setProfiles(readProfiles()); }
      catch { setErrorBanner('无法读取其他页面的校准档案，已保留当前设置。'); }
    };
    window.addEventListener('storage',sync);
    return () => window.removeEventListener('storage',sync);
  }, []);

  const handleSaveProfile = async (edit:CalibrationProfile, control?:ProfileControl,
    base=profiles.find(p=>p.id===edit.id), confirmed?:ProfileSyncError['mismatch']) => {
    if (!base) {
      setErrorBanner('找不到原校准档案，请重新选择声部。');
      return false;
    }
    setPendingProfiles(n => n + 1);
    const matches = (d:typeof profileDraft) => d.base.id===base.id && d.control===control;
    try {
      const next = await saveProfile(base, edit, control, confirmed);
      setProfiles(next);
      setProfileDrafts(drafts => drafts.some(matches) ? drafts.filter(d => !matches(d)) : drafts);
    } catch (error) {
      const message = error instanceof ProfileConflict || error instanceof ProfileSyncError ? error.message :
        '校准档案未保存。请检查可用空间或浏览器存储权限后重试。';
      const mismatch = error instanceof ProfileSyncError ? error.mismatch : undefined;
      const draft = {edit,base,control,message,mismatch};
      setProfileDrafts(drafts => drafts.some(matches)
        ? drafts.map(d => matches(d) ? draft : d)
        : [...drafts, draft]);
      if (error instanceof ProfileConflict || mismatch) setProfiles(loadProfiles());
      return false;
    } finally {
      setPendingProfiles(n => n - 1);
    }
    return true;
  };

  const retryProfile = () => {
    if (!profileDraft) return;
    const { edit, base, control, mismatch } = profileDraft;
    if (mismatch && !window.confirm('本机档案与上次保存记录不一致。请关闭其他编辑页并核对各声部。确定以当前档案为准，合并本次修改吗？')) return;
    const latest = profiles.find(p=>p.id===base.id);
    if (latest && control && control!=='reset' && latest[control]!==base[control]) {
      if (!window.confirm('其他页面已修改此项。确定用本页的微调覆盖当前值吗？')) return;
      const next = {...latest, [control]:edit[control]};
      if (control==='passaggioLowMidi' || control==='passaggioHighMidi') {
        next.passaggioSource='manual';
        next.slideCenters=undefined;
      }
      void handleSaveProfile(next,control,latest,mismatch);
    } else void handleSaveProfile(edit,control,base,mismatch);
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

  const startInput = useCallback(async (config: UserSettings, signal?:AbortSignal, diagnostic=false) => {
    if (micPending.current) return false;
    micPending.current = true;
    setStarting(true);
    try {
      setErrorBanner(null);
      await vocalAudioEngine.startMic(config.rawMicMode, config.micDeviceId, signal);
      backing.resetCapture();
      if (!diagnostic) resetMonitor();
      setInputLost(false);
      setIsListening(true);
      void refreshMicDevices();
      return true;
    } catch (err) {
      if (signal?.aborted) return false;
      vocalAudioEngine.stopMic(!!capture.current);
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      micPending.current = false;
      setStarting(false);
    }
  }, [refreshMicDevices, resetMonitor, backing]);

  const ensureMicStarted = useCallback(async () =>
    vocalAudioEngine.isActive() || (!saving && startInput(settings)), [saving, settings, startInput]);

  const toggleMic = async () => {
    if (backing.view().mode) backing.stop();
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

  const finishRecording = async (anchor?: PlaybackAnchor) => {
    if (!capture.current) return;
    setIsRecording(false);
    const wav = vocalAudioEngine.stopRecording();
    const analysis = capture.current;
    capture.current = undefined;
    if (!wav || !analysis) {
      setErrorBanner('没有收到录音数据，请检查麦克风。');
      return;
    }
    const rec: PracticeRecording = {
      id: newRecordingId('live'),
      title: `练唱录音 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
      note: '',
      createdAt: Date.now(),
      ...summarizeFrames([]),
      ...wav,
      analysis,
      frames: [],
    };
    await persistTake({ rec, anchor, track:anchor ? backing.player.audio : undefined });
  };

  const persistTake = async (take: PendingTake) => {
    const { rec, anchor, track } = take;
    let saved: RecordingMeta;
    const { analysis, audioBlob } = rec;
    if (!analysis || !audioBlob) return;
    setSaving(true);
    setSaveProgress(null);
    setErrorBanner(null);
    try {
      // 先保存原声。曲线按 WAV 从零分析，独立于实时缓存、清屏和推理积压。
      saved = await createRecording(rec);
      if (anchor && track && track === backing.player.audio) backing.link(saved.id, anchor);
      setUnsaved(null);
      setSaveProgress(0);
      try {
        const result = await vocalAudioEngine.analyzeAudioFile(audioBlob, analysis.profile,
          analysis.a4Hz, analysis.confidenceThreshold, setSaveProgress, analysis.originalGateDb);
        await updateAnalysis({ ...saved, frames: result.frames });
      } catch (err) {
        setErrorBanner('原声已保存，曲线分析失败，可在存档中重解析。' + String(err));
      }
      await refreshRecordings();
    } catch (err) {
      setUnsaved(take);
      setErrorBanner('本地保存失败，请检查存储空间。' + String(err));
      return;
    } finally {
      setSaving(false);
    }
    setSavedToast({ id: saved.id, title: saved.title });
    window.setTimeout(() => {
      setSavedToast((cur) => (cur?.id === saved.id ? null : cur));
    }, 6500);
  };

  useEffect(() => {
    if (isListening && inputStatus && inputStatus.state !== 'live' && backing.view().mode) {
      backing.stop('麦克风输入已中断，请检查耳机和麦克风。');
      backing.confirm(false);
    }
    if (!isListening || inputStatus?.state !== 'ended') return;
    // 丢失音轨时先取出已采集的 WAV，再释放音频上下文。
    if (capture.current) void finishRecording();
    vocalAudioEngine.stopMic();
    setIsListening(false);
    setInputLost(true);
  }, [isListening, inputStatus, backing]);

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

  const beginRecording = () => {
    capture.current = {
      profile: activeProfile,
      originalGateDb: captureGate(activeProfile.noiseFloorDb, settings.noiseGateOffsetDb),
      enhanced: false,
      a4Hz: settings.a4Hz,
      confidenceThreshold: settings.confidenceThreshold,
    };
    setIsRecording(true);
    vocalAudioEngine.startRecording();
  };

  const startBacking = (mode: BackingMode) => {
    if (tab !== 'monitor' || saving || unsaved || fileBusy.current || capture.current || micPending.current) return;
    if (backing.view().mode === 'preview') backing.stop();
    const alreadyListening = vocalAudioEngine.isActive();
    void backing.run(mode, {
      open: async signal => alreadyListening || startInput(settings,signal,mode==='check'),
      close: () => {
        if (!alreadyListening && vocalAudioEngine.isActive() && !capture.current) {
          vocalAudioEngine.stopMic();
          setIsListening(false);
        }
      },
      clock: () => vocalAudioEngine.captureTime(),
      start: beginRecording,
      time: () => vocalAudioEngine.recordingTime(),
      finish: anchor => void finishRecording(anchor),
    });
  };

  const toggleRecord = async () => {
    const state = backing.view();
    if (state.mode === 'record' || state.mode === 'check') {
      backing.stop();
      return;
    }
    if (saving || unsaved || micPending.current || (!isRecording && fileBusy.current)) return;
    if (capture.current) return finishRecording();
    if (tab === 'monitor' && backing.player.audio && state.confirmed) {
      if (state.mode) backing.stop();
      startBacking('record');
      return;
    }
    stopReview.current?.();
    if (await ensureMicStarted()) beginRecording();
  };

  const navItems: Array<{ id: AppTab; label: string; icon: React.ReactNode }> = [
    { id: 'monitor', label: '实时检测', icon: <AudioLines className="h-4 w-4" /> },
    { id: 'calibrate', label: '校准与音域', icon: <Sliders className="h-4 w-4" /> },
    { id: 'practice', label: '开声练习', icon: <Music className="h-4 w-4" /> },
    { id: 'archive', label: '存档与复盘', icon: <FolderArchive className="h-4 w-4" /> },
  ];

  return (
    <div className="vocal-app min-h-screen text-foreground flex flex-col"
      style={{ '--tab-index': navItems.findIndex(item => item.id === tab), '--tab-count': navItems.length } as React.CSSProperties}>
      {/* 顶部栏 */}
      <header className="app-header safe-pt sticky top-0 z-30">
        <div className="app-bar">
          <div className="app-brand">
            <img src="./icons/icon-192.svg" alt="" width="40" height="40" />
            <div>
              <strong>声鸢<span className="brand-en"> VocalKite</span></strong>
              <span data-testid="engine-badge" className="engine" data-state={engineState}>
                {engineState === 'swiftf0' ? 'SwiftF0 AI' : engineState === 'loading' ? '加载模型…' : 'YIN 降级模式'}
              </span>
            </div>
          </div>

          {/* 桌面端导航 Tabs */}
          <nav aria-label="主导航" className="app-tabs glass-tabs hidden lg:grid" onPointerMove={lightTabs}>
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => { setSavedToast(null); changePage(item.id); window.scrollTo(0, 0); }}
                  className="app-tab"
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 麦克风与录制主控按钮：非实时检测页且未开麦时主动弱化为浅蓝，把主视觉焦点让给当前页操作 */}
          <div className="app-controls" data-passive={tab !== 'monitor' && !isListening && !isRecording}>
            <button
              type="button"
              disabled={saving || starting || !!unsaved || (exporting && !isRecording)}
              aria-label={saving ? '正在保存' : isRecording ? '停止并保存录音'
                : transport.mode === 'record' ? '取消跟唱录制' : '录制当前练唱'}
              onClick={() => void toggleRecord()}
              title={isRecording ? '停止并保存录音' : '录制当前练唱'}
              className="record-control" data-recording={isRecording}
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
                  <Circle className="record-dot" />
                  <span>{saving ? '保存中' : transport.mode === 'record' ? '取消' : '录制'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={starting || (saving && !isListening)}
              onClick={() => void toggleMic()}
              className="mic-control" data-active={isListening}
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

      {(inputLost || inputStatus?.state === 'muted' || inputStatus?.state === 'interrupted') && (
        <div role="alert" className="mx-auto flex w-full max-w-[1500px] items-center justify-between gap-3 px-4 pt-3 text-sm text-[#854100]">
          <span>{inputLost ? '麦克风已断开，检测已停止。请检查输入设备后重新开始。'
            : '麦克风输入暂停，录音可能出现缺口。请检查通话或其他应用的占用情况。'}</span>
          {inputLost && <button type="button" onClick={() => setInputLost(false)} className="min-h-11 shrink-0 px-2 text-brand">知道了</button>}
        </div>
      )}
      {/* PWA 新版本更新提示横幅 */}
      {exporting && <div role="status" className="mx-auto w-full max-w-[1600px] px-4 pt-3 text-sm text-brand">{fileTask}，请保持应用打开…</div>}
      {storage?.lowSpace && tab !== 'archive' && (
        <p role="alert" className="mx-auto w-full max-w-[1600px] px-4 pt-3 text-sm text-[#854100]">
          本机可用空间不足，录音可能无法保存。请前往「存档与复盘」备份并清理旧录音。
        </p>
      )}
      {needRefresh && !isRecording && !saving && !unsaved && !profileDraft && !pendingProfiles && !exporting && (
        <div className="mx-auto mt-2.5 w-full max-w-[1600px] px-3 sm:px-5">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs text-sky-200">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>声鸢 VocalKite 有新版本可用。</span>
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
          <p role="alert">这段 {unsaved.rec.durationSec.toFixed(1)} 秒的原声仅临时保留。关闭或刷新应用会丢失录音，请先保存或导出。</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button disabled={exporting} className="min-h-11 rounded-lg bg-amber-200 px-4 text-slate-950"
              onClick={() => void persistTake(unsaved)}>重新保存</button>
            <button disabled={exporting} className="min-h-11 rounded-lg border border-amber-300/50 px-4"
              onClick={() => void exportTake(unsaved.rec, 'wav')}>{exporting ? '导出中…' : '导出 WAV'}</button>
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
      {profileDraft && (
        <div role="alert" className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-3 px-4 text-sm">
          <span>{profileDraft.base.name} · {profileDraft.message} 已暂存本次修改。{profileDrafts.length>1 && `共 ${profileDrafts.length} 项待处理。`}</span>
          <button type="button" className="min-h-11 text-brand" disabled={pendingProfiles>0} onClick={retryProfile}>重试保存</button>
          <button type="button" className="min-h-11" disabled={pendingProfiles>0} onClick={()=>setProfileDrafts(drafts=>drafts.slice(1))}>放弃修改</button>
        </div>
      )}
      {(errorBanner || engineWarning) && (
        <div className="mx-auto mt-2.5 w-full max-w-[1600px] px-3 sm:px-5">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span role="alert" className="break-words">{errorBanner || engineWarning}</span>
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

      {/* 录音保存成功 Toast（移动端置顶居中胶囊，不遮压画布坐标轴；进入复盘页自动隐去） */}
      {savedToast && tab !== 'archive' && (
        <div role="status" className="saved-toast fixed top-[calc(70px+env(safe-area-inset-top))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 px-4 py-2 text-xs lg:top-auto lg:left-auto lg:bottom-5 lg:right-5 lg:translate-x-0">
          <span className="font-medium text-foreground">已保存：{savedToast.title}</span>
          <button
            type="button"
            onClick={() => {
              setOpenArchiveId(savedToast.id);
              setSavedToast(null);
              changePage('archive');
              window.scrollTo(0, 0);
            }}
            className="cursor-pointer rounded-full bg-brand px-3 py-1 font-semibold text-white hover:bg-[#005abd]"
          >
            立即复盘
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setSavedToast(null)}
            className="cursor-pointer flex h-7 w-7 min-h-0 min-w-0 items-center justify-center rounded-full text-muted hover:bg-overlay hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 主内容区 */}
      <main className="app-main flex-1" data-page={tab}>
        {tab === 'practice' && (
          <PracticeControls snapshot={practice} onSnapshot={setPractice} settings={settings} onCeiling={setCeiling}
            gate={captureGate(activeProfile.noiseFloorDb, settings.noiseGateOffsetDb)}
            framesRef={framesRef} ensureMic={ensureMicStarted} isListening={isListening} />
        )}

        {tab === 'monitor' && (
          <MonitorView
            backingActive={!!transport.mode}
            recordingLocked={transport.mode === 'record' || isRecording}
            backing={<BackingPanel session={backing} onStart={startBacking}
              blocked={saving || !!unsaved || exporting || (isRecording && !transport.mode) || (starting && !transport.mode)} />}
            capture={{input:inputStatus, awake, screen, onToggle:() => setAwake(v=>!v)}}
            framesRef={framesRef}
            latestFrame={latestFrame}
            isHeldNote={isHeldNote}
            vibrato={vibrato}
            sessionStats={sessionStats}
            profiles={profiles}
            profile={activeProfile}
            onSelectProfile={(id) => updateSettings({ activeProfileId: id })}
            onUpdateProfile={handleSaveProfile}
            onOpenCalibration={() => changePage('calibrate')}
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
            backing={backing}
            stopReview={stopReview}
            inputBusy={starting || isRecording}
            recordings={recordings}
            storage={storage}
            onBackup={backup}
            onRestore={restore}
            fileResult={fileTask ? fileTask + '…' : fileResult}
            backupBlocked={saving || isRecording || !!unsaved || starting}
            exporting={exporting}
            onExport={exportTake}
            onRefresh={refreshRecordings}
            profiles={profiles}
            profile={activeProfile}
            onUpdateProfile={handleSaveProfile}
            settings={settings}
            onError={setErrorBanner}
            initialOpenId={openArchiveId}
            onConsumeInitialOpen={() => setOpenArchiveId(null)}
          />
        )}
      </main>

      {/* 移动端/平板底部导航 */}
      <nav aria-label="主导航" className="bottom-tabs safe-pb fixed bottom-0 left-0 right-0 z-30 lg:hidden">
        <div className="glass-tabs grid" onPointerMove={lightTabs}>
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => { setSavedToast(null); changePage(item.id); window.scrollTo(0, 0); }}
                className="app-tab"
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
