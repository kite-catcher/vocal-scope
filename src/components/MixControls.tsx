import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { BackingSession } from '../audio/backingSession';
import { followTake } from '../audio/mixPlayback';

interface Props {
  id:string;
  session:BackingSession;
  take:RefObject<HTMLAudioElement | null>;
  blocked:boolean;
  mixed:boolean;
  onMix:(enabled:boolean)=>void;
  onError:(message:string)=>void;
}

export function MixControls({id,session,take,blocked,mixed,onMix,onError}:Props) {
  const {confirmed}=useSyncExternalStore(session.subscribe,session.view);
  const {name}=useSyncExternalStore(session.player.subscribe,session.player.view);
  const anchor=session.anchor(id);
  const audio=session.player.audio;
  const [voice,setVoice]=useState(90);
  const [music,setMusic]=useState(55);
  const [offset,setOffset]=useState(0);
  const enabled=mixed && !blocked && confirmed && !!audio && !!anchor;
  useEffect(()=>{
    if (mixed && !enabled) onMix(false);
  },[mixed,enabled,onMix]);
  useEffect(()=>{
    const el=take.current;
    if (!el || !audio || !enabled) return;
    const previous=audio.volume;
    // Reserve 4% headroom even at the maximum setting on both tracks.
    el.volume=.48*voice/100;
    audio.volume=.48*music/100;
    return ()=>{ el.volume=1; audio.volume=previous; };
  },[enabled,audio,take,voice,music]);
  useEffect(()=>{
    if (!enabled || !take.current || !audio || !anchor) return;
    return followTake(take.current,audio,anchor,offset/1000,()=>{
      onMix(false);
      onError('伴奏无法播放，已切回人声独听。');
    });
  },[take,audio,anchor,enabled,offset,onMix,onError]);
  if (!anchor || !audio) return id.startsWith('live-') ?
    <p className="mb-3 text-xs text-muted">人声独听 · 伴奏仅在本次会话有效。再次跟唱请到实时检测重选伴奏。</p> : null;
  return <section className="mix-controls" aria-label="复盘试听模式">
    <div className="grid grid-cols-2 gap-2 py-2">
      <button type="button" aria-pressed={!enabled} onClick={()=>onMix(false)}>人声独听</button>
      <button type="button" aria-pressed={enabled} onClick={()=>onMix(true)} disabled={blocked || !confirmed}>混合试听</button>
    </div>
    {!confirmed && <button type="button" className="mb-2 w-full" onClick={()=>session.confirm(true)}>
      我已重新确认耳机连接
    </button>}
    {enabled && <>
      <p className="flex gap-2"><span className="min-w-0 truncate" title={name}>{name}</span>
        <span className="shrink-0">原速试听 · 只导出人声</span></p>
      <div className="mix-levels">
        <label>人声<input type="range" aria-label="复盘人声音量" value={voice}
          onChange={e=>setVoice(e.target.valueAsNumber)}/>{voice}%</label>
        <label>伴奏<input type="range" aria-label="复盘伴奏音量" value={music}
          onChange={e=>setMusic(e.target.valueAsNumber)}/>{music}%</label>
      </div>
      <div className="flex items-center gap-3 pb-2">
        <label className="min-w-0 flex-1">伴奏延时<input type="range" min="-1000" max="1000" step="10"
          aria-label="伴奏延时" value={offset} onChange={e=>setOffset(e.target.valueAsNumber)}/>{offset} ms</label>
        <button type="button" onClick={()=>setOffset(0)}>归零</button>
      </div>
    </>}
  </section>;
}
