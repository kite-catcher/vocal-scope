import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Headphones, Music, Pause, Play, Volume2 } from 'lucide-react';
import type { BackingMode, BackingSession } from '../audio/backingSession';

interface Props {
  session: BackingSession;
  onStart: (mode:BackingMode) => void;
  blocked: boolean;
}
function clock(sec:number) {
  return Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0');
}

export function BackingPanel({session,onStart,blocked}:Props) {
  const player=session.player;
  const {phase,count,mode,message,confirmed}=useSyncExternalStore(session.subscribe,session.view);
  const {name,duration,loading,error}=useSyncExternalStore(player.subscribe,player.view);
  const [expanded,setExpanded]=useState(false);
  const [position,setPosition]=useState(player.audio?.currentTime ?? 0);
  const [volume,setVolume]=useState(Math.round(player.gain*100));
  const file=useRef<HTMLInputElement>(null);
  const audio=player.audio;
  useEffect(()=>{
    const read=()=>setPosition(audio?.currentTime ?? 0);
    read();
    audio?.addEventListener('timeupdate',read);
    return ()=>audio?.removeEventListener('timeupdate',read);
  },[audio]);
  const preview=mode==='preview';
  const busy=mode!==null;
  const locked=busy && !preview;
  const label=phase==='preparing' ? '准备中' : phase==='counting' ? '倒数 '+count
    : mode==='record' ? '正在录制' : mode==='check' ? '请保持安静' : mode==='detect' ? '跟着检测' : preview ? '正在试听' : '';
  const disabled=blocked || loading || !confirmed;
  const select=(picked?: File)=>{
    if (locked || blocked) return;
    if (picked) session.stop();
    void player.select(picked);
  };
  return <section className="backing" aria-label="本地伴奏">
    <button type="button" className="backing-toggle" aria-expanded={expanded} aria-label="伴奏跟唱"
      onClick={()=>setExpanded(!expanded)}>
      <Headphones size={18}/><strong>伴奏跟唱</strong>
      <span>{label || (loading ? '读取中…' : expanded ? '仅本机播放' : name || '选本地文件 · 请佩戴耳机')}</span>
      <ChevronDown size={16} className={expanded ? 'rotate-180' : ''}/>
    </button>
    {expanded && <div className="backing-body">
      <input type="file" hidden ref={file} accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4"
        aria-label="本地伴奏文件" disabled={locked || blocked}
        onChange={e=>{select(e.currentTarget.files?.[0]);e.currentTarget.value='';}}/>
      <div className="backing-file">
        <Music size={17}/><span title={name}>{loading ? '正在读取本地文件…' : name || 'WAV、MP3、M4A'}</span>
        <button type="button" disabled={blocked || locked} onClick={()=>file.current?.click()}>{name ? '换曲' : '选择伴奏'}</button>
        {(name || loading) && <button type="button" disabled={blocked || locked}
          onClick={()=>{session.stop(); player.remove();session.confirm(false);}}>移除</button>}
      </div>
      {!name && <p>请佩戴耳机。伴奏只在本次打开期间可用，不会上传或写入录音。</p>}
      {name && <>
        <div className="backing-levels">
          <label><span>{clock(position)}</span>
            <input type="range" min="0" max={duration} step=".01" value={position} disabled={locked || blocked || loading}
              aria-label="伴奏位置" aria-valuetext={clock(position)} onChange={e=>{
                player.seek(e.target.valueAsNumber);setPosition(e.target.valueAsNumber);
              }}/>
            <span>{clock(duration)}</span></label>
          <label><Volume2 size={17}/>
            <input type="range" min="0" max="100" value={volume} aria-label="伴奏音量"
              onChange={e=>{player.volume(e.target.valueAsNumber/100);setVolume(e.target.valueAsNumber);}}/>
            <span>{volume}%</span></label>
        </div>
        <div className="backing-phones">
          <label><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>session.confirm(e.target.checked)}/>
            我已佩戴耳机</label>
          <button type="button" disabled={disabled || busy} onClick={()=>onStart('check')}>只播不唱检查</button>
        </div>
        {locked ? <div className="backing-running">
          <strong role="status">{label}</strong>
          <button type="button" className="primary" onClick={()=>session.stop()}>
            {phase==='counting' ? '取消倒数' : phase==='preparing' ? '取消准备' : mode==='record' ? '结束并保存' : '结束跟唱'}
          </button>
        </div> : <div className="backing-actions">
          <button type="button" disabled={disabled} onClick={()=>preview ? session.stop() : onStart('preview')}>
            {preview ? <Pause size={15}/> : <Play size={15}/>}{preview ? '暂停' : position>0 && position<duration ? '继续' : '只试听'}
          </button>
          <button type="button" disabled={disabled} onClick={()=>onStart('detect')}>跟着检测</button>
          <button type="button" disabled={disabled} className="primary" onClick={()=>onStart('record')}>跟唱并录制</button>
        </div>}
        <p>{mode==='check' ? '请只听不唱，观察麦克风是否拾取耳机声音。' :
          '倒数三拍后只录麦克风。关闭页面后需重选伴奏。'}</p>
      </>}
    </div>}
    {message && <p className="backing-alert" role="status">{message}</p>}
    {error && <p className="backing-alert" role="status">{error}{name && ' 继续使用原伴奏。'}</p>}
  </section>;
}
