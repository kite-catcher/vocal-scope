import { audiblePosition, type PlaybackAnchor } from './trackTime';

// The voice element is the master clock, including AB jumps and media stalls.
// This transport changes playback only. Neither element is connected to the recorder.
export function followTake(voice: HTMLAudioElement, backing: HTMLAudioElement, anchor: PlaybackAnchor,
  delay: number, failed: () => void) {
  const original=backing.currentTime;
  let active=true, generation=0, raf=0, running=false;
  const stop=()=>{
    generation++;
    running=false;
    cancelAnimationFrame(raf);
    backing.pause();
  };
  const fail=()=>{
    if (!active) return;
    stop();
    failed();
  };
  const tick=()=>{
    if (!active || !running) return;
    if (voice.paused || voice.ended || voice.seeking) return stop();
    const target=audiblePosition(voice.currentTime,anchor,backing.duration,delay);
    if (target===null) {
      if (!backing.paused) backing.pause();
    } else if (!backing.seeking) {
      if (backing.paused || Math.abs(backing.currentTime-target)>.04) backing.currentTime=target;
      if (backing.paused) {
        const request=++generation;
        void backing.play().catch(()=>{
          if (active && generation===request) fail();
        });
      }
    }
    raf=requestAnimationFrame(tick);
  };
  const start=()=>{
    if (running || voice.paused || voice.seeking || voice.ended) return;
    running=true;
    tick();
  };
  const stops=['seeking','pause','waiting','ended','error'];
  const resume=()=>{stop(); start();};
  for (const event of stops) voice.addEventListener(event,stop);
  voice.addEventListener('playing',start);
  voice.addEventListener('seeked',resume);
  backing.addEventListener('error',fail);
  start();
  return ()=>{
    active=false;
    stop();
    for (const event of stops) voice.removeEventListener(event,stop);
    voice.removeEventListener('playing',start);
    voice.removeEventListener('seeked',resume);
    backing.removeEventListener('error',fail);
    backing.currentTime=original;
  };
}
