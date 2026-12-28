import React, { useEffect, useState } from 'react';
import { Trash2, RotateCcw, SlidersHorizontal, AudioLines, ChevronDown } from 'lucide-react';
import type { CalibrationProfile, PitchFrame, UserSettings, VibratoMetrics } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import { registerLabel } from '../audio/dsp/registerClassifier';
import { KEY_ROOT_NAMES, midiToNoteInfo } from '../audio/musicTheory';
import { PitchRollCanvas } from './PitchRollCanvas';
import { CapturePanel, ScreenSwitch, type CaptureProps } from './CapturePanel';
import { VocalDashboard } from './VocalDashboard';

interface MonitorViewProps {
  capture?: CaptureProps;
  backing?: React.ReactNode;
  recordingLocked?: boolean;
  backingActive?: boolean;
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
  capture,
  backing,
  recordingLocked,
  backingActive,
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

  const [proOpen, setProOpen] = useState(false);
  const rate = capture?.input?.rate;
  const lowRate = rate !== undefined && rate > 0 && rate <= 16000;
  useEffect(() => {
    if (lowRate && settings.professional) setProOpen(true);
  }, [lowRate, settings.professional]);

  const voiced = Boolean(latestFrame?.voiced && latestFrame.midiFloat > 0);
  const noteInfo = voiced && latestFrame
    ? midiToNoteInfo(latestFrame.midiFloat, settings.keyRoot, settings.useSolfedge)
    : null;
  const regMeta = latestFrame ? REGISTER_META[latestFrame.register.register] : REGISTER_META.unvoiced;
  const cents = voiced && latestFrame ? Math.max(-50, Math.min(50, latestFrame.cents)) : 0;
  const inTune = voiced && Math.abs(cents) <= 12;

  const register = voiced && latestFrame ? registerLabel(latestFrame, settings.professional) : '等待发声';
  const range = sessionStats.minMidi
    ? [sessionStats.minMidi, sessionStats.maxMidi].map(midi => midiToNoteInfo(midi).noteName).join(' – ')
    : '—';
  const shortProfileName = profile.name.replace(/\s*[（(].*?[）)]\s*$/, '') || profile.name;
  const proSummaryText = `${shortProfileName} · ${settings.rawMicMode ? '原始人声' : '降噪兼容'} · +${settings.noiseGateOffsetDb} dB · ${settings.a4Hz} Hz`;
  return (
    <div className="monitor">
      <div className="monitor-title">
        <div className="monitor-heading">
          <h1>实时检测</h1>
          <span className="mic-state" data-active={isListening}>
            {isListening ? '监听中' : latestFrame ? '已停止' : '麦克风未开启'}
          </span>
        </div>
        <div className="monitor-tools">
          <button type="button" onClick={onResetStats}><RotateCcw size={15}/>重置音域</button>
          <button type="button" aria-pressed={!!settings.professional}
            onClick={() => onUpdateSettings({professional: !settings.professional})}>
            <SlidersHorizontal size={16}/>{settings.professional ? '返回简洁模式' : '专业模式'}
          </button>
        </div>
        {backing}
      </div>
      <section className="meter" aria-label="实时音高和声区">
        <div className="meter-note" data-held={isHeldNote} data-idle={!voiced}>
          <div className="meter-caption">当前音高 {isHeldNote && <span>上一个音</span>}</div>
          <div className="flex items-center gap-3.5">
            <strong>{noteInfo?.displayLabel ?? '—'}</strong>
            <div>
              <b>{voiced && latestFrame ? latestFrame.frequencyHz.toFixed(1) + ' Hz' : '— Hz'}</b>
              <small>{noteInfo && settings.useSolfedge ? '音名 ' + noteInfo.noteName : 'A4 = ' + settings.a4Hz + ' Hz'}</small>
            </div>
          </div>
        </div>
        <div className="meter-tune" data-idle={!voiced}>
          <div className="flex justify-between items-baseline">
            <small>偏低</small>
            <b data-tuned={inTune}>{voiced ? (cents > 0 ? '+' : '') + cents + ' ¢' : '音准'}</b>
            <small>偏高</small>
          </div>
          <div className="tuning-ruler" aria-hidden="true">
            {Array.from({length: 41}, (_, i) => <i key={i} />)}
            <span className={voiced ? (inTune ? 'on-pitch' : 'off-pitch') : 'idle'} style={{left: (50 + cents * .98) + '%'}}/>
          </div>
          <div className="flex justify-between"><small>−50</small><small>0</small><small>+50</small></div>
        </div>
        <div className="meter-register" data-idle={!voiced}>
          <div className="meter-caption">声区倾向</div>
          <strong><i style={{background: voiced ? regMeta.color : '#c7cbd6'}}/>{register}</strong>
          <small>{voiced && latestFrame
            ? settings.professional || latestFrame.register.uncertain ? latestFrame.register.subLabelZh : '声学估计'
            : isListening ? '请持续唱一个音' : '开启检测后试唱'}</small>
        </div>
        <div className="meter-range" data-idle={!sessionStats.minMidi}>
          <div className="meter-caption">稳定音域</div>
          <strong>{range}</strong>
          <small>{sessionStats.minMidi ? '本次练唱' : '等待持续发声'}</small>
        </div>
      </section>

      {settings.professional && (
      <section className="pro-settings" data-open={proOpen} aria-label="专业模式参数设置">
        <button
          type="button"
          className="pro-summary"
          aria-expanded={proOpen}
          aria-controls="pro-settings-panel"
          onClick={() => setProOpen(open => !open)}
        >
          <span className="pro-summary-main">
            <span className="pro-summary-title">参数设置</span>
            <span className="pro-summary-meta">{proSummaryText}</span>
          </span>
          <span className="pro-summary-toggle">
            <span>{proOpen ? '收起' : '展开'}</span>
            <ChevronDown size={16} className="pro-chevron" aria-hidden="true" />
          </span>
        </button>

        <div id="pro-settings-panel" className="pro-body">
          <div className="pro-group">
            <label className="pro-row">
              <span className="pro-label">
                <span>声部档案</span>
              </span>
              <select
                aria-label="快捷切换声部档案" disabled={recordingLocked}
                value={profile.id}
                onChange={(e) => onSelectProfile(e.target.value)}
                className="pro-select"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.calibrated ? `✓ ${p.name}` : p.name}
                  </option>
                ))}
              </select>
            </label>

            {micDevices.length > 0 && (
              <label className="pro-row">
                <span className="pro-label">
                  <span>麦克风</span>
                </span>
                <select
                  aria-label="选择麦克风设备"
                  value={settings.micDeviceId}
                  onChange={(e) => onUpdateSettings({ micDeviceId: e.target.value })}
                  className="pro-select"
                >
                  <option value="">默认麦克风</option>
                  {micDevices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `麦克风 ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="pro-row">
              <div className="pro-label">
                <span>原始人声模式</span>
                <small>{settings.rawMicMode ? '请求关闭降噪与自动增益' : '降噪兼容模式（可能影响声区）'}</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.rawMicMode}
                aria-label="原始人声模式"
                title="唱歌检测建议开启原始人声模式，切换时会重新连接麦克风"
                className="ios-switch"
                onClick={() => onUpdateSettings({ rawMicMode: !settings.rawMicMode })}
              >
                <span className="ios-switch-track" aria-hidden="true">
                  <span className="ios-switch-thumb" />
                </span>
              </button>
            </div>
          </div>

          <div className="pro-group">
            <div className="pro-row">
              <div className="pro-label">
                <span>音高显示</span>
              </div>
              <div className="pro-seg" role="group" aria-label="音高显示格式">
                <button
                  type="button"
                  aria-pressed={!settings.useSolfedge}
                  onClick={() => onUpdateSettings({ useSolfedge: false })}
                >
                  音名 C4
                </button>
                <button
                  type="button"
                  aria-pressed={settings.useSolfedge}
                  onClick={() => onUpdateSettings({ useSolfedge: true })}
                >
                  简谱 1
                </button>
              </div>
            </div>

            {settings.useSolfedge && (
              <label className="pro-row">
                <span className="pro-label">
                  <span>首调调号</span>
                </span>
                <select
                  aria-label="首调调号"
                  value={settings.keyRoot}
                  onChange={(e) => onUpdateSettings({ keyRoot: Number(e.target.value) })}
                  className="pro-select pro-select-mono"
                >
                  {KEY_ROOT_NAMES.map((k, idx) => (
                    <option key={k} value={idx}>
                      1 = {k}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="pro-row pro-split">
              <label className="pro-split-cell">
                <span>门限偏移</span>
                <select
                  aria-label="门限偏移" disabled={recordingLocked}
                  className="pro-select pro-select-compact"
                  value={settings.noiseGateOffsetDb}
                  onChange={e => onUpdateSettings({ noiseGateOffsetDb: Number(e.target.value) })}
                >
                  {Array.from({ length: 16 }, (_, i) => (
                    <option key={i} value={i}>+{i} dB</option>
                  ))}
                </select>
              </label>
              <label className="pro-split-cell">
                <span>基准 A4</span>
                <select
                  aria-label="A4 基准频率" disabled={recordingLocked}
                  value={settings.a4Hz}
                  onChange={(e) => onUpdateSettings({ a4Hz: Number(e.target.value) })}
                  className="pro-select pro-select-compact"
                >
                  <option value={440}>440 Hz</option>
                  <option value={442}>442 Hz</option>
                  <option value={432}>432 Hz</option>
                </select>
              </label>
            </div>

            <div className="pro-row">
              <div className="pro-label">
                <span>谐波示波器</span>
                <small>画布右下角显示 H1–H8</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.showHarmonics}
                aria-label="谐波示波器"
                className="ios-switch"
                onClick={() => onUpdateSettings({ showHarmonics: !settings.showHarmonics })}
              >
                <span className="ios-switch-track" aria-hidden="true">
                  <span className="ios-switch-thumb" />
                </span>
              </button>
            </div>
            {capture && <ScreenSwitch {...capture} />}
          </div>
          {capture && <CapturePanel key={lowRate ? 'low' : 'normal'} input={capture.input} lowRate={lowRate} />}
        </div>
      </section>
      )}

      <div className="chart-heading">
        <h2><AudioLines size={19}/>音高曲线</h2>
        <button aria-label="清空音高曲线" type="button" onClick={onClearCanvas}>
          <Trash2 size={15}/>清空曲线
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className={settings.professional ? "lg:col-span-8 xl:col-span-9" : "lg:col-span-12"}>
          <PitchRollCanvas
            framesRef={framesRef}
            isLive={isListening}
            keysDisabled={backingActive}
            profile={profile}
            keyRoot={settings.keyRoot}
            useSolfege={settings.useSolfedge}
            a4Hz={settings.a4Hz}
            showHarmonics={!!settings.professional && settings.showHarmonics}
            followSignal={clearSignal}
            heightClass="h-[clamp(360px,calc(100dvh-469px),540px)] sm:h-[500px] lg:h-[clamp(388px,calc(100dvh-424px),705px)]"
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
        </div> : null}
      </div>
    </div>
  );
};
