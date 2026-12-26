import React from 'react';
import { Trash2, Sparkles } from 'lucide-react';
import type { CalibrationProfile, PitchFrame, UserSettings, VibratoMetrics } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import { KEY_ROOT_NAMES, midiToNoteInfo } from '../audio/musicTheory';
import { PitchRollCanvas } from './PitchRollCanvas';
import { VocalDashboard } from './VocalDashboard';

interface MonitorViewProps {
  framesRef: React.MutableRefObject<PitchFrame[]>;
  latestFrame: PitchFrame | null;
  isHeldNote?: boolean;
  vibrato: VibratoMetrics;
  sessionStats: {
    minMidi: number;
    maxMidi: number;
    chestMaxMidi: number;
  };
  profiles: CalibrationProfile[];
  profile: CalibrationProfile;
  onSelectProfile: (id: string) => void;
  onUpdateProfile: (profile: CalibrationProfile) => void;
  onOpenCalibration: () => void;
  micDevices: MediaDeviceInfo[];
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  isListening: boolean;
  inferenceMs: number;
  clearSignal: number;
  onClearCanvas: () => void;
  onResetStats: () => void;
}

export const MonitorView: React.FC<MonitorViewProps> = ({
  framesRef,
  latestFrame,
  isHeldNote = false,
  vibrato,
  sessionStats,
  profiles,
  profile,
  onSelectProfile,
  onUpdateProfile,
  onOpenCalibration,
  micDevices,
  settings,
  onUpdateSettings,
  isListening,
  inferenceMs,
  clearSignal,
  onClearCanvas,
  onResetStats,
}) => {

  const voiced = Boolean(latestFrame?.voiced && latestFrame.midiFloat > 0);
  const noteInfo = voiced && latestFrame
    ? midiToNoteInfo(latestFrame.midiFloat, settings.keyRoot, settings.useSolfedge)
    : null;
  const regMeta = latestFrame ? REGISTER_META[latestFrame.register.register] : REGISTER_META.unvoiced;
  const cents = voiced && latestFrame ? Math.max(-50, Math.min(50, latestFrame.cents)) : 0;
  const inTune = voiced && Math.abs(cents) <= 12;

  return (
    <div className="flex flex-col gap-3">
      {/* 顶部实时音高 & 音分指针 & 声区徽章 HUD */}
      <div className="grid grid-cols-1 items-center gap-3 rounded-2xl border border-border bg-card p-3.5 md:grid-cols-12">
        {/* 音名 / 简谱 / 频率 */}
        <div className={`flex items-baseline gap-3 md:col-span-4 transition-opacity ${isHeldNote ? 'opacity-70' : ''}`}>
          <div
            className="min-w-[92px] font-mono text-4xl font-bold tracking-tight tabular-nums sm:text-5xl"
            style={{ color: voiced ? regMeta.color : '#64748B' }}
          >
            {noteInfo ? noteInfo.displayLabel : '--'}
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-sm font-medium text-foreground tabular-nums">
                {voiced && latestFrame ? `${latestFrame.frequencyHz.toFixed(1)} Hz` : '0.0 Hz'}
              </span>
              {isHeldNote && isListening && (
                <span className="rounded bg-slate-700/80 px-1.5 py-0.5 text-[9px] text-slate-300">
                  上音
                </span>
              )}
            </div>
            <span className="text-[11px] text-muted">
              {noteInfo && settings.useSolfedge ? `音名 ${noteInfo.noteName}` : `基准 A4=${settings.a4Hz}Hz`}
            </span>
          </div>
        </div>

        {/* 音分偏差指针条 */}
        <div className="flex flex-col gap-1 md:col-span-4">
          <div className="flex items-center justify-between text-[11px] text-muted tabular-nums">
            <span>-50¢ 偏低</span>
            <span
              className={`font-mono font-semibold ${
                !voiced ? 'text-muted' : inTune ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {voiced ? (cents >= 0 ? `+${cents} ¢` : `${cents} ¢`) : '音准表'}
            </span>
            <span>+50¢ 偏高</span>
          </div>
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-overlay">
            {/* 中央音准绿区 */}
            <div className="absolute left-[38%] top-0 h-full w-[24%] bg-emerald-500/20" />
            <div className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 bg-emerald-400/70" />
            {voiced && (
              <div
                className={`absolute top-1/2 h-4 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[left] duration-75 ${
                  inTune ? 'bg-emerald-400 shadow-[0_0_8px_#22C55E]' : 'bg-amber-400 shadow-[0_0_8px_#F59E0B]'
                }`}
                style={{ left: `${50 + cents * 0.9}%` }}
              />
            )}
          </div>
        </div>

        {/* 当前实时声区主徽章 */}
        <div className="flex items-center justify-between gap-2 md:col-span-4 md:justify-end">
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 transition ${regMeta.bgClass}`}
          >
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: regMeta.color }} />
            <div className="flex flex-col leading-tight">
              <span className={`text-sm font-semibold ${regMeta.textClass}`}>
                {voiced && latestFrame ? latestFrame.register.uncertain ? '待确认' :
                  latestFrame.register.personalMix ? '接近个人混声' : settings.professional ? regMeta.label :
                  ({chest:'偏真声', falsetto:'偏假声', strong_mix:'过渡', light_mix:'过渡', breathy:'气声倾向', unvoiced:'不确定'})[regMeta.id]
                  : '等待发声'}
              </span>
              <span className="text-[11px] text-muted">
                {voiced && latestFrame ? (settings.professional || latestFrame.register.uncertain) ? latestFrame.register.subLabelZh : '声区估计' : isListening ? '请发声' : '请点击右上角开始检测'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClearCanvas}
            title="清空曲线"
            aria-label="清空音高曲线"
            className="cursor-pointer rounded-xl border border-border bg-overlay p-2.5 text-muted transition hover:text-foreground"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted">{isListening ? '实时检测中' : latestFrame ? '上次结果 · 已停止检测' : '等待开启麦克风'}</span>
        <div className="flex gap-2">
          <button type="button" className="rounded-xl border border-border px-3 text-muted" onClick={onResetStats}>重置音域</button>
          <button type="button" className="rounded-xl bg-overlay px-3 text-emerald-300"
            aria-pressed={!!settings.professional} onClick={() => onUpdateSettings({professional: !settings.professional})}>
            {settings.professional ? '返回简洁模式' : '专业模式'}
          </button>
        </div>
      </div>
      {settings.professional && (
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="快捷切换声部档案"
            value={profile.id}
            onChange={(e) => onSelectProfile(e.target.value)}
            className="cursor-pointer rounded-lg border border-border bg-card px-2 py-1 text-foreground outline-none"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.calibrated ? `✓ ${p.name}` : p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onUpdateSettings({ useSolfedge: !settings.useSolfedge })}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 transition ${
              settings.useSolfedge
                ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                : 'border-border bg-card text-muted hover:text-foreground'
            }`}
          >
            {settings.useSolfedge ? '显示：简谱唱名' : '显示：音名 C4'}
          </button>
          {settings.useSolfedge && (
            <select
              aria-label="首调调号"
              value={settings.keyRoot}
              onChange={(e) => onUpdateSettings({ keyRoot: Number(e.target.value) })}
              className="cursor-pointer rounded-lg border border-border bg-card px-2 py-1 text-foreground outline-none"
            >
              {KEY_ROOT_NAMES.map((k, idx) => (
                <option key={k} value={idx}>
                  1 = {k}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onUpdateSettings({ showHarmonics: !settings.showHarmonics })}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 transition ${
              settings.showHarmonics
                ? 'border-purple-400/50 bg-purple-500/15 text-purple-300'
                : 'border-border bg-card text-muted hover:text-foreground'
            }`}
          >
            谐波示波器：{settings.showHarmonics ? '开' : '关'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {micDevices.length > 0 && (
            <select
              aria-label="选择麦克风设备"
              value={settings.micDeviceId}
              onChange={(e) => onUpdateSettings({ micDeviceId: e.target.value })}
              className="max-w-[170px] cursor-pointer truncate rounded-lg border border-border bg-card px-2 py-1 text-foreground outline-none"
            >
              <option value="">默认麦克风</option>
              {micDevices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `麦克风 ${i + 1}`}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onUpdateSettings({ rawMicMode: !settings.rawMicMode })}
            title="唱歌检测建议开启原始人声模式，切换时会重新连接麦克风"
            className={`cursor-pointer flex items-center gap-1 rounded-lg border px-2.5 py-1 transition ${
              settings.rawMicMode
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-400/50 bg-amber-500/15 text-amber-300'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{settings.rawMicMode ? '原始人声（高准确）' : '降噪兼容模式'}</span>
          </button>
          <label className="flex items-center gap-2">
            门限偏移
            <select className="rounded-lg border border-border bg-card px-2" value={settings.noiseGateOffsetDb}
              onChange={e => onUpdateSettings({noiseGateOffsetDb:Number(e.target.value)})}>
              {Array.from({ length: 16 }, (_, i) => <option key={i} value={i}>+{i} dB</option>)}
            </select>
          </label>
          <select
            aria-label="A4 基准频率"
            value={settings.a4Hz}
            onChange={(e) => onUpdateSettings({ a4Hz: Number(e.target.value) })}
            className="cursor-pointer rounded-lg border border-border bg-card px-2 py-1 font-mono text-foreground outline-none"
          >
            <option value={440}>A4 = 440 Hz</option>
            <option value={442}>A4 = 442 Hz</option>
            <option value={432}>A4 = 432 Hz</option>
          </select>
        </div>
      </div>

      )}

      {/* 主舞台：左侧钢琴卷帘画布 + 右侧声带状态仪表盘 */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className={settings.professional ? "lg:col-span-8 xl:col-span-9" : "lg:col-span-12"}>
          <PitchRollCanvas
            framesRef={framesRef}
            isLive={isListening}
            profile={profile}
            keyRoot={settings.keyRoot}
            useSolfege={settings.useSolfedge}
            a4Hz={settings.a4Hz}
            showHarmonics={!!settings.professional && settings.showHarmonics}
            followSignal={clearSignal}
            heightClass="h-[clamp(270px,43dvh,390px)] sm:h-[460px] lg:h-[min(58vh,580px)]"
          />
        </div>
        {settings.professional ? <div className="lg:col-span-4 xl:col-span-3">
          <VocalDashboard
            latestFrame={latestFrame}
            isHeldNote={isHeldNote}
            vibrato={vibrato}
            sessionStats={sessionStats}
            profile={profile}
            onUpdateProfile={onUpdateProfile}
            onOpenCalibration={onOpenCalibration}
            keyRoot={settings.keyRoot}
            useSolfege={settings.useSolfedge}
            inferenceMs={inferenceMs}
          />
        </div> : <div className="flex flex-wrap gap-3 justify-between text-sm text-muted lg:col-span-12">
          <span>本次稳定音域　{sessionStats.minMidi ? midiToNoteInfo(sessionStats.minMidi).noteName + ' – ' + midiToNoteInfo(sessionStats.maxMidi).noteName : '等待持续发声'}</span>
          <span>声区为声学估计 · 专业模式可调整麦克风与显示</span>
        </div>}
      </div>
    </div>
  );
};
