import {it,expect,vi} from 'vitest';
import { describeMicError, VocalAudioEngine } from '../audioEngine';
import {watchCapture, keepAwake} from '../captureStatus';

it('只展示已报告的输入信息，静音可恢复，区分 suspended/interrupted，停止后旧事件不再影响新会话',()=>{
  const track = Object.assign(new EventTarget(), {readyState:'live', muted:false,
    getSettings:()=>({sampleRate:16000, deviceId:'private',noiseSuppression:false, latency:.01})});
  const ctx = Object.assign(new EventTarget(),{state:'running',sampleRate:48000});
  const collect = vi.fn();
  const stop = watchCapture(track,ctx,collect);
  expect(collect.mock.lastCall?.[0]).toMatchObject({state:'live',contextState:'running',rate:16000,contextRate:48000,noise:false,latencyMs:10});
  expect(collect.mock.lastCall?.[0].gain).toBeUndefined();
  expect(JSON.stringify(collect.mock.lastCall)).not.toContain('private');
  track.muted=true; track.dispatchEvent(new Event('mute'));
  expect(collect.mock.lastCall?.[0].state).toBe('muted');
  track.muted=false; track.dispatchEvent(new Event('unmute'));
  expect(collect.mock.lastCall?.[0].state).toBe('live');
  ctx.state='suspended'; ctx.dispatchEvent(new Event('statechange'));
  expect(collect.mock.lastCall?.[0]).toMatchObject({state:'interrupted',contextState:'suspended'});
  ctx.state='interrupted'; ctx.dispatchEvent(new Event('statechange'));
  expect(collect.mock.lastCall?.[0]).toMatchObject({state:'interrupted',contextState:'interrupted'});
  track.readyState='ended'; track.dispatchEvent(new Event('ended'));
  expect(collect.mock.lastCall?.[0].state).toBe('ended');
  stop();
  track.dispatchEvent(new Event('mute'));
  expect(collect).toHaveBeenCalledTimes(6);
});

it.each(['suspended', 'interrupted'])('音轨静音期间系统进入 %s，先恢复会话再解除静音也不能漏报中断', state=>{
  const track = Object.assign(new EventTarget(), {readyState:'live', muted:false});
  const ctx = Object.assign(new EventTarget(), {state:'running', sampleRate:48000});
  const states: string[] = [];
  const stop = watchCapture(track, ctx, status=>states.push(status.state));
  track.muted=true; track.dispatchEvent(new Event('mute'));
  ctx.state=state; ctx.dispatchEvent(new Event('statechange'));
  ctx.state='running'; ctx.dispatchEvent(new Event('statechange'));
  track.muted=false; track.dispatchEvent(new Event('unmute'));
  stop();
  expect(states).toEqual(['live','muted','interrupted','muted','live']);
});

it('区分不安全页面、接口不可用、拒权、设备占用及拒绝后重新授权', async()=>{
  const engine = new VocalAudioEngine();
  try {
    // 不安全页面（非 HTTPS/localhost）
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { isSecureContext: false, location: { href: 'http://192.168.1.5/', protocol: 'http:', hostname: '192.168.1.5' } });
    await expect(engine.startMic()).rejects.toThrow(/安全连接.*HTTPS/);

    // 安全上下文但浏览器不支持 getUserMedia
    vi.stubGlobal('window', { isSecureContext: true, location: { href: 'https://example.com/', protocol: 'https:', hostname: 'example.com' } });
    await expect(engine.startMic()).rejects.toThrow(/不支持麦克风接口.*Safari/);

    // 权限拒绝与设备占用（包括指定设备回落也走同一错误文案）
    const deny = new DOMException('denied', 'NotAllowedError');
    const busy = new DOMException('busy', 'NotReadableError');
    const getUserMedia = vi.fn()
      .mockRejectedValueOnce(deny)
      .mockRejectedValueOnce(busy)
      .mockRejectedValueOnce(busy);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    await expect(engine.startMic()).rejects.toThrow(/麦克风权限被拒绝/);
    await expect(engine.startMic(true, 'dev-1')).rejects.toThrow(/占用/);
    expect(describeMicError(new DOMException('missing', 'NotFoundError'))).toMatch(/未检测到可用麦克风/);

    // 重新授权后成功开启，并在 interrupted 状态下尝试 resume
    const stop = vi.fn(), close = vi.fn(async () => {}), resume = vi.fn(async function(this: { state: string }) { this.state = 'running'; });
    const track = Object.assign(new EventTarget(), { readyState: 'live', muted: false, stop });
    getUserMedia.mockResolvedValueOnce({ getTracks: () => [track], getAudioTracks: () => [track] });
    class Context extends EventTarget {
      state = 'interrupted';
      sampleRate = 48000;
      resume = resume;
      audioWorklet = { addModule: vi.fn(async () => {}) };
      createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
      close = close;
    }
    vi.stubGlobal('window', { isSecureContext: true, AudioContext: Context, location: { href: 'https://example.com/' } });
    vi.stubGlobal('AudioWorkletNode', class { port = {}; disconnect = vi.fn(); });
    await engine.startMic();
    expect(resume).toHaveBeenCalledOnce();
    expect(engine.isActive()).toBe(true);
    engine.stopMic();
    expect(stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['resume','worklet','permission'])('取消跟唱准备及时释放 %s 阶段的新输入',async stage=>{
  const engine=new VocalAudioEngine();
  const stop=vi.fn(), close=vi.fn(async()=>{});
  const cancel=new AbortController();
  const stream={getTracks:()=>[{stop}]};
  let entered!:()=>void;
  const waiting=new Promise<void>(resolve=>{entered=resolve;});
  const stall=()=>{entered(); return new Promise<void>(()=>{});};
  let permission!:(s:typeof stream)=>void;
  class Context {
    state=stage==='resume'?'suspended':'running';
    sampleRate=48000;
    resume=stall;
    audioWorklet={addModule:stall};
    createMediaStreamSource(){return {disconnect:vi.fn()};}
    close=close;
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>{
    if (stage==='permission') return new Promise(resolve=>{entered();permission=resolve;});
    return stream;
  }}});
  vi.stubGlobal('window',{AudioContext:Context,location:{href:'http://localhost/'}});
  try {
    const starting=engine.startMic(true,'',cancel.signal);
    await waiting;
    cancel.abort();
    await expect(starting).rejects.toMatchObject({name:'AbortError'});
    if (stage==='permission') {permission(stream);await vi.waitFor(()=>expect(stop).toHaveBeenCalledOnce());}
    else expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(engine.isActive()).toBe(false);
  } finally {vi.unstubAllGlobals();}
},1000);

const token = () => Object.assign(new EventTarget(),{released:false, release:vi.fn(async()=>{})});

it('前台申请、后台释放，回到前台重新申请，系统撤销后如实提示', async()=>{
  const page = Object.assign(new EventTarget(),{visibilityState:'visible'});
  const first=token(),second=token();
  const request=vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const status = vi.fn();
  const stop=keepAwake(page,request,status);
  await Promise.resolve();
  expect(status).toHaveBeenLastCalledWith('active');
  page.visibilityState='hidden'; page.dispatchEvent(new Event('visibilitychange'));
  expect(first.release).toHaveBeenCalledTimes(1);
  page.visibilityState='visible'; page.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(2);
  first.dispatchEvent(new Event('release'));
  expect(status).toHaveBeenLastCalledWith('active');
  second.dispatchEvent(new Event('release'));
  expect(status).toHaveBeenLastCalledWith('released');
  stop();
});
it('请求完成前停止采音时，迟到的锁必须释放；不支持和拒绝可区分', async()=>{
  const page=Object.assign(new EventTarget(),{visibilityState:'visible'});
  const lock=token(), status=vi.fn();
  keepAwake(page,()=>Promise.resolve(lock),status)();
  await Promise.resolve();
  expect(lock.release).toHaveBeenCalledTimes(1);
  expect(status).not.toHaveBeenCalledWith('active');
  keepAwake(page,undefined,status)();
  expect(status).toHaveBeenLastCalledWith('unsupported');
  const stop=keepAwake(page,()=>Promise.reject(Error('denied')),status);
  await Promise.resolve();
  expect(status).toHaveBeenLastCalledWith('denied');
  stop();
});

it('启动期间轨道断开时，引擎自行清理并保留换设备前的原声', async()=>{
  const engine = new VocalAudioEngine();
  const stop=vi.fn(), close=vi.fn(async()=>{}), disconnect=vi.fn();
  const track={readyState:'ended',stop};
  class Context {
    sampleRate=48000;
    state='running';
    audioWorklet={addModule:vi.fn(async()=>{})};
    close=close;
    createMediaStreamSource(){return {connect:vi.fn(),disconnect};}
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>({
    getTracks:()=>[track],getAudioTracks:()=>[track]
  })}});
  vi.stubGlobal('window',{AudioContext:Context,location:{href:'http://localhost/'}});
  vi.stubGlobal('AudioWorkletNode',class {port={};disconnect=vi.fn();});
  try {
    engine.startRecording();
    engine.appendRecording(new Float32Array(4800),48000);
    await expect(engine.startMic()).rejects.toThrow('已断开');
    expect(engine.isActive()).toBe(false);
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(engine.stopRecording()?.durationSec).toBeCloseTo(.1);
    engine.stopMic();
    expect(close).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});
