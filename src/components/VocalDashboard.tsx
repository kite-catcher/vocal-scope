import type { SaveProfile } from '../storage/profileStore';
import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Activity, Wind, Waves, Gauge } from 'lucide-react';
import type { CalibrationProfile, PitchFrame, VibratoMetrics } from '../audio/types';
import { registerLabel } from '../audio/dsp/registerClassifier';
import { REGISTER_META } from '../audio/types';
import { formatSpanLabel, midiToNoteInfo } from '../audio/musicTheory';

interface VocalDashboardProps {
  latestFrame: PitchFrame | null;
  isHeldNote?: boolean;
  vibrato: VibratoMetrics;
  sessionStats: {
    minMidi: number;
    maxMidi: number;
    chestMaxMidi: number;
  };
  profile: CalibrationProfile;
  onUpdateProfile: SaveProfile;
  onOpenCalibration: () => void;
  keyRoot: number;
  useSolfege: boolean;
  inferenceMs: number;
}

export const VocalDashboard: React.FC<VocalDashboardProps> = ({
  latestFrame,
  isHeldNote = false,
  vibrato,
  sessionStats,
  profile,
  onUpdateProfile,
  onOpenCalibration,
  keyRoot,
  useSolfege,
  inferenceMs,
}) => {
  const [showAcoustics, setShowAcoustics] = useState(false);

  const voiced = Boolean(latestFrame?.voiced);
  const reg = latestFrame?.register;
  const chestPct = voiced && reg ? Math.round(reg.chestRatio * 100) : 0;
  const headPct = voiced && reg ? Math.round(reg.headRatio * 100) : 0;
  const closure = voiced && reg ? reg.closureScore : 0;
  const breath = voiced && reg ? reg.breathinessScore : 0;
  const db = latestFrame ? Math.max(-70, Math.min(0, latestFrame.loudnessDb)) : -70;
  const dbPct = Math.round(((db + 70) / 70) * 100);

  const chestMaxLabel =
    sessionStats.chestMaxMidi > 0
      ? midiToNoteInfo(sessionStats.chestMaxMidi, keyRoot, useSolfege).noteName
      : '--';

  return (
    <aside className="flex flex-col gap-3">
      {/* 胸声 ↔ 头声连续混声光谱条 */}
      <div className="rounded-2xl border border-border bg-card p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <Activity className="h-3.5 w-3.5 text-brand" />
            <span>声区倾向（估计）</span>
          </div>
          {voiced && reg ? (
            <span className={`font-mono text-xs font-medium tabular-nums ${isHeldNote ? 'text-muted' : 'text-foreground'}`}>
              {isHeldNote ? '上音 · ' : ''}{latestFrame && registerLabel(latestFrame, true)}
            </span>
          ) : (
            <span className="text-xs text-muted">等待发声</span>
          )}
        </div>
        {voiced && reg && <div className="mb-2 flex flex-wrap justify-between gap-1 text-xs text-muted tabular-nums">
          <span>胸声倾向 {chestPct}%</span>
          {reg.uncertain && <span>声区待确认</span>}
          <span>头声倾向 {headPct}%</span>
        </div>}
        <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-overlay">
          <div
            className="absolute inset-0 opacity-35"
            style={{
              background: 'linear-gradient(90deg, #F59E0B 0%, #EC4899 45%, #A855F7 70%, #38BDF8 100%)',
            }}
          />
          {voiced && reg && (
            <div
              className="absolute top-1/2 h-4 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-white shadow-sm transition-[left] duration-100"
              style={{ left: `${Math.max(4, Math.min(96, headPct))}%` }}
            />
          )}
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-muted">
          <span>真声/胸声</span>
          <span>强混</span>
          <span>弱混</span>
          <span>假声/头声</span>
        </div>

        {/* 紧凑真假声倾向微调滑块 */}
        <div className="mt-3 border-t border-border/70 pt-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="text-muted">判定倾向微调</span>
            <span className="font-mono font-medium text-foreground tabular-nums">
              {(() => {
                const b = Math.round((profile.registerBias ?? 0) * 100);
                return b > 0 ? `+${b}% 偏假` : b < 0 ? `${b}% 偏真` : '0% 中立';
              })()}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted">
            <span className="shrink-0">偏真</span>
            <input
              type="range"
              aria-label="仪表盘真假声倾向微调"
              min={-25}
              max={25}
              step={1}
              value={Math.round((profile.registerBias ?? 0) * 100)}
              onChange={(e) =>
                void onUpdateProfile({
                  ...profile,
                  registerBias: Number(e.target.value) / 100,
                }, 'registerBias')
              }
              className="flex-1 cursor-pointer"
            />
            <span className="shrink-0">偏假</span>
          </div>
        </div>
      </div>

      {/* 声带闭合度 / 气声度 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-border bg-card p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span className="flex items-center gap-1.5 truncate">
              <Gauge className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="truncate">闭合倾向</span>
            </span>
            <span className="font-mono font-semibold text-foreground tabular-nums">{closure}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-overlay">
            <div
              className="h-full rounded-full bg-[#28b45a] transition-[width] duration-100"
              style={{ width: `${closure}%` }}
            />
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-card p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span className="flex items-center gap-1.5 truncate">
              <Wind className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="truncate">气声程度</span>
            </span>
            <span className="font-mono font-semibold text-foreground tabular-nums">{breath}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-overlay">
            <div
              className="h-full rounded-full bg-[#0ea5e9] transition-[width] duration-100"
              style={{ width: `${breath}%` }}
            />
          </div>
        </div>
      </div>

      {/* 音量 / 长音稳定度 / 颤音指标 */}
      <div className="rounded-2xl border border-border bg-card p-3.5">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>输入电平（dBFS）</span>
          <span className="font-mono font-medium text-foreground tabular-nums">
            {latestFrame ? `${db.toFixed(1)} dB` : '-- dB'}
          </span>
        </div>
        <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-overlay">
          <div
            className={`h-full rounded-full transition-[width] duration-75 ${
              db > -6 ? 'bg-[#e53935]' : db > -18 ? 'bg-[#f59e0b]' : 'bg-[#28b45a]'
            }`}
            style={{ width: `${dbPct}%` }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl bg-bg p-2.5">
            <div className="text-[11px] text-muted">长音稳定度</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
              {vibrato.pitchStabilityCents > 0 ? `±${vibrato.pitchStabilityCents.toFixed(1)} ¢` : '--'}
            </div>
          </div>
          <div className="rounded-xl bg-bg p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-muted">
              <Waves className="h-3 w-3 text-muted" />
              颤音检测
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
              {vibrato.active ? `${vibrato.rateHz}Hz · ±${vibrato.extentCents}¢` : '直音/未触发'}
            </div>
          </div>
        </div>
      </div>

      {/* 本次练习音域统计 */}
      <div className="rounded-2xl border border-border bg-card p-3.5">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-muted">本次稳定音域</span>
          <button
            type="button"
            onClick={onOpenCalibration}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
              profile.calibrated
                ? 'bg-[#e6f5ec] text-[#15733d] hover:bg-[#d8efdf]'
                : 'bg-[#e7f1ff] text-[#0058c4] hover:bg-[#d8e8ff]'
            }`}
          >
            {profile.calibrated ? '已个人校准' : '去校准更准'}
          </button>
        </div>
        <div className="font-mono text-sm font-semibold text-foreground tabular-nums">
          {formatSpanLabel(sessionStats.minMidi, sessionStats.maxMidi)}
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-border/70 pt-2 text-[11px] text-muted">
          <span>真声/强混最高：{chestMaxLabel}</span>
          <span>
            换声区：{midiToNoteInfo(profile.passaggioLowMidi).noteName}–
            {midiToNoteInfo(profile.passaggioHighMidi).noteName}
          </span>
        </div>
      </div>

      {/* 声区图例 */}
      <div className="rounded-2xl border border-border bg-card p-3">
        <div className="grid grid-cols-3 gap-1.5">
          {(['chest', 'strong_mix', 'light_mix', 'falsetto', 'breathy'] as const).map((key) => {
            const meta = REGISTER_META[key];
            const active = voiced && reg?.register === key;
            return (
              <div
                key={key}
                className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition ${
                  active
                    ? 'border-brand/45 bg-[#eef5ff] font-medium text-foreground'
                    : 'border-transparent bg-bg text-muted'
                }`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
                <span className="truncate">{meta.shortLabel}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 可折叠底层声学特征依据 */}
      <div className="rounded-2xl border border-border bg-card">
        <button
          type="button"
          onClick={() => setShowAcoustics((v) => !v)}
          className="cursor-pointer flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-muted transition hover:text-foreground"
        >
          <span>声学底层依据（专业参数）</span>
          {showAcoustics ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        {showAcoustics && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/70 px-3.5 pb-3.5 pt-2.5 text-[11px] tabular-nums">
            <Metric label="高次谐波比 HER" value={voiced && latestFrame ? `${latestFrame.acoustics.harmonicEnergyRatioDb.toFixed(1)} dB` : '--'} />
            <Metric label="高阶泛音比 UHR" value={voiced && latestFrame ? `${latestFrame.acoustics.upperHarmonicRatioDb.toFixed(1)} dB` : '--'} />
            <Metric label="抗元音 H1-H2" value={voiced && latestFrame ? `${latestFrame.acoustics.h1h2RobustDb.toFixed(1)} dB` : '--'} />
            <Metric label="频谱倾斜" value={voiced && latestFrame ? `${latestFrame.acoustics.spectralTiltDbPerOct.toFixed(1)} dB/oct` : '--'} />
            <Metric label="谐噪比 HNR" value={voiced && latestFrame ? `${latestFrame.acoustics.hnrDb.toFixed(1)} dB` : '--'} />
            <Metric label="倒谱峰 CPP" value={voiced && latestFrame ? `${latestFrame.acoustics.cppDb.toFixed(1)} dB` : '--'} />
            <Metric label="Alpha Ratio" value={voiced && latestFrame ? `${latestFrame.acoustics.alphaRatioDb.toFixed(1)} dB` : '--'} />
            <Metric label="推理耗时" value={inferenceMs > 0 ? `${inferenceMs.toFixed(1)} ms` : '--'} />
          </div>
        )}
      </div>
    </aside>
  );
};

const Metric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex flex-col rounded-lg bg-overlay/50 px-2 py-1.5">
    <span className="text-[10px] text-muted">{label}</span>
    <span className="font-mono text-xs text-foreground">{value}</span>
  </div>
);
