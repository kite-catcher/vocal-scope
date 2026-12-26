import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, Repeat } from 'lucide-react';
import { pianoSynth } from '../audio/pianoSynth';

export const Metronome: React.FC = () => {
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
    <div className="mt-3 border-t border-[#eceef2] pt-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Repeat className="h-3.5 w-3.5 text-brand" />
          <span>节拍器</span>
        </div>
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: metroBeats }, (_, i) => i + 1).map((b) => (
            <span
              key={b}
              className={`h-2 w-2 rounded-full transition ${
                metroOn && activeBeat === b
                  ? b === 1
                    ? 'bg-brand scale-125'
                    : 'bg-[#66a9ff]'
                  : 'bg-[#d8dce5]'
              }`}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          aria-label="节拍器 BPM"
          min={40}
          max={200}
          value={metroBpm}
          onChange={(e) => setMetroBpm(Number(e.target.value))}
          className="!min-h-9 !h-9 w-16 !rounded-[10px] !border-[#e2e4ec] !bg-[#f5f6f9] !px-2 text-center font-mono text-xs text-foreground outline-none tabular-nums"
        />
        <select
          aria-label="拍号"
          value={metroBeats}
          onChange={(e) => setMetroBeats(Number(e.target.value))}
          className="!min-h-9 !h-9 flex-1 !rounded-[10px] !border-[#e2e4ec] !bg-[#f5f6f9] !pl-2.5 text-xs text-foreground outline-none"
        >
          <option value={2}>2/4 拍</option>
          <option value={3}>3/4 拍</option>
          <option value={4}>4/4 拍</option>
          <option value={6}>6/8 拍</option>
        </select>
        <button
          type="button"
          onClick={() => setMetroMuted((v) => !v)}
          title={metroMuted ? '取消静音' : '静音节拍声'}
          aria-label="切换节拍器声音"
          className="!min-h-9 !h-9 !w-9 !min-w-9 shrink-0 !rounded-[10px] !border-[#e2e4ec] !bg-[#f5f6f9] !p-0 text-muted hover:text-foreground"
        >
          {metroMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => setMetroOn((v) => !v)}
          className={`!min-h-9 !h-9 shrink-0 !rounded-full !px-3.5 text-xs font-semibold transition ${
            metroOn
              ? '!border-transparent !bg-brand !text-white hover:!bg-[#005abd]'
              : '!border-transparent !bg-[#e7f1ff] !text-[#0058c4] hover:!bg-[#d8e8ff]'
          }`}
        >
          {metroOn ? '停拍' : '开拍'}
        </button>
      </div>
    </div>
  );
};
