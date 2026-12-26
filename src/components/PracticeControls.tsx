import { memo, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Info, Headphones, SlidersHorizontal, ListRestart } from 'lucide-react';
import { assessNote, type Assessment } from '../audio/dsp/scoreNote';
import { vocalAudioEngine as input } from '../audio/audioEngine';
import { midiToNoteInfo, VOCAL_EXERCISES } from '../audio/musicTheory';
import { pianoSynth } from '../audio/pianoSynth';
import { answerFrames, makeTargets } from '../audio/practice';
import type { PitchFrame, UserSettings } from '../audio/types';
import { ExerciseChart } from './ExerciseChart';
import { Metronome } from './Metronome';
import './practice.css';

// Keep only a settled round in the parent. The microphone, metronome and RAF
// remain owned by this screen and are stopped when the screen is left.
export interface PracticeSnapshot {
  exercise: (typeof VOCAL_EXERCISES)[number];
  root: number;
  bpm: number;
  sync: boolean;
  single?: number;
  selected: number;
  trace: PitchFrame[];
  results: Assessment[];
}

interface Props {
  snapshot?: PracticeSnapshot;
  onSnapshot: (snapshot: PracticeSnapshot) => void;
  settings: UserSettings;
  onCeiling: (ceiling: number) => void;
  framesRef: RefObject<PitchFrame[]>;
  ensureMic: () => Promise<boolean>;
  isListening: boolean;
  gate: number;
}
type Phase = 'ready' | 'starting' | 'demo' | 'count' | 'sing' | 'review';
const name = (n: number) => midiToNoteInfo(n).noteName;
const statusText = { hit: '命中', miss: '未稳住', missing: '缺数据', silent: '未唱', quiet: '电平低', unclear: '音高不清' };
const range = (from: number, to: number) => Array.from({length: to-from+1}, (_,i) => from + i);
const offset = (c: number) => c === 0 ? '正好' : (c > 0 ? '偏高 ' : '偏低 ') + Math.abs(c) + '¢';

function Practice({snapshot, onSnapshot, settings, onCeiling, framesRef, ensureMic, isListening, gate}: Props) {
  const [exercise, setExercise] = useState(snapshot?.exercise ?? VOCAL_EXERCISES[0]);
  const ceiling = settings.practiceCeiling ?? 64;
  const [root, setRoot] = useState(() => snapshot?.root ?? Math.min(55, ceiling-7));
  const [bpm, setBpm] = useState(snapshot?.bpm ?? exercise.defaultBpm);
  const [sync, setSync] = useState(snapshot?.sync ?? false);
  const [options, setOptions] = useState(false);
  const [phase, setPhase] = useState<Phase>(snapshot?.results.length ? 'review' : 'ready');
  const [message, setMessage] = useState('');
  const [single, setSingle] = useState(snapshot?.single);
  const [selected, setSelected] = useState(snapshot?.selected ?? 0);
  const [elapsed, setElapsed] = useState(0);
  const [trace, setTrace] = useState<PitchFrame[]>(snapshot?.trace ?? []);
  const [results, setResults] = useState<Assessment[]>(snapshot?.results ?? []);
  const round = useRef(0);
  const raf = useRef(0);
  const review = phase === 'review';
  const busy = phase !== 'ready' && !review;
  useEffect(() => {
    if (!busy) onSnapshot({exercise, root, bpm, sync, single, selected, trace, results});
  }, [busy, exercise, root, bpm, sync, single, selected, trace, results, onSnapshot]);
  const span = Math.max(...exercise.steps.map(s => s.semitoneOffset));
  const targets = makeTargets(exercise, root, bpm, 0, single);
  const duration = targets[targets.length - 1].endSec;
  const beat = 60 / bpm;
  const cancel = useCallback(() => {
    round.current++;
    cancelAnimationFrame(raf.current);
    input.endGuide();
    pianoSynth.stopGuide();
  }, []);
  const reset = useCallback((notice = '') => {
    cancel();
    setMessage(notice);
    setPhase('ready');
    setTrace([]);
    setElapsed(0);
    setSelected(0);
    setResults([]);
  }, [cancel]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden && busy) reset('练习因切换到后台中止，本轮未评分。');
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [busy, reset]);
  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (busy && !isListening && !input.isActive() && (phase === 'sing' || phase === 'count')) {
      reset('检测已停止，本轮未评分。');
    }
  }, [busy, isListening, phase, reset]);

  async function start(mode: 'demo' | 'full' | 'solo', only = single) {
    reset();
    const token = round.current;
    setSingle(only);
    setOptions(false);
    setPhase('starting');
    const plan = makeTargets(exercise, root, bpm, 0, only);
    const length = plan[plan.length-1].endSec;
    const withDemo = mode === 'demo' || (mode === 'full' && !sync);
    const count = 3 * beat;
    const schedule = (at: number) => {
      for (const n of plan) pianoSynth.playGuide(n.midi, n.endSec-n.startSec, .72, settings.a4Hz, at+n.startSec);
    };
    try {
      if (withDemo || sync) pianoSynth.clock();
      if (mode !== 'demo' && !(await ensureMic())) {
        if (token === round.current) reset('无法开启检测，也可以先听示范。');
        return;
      }
      if (token !== round.current) return;
      let demo = withDemo;
      const demoStart = demo ? pianoSynth.clock() : 0;
      let answerStart = 0;
      let lastTime = -1;
      let lastProgress = performance.now();
      const beginCount = () => {
        pianoSynth.stopGuide();
        answerStart = input.captureTime() + count;
        if (sync) {
          input.markGuide(count + length);
          schedule(pianoSynth.clock() + count);
        }
        lastTime = -1;
        setPhase('count');
      };
      if (demo) {
        input.markGuide(length);
        setPhase('demo');
        schedule(demoStart);
      } else beginCount();

      let lastPaint = -Infinity;
      const tick = () => {
        if (token !== round.current) return;
        // 页面刷新约 30fps，目标和评分依旧使用采集时钟。
        if (performance.now() - lastPaint < 30) {
          raf.current = requestAnimationFrame(tick);
          return;
        }
        lastPaint = performance.now();
        if (mode !== 'demo' && !input.isActive()) return reset('检测已停止，本轮未评分。');
        const now = demo ? pianoSynth.clock() : input.captureTime();
        if (now !== lastTime) {
          lastProgress = performance.now();
          lastTime = now;
        } else if (performance.now() - lastProgress > 2000) {
          return reset('音频已中断，请检查输入设备后重试。');
        }
        if (demo) {
          setElapsed(now - demoStart);
          if (now >= demoStart + length) {
            if (mode === 'demo') return reset('示范结束。准备好后，点“直接开唱”。');
            demo = false;
            beginCount();
            setElapsed(-count);
          }
        } else {
          const t = now - answerStart;
          setElapsed(t);
          if (t >= 0) {
            setPhase('sing');
            // 只截取独唱区间的原始检测帧，不复用仪表盘保持的上一个音。
            const stream = framesRef.current;
            const captured = answerFrames(stream,answerStart,length);
            setTrace(captured);
            const tail = stream[stream.length-1]?.timeSec ?? -1;
            if (t >= length && (tail >= answerStart + length || t >= length + 1)) {
              const scores = plan.map(n => assessNote(captured, n, gate));
              setResults(scores);
              setSelected(Math.max(0, scores.findIndex(s => s.status !== 'hit')));
              setPhase('review');
              cancel();
              return;
            }
          }
        }
        raf.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      if (token === round.current) reset('音频启动失败，请检查设备。' + String(err));
    }
  }

  const index = review ? selected : Math.max(0, targets.findIndex(n => n.endSec > Math.min(elapsed,duration-.001)));
  const goal = targets[index];
  const latest = trace[trace.length - 1];
  const result = results[index];
  const cents = review ? result?.cents : phase === 'sing' && latest?.voiced && latest.timeSec >= goal.startSec && elapsed-latest.timeSec < .35
    ? Math.round((latest.midiFloat - goal.midi)*100) : null;
  const hits = results.filter(r => r.status === 'hit').length;
  const total = results.filter(r => r.status !== 'missing').length;
  const step = phase === 'demo' || phase === 'ready' ? 0 : review ? 2 : 1;
  const noteNumber = (single ?? index) + 1;
  const hint = message || (phase === 'starting' ? '正在连接麦克风…'
    : phase === 'demo' ? '先听旋律，示范期间不计分。'
    : phase === 'count' ? '准备开唱，跟着橙色竖线走。'
    : phase === 'sing' ? (elapsed >= duration ? '正在等待最后一个音的检测结果…' : '第 ' + noteNumber + ' 个音，尽量靠近虚线框的中线。')
    : review ? '第 ' + noteNumber + ' 音 · ' + statusText[result.status] + '。' +
      (result.status === 'missing' ? '输入数据不足，此音不计分。' : result.status === 'quiet' ? '离麦克风近一些，再试一次。'
        : result.status === 'unclear' ? '试着用一个元音持续发声。' : result.status === 'silent' ? '没有收到歌声，可单独重练这个音。' : (cents ?? 0) < -1000 ? '接近或超过低八度，可先降调练。'
        : result.status === 'miss' ? '选中下方音符，单独重练。' : '可点选下方音符查看偏差。')
    : sync ? '请戴耳机。扬声器回采会让分数虚高。' : '先听一遍，倒数三拍后自己唱。每轮唱完自动停。');
  const move = (delta: number) => { reset(); setRoot(root + delta); setSingle(undefined); };
  const buttonText = busy ? '停止本轮' : review ? '再唱一遍' : sync ? '耳机跟唱' : '示范后跟唱';

  return <div className="practice" data-phase={phase}>
    <div className="practice-heading">
      <div>
        <div className="practice-title-row">
          <h1>开声练习</h1>
          <button type="button" className="options-toggle" disabled={busy} aria-expanded={options} onClick={() => setOptions(!options)}>
            <SlidersHorizontal size={15}/>设置
          </button>
        </div>
        <p>{exercise.name}{single !== undefined && ' · 第 ' + (single+1) + ' 音'} · {name(root)} – {name(root + span)} · {bpm} BPM · {targets.length} 个音</p>
      </div>
      <ol aria-label="练习进度">
        {['听示范',sync ? '耳机跟唱' : '自己唱','看复盘'].map((label,i) =>
          <li key={i} aria-current={step === i ? 'step' : undefined}>{label}</li>)}
      </ol>
    </div>
    <div className="practice-columns">
      <section>
        <div className="practice-panel">
          <div className="note-display" data-idle={cents == null}>
            <div>{review ? '演唱中位音' : '当前音高'}<strong>{cents == null ? '—' : name(goal.midi + cents/100)}</strong></div>
            <div className="tuning" data-on={cents != null && Math.abs(cents) <= 12} data-idle={phase === 'ready'}>
              <b>{phase === 'count' ? '准备 ' + Math.max(1,Math.ceil(-elapsed/beat)) : cents != null ? offset(cents)
                : review ? statusText[result.status] : phase === 'demo' ? '示范中' : phase === 'sing' ? '等待发声' : '准备练习'}</b>
              <div>{cents != null && <i style={{left: Math.max(2,Math.min(98,50+cents*.9))+'%'}} />}</div>
            </div>
            <div>目标音<strong>{name(goal.midi)}</strong></div>
          </div>
          <ExerciseChart targets={targets} trace={trace} cursor={busy ? Math.min(duration,Math.max(0,elapsed)) : undefined}
            focus={review || busy ? index : undefined} />
          <div className="plot-key"><span>目标</span><span>我的音高</span><span>当前</span>
            <em>{review ? (total ? '命中 ' + hits + '/' + total : '数据不足，未评分') : '上限 ' + name(ceiling)}</em>
          </div>
          <div className="practice-hint" data-tone={phase === 'ready' && !message ? 'muted' : 'active'} role="status"><Info size={16}/>{hint}</div>
          {review && <div className="note-results">
            {results.map((r,i) => <button key={i} aria-pressed={selected === i} onClick={() => setSelected(i)}
              data-hit={r.status === 'hit'}>{(single ?? i)+1} · {name(targets[i].midi)}
              <span>{r.cents == null ? statusText[r.status] : (r.cents > 0 ? '+' : '') + r.cents + '¢'}</span>
            </button>)}
          </div>}
        </div>
        <div className="practice-controls-bar">
          {!busy && <div className="transpose-seg">
            <button type="button" disabled={root <= 36} onClick={() => move(-1)}>降半音</button>
            {single !== undefined ? <button type="button" className="transpose-reset" onClick={() => {reset(); setSingle(undefined);}}><ListRestart size={15}/>整组</button>
              : <span className="transpose-key">{name(root)} – {name(root + span)}</span>}
            <button type="button" disabled={root+span >= ceiling} onClick={() => move(1)}>升半音</button>
          </div>}
          <div className="practice-actions">
            <button type="button" disabled={busy} onClick={() => void start('demo')}><Headphones size={16}/>听示范</button>
            {review && single === undefined ?
              <button type="button" onClick={() => void start('full',selected)}>练第 {selected+1} 音</button> :
              <button type="button" disabled={busy || sync} hidden={sync} onClick={() => void start('solo')}>直接开唱</button>}
            <button type="button" className={busy ? 'stop' : 'primary'} onClick={() => busy ? reset('本轮已停止，未评分。') : void start('full')}>{buttonText}</button>
          </div>
        </div>
        {review && <p className="score-rule">每个音取中间 60% 的时段，超过一半的采样点在目标 ±45¢ 内算命中。偏差显示有声帧的中位数。缺数据的音不计分。{sync && '耳机模式可能受到回采影响，建议用分步模式复核。'}</p>}
      </section>

      <aside data-open={options}>
        <div className="practice-panel">
          <h2><SlidersHorizontal size={17}/>练习设置</h2>
          <fieldset disabled={busy}>
            <label>练习类型
              <select value={exercise.id} onChange={e => {
                const next = VOCAL_EXERCISES.find(v => v.id === e.target.value);
                if (!next) return;
                reset(); setSingle(undefined); setExercise(next); setBpm(next.defaultBpm);
                setRoot(Math.min(next.defaultRootMidi, ceiling-Math.max(...next.steps.map(s=>s.semitoneOffset))));
              }}>
                {VOCAL_EXERCISES.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label>起调音
              <select value={root} onChange={e => { reset(); setRoot(Number(e.target.value)); setSingle(undefined); }}>
                {range(36,ceiling-span).map(n => <option key={n} value={n}>{name(n)}</option>)}
              </select>
            </label>
            <label>速度
              <select value={bpm} onChange={e => { reset(); setBpm(Number(e.target.value)); }}>
                {range(50,160).filter(n => n%2===0).map(n => <option key={n} value={n}>{n} BPM</option>)}
              </select>
            </label>
            <label>个人上限
              <select value={ceiling} onChange={e => {
                const next = Number(e.target.value);
                onCeiling(next); reset(); setSingle(undefined); setRoot(Math.min(root,next-span));
              }}>
                {range(50,84).map(n => <option key={n} value={n}>{name(n)}</option>)}
              </select>
            </label>
            <div className="headphone">
              <div className="headphone-copy">
                <span>耳机模式 · 同步伴奏</span>
                <small>{sync ? '仅限耳机使用，避免扬声器回采' : exercise.description}</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sync}
                aria-label="耳机模式 · 同步伴奏"
                disabled={busy}
                className="ios-switch ios-switch-sm"
                onClick={() => { reset(); setSync(s => !s); }}
              >
                <span className="ios-switch-track" aria-hidden="true">
                  <span className="ios-switch-thumb" />
                </span>
              </button>
            </div>
          </fieldset>
          {!busy && <Metronome/>}
          <button type="button" className="options-toggle w-full mt-3" onClick={() => setOptions(false)}>收起设置</button>
        </div>
        <div className="practice-panel instructions">
          <h2>这轮怎么练</h2>
          {['先听一遍，熟悉旋律',sync ? '戴好耳机，同步跟唱' : '钢琴静音，单独跟唱','查看偏差，挑一个音重练'].map((label,i) =>
            <p key={i} data-active={step === i}><span>{i+1}</span>{label}</p>)}
        </div>
      </aside>
    </div>
  </div>;
}

export const PracticeControls = memo(Practice);
