// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackingPlayer } from '../backingPlayer';
import { BackingSession } from '../backingSession';

function setup() {
  const player=new BackingPlayer();
  const audio=new Audio();
  Object.defineProperty(audio,'duration',{value:48});
  audio.currentTime=12;
  audio.play=vi.fn(async()=>{});
  audio.pause=vi.fn();
  vi.spyOn(player,'audio','get').mockReturnValue(audio);
  vi.spyOn(player,'view').mockReturnValue({name:'x',loading:false,error:'',duration:48});
  const inputs={ open:vi.fn(async()=>true), clock:()=>performance.now()/1000, start:vi.fn(),
    time:()=>.2, finish:vi.fn(), close:vi.fn() };
  const session=new BackingSession(player);
  session.confirm(true);
  return {session,inputs,audio};
}
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
describe('backing transport',()=>{
  it('按采样时间隔离连续检查，停止后迟到的帧不参与练唱，新采集重新计时',async()=>{
    const {session,inputs}=setup();
    const frame=(timeSec:number)=>session.sample({timeSec,voiced:true,midiFloat:57});
    await vi.advanceTimersByTimeAsync(1000);
    void session.run('check',inputs);
    await vi.advanceTimersByTimeAsync(1000);
    expect(frame(.99)).toBe(false);
    expect(frame(1)).toBe(true);
    session.stop();
    await vi.advanceTimersByTimeAsync(250);
    void session.run('check',inputs);
    await vi.advanceTimersByTimeAsync(500);
    expect(frame(1.99)).toBe(true);
    expect(frame(2)).toBe(false);
    expect(frame(2.25)).toBe(true);
    session.stop('输入已中断');
    expect(frame(2.74)).toBe(true);
    expect(frame(2.75)).toBe(false);
    session.resetCapture();
    expect(frame(1.5)).toBe(false);
  });

  it('前次迟到的检查帧不能触发下一次的告警',async()=>{
    const {session,inputs}=setup();
    void session.run('check',inputs);
    await vi.advanceTimersByTimeAsync(1200);
    session.stop();
    void session.run('check',inputs);
    await vi.advanceTimersByTimeAsync(200);
    for(let i=1;i<65;i++) session.sample({voiced:true,timeSec:i*.016,midiFloat:57});
    expect(session.view().message).toBe('');
    session.stop();
  });
  it('preview never asks for permission, and monitoring never records',async()=>{
    const {session,inputs,audio}=setup();
    void session.run('preview',inputs);
    await vi.advanceTimersByTimeAsync(100);
    expect(audio.play).toHaveBeenCalled();
    expect(inputs.open).not.toHaveBeenCalled();
    session.stop();
    void session.run('detect',inputs);
    await vi.advanceTimersByTimeAsync(200);
    expect(inputs.open).toHaveBeenCalledOnce();
    expect(inputs.start).not.toHaveBeenCalled();
    session.stop();
  });
  it('countdown cancellation and stale permission completion never save a take',async()=>{
    const {session,inputs}=setup();
    void session.run('record',inputs);
    await vi.advanceTimersByTimeAsync(1200);
    expect(session.view().count).toBe(2);
    session.stop();
    let resolve!:(v:boolean)=>void;
    inputs.open.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    void session.run('record',inputs);
    session.stop();
    resolve(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(inputs.start).not.toHaveBeenCalled();
    expect(inputs.finish).not.toHaveBeenCalled();
  });
  it('requires advancing samples and actual headphone confirmation',async()=>{
    const {session,inputs}=setup();
    session.confirm(false);
    void session.run('record',inputs);
    expect(inputs.open).not.toHaveBeenCalled();
    session.confirm(true);
    void session.run('record',{...inputs,clock:()=>0});
    await vi.advanceTimersByTimeAsync(9000);
    expect(inputs.start).not.toHaveBeenCalled();
    expect(session.view().message).toMatch(/采样/);
  });
  it.each(['ended','error','waiting'])('freezes the real anchor and saves once on %s',async event=>{
    const {session,inputs,audio}=setup();
    void session.run('record',inputs);
    void session.run('record',inputs);
    await vi.advanceTimersByTimeAsync(3300);
    expect(inputs.start).toHaveBeenCalledOnce();
    audio.currentTime=20;
    audio.dispatchEvent(new Event(event));
    session.stop();
    expect(inputs.finish).toHaveBeenCalledExactlyOnceWith({takeSec:.2,backingSec:12,rate:1});
    expect(audio.pause).toHaveBeenCalled();
  });
  it('stops a decoder that never becomes ready without creating a recording',async()=>{
    const {session,inputs,audio}=setup();
    audio.play=()=>new Promise(()=>{});
    void session.run('record',inputs);
    await vi.advanceTimersByTimeAsync(18000);
    expect(session.view().phase).toBe('idle');
    expect(audio.muted).toBe(false);
    expect(inputs.close).toHaveBeenCalledOnce();
    expect(inputs.start).not.toHaveBeenCalled();
  });
  it('releases a delayed open only once after cancellation',async()=>{
    const {session,inputs}=setup();
    let finish!:(ok:boolean)=>void;
    inputs.open.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const result=session.run('record',inputs);
    session.stop();
    finish(true);
    await result;
    expect(inputs.close).toHaveBeenCalledOnce();
  });
  it('finishes once when play rejects after starting the mic recording',async()=>{
    const {session,inputs,audio}=setup();
    audio.play=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('cannot play'));
    void session.run('record',inputs);
    await vi.advanceTimersByTimeAsync(3300);
    expect(inputs.finish).toHaveBeenCalledOnce();
    expect(session.view().message).toMatch(/播放中断/);
  });
  it('does not clear interruption details when requiring confirmation again',async()=>{
    const {session,inputs}=setup();
    void session.run('record',inputs);
    await vi.advanceTimersByTimeAsync(3300);
    session.stop('麦克风已中断');
    session.confirm(false);
    expect(session.view().message).toBe('麦克风已中断');
    session.confirm(true);
    expect(session.view().message).toBe('');
  });
  it('warns only on sustained voiced input in the dedicated check',async()=>{
    const {session,inputs}=setup();
    void session.run('check',inputs);
    await vi.advanceTimersByTimeAsync(100);
    for(let i=0;i<65;i++) session.sample({voiced:false,timeSec:i*.016,midiFloat:0});
    expect(session.view().message).not.toMatch(/串音/);
    for(let i=66;i<140;i++) session.sample({voiced:true,timeSec:i*.016,midiFloat:60});
    expect(session.view().message).toMatch(/串音/);
    session.stop();
    expect(session.view().message).toMatch(/串音/);
    session.clearLinks();
    expect(session.view().message).toBe('');
  });
});
