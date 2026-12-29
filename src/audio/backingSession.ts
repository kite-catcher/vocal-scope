import { BackingPlayer } from './backingPlayer';
import type { PlaybackAnchor } from './trackTime';
import type { PitchFrame } from './types';

export type BackingMode = 'preview' | 'detect' | 'check' | 'record';
export interface BackingInput {
  open: (signal:AbortSignal) => Promise<boolean>;
  close: () => void;
  clock: () => number;
  start: () => void;
  time: () => number;
  finish: (anchor?: PlaybackAnchor) => void;
}
interface SessionState {
  confirmed:boolean;
  mode:BackingMode | null;
  phase:'idle'|'preparing'|'counting'|'playing';
  count:number;
  message:string;
}
type Run = {
  input: BackingInput;
  audio: HTMLAudioElement;
  events: AbortController;
  opened?: boolean;
  recording: boolean;
  anchor?: PlaybackAnchor;
  position:number;
};

function wait(ms:number,signal:AbortSignal) {
  return new Promise<void>(resolve=>{
    const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
    const timer=setTimeout(done,ms);
    signal.addEventListener('abort',done,{once:true});
  });
}

export class BackingSession {
  private state:SessionState={confirmed:false,mode:null,phase:'idle',count:0,message:''};
  private listeners=new Set<()=>void>();
  private current?: Run;
  private stable?: {midi:number; start:number; last:number};
  private checks: {start:number; end:number}[]=[];
  private links=new Map<string,PlaybackAnchor>();
  constructor(readonly player:BackingPlayer) {}
  view=()=>this.state;
  subscribe=(notify:()=>void)=>{
    this.listeners.add(notify);
    return ()=>{this.listeners.delete(notify);};
  };
  private update(patch:Partial<SessionState>) {
    this.state={...this.state,...patch};
    this.listeners.forEach(notify=>notify());
  }
  confirm(confirmed:boolean) {
    if (!this.current) this.update({confirmed,message:confirmed ? '' : this.state.message});
  }
  link(id:string,anchor:PlaybackAnchor) {this.links.set(id,anchor);}
  anchor(id:string) {return this.links.get(id);}
  clearLinks() {
    this.links.clear();
    if (!this.current && this.state.message) this.update({message:''});
  }

  resetCapture() {
    this.checks=[];
    this.stable=undefined;
  }

  // Worker 按采样时间依次返回。即使此时已结束检查，迟到帧仍归原来的诊断区间。
  sample(frame:Pick<PitchFrame,'timeSec'|'midiFloat'|'voiced'>) {
    const {timeSec:t,midiFloat:m}=frame;
    while (this.checks.length && t>=this.checks[0].end) this.checks.shift();
    const check=this.checks[0];
    if (!check || t<check.start) return false;
    if (check.end!==Infinity || this.state.phase!=='playing' || this.state.message) return true;
    if (!frame.voiced) {this.stable=undefined;return true;}
    if (!this.stable || t-this.stable.last>.1 || Math.abs(m-this.stable.midi)>1) {
      this.stable={midi:m,start:t,last:t};
    }
    this.stable.last=t;
    if (t-this.stable.start>=.65) this.update({message:'检测到持续音高，可能有串音。请降低耳机音量并检查麦克风。'});
    return true;
  }

  async run(mode:BackingMode,input:BackingInput) {
    const audio=this.player.audio;
    if (!audio || this.current || this.player.view().loading || !this.state.confirmed) return;
    const run:Run={input,audio,recording:false,events:new AbortController(),
      position:audio.ended || audio.currentTime>=audio.duration ? 0 : audio.currentTime};
    this.current=run;
    this.stable=undefined;
    this.update({mode,phase:'preparing',message:''});
    const {signal}=run.events;
    const play=async()=>{
      const timer = new AbortController();
      const cancel=()=>timer.abort();
      signal.addEventListener('abort',cancel,{once:true});
      try {
        await Promise.race([this.player.play(),wait(12000,timer.signal).then(()=>{
          if (!timer.signal.aborted) throw new Error('播放器无响应');
        })]);
      } finally {
        cancel();
        signal.removeEventListener('abort',cancel);
      }
    };
    const fail=()=>this.stop('伴奏播放中断，请检查文件或耳机后重试。');
    audio.addEventListener('error',fail,{signal});
    audio.addEventListener('ended',()=>{if (this.state.phase==='playing') this.stop();},{signal});
    for (const event of ['waiting','pause']) audio.addEventListener(event,()=>{
      if (this.state.phase==='playing' && !audio.ended && !audio.seeking &&
          (event==='waiting' || audio.paused)) fail();
    },{signal});
    try {
      if (mode!=='preview') {
        const ok=await input.open(signal);
        run.opened=ok;
        if (signal.aborted) {
          if (ok && !this.current) input.close();
          return;
        }
        if (!ok) return this.stop('无法启用麦克风，请检查权限。');
        const first=input.clock(), deadline=performance.now()+4000;
        if (mode==='check') this.checks.push({start:first,end:Infinity});
        while (input.clock()<=first) {
          if (performance.now()>=deadline) return this.stop('未收到麦克风采样，请检查输入设备。');
          await wait(25,signal);
          if (signal.aborted) return;
        }
      }
      if (mode==='record') {
        // Prime the decoder silently, before starting either the countdown or the WAV.
        audio.muted=true;
        await play();
        if (signal.aborted) return;
        audio.pause();
        audio.muted=false;
        this.player.seek(run.position);
        for (let count=3;count>0;count--) {
          this.update({phase:'counting',count});
          const before=input.clock();
          await wait(1000,signal);
          if (signal.aborted) return;
          if (input.clock()<=before) return this.stop('麦克风采样中断，请重新连接。');
        }
        input.start();
        run.recording=true;
      }
      await play();
      if (signal.aborted) return;
      // play() resolves when playback starts. Capture both clocks here, never on a UI tick.
      if (run.recording) run.anchor={takeSec:input.time(),backingSec:audio.currentTime,rate:1};
      this.update({phase:'playing',count:0});
      if (audio.ended) this.stop();
    } catch {
      if (!signal.aborted) fail();
    }
  }

  stop(message?:string) {
    const run=this.current;
    if (!run) return;
    this.current=undefined;
    run.events.abort();
    run.audio.pause();
    run.audio.muted=false;
    const {mode}=this.state;
    const last=this.checks.at(-1);
    if (mode==='check' && last?.end===Infinity) last.end=run.input.clock();
    if (mode==='record' || mode==='check') this.player.seek(run.position);
    this.update({phase:'idle',mode:null,count:0,message:message ?? this.state.message});
    if (run.recording) run.input.finish(run.anchor);
    if (run.opened) run.input.close();
  }
}
