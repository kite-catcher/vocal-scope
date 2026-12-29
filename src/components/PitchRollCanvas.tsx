import { registerLabel } from '../audio/dsp/registerClassifier';
import { frameAt } from '../audio/session';
import { firstVisible, type ReferenceMelody } from '../audio/referenceMelody';
import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Crosshair, Maximize2, Minimize2, Trash2, ZoomIn, ZoomOut, Radio, X } from 'lucide-react';
import type { CalibrationProfile, PitchFrame } from '../audio/types';
import { REGISTER_META } from '../audio/types';
import { isBlackKey, midiToNoteInfo } from '../audio/musicTheory';
import { BLACK_KEY_WIDTH, PIANO_WIDTH, fitLiveKeyboard, followKeyboard, keyAtPosition, keyBounds, timeGridStep } from './pianoKeys';
import { pianoSynth } from '../audio/pianoSynth';

interface PitchRollCanvasProps {
  /** 实时模式读取引擎缓冲区，复盘模式接收只读曲线。 */
  framesRef?: React.RefObject<readonly PitchFrame[]>;
  onClear?: () => void;
  frames?: readonly PitchFrame[];
  reference?: ReferenceMelody | null;
  takeDuration?: number;
  /** 仅用于触发轻量重绘或指示录制中 */
  isLive?: boolean;
  keysDisabled?: boolean;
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
  /** 外部递增时缩放到整曲总览 */
  overviewSignal?: number;
  /** 渲染容器最小高度 */
  heightClass?: string;
}

const DEFAULT_TIME_SPAN = 10; // 秒

export const PitchRollCanvas: React.FC<PitchRollCanvasProps> = ({
  framesRef: liveFrames,
  onClear,
  frames: recordingFrames,
  reference = null,
  takeDuration = Infinity,
  isLive = false,
  keysDisabled = false,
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
    fitHeight: 0,
    manualPitch: false,
    activePianoMidi: -1,
    activePianoUntil: 0,
  });

  const [followLiveUI, setFollowLiveUI] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [selectedFrame, setSelectedFrame] = useState<PitchFrame | null>(null);

  const paint = useRef<() => void>(() => {});
  const offlineFrames = useRef<readonly PitchFrame[]>([]);
  const framesRef = liveFrames ?? offlineFrames;
  const display = useRef({ profile, keyRoot, useSolfege, showHarmonics, reference, takeDuration });
  useEffect(() => {
    display.current = { profile, keyRoot, useSolfege, showHarmonics, reference, takeDuration };
    offlineFrames.current = recordingFrames ?? [];
    paint.current();
  }, [profile, keyRoot, useSolfege, showHarmonics, recordingFrames, reference, takeDuration]);

  const cursor = useRef({ playheadSec, loopRange, selectedFrame });
  useEffect(() => {
    cursor.current = { playheadSec, loopRange, selectedFrame };
    paint.current();
  }, [playheadSec, loopRange, selectedFrame, followSignal, overviewSignal]);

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
    pinchStartDx: number;
    pinchStartDy: number;
    pinchStartTimeSpan: number;
  } | null>(null);

  useEffect(() => {
    viewRef.current.followLive = true;
    setFollowLiveUI(true);
    setSelectedFrame(null);
  }, [followSignal]);

  // 自动纵轴贴合本段录音实际音域
  useEffect(() => {
    // 切换录音、换参考或移调时贴合双轨，时间调整和声区微调保留缩放。
    if (liveFrames) return;
    const frames = framesRef.current;
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of frames) {
      if (f.voiced && f.midiFloat > 0) {
        if (f.midiFloat < lo) lo = f.midiFloat;
        if (f.midiFloat > hi) hi = f.midiFloat;
      }
    }
    if (reference) {
      for (const p of reference.points) {
        lo = Math.min(lo, p.midi + reference.semitones);
        hi = Math.max(hi, p.midi + reference.semitones);
      }
    }
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      const minM = Math.max(reference ? 0 : 28, Math.floor(lo - 3.5));
      const maxM = Math.min(reference ? 127 : 96, Math.max(minM + 14, Math.ceil(hi + 3.5)));
      viewRef.current.midiMin = minM;
      viewRef.current.midiMax = maxM;
    }
  }, [framesRef, liveFrames, reference?.points, reference?.semitones]);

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
    viewRef.current.fitHeight = 0;
    paint.current();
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
    v.manualPitch = true;
    const center = (v.midiMin + v.midiMax) * 0.5;
    const height = canvasRef.current?.clientHeight ?? 360;
    const maxSpan = Math.min(54, Math.max(36, height / 6.5));
    const span = Math.max(12, Math.min(maxSpan, (v.midiMax - v.midiMin) * factor));
    v.midiMin = Math.max(reference ? 0 : 28, Math.min((reference ? 127 : 96) - span, center - span * 0.5));
    v.midiMax = v.midiMin + span;
    paint.current();
  };

  const toggleExpanded = () => {
    viewRef.current.fitHeight = 0;
    setExpanded(v => !v);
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
      const { profile, keyRoot, useSolfege, showHarmonics, reference, takeDuration } = display.current;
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

      if (playheadSec === null && !v.manualPitch && v.fitHeight !== h) {
        const { min, max } = fitLiveKeyboard(profile.minMidi, profile.maxMidi, h);
        v.midiMin = min;
        v.midiMax = max;
        v.fitHeight = h;
      }
      if (isLive && v.followLive) {
        const last = frames.at(-1);
        const prev = frames.at(-2);
        const before = frames.at(-3);
        if (last?.voiced && prev?.voiced && before?.voiced &&
            Math.abs(last.midiFloat - prev.midiFloat) < 2 && Math.abs(last.midiFloat - before.midiFloat) < 2) {
          const nextMin = followKeyboard(v.midiMin, v.midiMax, last.midiFloat);
          v.midiMax += nextMin - v.midiMin;
          v.midiMin = nextMin;
        }
      }

      const tEnd = v.endTimeSec;
      const tStart = tEnd - v.timeSpanSec;
      const mMin = v.midiMin;
      const mMax = v.midiMax;
      const mSpan = Math.max(6, mMax - mMin);

      const midiToY = (midi: number) => plotH - ((midi - mMin) / mSpan) * plotH;
      const timeToX = (t: number) => plotX + ((t - tStart) / v.timeSpanSec) * plotW;

      // 1. 深色底保持读图对比度，玻璃材质只用于外层控件。
      const bgGrad = ctx.createLinearGradient(plotX, 0, w, plotH);
      bgGrad.addColorStop(0, '#102B48');
      bgGrad.addColorStop(.46, '#0C1931');
      bgGrad.addColorStop(1, '#201E44');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(plotX, 0, plotW, plotH);

      // 2. 换声区半透明提示带
      const passTopY = midiToY(profile.passaggioHighMidi + 0.5);
      const passBotY = midiToY(profile.passaggioLowMidi - 0.5);
      if (passBotY > 0 && passTopY < plotH) {
        const grad = ctx.createLinearGradient(0, passTopY, 0, passBotY);
        grad.addColorStop(0, 'rgba(110, 118, 255, 0.12)');
        grad.addColorStop(0.5, 'rgba(126, 143, 255, 0.18)');
        grad.addColorStop(1, 'rgba(110, 118, 255, 0.12)');
        ctx.fillStyle = grad;
        ctx.fillRect(plotX, Math.max(0, passTopY), plotW, Math.min(plotH, passBotY) - Math.max(0, passTopY));

        ctx.save();
        ctx.font = '500 11px system-ui, sans-serif';
        ctx.fillStyle = '#C7CCFF';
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
          ctx.fillStyle = 'rgba(0, 3, 12, 0.10)';
          ctx.fillRect(plotX, yTop, plotW, yBot - yTop);
        }
        const isC = ((m % 12) + 12) % 12 === 0;
        ctx.strokeStyle = isC ? 'rgba(137, 187, 255, .38)' : 'rgba(147, 169, 204, .16)';
        ctx.lineWidth = isC ? 1.2 : 0.7;
        ctx.beginPath();
        ctx.moveTo(plotX, yBot);
        ctx.lineTo(w, yBot);
        ctx.stroke();
      }

      // 4. 个人音域上下边界虚线
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1;
      for (const [m, color, label] of [
        [profile.maxMidi, '#99CBFF', `上限 ${midiToNoteInfo(profile.maxMidi).noteName}`],
        [profile.minMidi, '#FFCB87', `下限 ${midiToNoteInfo(profile.minMidi).noteName}`],
      ] as const) {
        const y = midiToY(m);
        if (y > 4 && y < plotH - 4) {
          ctx.strokeStyle = color + '80';
          ctx.beginPath();
          ctx.moveTo(plotX, y);
          ctx.lineTo(w, y);
          ctx.stroke();
          ctx.font = '500 11px system-ui, sans-serif';
          const tw = ctx.measureText(label).width;
          const ly = y >= 20 ? y - 18 : y + 4;
          ctx.fillStyle = 'rgba(19, 26, 40, 0.84)';
          ctx.beginPath();
          ctx.roundRect(plotX + 8, ly, tw + 10, 15, 4);
          ctx.fill();
          ctx.fillStyle = color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(label, plotX + 13, ly + 2);
          ctx.textBaseline = 'alphabetic';
        }
      }
      ctx.restore();

      // 5. 时间纵轴网格（自适应刻度）
      const tickSec = timeGridStep(v.timeSpanSec, plotW);
      const firstTick = Math.ceil(tStart / tickSec) * tickSec;
      ctx.font = '500 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (let t = firstTick; t <= tEnd; t += tickSec) {
        if (t < 0) continue;
        const x = timeToX(t);
        ctx.strokeStyle = 'rgba(153, 173, 210, .21)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();
        if (x > plotX + 20 && x < w - 20) {
          ctx.fillStyle = '#C3CFE2';
          ctx.fillText(`${t.toFixed(tickSec < 1 ? 1 : 0)}s`, x, plotH - 9);
        }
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

      // 7. 参考导轨独立于实唱数据，静音及跳音处断开。仅遍历当前视窗。
      if (reference && !isLive) {
        const { points, offsetSec, semitones } = reference;
        const start = firstVisible(points, Math.max(0, tStart - .04) - offsetSec);
        const end = Math.min(tEnd + .04, takeDuration);
        ctx.save();
        ctx.beginPath();
        ctx.rect(plotX, 0, plotW, plotH);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255, 215, 122, 0.88)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([7, 8]);
        ctx.beginPath();
        for (let i = start; i < points.length; i++) {
          const p = points[i];
          const t = p.timeSec + offsetSec;
          if (t > end) break;
          const x = timeToX(t), y = midiToY(p.midi + semitones);
          if (i === start || p.start) ctx.moveTo(x, y);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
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
            // 双轨重合时，逐帧叠加的外晕会遮住下层金色虚线。
            if (!reference) {
              ctx.strokeStyle = color + '28';
              ctx.lineWidth = 6;
              ctx.beginPath();
              ctx.moveTo(px, py);
              ctx.lineTo(x, y);
              ctx.stroke();
            }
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

      // 10. 钢琴纵轴，先画完整白键，再覆盖黑键。两列标签错开以保留可读高度。
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, PIANO_WIDTH, plotH);
      ctx.clip();
      ctx.fillStyle = '#F6F8FC';
      ctx.fillRect(0, 0, PIANO_WIDTH, plotH);
      const now = performance.now();
      const pressedMidi = v.activePianoUntil > now ? v.activePianoMidi : -1;
      const latest = playheadSec === null ? frames.at(-1) : frameAt(frames, playheadSec);
      const currentMidi = (isLive || playheadSec !== null) && latest?.voiced ? Math.round(latest.midiFloat) : -1;
      const keyShade = ctx.createLinearGradient(0, 0, BLACK_KEY_WIDTH, 0);
      keyShade.addColorStop(0, '#192842');
      keyShade.addColorStop(.9, '#354969');
      keyShade.addColorStop(1, '#17223C');
      ctx.textBaseline = 'middle';

      for (const black of [false, true]) {
        // 升号常由系统回退字体绘制，留出字距避免小号数字与升号粘连。
        ctx.letterSpacing = black ? '0.7px' : '0px';
        // 两端的白键始终要延伸到相邻黑键下面。
        for (let m = startMidi - 1; m <= endMidi + 1; m++) {
          if (isBlackKey(m) !== black) continue;
          const bounds = keyBounds(m, rowH);
          const top = midiToY(bounds.upper);
          const bottom = midiToY(bounds.lower);
          if (bottom <= 0 || top >= plotH) continue;
          const keyH = bottom - top;
          const isC = m % 12 === 0;
          const isLit = m === pressedMidi || m === currentMidi;
          if (black) {
            ctx.fillStyle = isLit ? '#0066D6' : keyShade;
            ctx.beginPath();
            ctx.roundRect(-3, top, BLACK_KEY_WIDTH + 3, keyH, 3);
            ctx.fill();
            // 黑键顶部柔和反光倒角，增强物理琴键质感
            if (!isLit && keyH > 8) {
              ctx.fillStyle = 'rgba(255,255,255,0.11)';
              ctx.fillRect(0, top + 1, BLACK_KEY_WIDTH - 2, 1.2);
            }
          } else {
            ctx.fillStyle = isLit ? '#0066D6' : isC ? '#E4F0FF' : '#FAFBFD';
            ctx.fillRect(0, top, PIANO_WIDTH, keyH);
            ctx.fillStyle = '#D5DBE6';
            ctx.fillRect(0, Math.round(bottom) - 1, PIANO_WIDTH, 1);
          }

          const visibleH = Math.min(plotH, bottom) - Math.max(0, top);
          if (visibleH < 8) continue;
          const center = Math.max(0, top) + visibleH / 2;
          const fontSize = Math.min(13, Math.max(8, Math.floor(visibleH - 1)));
          const info = midiToNoteInfo(m, keyRoot, useSolfege);
          const label = info.displayLabel.replace('#', '♯');
          ctx.fillStyle = isLit || black ? '#FFFFFF' : isC ? '#004EAD' : '#283446';
          ctx.font = `${isC || isLit ? 700 : black ? 550 : 500} ${fontSize}px "Segoe UI", system-ui, sans-serif`;
          ctx.textAlign = black ? 'center' : 'right';
          ctx.fillText(label, black ? BLACK_KEY_WIDTH / 2 : PIANO_WIDTH - 7, Math.round(center), black ? 30 : 17);
        }
      }
      ctx.restore();

      // 键盘右侧细腻边线 + 投射至深色视窗的柔和立体阴影
      ctx.fillStyle = '#C4CBD8';
      ctx.fillRect(PIANO_WIDTH - 1, 0, 1, plotH);
      const keyShadow = ctx.createLinearGradient(PIANO_WIDTH, 0, PIANO_WIDTH + 8, 0);
      keyShadow.addColorStop(0, 'rgba(0, 0, 0, 0.34)');
      keyShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = keyShadow;
      ctx.fillRect(PIANO_WIDTH, 0, 8, plotH);

      // 11. 迷你实时谐波谱（H1–H8）：离线小屏避免遮压音高曲线，仅宽屏或实时模式下叠加
      const allowHarmonics = showHarmonics && latest && h > 180 && (isLive ? w > 340 : w >= 480);
      if (allowHarmonics) {
        const cardW = 172;
        const cardH = 78;
        const cx = w - cardW - 12;
        const cy = h - cardH - 22;

        ctx.fillStyle = 'rgba(20, 28, 43, .92)';
        ctx.strokeStyle = 'rgba(180, 201, 240, .28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cardW, cardH, 10);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#DBE4F0';
        ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(
          latest.voiced
            ? `谐波谱 H1–H8 · H1-H2: ${latest.acoustics.h1h2Db.toFixed(1)} dB`
            : isLive
            ? '谐波谱 H1–H8（等待发声）'
            : '谐波谱 H1–H8（当前帧无声）',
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
          ctx.fillStyle = i === 0 ? '#B2DEFF' : '#68AFFF';
          ctx.beginPath();
          ctx.roundRect(bx, by, barW, bh, 2);
          ctx.fill();

          ctx.fillStyle = '#B9C7D9';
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
  }, [framesRef, isLive]);

  useEffect(() => {
    if (keysDisabled) pianoSynth.stopKeys();
    return () => pianoSynth.stopKeys();
  }, [keysDisabled]);

  const pickPianoNote = (localX: number, localY: number, height: number) => {
    if (keysDisabled) return;
    const v = viewRef.current;
    const rowHeight = Math.max(1, height) / (v.midiMax - v.midiMin);
    const midi = keyAtPosition(localX, v.midiMax - localY / rowHeight, rowHeight);
    const safeMidi = Math.max(reference ? 0 : 28, Math.min(reference ? 127 : 96, midi));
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

    if (lx < PIANO_WIDTH) {
      pickPianoNote(lx, ly, rect.height);
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 2) {
      const dx = Math.abs(pts[0].x - pts[1].x);
      const dy = Math.abs(pts[0].y - pts[1].y);
      const dist = Math.hypot(dx, dy);
      dragStateRef.current = {
        startX: lx,
        startY: ly,
        startEndTime: viewRef.current.endTimeSec,
        startMidiMin: viewRef.current.midiMin,
        startMidiMax: viewRef.current.midiMax,
        moved: true,
        pinchStartDist: Math.max(10, dist),
        pinchStartDx: dx,
        pinchStartDy: dy,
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
        pinchStartDx: 0,
        pinchStartDy: 0,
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
      const pdx = Math.abs(pts[0].x - pts[1].x);
      const pdy = Math.abs(pts[0].y - pts[1].y);
      const dist = Math.max(10, Math.hypot(pdx, pdy));
      // 纵向双指捏合/张开缩放音高跨度，其余方向缩放时间轴
      if (ds.pinchStartDy >= 20 && ds.pinchStartDy > ds.pinchStartDx * 1.25 && pdy >= 10) {
        const v = viewRef.current;
        v.manualPitch = true;
        const startSpan = ds.startMidiMax - ds.startMidiMin;
        const center = (ds.startMidiMin + ds.startMidiMax) * 0.5;
        const maxSpan = Math.min(54, Math.max(36, rect.height / 6.5));
        const nextSpan = Math.max(12, Math.min(maxSpan, startSpan * (ds.pinchStartDy / pdy)));
        v.midiMin = Math.max(reference ? 0 : 28, Math.min((reference ? 127 : 96) - nextSpan, center - nextSpan * 0.5));
        v.midiMax = v.midiMin + nextSpan;
        paint.current();
        return;
      }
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
    const nextMin = Math.max(reference ? 0 : 28, Math.min((reference ? 127 : 96) - midiSpan, ds.startMidiMin + dm));
    if (Math.abs(dy) > 5) viewRef.current.manualPitch = true;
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
    <div className="roll-shell" data-expanded={expanded}>
      <div className="roll-tools flex items-center justify-end gap-1">
        {onClear && <div className="chart-heading">
          <h2><AudioLines size={20} aria-hidden/>音高曲线</h2>
          <button aria-label="清空音高曲线" title="清空曲线" type="button" onClick={onClear}>
            <Trash2 size={16} aria-hidden/><span>清空曲线</span>
          </button>
        </div>}
        <span className="roll-help mr-auto hidden pl-1 text-xs text-muted lg:block">
          {keysDisabled ? '琴键试听已暂停' : '点按琴键试听'} · 拖动回看 · 点选曲线查看详情
        </span>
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
          onClick={() => handleZoomPitch(1.25)}
          title="拉宽音高范围"
          aria-label="拉宽音高范围"
          className="cursor-pointer rounded-lg px-1.5 py-1 text-xs font-mono text-muted transition hover:bg-overlay hover:text-foreground"
        >
          音高-
        </button>
        <button
          type="button"
          onClick={toggleExpanded}
          aria-pressed={expanded}
          title={expanded ? '还原画布高度' : '放大画布高度'}
          aria-label={expanded ? '还原画布高度' : '放大画布高度'}
          className="roll-expand cursor-pointer flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-muted transition hover:bg-overlay hover:text-foreground"
        >
          {expanded ? <Minimize2 className="h-3.5 w-3.5" aria-hidden /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden />}
          <span>{expanded ? '还原' : '大画布'}</span>
        </button>
        {playheadSec !== null && (
          <button
            type="button"
            onClick={applyOverview}
            title="一键总览整曲"
            className="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-[#0064d8] transition hover:bg-overlay"
          >
            全曲
          </button>
        )}
        <button
          type="button"
          onClick={() => setFollow(true)}
          aria-pressed={followLiveUI}
          title={playheadSec === null ? '追随实时' : '跟随播放头'}
          className={`cursor-pointer flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
            followLiveUI
              ? 'bg-[#007aff]/10 text-[#005abc]'
              : 'text-muted hover:bg-overlay hover:text-foreground'
          }`}
        >
          {isLive ? <Radio className="h-3.5 w-3.5" /> : <Crosshair className="h-3.5 w-3.5" />}
          <span>{followLiveUI ? '跟随中' : playheadSec === null ? '回实时' : '跟随'}</span>
        </button>
      </div>

      <div ref={containerRef} className={`roll-stage relative w-full ${heightClass} select-none touch-none`}>
        {liveFrames && !isLive && !liveFrames.current?.length && (
          <div className="roll-idle" aria-hidden="true">
            <span>轻点「开始检测」，试唱一个音</span>
          </div>
        )}
        <canvas
          ref={canvasRef}
          aria-label={keysDisabled ? '音高曲线，当前暂停琴键试听，拖拽查看或点击曲线查看帧详情'
            : '音高曲线，点左侧黑白键试听，拖拽查看音高或点击曲线查看帧详情'}
          className="block h-full w-full cursor-crosshair"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        />

      {/* 选中帧浮窗 */}
      {selectedFrame && (
        <div className="pointer-events-auto absolute bottom-3 left-[66px] z-10 w-64 max-w-[calc(100%-74px)] rounded-xl border border-border bg-overlay/95 p-3 shadow-xl backdrop-blur-md">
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
