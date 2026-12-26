import type { Target } from '../audio/practice';
import type { PitchFrame } from '../audio/types';
import { midiToNoteInfo } from '../audio/musicTheory';

interface Props {
  targets: Target[];
  trace: PitchFrame[];
  cursor?: number;
  focus?: number;
}

export function ExerciseChart({ targets, trace, cursor, focus }: Props) {
  const notes = targets.map(t => t.midi);
  let low = Math.min(...notes) - 2;
  let high = Math.max(...notes) + 2;
  // 让低八度也落在可见范围，忽略单帧的极端跳点。
  const voiced = trace.filter(f => f.voiced).map(f => f.midiFloat).sort((a,b) => a-b);
  if (voiced.length > 5) {
    low = Math.min(low, Math.floor(voiced[Math.floor(voiced.length * .04)]) - 1);
    high = Math.max(high, Math.ceil(voiced[Math.floor(voiced.length * .96)]) + 1);
  }
  const duration = targets[targets.length - 1].endSec;
  const x = (sec: number) => sec * 1000 / duration;
  const y = (midi: number) => (high - midi) * 300 / (high - low);
  const band = Math.min(38, 270 / (high - low));
  const path = trace.map((f,i) => {
    if (!f.voiced) return '';
    const prev = trace[i-1];
    const join = prev?.voiced && f.timeSec - prev.timeSec < 0.025;
    return (join ? 'L' : 'M') + x(f.timeSec).toFixed(1) + ' ' + y(f.midiFloat).toFixed(1);
  }).join(' ');
  const rows = Array.from({length: high-low-1}, (_, i) => high-i-1);
  const labels = rows.filter(n => notes.includes(n));
  const ticks = Array.from({length:5}, (_,i) => i * duration / 5);
  return <div className="pitch-grid" role="img" aria-label={'目标音序列 ' + notes.map(n => midiToNoteInfo(n).noteName).join(' ')}>
    <div>
      <svg width="100%" height="100%" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
        {rows.map(n => <line key={n} x2="1000" y1={y(n)} y2={y(n)} stroke="#25354a" />)}
        {ticks.map(t => <line key={t} x1={x(t)} x2={x(t)} y2="300" stroke="#25354a" />)}
        {targets.map((n,i) => <rect key={i} x={x(n.startSec)+2} y={y(n.midi)-band/2}
          width={x(n.endSec - n.startSec)-4} height={band} rx="3"
          stroke={focus === i ? '#ffc17c' : '#99aeff'} strokeDasharray={focus === i ? '' : '4 3'}
          fill={focus === i ? '#ffc17c33' : '#91a9ff25'} />)}
        <path d={path} fill="none" stroke="#75e6c8" strokeWidth="2.75" strokeLinejoin="round" strokeLinecap="round" />
        {cursor !== undefined && <line x1={x(cursor)} x2={x(cursor)} y2="300" stroke="#ffc17c" strokeWidth="2" />}
      </svg>
      {labels.filter((_,i) => i % Math.ceil((high-low)/13) === 0).map(n =>
        <span key={n} style={{top: y(n)/3 + '%'}}>{midiToNoteInfo(n).noteName}</span>)}
      {ticks.map(t => <small key={t} style={{left:x(t)/10+'%'}}>{t.toFixed(1)}s</small>)}
    </div>
  </div>;
}
