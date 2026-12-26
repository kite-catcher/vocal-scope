import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, Repeat } from 'lucide-react';
import { pianoSynth } from '../audio/pianoSynth';

export const Metronome: React.FC = () => {
  // 独立节拍器状态
  const [metroOn, setMetroOn] = useState(false);
  const [metroBpm, setMetroBpm] = useState(90);
  const [metroBeats, setMetroBeats] = useState(4);
  const [metroMuted, setMetroMuted] = useState(false);
  const [activeBeat, setActiveBeat] = useState(0);
  const metroRef = useRef<number | null>(null);
  const beatCountRef = useRef(0);

  useEffect(() => {
    if (metroRef.current !== null) {
      window.clearInterval(metroRef.current);
      metroRef.current = null;
    }
    if (!metroOn) {
      setActiveBeat(0);
      return;
    }
    const intervalMs = Math.max(250, Math.round(60000 / Math.max(40, Math.min(200, metroBpm))));
    beatCountRef.current = 0;
    const tick = () => {
      const beat = (beatCountRef.current % metroBeats) + 1;
      beatCountRef.current++;
      setActiveBeat(beat);
      if (!metroMuted) {
        pianoSynth.playMetronomeClick(beat === 1);
      }
    };
    tick();
    metroRef.current = window.setInterval(tick, intervalMs);
    return () => {
      if (metroRef.current !== null) window.clearInterval(metroRef.current);
    };
  }, [metroOn, metroBpm, metroBeats, metroMuted]);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 mt-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-sky-300">
        <Repeat className="h-3.5 w-3.5" />
        <span>节拍器</span>
      </div>
      <div className="flex items-center gap-1">
        {Array.from({ length: metroBeats }, (_, i) => i + 1).map((b) => (
          <span
            key={b}
            className={`h-2.5 w-2.5 rounded-full transition ${
              metroOn && activeBeat === b
                ? b === 1
                  ? 'bg-amber-400 shadow-[0_0_8px_#F59E0B]'
                  : 'bg-sky-400 shadow-[0_0_8px_#38BDF8]'
                : 'bg-overlay border border-border'
            }`}
          />
        ))}
      </div>
      <input
        type="number"
        aria-label="节拍器 BPM"
        min={40}
        max={200}
        value={metroBpm}
        onChange={(e) => setMetroBpm(Number(e.target.value))}
        className="w-20 rounded-lg border border-border bg-overlay px-2 py-1 font-mono text-xs text-foreground outline-none"
      />
      <select
        aria-label="拍号"
        value={metroBeats}
        onChange={(e) => setMetroBeats(Number(e.target.value))}
        className="cursor-pointer rounded-lg border border-border bg-overlay px-1.5 py-1 text-xs text-foreground outline-none"
      >
        <option value={2}>2/4</option>
        <option value={3}>3/4</option>
        <option value={4}>4/4</option>
        <option value={6}>6/8</option>
      </select>
      <button
        type="button"
        onClick={() => setMetroMuted((v) => !v)}
        title={metroMuted ? '取消静音' : '静音节拍声'}
        aria-label="切换节拍器声音"
        className="cursor-pointer rounded-lg border border-border bg-overlay p-1.5 text-muted hover:text-foreground"
      >
        {metroMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={() => setMetroOn((v) => !v)}
        className={`cursor-pointer rounded-xl px-2.5 py-1 text-xs font-medium transition ${
          metroOn
            ? 'bg-sky-500/20 text-sky-300 border border-sky-400/50'
            : 'bg-overlay text-muted border border-border hover:text-foreground'
        }`}
      >
        {metroOn ? '停拍' : '开拍'}
      </button>
    </div>
  );
};
