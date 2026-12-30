import { mapTime, type Alignment } from './referenceMelody';
import { audiblePosition, type PlaybackAnchor } from './trackTime';

type Timing = Pick<Alignment,'offsetSec'|'warp'>;
type Track = 'backing'|'reference';
export type MixTransport = ReturnType<typeof followTake>;

// 只用实唱的媒体时钟。跟随轨互不等待，也不接入录音或音高分析。
export function followTake(voice:HTMLAudioElement, backing:HTMLAudioElement, anchor:PlaybackAnchor,
  delay:number, failed:(track:Track)=>void, reference?:Timing & {audio:HTMLAudioElement}) {
  let active=true, running=false, raf=0;
  let timing:Timing=reference ?? {offsetSec:0};

  function follower(audio:HTMLAudioElement,track:Track) {
    const original={time:audio.currentTime,rate:audio.playbackRate};
    let generation=0;
    const pause=()=>{
      ++generation;
      if (!audio.paused) audio.pause();
    };
    const fail=()=>{
      if (!active) return;
      dispose();
      failed(track);
    };
    audio.addEventListener('error',fail);
    return {
      pause,
      sync(target:number|null,rate:number) {
        if (!active) return;
        if (audio.error) return fail();
        if (target===null || target<0 || target>=audio.duration) return pause();
        if (audio.seeking && !audio.paused) return;
        try {
          if (Math.abs(audio.playbackRate-rate)>.001) audio.playbackRate=rate;
          if (audio.paused || Math.abs(audio.currentTime-target)>.04) audio.currentTime=target;
          if (audio.paused) {
            const request=++generation;
            void audio.play().catch(()=>{ if (request===generation) fail(); });
          }
        } catch { fail(); }
      },
      release() {
        audio.removeEventListener('error',fail);
        audio.playbackRate=original.rate;
        if (!audio.error && (audio.readyState || Number.isFinite(audio.duration))) audio.currentTime=original.time;
      },
    };
  }

  const music=follower(backing,'backing');
  const guide=reference && follower(reference.audio,'reference');
  function stop() {
    running=false;
    cancelAnimationFrame(raf);
    music.pause();
    guide?.pause();
  }
  function sync() {
    const t=voice.currentTime, speed=voice.playbackRate;
    music.sync(audiblePosition(t,anchor,backing.duration,delay),speed*anchor.rate);
    if (!guide || !active) return;
    const local=t-timing.offsetSec;
    const source=mapTime(local,timing.warp,true);
    // 按导轨反向映射的局部斜率跟速，短窗口平滑相邻折点。首尾按原速延伸。
    const ratio=timing.warp ? (mapTime(local+.1,timing.warp,true)-source)/.1 : 1;
    guide.sync(source,speed*Math.max(.5,Math.min(2,ratio)));
  }
  function tick() {
    if (!active || !running) return;
    if (voice.paused || voice.ended || voice.seeking) return stop();
    sync();
    if (running) raf=requestAnimationFrame(tick);
  }
  function start() {
    if (active && !running && !voice.paused && !voice.seeking && !voice.ended) {
      running=true;
      tick();
    }
  }
  const resume=()=>{stop();start();};
  const stops=['seeking','pause','waiting','ended','error'];
  for (const event of stops) voice.addEventListener(event,stop);
  voice.addEventListener('playing',start);
  voice.addEventListener('seeked',resume);
  function dispose() {
    if (!active) return;
    active=false;
    stop();
    for (const event of stops) voice.removeEventListener(event,stop);
    voice.removeEventListener('playing',start);
    voice.removeEventListener('seeked',resume);
    music.release();
    guide?.release();
  }
  start();
  return {
    dispose,stop,
    // 在用户点击的同一调用栈请求播放，seeked / playing 随后校正解码启动延迟。
    play() { if (active && !voice.paused) sync(); },
    align(seconds:number,next?:Timing) {
      delay=seconds;
      if (next) timing=next;
    },
  };
}
