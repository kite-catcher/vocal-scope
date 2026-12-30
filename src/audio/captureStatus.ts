export interface CaptureStatus {
  state: 'live' | 'muted' | 'interrupted' | 'ended';
  contextState?: string;
  rate?: number;
  contextRate: number;
  channels?: number;
  latencyMs?: number;
  echo?: boolean;
  noise?: boolean;
  gain?: boolean;
}

type Track = EventTarget & { readyState: string; muted:boolean; getSettings?:()=>MediaTrackSettings };
type Context = EventTarget & {state:string; sampleRate:number};

export function watchCapture(track:Track, context:Context, notify:(value:CaptureStatus)=>void) {
  // 只读系统报告，不保存设备名称、ID 或音频。
  const report = () => {
    const s = track.getSettings?.() ?? {};
    const latency = 'latency' in s ? s.latency : undefined;
    notify({
      // 来电可能先静音再暂停音频会话。会话中断必须触发停录保存，不能被静音遮住。
      state: track.readyState==='ended' || context.state==='closed' ? 'ended'
        : context.state!=='running' ? 'interrupted' : track.muted ? 'muted' : 'live',
      contextState: context.state,
      rate:s.sampleRate, contextRate:context.sampleRate, channels:s.channelCount,
      echo:s.echoCancellation, noise:s.noiseSuppression, gain:s.autoGainControl,
      latencyMs:typeof latency==='number' && Number.isFinite(latency) && latency>=0 ? Math.round(latency*1000) : undefined,
    });
  };
  const events = ['mute','unmute','ended','configurationchange'];
  for (const event of events) track.addEventListener(event,report);
  context.addEventListener('statechange',report);
  report();
  return () => {
    for (const event of events) track.removeEventListener(event,report);
    context.removeEventListener('statechange',report);
  };
}

export type ScreenState = 'pending'|'active'|'released'|'hidden'|'denied'|'unsupported';
type Lock = EventTarget & {released:boolean;release:()=>Promise<void>};

export function keepAwake(page:EventTarget & {visibilityState:string}, acquire:(()=>Promise<Lock>)|undefined,
    setState:(next:ScreenState)=>void) {
  if (!acquire) {
    setState('unsupported');
    return () => {};
  }
  let generation = 0;
  let current:Lock|undefined;
  const release = (token:Lock) => {
    if (!token.released) void token.release().catch(err=>console.warn('无法释放亮屏请求',err));
  };
  const reset = () => {
    generation++;
    const prev = current;
    current = undefined;
    if (prev) release(prev);
  };
  const refresh = async () => {
    reset();
    const requested = generation;
    if (page.visibilityState!=='visible') { setState('hidden'); return; }
    setState('pending');
    try {
      const token = await acquire();
      if (requested !== generation) { release(token); return; }
      if (token.released) { setState('released'); return; }
      current = token;
      token.addEventListener('release',()=>{
        if (current === token) { current = undefined; setState('released'); }
      },{once:true});
      setState('active');
    } catch {
      if (generation === requested) setState('denied');
    }
  };
  page.addEventListener('visibilitychange',refresh);
  void refresh();
  return () => {
    page.removeEventListener('visibilitychange',refresh);
    reset();
  };
}
