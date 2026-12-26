import { registerLabel } from '../audio/dsp/registerClassifier';
import { frameAt } from '../audio/session';
import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, ZoomIn, ZoomOut, Radio, X } from 'lucide-react';
import type { CalibrationProfile, PitchFrame } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import { isBlackKey, midiToNoteInfo } from '../audio/musicTheory';
import { pianoSynth } from '../audio/pianoSynth';

interface PitchRollCanvasProps {
  framesRef: React.MutableRefObject<PitchFrame[]>;
  /** 仅用于触发轻量重绘或指示录制中 */
  isLive?: boolean;
  profile: CalibrationProfile;
  keyRoot: number;
  useSolfege: boolean;
  a4Hz: number;
  showHarmonics: boolean;
  /** 回放模式下播放头时间（秒） */
  playheadSec?: number | null;
  /** 回放模式拖动或点击跳转 */
  onSeek?: (sec: number) => void;
  /** AB 段循环标记 */
  loopRange?: [number, number] | null;
  /** 外部请求递增以重置跟随模式 */
  followSignal?: number;
  /** 允许的最大时间轴跨度（复盘整曲时可传 > 60 秒） */
  maxTimeSpanSec?: number;
  /** 外部递增时自动调整纵轴贴合当前帧数据实际音域 */
  fitSignal?: number;
  /** 外部递增时缩放到整曲总览 */
  overviewSignal?: number;
  /** 渲染容器最小高度 */
  heightClass?: string;
}

const PIANO_WIDTH = 56;
const DEFAULT_TIME_SPAN = 10; // 秒
const DEFAULT_MIDI_MIN = 40; // E2
const DEFAULT_MIDI_MAX = 82; // Bb5

export const PitchRollCanvas: React.FC<PitchRollCanvasProps> = ({
  framesRef,
  isLive = false,
  profile,
  keyRoot,
  useSolfege,
  a4Hz,
  showHarmonics,
  playheadSec = null,
  onSeek,
  loopRange = null,
  followSignal = 0,
  maxTimeSpanSec = 45,
  fitSignal = 0,
  overviewSignal = 0,
  heightClass = 'h-[420px] lg:h-full',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // 视图状态全部保存在 ref 中，60fps rAF 直接读取，绝不触发 React 重渲染
  const viewRef = useRef({
    followLive: true,
    endTimeSec: DEFAULT_TIME_SPAN,
    timeSpanSec: DEFAULT_TIME_SPAN,
    midiMin: Math.max(36, profile.minMidi - 4),
    midiMax: Math.min(92, profile.maxMidi + 4),
    activePianoMidi: -1,
    activePianoUntil: 0,
  });

  const [followLiveUI, setFollowLiveUI] = useState(true);
  const [selectedFrame, setSelectedFrame] = useState<PitchFrame | null>(null);

  const paint = useRef<() => void>(() => {});
  const cursor = useRef({ playheadSec, loopRange, selectedFrame });
  useEffect(() => {
    cursor.current = { playheadSec, loopRange, selectedFrame };
    paint.current();
  }, [playheadSec, loopRange, selectedFrame, followSignal, overviewSignal, fitSignal]);

  // 手势交互 ref
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    startEndTime: number;
    startMidiMin: number;
    startMidiMax: number;
    moved: boolean;
    pinchStartDist: number;
    pinchStartTimeSpan: number;
  } | null>(null);

  useEffect(() => {
    viewRef.current.followLive = true;
    setFollowLiveUI(true);
    setSelectedFrame(null);
  }, [followSignal]);

  // 自动纵轴贴合本段录音实际音域
  useEffect(() => {
    if (fitSignal <= 0) return;
    const frames = framesRef.current;
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of frames) {
      if (f.voiced && f.midiFloat > 0) {
        if (f.midiFloat < lo) lo = f.midiFloat;
        if (f.midiFloat > hi) hi = f.midiFloat;
      }
    }
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      const minM = Math.max(28, Math.floor(lo - 3.5));
      const maxM = Math.min(96, Math.max(minM + 14, Math.ceil(hi + 3.5)));
      viewRef.current.midiMin = minM;
      viewRef.current.midiMax = maxM;
    }
  }, [fitSignal, framesRef]);

  const applyOverview = () => {
    const frames = framesRef.current;
    if (frames.length === 0) return;
    const lastSec = frames[frames.length - 1].timeSec;
    const span = Math.max(4, Math.min(maxTimeSpanSec, lastSec + 0.8));
    viewRef.current.timeSpanSec = span;
    viewRef.current.endTimeSec = span;
    setFollow(false);
  };

  useEffect(() => {
    if (overviewSignal <= 0) return;
    applyOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overviewSignal]);

  useEffect(() => {
    const low = Math.max(36, Math.min(DEFAULT_MIDI_MIN, profile.minMidi - 3));
    const high = Math.min(94, Math.max(DEFAULT_MIDI_MAX, profile.maxMidi + 3));
    if (viewRef.current.midiMax - viewRef.current.midiMin < 10) {
      viewRef.current.midiMin = low;
      viewRef.current.midiMax = high;
    }
  }, [profile.minMidi, profile.maxMidi]);

  const setFollow = (v: boolean) => {
    viewRef.current.followLive = v;
    setFollowLiveUI(v);
    paint.current();
  };

  const handleZoomTime = (factor: number) => {
    const v = viewRef.current;
    const next = Math.max(2.5, Math.min(maxTimeSpanSec, v.timeSpanSec * factor));
    v.timeSpanSec = next;
    paint.current();
  };

  const handleZoomPitch = (factor: number) => {
    const v = viewRef.current;
    const center = (v.midiMin + v.midiMax) * 0.5;
    const span = Math.max(12, Math.min(54, (v.midiMax - v.midiMin) * factor));
    v.midiMin = Math.max(28, center - span * 0.5);
    v.midiMax = Math.min(96, center + span * 0.5);
    paint.current();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor(rect.width * dpr));
      const height = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      paint.current();
    };

    let rafId = 0;
    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(render);
    };
    const render = () => {
      rafId = 0;
      const { playheadSec, loopRange, selectedFrame } = cursor.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx || w < 10 || h < 10) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const v = viewRef.current;
      const frames = framesRef.current;
      const plotX = PIANO_WIDTH;
      const plotW = Math.max(1, w - PIANO_WIDTH);
      const plotH = h;

      // 自动追随时间轴
      if (frames.length > 0 && v.followLive) {
        const latest = frames[frames.length - 1].timeSec;
        if (isLive) {
          v.endTimeSec = Math.max(v.timeSpanSec, latest + v.timeSpanSec * 0.14);
        } else if (playheadSec !== null) {
          // 复盘模式下保持播放头在可视窗口内
          const start = v.endTimeSec - v.timeSpanSec;
          if (playheadSec > v.endTimeSec - 0.5 || playheadSec < start) {
            v.endTimeSec = Math.max(v.timeSpanSec, playheadSec + v.timeSpanSec * 0.72);
          }
        } else if (v.endTimeSec < latest) {
          v.endTimeSec = Math.max(v.timeSpanSec, latest + 0.5);
        }
      } else if (playheadSec !== null && !v.followLive) {
        // 离线拖动时不强制跳
      }

      const tEnd = v.endTimeSec;
      const tStart = tEnd - v.timeSpanSec;
      const mMin = v.midiMin;
      const mMax = v.midiMax;
      const mSpan = Math.max(6, mMax - mMin);

      const midiToY = (midi: number) => plotH - ((midi - mMin) / mSpan) * plotH;
      const timeToX = (t: number) => plotX + ((t - tStart) / v.timeSpanSec) * plotW;

      // 1. 画布底色
      ctx.fillStyle = '#090B14';
      ctx.fillRect(plotX, 0, plotW, plotH);

      // 2. 换声区半透明提示带
      const passTopY = midiToY(profile.passaggioHighMidi + 0.5);
      const passBotY = midiToY(profile.passaggioLowMidi - 0.5);
      if (passBotY > 0 && passTopY < plotH) {
        const grad = ctx.createLinearGradient(0, passTopY, 0, passBotY);
        grad.addColorStop(0, 'rgba(168, 85, 247, 0.10)');
        grad.addColorStop(0.5, 'rgba(236, 72, 153, 0.14)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0.08)');
        ctx.fillStyle = grad;
        ctx.fillRect(plotX, Math.max(0, passTopY), plotW, Math.min(plotH, passBotY) - Math.max(0, passTopY));

        ctx.save();
        ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = 'rgba(244, 114, 182, 0.65)';
        ctx.textAlign = 'right';
        ctx.fillText(profile.passaggioSource === 'repeated' ? '滑音换声参考区' :
          profile.passaggioSource === 'manual' ? '手动换声参考区' : '原换声参考区', w - 10, Math.max(12, passTopY + 12));
        ctx.restore();
      }

      // 3. 钢琴卷帘半音横条网格
      const startMidi = Math.floor(mMin);
      const endMidi = Math.ceil(mMax);
      const rowH = plotH / mSpan;
      for (let m = startMidi; m <= endMidi; m++) {
        const yTop = midiToY(m + 0.5);
        const yBot = midiToY(m - 0.5);
        const black = isBlackKey(m);
        if (black) {
          ctx.fillStyle = 'rgba(17, 21, 36, 0.55)';
          ctx.fillRect(plotX, yTop, plotW, yBot - yTop);
        }
        const isC = ((m % 12) + 12) % 12 === 0;
        ctx.strokeStyle = isC ? 'rgba(99, 102, 241, 0.28)' : 'rgba(35, 43, 71, 0.52)';
        ctx.lineWidth = isC ? 1.2 : 0.7;
        ctx.beginPath();
        ctx.moveTo(plotX, yBot);
        ctx.lineTo(w, yBot);
        ctx.stroke();
      }

      // 4. 个人音域上下边界虚线
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1;
      for (const [m, color, label] of [
        [profile.maxMidi, 'rgba(56, 189, 248, 0.45)', `上限 ${midiToNoteInfo(profile.maxMidi).noteName}`],
        [profile.minMidi, 'rgba(245, 158, 11, 0.45)', `下限 ${midiToNoteInfo(profile.minMidi).noteName}`],
      ] as const) {
        const y = midiToY(m);
        if (y > 4 && y < plotH - 4) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.moveTo(plotX, y);
          ctx.lineTo(w, y);
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.font = '10px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(label, plotX + 8, y - 4);
        }
      }
      ctx.restore();

      // 5. 时间纵轴网格（自适应刻度）
      const tickSec = v.timeSpanSec <= 5 ? 0.5 : v.timeSpanSec <= 16 ? 1 : v.timeSpanSec <= 30 ? 2 : 5;
      const firstTick = Math.ceil(tStart / tickSec) * tickSec;
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      for (let t = firstTick; t <= tEnd; t += tickSec) {
        if (t < 0) continue;
        const x = timeToX(t);
        ctx.strokeStyle = 'rgba(35, 43, 71, 0.65)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.62)';
        ctx.fillText(`${t.toFixed(tickSec < 1 ? 1 : 0)}s`, x, plotH - 6);
      }

      // 6. AB 循环区高亮
      if (loopRange) {
        const x1 = Math.max(plotX, timeToX(loopRange[0]));
        const x2 = Math.min(w, timeToX(loopRange[1]));
        if (x2 > x1) {
          ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
          ctx.fillRect(x1, 0, x2 - x1, plotH);
          ctx.strokeStyle = 'rgba(34, 197, 94, 0.6)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x1, 0);
          ctx.lineTo(x1, plotH);
          ctx.moveTo(x2, 0);
          ctx.lineTo(x2, plotH);
          ctx.stroke();
        }
      }

      // 8. 绘制实时/回放声区着色音高轨迹线（二分定位可见范围，超流畅）
      if (frames.length > 0) {
        let lo = 0;
        let hi = frames.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (frames[mid].timeSec < tStart - 0.1) lo = mid + 1;
          else hi = mid;
        }
        const startIdx = Math.max(0, lo - 1);

        ctx.save();
        ctx.beginPath();
        ctx.rect(plotX, 0, plotW, plotH);
        ctx.clip();

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        let prev: PitchFrame | null = null;
        for (let i = startIdx; i < frames.length; i++) {
          const f = frames[i];
          if (f.timeSec > tEnd + 0.1) break;
          if (!f.voiced || f.midiFloat <= 0) {
            prev = null;
            continue;
          }
          const x = timeToX(f.timeSec);
          const y = midiToY(f.midiFloat);
          const color = REGISTER_META[f.register.register]?.color ?? '#38BDF8';

          if (prev && prev.voiced && f.timeSec - prev.timeSec < 0.08 && Math.abs(f.midiFloat - prev.midiFloat) < 7) {
            const px = timeToX(prev.timeSec);
            const py = midiToY(prev.midiFloat);
            // 柔光外晕
            ctx.strokeStyle = color + '44';
            ctx.lineWidth = 7;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(x, y);
            ctx.stroke();
            // 核心实线
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(x, y);
            ctx.stroke();
          } else {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
          prev = f;
        }

        // 高亮当前最新有效点或选中的查帧点
        const lastFrame = frames[frames.length - 1];
        if (isLive && lastFrame.voiced && lastFrame.midiFloat > 0) {
          const lx = timeToX(lastFrame.timeSec);
          const ly = midiToY(lastFrame.midiFloat);
          const lc = REGISTER_META[lastFrame.register.register].color;
          ctx.fillStyle = lc + '38';
          ctx.beginPath();
          ctx.arc(lx, ly, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = lc;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (selectedFrame && selectedFrame.voiced) {
          const sx = timeToX(selectedFrame.timeSec);
          const sy = midiToY(selectedFrame.midiFloat);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(sx, sy, 7, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.restore();
      }

      // 9. 回放播放头
      if (playheadSec !== null) {
        const px = timeToX(playheadSec);
        if (px >= plotX && px <= w) {
          ctx.strokeStyle = '#F8FAFC';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, plotH);
          ctx.stroke();
          ctx.fillStyle = '#F8FAFC';
          ctx.beginPath();
          ctx.moveTo(px - 6, 0);
          ctx.lineTo(px + 6, 0);
          ctx.lineTo(px, 9);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 10. 左侧钢琴键盘纵轴
      ctx.fillStyle = '#111524';
      ctx.fillRect(0, 0, PIANO_WIDTH, plotH);

      const nowMs = performance.now();
      const latestMidiRounded =
        isLive && frames.length > 0 && frames[frames.length - 1].voiced
          ? Math.round(frames[frames.length - 1].midiFloat)
          : -1;
      const pressedMidi = v.activePianoUntil > nowMs ? v.activePianoMidi : -1;

      for (let m = startMidi; m <= endMidi; m++) {
        const yTop = midiToY(m + 0.5);
        const yBot = midiToY(m - 0.5);
        const keyH = Math.max(1, yBot - yTop);
        const black = isBlackKey(m);
        const isLit = m === latestMidiRounded || m === pressedMidi;

        if (isLit) {
          ctx.fillStyle =
            m === pressedMidi
              ? '#22C55E'
              : frames.length > 0
              ? REGISTER_META[frames[frames.length - 1].register.register].color
              : '#38BDF8';
        } else {
          ctx.fillStyle = black ? '#1E243B' : '#CBD5E1';
        }

        const keyW = black ? PIANO_WIDTH * 0.66 : PIANO_WIDTH - 1;
        ctx.fillRect(0, yTop + 0.5, keyW, Math.max(1, keyH - 1));
        if (!black) {
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 0.6;
          ctx.strokeRect(0, yTop + 0.5, keyW, Math.max(1, keyH - 1));
        }

        const info = midiToNoteInfo(m, keyRoot, useSolfege);
        const isC = ((m % 12) + 12) % 12 === 0;
        const showLabel =
          !black && (rowH >= 13 || isC || isLit || (useSolfege && m % 2 === 0));
        if (showLabel) {
          ctx.fillStyle = isLit ? '#090B14' : isC ? '#0F172A' : '#334155';
          ctx.font = isC || isLit ? 'bold 10px monospace' : '9px monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(info.displayLabel, PIANO_WIDTH - 4, (yTop + yBot) * 0.5);
        }
      }

      // 钢琴栏右分隔线
      ctx.strokeStyle = '#232B47';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(PIANO_WIDTH, 0);
      ctx.lineTo(PIANO_WIDTH, plotH);
      ctx.stroke();

      // 11. 右下角迷你实时谐波谱（H1–H8）示波器
      const latest = playheadSec === null ? frames.at(-1) : frameAt(frames, playheadSec);
      if (showHarmonics && latest && w > 320 && h > 180) {
        const cardW = 166;
        const cardH = 78;
        const cx = w - cardW - 12;
        const cy = h - cardH - 22;

        ctx.fillStyle = 'rgba(17, 21, 36, 0.86)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cardW, cardH, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#94A3B8';
        ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(
          latest.voiced ? `谐波谱 H1–H8 · H1-H2: ${latest.acoustics.h1h2Db.toFixed(1)} dB` : '谐波谱 H1–H8（等待发声）',
          cx + 8,
          cy + 6
        );

        const bars = latest.acoustics.harmonicsDb.slice(0, 8);
        const h1Ref = latest.voiced ? bars[0] : -40;
        const barAreaW = cardW - 20;
        const stepW = barAreaW / 8;
        const barW = stepW - 5;
        for (let i = 0; i < 8; i++) {
          const val = bars[i] ?? -80;
          // 相对基频 H1 的 dB 衰减映射到 0..1 高度
          const norm = latest.voiced ? Math.max(0.05, Math.min(1, (val - h1Ref + 38) / 42)) : 0.05;
          const bh = norm * 38;
          const bx = cx + 10 + i * stepW;
          const by = cy + cardH - 16 - bh;
          ctx.fillStyle = i === 0 ? '#38BDF8' : i === 1 ? '#F59E0B' : '#A855F7';
          ctx.beginPath();
          ctx.roundRect(bx, by, barW, bh, 2);
          ctx.fill();

          ctx.fillStyle = '#64748B';
          ctx.font = '9px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`H${i + 1}`, bx + barW * 0.5, cy + cardH - 13);
        }
      }

      if (isLive || pressedMidi >= 0) schedule();
    };

    paint.current = schedule;
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    return () => {
      paint.current = () => {};
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [framesRef, isLive, profile, keyRoot, useSolfege, showHarmonics]);

  const pickPianoNote = (localY: number, height: number) => {
    const v = viewRef.current;
    const midi = Math.round(v.midiMin + ((height - localY) / Math.max(1, height)) * (v.midiMax - v.midiMin));
    const safeMidi = Math.max(28, Math.min(96, midi));
    v.activePianoMidi = safeMidi;
    v.activePianoUntil = performance.now() + 450;
    paint.current();
    pianoSynth.playNote(safeMidi, 0.75, 0.75, a4Hz);
  };

  const inspectNearestFrame = (localX: number, localY: number, width: number, height: number) => {
    const frames = framesRef.current;
    if (frames.length === 0) return;
    const v = viewRef.current;
    const plotW = Math.max(1, width - PIANO_WIDTH);
    const clickTime = v.endTimeSec - v.timeSpanSec + ((localX - PIANO_WIDTH) / plotW) * v.timeSpanSec;
    const clickMidi = v.midiMin + ((height - localY) / Math.max(1, height)) * (v.midiMax - v.midiMin);

    if (onSeek && clickTime >= 0) {
      onSeek(clickTime);
    }

    let best: PitchFrame | null = null;
    let bestScore = Infinity;
    for (const f of frames) {
      if (!f.voiced) continue;
      const dt = Math.abs(f.timeSec - clickTime);
      if (dt > 0.25) continue;
      const dm = Math.abs(f.midiFloat - clickMidi);
      const score = dt * 8 + dm;
      if (score < bestScore && dm < 3.5) {
        bestScore = score;
        best = f;
      }
    }
    setSelectedFrame(best);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;

    if (lx <= PIANO_WIDTH) {
      pickPianoNote(ly, rect.height);
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 2) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      dragStateRef.current = {
        startX: lx,
        startY: ly,
        startEndTime: viewRef.current.endTimeSec,
        startMidiMin: viewRef.current.midiMin,
        startMidiMax: viewRef.current.midiMax,
        moved: true,
        pinchStartDist: Math.max(10, dist),
        pinchStartTimeSpan: viewRef.current.timeSpanSec,
      };
    } else {
      dragStateRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startEndTime: viewRef.current.endTimeSec,
        startMidiMin: viewRef.current.midiMin,
        startMidiMax: viewRef.current.midiMax,
        moved: false,
        pinchStartDist: 0,
        pinchStartTimeSpan: viewRef.current.timeSpanSec,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    const canvas = canvasRef.current;
    if (!ds || !canvas || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = canvas.getBoundingClientRect();
    const pts = Array.from(pointersRef.current.values());

    if (pts.length === 2 && ds.pinchStartDist > 0) {
      const dist = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const scale = ds.pinchStartDist / dist;
      viewRef.current.timeSpanSec = Math.max(2.5, Math.min(maxTimeSpanSec, ds.pinchStartTimeSpan * scale));
      setFollow(false);
      return;
    }

    const dx = e.clientX - ds.startX;
    const dy = e.clientY - ds.startY;
    if (Math.hypot(dx, dy) > 5) {
      ds.moved = true;
      setFollow(false);
    }
    if (!ds.moved) return;

    const plotW = Math.max(1, rect.width - PIANO_WIDTH);
    const dt = -(dx / plotW) * viewRef.current.timeSpanSec;
    const nextEnd = Math.max(viewRef.current.timeSpanSec * 0.5, ds.startEndTime + dt);
    viewRef.current.endTimeSec = nextEnd;

    const midiSpan = ds.startMidiMax - ds.startMidiMin;
    const dm = (dy / Math.max(1, rect.height)) * midiSpan;
    const nextMin = Math.max(26, Math.min(82, ds.startMidiMin + dm));
    viewRef.current.midiMin = nextMin;
    viewRef.current.midiMax = nextMin + midiSpan;
    paint.current();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ds = dragStateRef.current;
    if (canvas && pointersRef.current.has(e.pointerId)) {
      const rect = canvas.getBoundingClientRect();
      if (ds && !ds.moved && pointersRef.current.size === 1) {
        inspectNearestFrame(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      }
      pointersRef.current.delete(e.pointerId);
    }
    if (pointersRef.current.size === 0) {
      dragStateRef.current = null;
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      // 横向滚轮平移时间
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      viewRef.current.endTimeSec = Math.max(
        viewRef.current.timeSpanSec * 0.5,
        viewRef.current.endTimeSec + (delta > 0 ? 0.6 : -0.6)
      );
      setFollow(false);
    } else if (e.ctrlKey || e.metaKey) {
      handleZoomPitch(e.deltaY > 0 ? 1.12 : 0.89);
    } else {
      handleZoomTime(e.deltaY > 0 ? 1.15 : 0.87);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-bg">
      <div className="roll-tools flex items-center justify-end gap-1 bg-card p-1">
        <span className="mr-auto hidden pl-3 text-xs text-muted lg:block">琴键试听 · 拖拽回看 · 点击曲线查看数据</span>
        <button
          type="button"
          onClick={() => handleZoomTime(0.8)}
          title="放大时间轴"
          aria-label="放大时间轴"
          className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-overlay hover:text-foreground"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => handleZoomTime(1.25)}
          title="缩小时间轴"
          aria-label="缩小时间轴"
          className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-overlay hover:text-foreground"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => handleZoomPitch(0.85)}
          title="拉近音高范围"
          aria-label="拉近音高范围"
          className="cursor-pointer rounded-lg px-1.5 py-1 text-xs font-mono text-muted transition hover:bg-overlay hover:text-foreground"
        >
          音高+
        </button>
        <button
          type="button"
          onClick={() => handleZoomPitch(1.2)}
          title="拉宽音高范围"
          aria-label="拉宽音高范围"
          className="cursor-pointer rounded-lg px-1.5 py-1 text-xs font-mono text-muted transition hover:bg-overlay hover:text-foreground"
        >
          音高-
        </button>
        {playheadSec !== null && (
          <button
            type="button"
            onClick={applyOverview}
            title="一键总览整曲"
            className="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-sky-300 transition hover:bg-overlay"
          >
            全曲
          </button>
        )}
        <button
          type="button"
          onClick={() => setFollow(true)}
          title="追随实时"
          className={`cursor-pointer flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            followLiveUI
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
              : 'text-muted hover:bg-overlay hover:text-foreground'
          }`}
        >
          {isLive ? <Radio className="h-3.5 w-3.5" /> : <Crosshair className="h-3.5 w-3.5" />}
          <span>{followLiveUI ? '追随中' : '回实时'}</span>
        </button>
      </div>

      <div ref={containerRef} className={`relative w-full ${heightClass} overflow-hidden select-none touch-none`}>
        <canvas
          ref={canvasRef}
          className="block h-full w-full cursor-crosshair"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        />

      {/* 选中帧浮窗 */}
      {selectedFrame && (
        <div className="pointer-events-auto absolute bottom-3 left-[66px] z-10 w-64 rounded-xl border border-border bg-overlay/95 p-3 shadow-xl backdrop-blur-md">
          <div className="mb-1.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: REGISTER_META[selectedFrame.register.register].color }}
              />
              <span className="font-mono text-sm font-semibold text-foreground">
                {midiToNoteInfo(selectedFrame.midiFloat, keyRoot, useSolfege).displayLabel} ·{' '}
                {selectedFrame.frequencyHz.toFixed(1)} Hz
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedFrame(null)}
              aria-label="关闭详情"
              className="cursor-pointer rounded p-0.5 text-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted tabular-nums">
            <span>时间：{selectedFrame.timeSec.toFixed(2)}s</span>
            <span>偏差：{selectedFrame.cents >= 0 ? `+${selectedFrame.cents}` : selectedFrame.cents} ¢</span>
            <span>声区：{registerLabel(selectedFrame)}</span>
            <span>胸/头：{Math.round(selectedFrame.register.chestRatio * 100)}%/{Math.round(selectedFrame.register.headRatio * 100)}%</span>
            <span>闭合倾向（估计）：{selectedFrame.register.closureScore}</span>
            <span>气声：{selectedFrame.register.breathinessScore}</span>
            <span>H1-H2：{selectedFrame.acoustics.h1h2Db.toFixed(1)} dB</span>
            <span>Alpha：{selectedFrame.acoustics.alphaRatioDb.toFixed(1)} dB</span>
            <span>倾斜：{selectedFrame.acoustics.spectralTiltDbPerOct.toFixed(1)}</span>
            <span>CPP/HNR：{selectedFrame.acoustics.cppDb.toFixed(1)}/{selectedFrame.acoustics.hnrDb.toFixed(1)}</span>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
