import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Music2, Volume2, VolumeX } from 'lucide-react';
import { BackingPlayer } from '../audio/backingPlayer';
import type { BackingSession } from '../audio/backingSession';
import { followTake, type MixTransport } from '../audio/mixPlayback';
import { sameSource, type ReferenceMelody } from '../audio/referenceMelody';

export type MixMode = 'solo'|'backing'|'trio';
type ElementRef = RefObject<HTMLAudioElement | null>;
interface Props {
  id:string;
  session:BackingSession;
  take:ElementRef;
  takeAudioId?:string;
  reference:ReferenceMelody|null;
  referenceAudio:ElementRef;
  transport:RefObject<MixTransport|null>;
  onChooseReference:()=>void;
  blocked:boolean;
  mode:MixMode;
  onMix:(mode:MixMode)=>void;
  onError:(message:string)=>void;
}

const fromStart={takeSec:0,backingSec:0,rate:1};
const tracks=['人声','伴奏','参考旋律'] as const;

export function MixControls({id,session,take,takeAudioId,reference,referenceAudio,transport,
  onChooseReference,blocked,mode,onMix,onError}:Props) {
  const {confirmed}=useSyncExternalStore(session.subscribe,session.view);
  const [local]=useState(()=>new BackingPlayer());
  useEffect(()=>()=>local.remove(),[local]);
  useSyncExternalStore(session.player.subscribe,session.player.view);
  const linked=session.anchor(id);
  const player=linked ? session.player : local;
  const {name,duration,loading,error}=useSyncExternalStore(player.subscribe,player.view);
  const audio=player.audio;
  const anchor=linked ?? fromStart;
  const input=useRef<HTMLInputElement>(null);
  const [levels,setLevels]=useState([90,55,50]);
  const [muted,setMuted]=useState([false,false,false]);
  const [fixedVolume,setFixedVolume]=useState(false);
  const [offset,setOffset]=useState(0);
  const [start,setStart]=useState(0);
  const delay=offset/1000-(linked ? 0 : start);
  const duplicate=sameSource(takeAudioId,reference?.audioId);
  const canLink=!!reference?.audio && !duplicate;
  const available=!blocked && confirmed && !!audio && !loading;
  const enabled=mode!=='solo' && available;
  const trio=enabled && mode==='trio' && canLink;
  useEffect(()=>{
    if (mode!=='solo' && !available) onMix('solo');
    else if (mode==='trio' && !canLink) onMix('backing');
  },[mode,available,canLink,onMix]);

  useLayoutEffect(()=>{
    if (!enabled || !take.current || !audio) return;
    const channels=[take.current,audio];
    if (trio && referenceAudio.current) channels.push(referenceAudio.current);
    const previous=channels.map(el=>({volume:el.volume,muted:el.muted}));
    let fixed=false;
    channels.forEach((el,i)=>{
      // 所有滑杆开满时仍留出 4% 余量。部分移动浏览器只允许系统音量。
      const gain=.96/channels.length*levels[i]/100;
      el.muted=muted[i] || !levels[i];
      el.volume=gain;
      if (Math.abs(el.volume-gain)>.001) fixed=true;
    });
    setFixedVolume(fixed);
    return ()=>channels.forEach((el,i)=>Object.assign(el,previous[i]));
  },[enabled,trio,audio,take,referenceAudio,levels,muted]);

  // 调节偏移和导轨时只改变映射，不重建播放器或打断另一轨。
  const settings=useRef({delay,reference});
  useLayoutEffect(()=>{
    settings.current={delay,reference};
    transport.current?.align(delay,reference ?? undefined);
  },[delay,reference,transport]);
  useLayoutEffect(()=>{
    if (!enabled || !take.current || !audio) return;
    const current=settings.current;
    const ref=trio && referenceAudio.current && current.reference;
    const controller=followTake(take.current,audio,anchor,current.delay,track=>{
      if (track==='reference') {
        onMix('backing');
        onError('参考原声无法播放，已保留人声和伴奏。');
      } else {
        onMix('solo');
        onError('伴奏无法播放，已切回人声独听。');
      }
    },ref && referenceAudio.current ? {audio:referenceAudio.current,offsetSec:ref.offsetSec,warp:ref.warp} : undefined);
    transport.current=controller;
    return ()=>{
      controller.dispose();
      transport.current=null;
    };
  },[take,audio,anchor,enabled,trio,referenceAudio,transport,onMix,onError]);

  return <section className="mix-controls" aria-label="复盘试听模式">
    {!linked && <>
      <input type="file" accept="audio/*,.wav,.mp3,.m4a" className="hidden" ref={input} aria-label="导入复盘伴奏"
        onChange={e=>{
          const file=e.target.files?.[0];
          e.target.value='';
          if (!file) return;
          onMix('solo');
          setOffset(0);
          setStart(0);
          void local.select(file);
        }}/>
      <div className="flex items-center gap-2 py-2">
        <button type="button" disabled={blocked || loading} onClick={()=>input.current?.click()}>
          <Music2 size={15}/>{loading ? '读取中…' : audio ? '更换伴奏' : '添加伴奏'}
        </button>
        <p className="min-w-0 flex-1 truncate" title={name}>{name || '临时试听 · 可联动参考旋律'}</p>
        {audio && <button type="button" disabled={loading} aria-label="移除复盘伴奏" onClick={()=>{
          onMix('solo');
          local.remove();
        }}>移除</button>}
      </div>
      {!audio && id.startsWith('live-') && <p className="pb-2">再次跟唱请到实时检测重选伴奏。</p>}
      {error && <p role="alert" className="pb-2">{error}</p>}
    </>}
    {audio && <>
      <div className="mix-modes grid grid-cols-3 gap-2 py-2">
        <button type="button" aria-pressed={!enabled} onClick={()=>onMix('solo')}>人声独听</button>
        <button type="button" aria-pressed={enabled && !trio} onClick={()=>onMix('backing')} disabled={!available}>混合试听</button>
        <button type="button" aria-pressed={trio} onClick={()=>onMix('trio')} disabled={!available || !canLink}>三轨联动</button>
      </div>
      {!confirmed && <button type="button" disabled={blocked} className="mb-2 w-full" onClick={()=>session.confirm(true)}>
        {linked ? '我已重新确认耳机连接' : '我已佩戴耳机'}
      </button>}
      {!canLink && <div className="flex items-center gap-2 pb-2">
        <p className="flex-1">{duplicate ? '参考与人声来自同一原声，请换一条。' :
          reference ? '这条参考只有曲线，请换有原声的存档。' : '添加参考清唱后可开启三轨。'}</p>
        <button type="button" onClick={onChooseReference}>选择参考旋律</button>
      </div>}
    </>}
    {enabled && <>
      {linked && <p className="truncate" title={name}>伴奏 · {name}</p>}
      {trio && <p className="truncate" title={reference?.title}>参考 · {reference?.title}</p>}
      <div className="mix-levels">
        {tracks.slice(0,trio ? 3 : 2).map((label,i)=>
          <div key={label} className="mix-channel">
            <button type="button" aria-label={label+'静音'} aria-pressed={muted[i]}
              onClick={()=>setMuted(values=>values.map((v,j)=>i===j ? !v : v))}>
              {muted[i] ? <VolumeX size={17}/> : <Volume2 size={17}/>}
            </button>
            <label>{label}<input type="range" aria-label={'复盘'+label+'音量'} disabled={fixedVolume}
              value={levels[i]} onChange={e=>{
                const level=e.target.valueAsNumber;
                setLevels(values=>values.map((v,j)=>i===j ? level : v));
              }}/><span>{fixedVolume ? '系统' : levels[i]+'%'}</span></label>
          </div>)}
      </div>
      {fixedVolume && <p role="status">此设备由系统控制音量，请调低耳机音量。仍可逐轨静音。</p>}
      {!linked && <label>伴奏起点<input type="range" min="0" max={Math.max(0,duration-.01)} step=".01"
        aria-label="伴奏起点" value={start} onChange={e=>setStart(e.target.valueAsNumber)}/>{start.toFixed(2)} s</label>}
      <div className="flex items-center gap-3">
        <label className="min-w-0 flex-1">伴奏延时<input type="range" min="-1000" max="1000" step="10"
          aria-label="伴奏延时" value={offset} onChange={e=>setOffset(e.target.valueAsNumber)}/>{offset} ms</label>
        <button type="button" onClick={()=>setOffset(0)}>归零</button>
      </div>
      <p className="pb-2">只导出人声{trio && ' · 导轨移调不改变参考原声'}</p>
    </>}
  </section>;
}
