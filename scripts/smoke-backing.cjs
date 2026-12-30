// Local synthetic signals only. No hardware input, personal recordings or external requests.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
function tone(sec,hz) {
  const rate=48000, frames=rate*sec, wav=Buffer.alloc(44+2*frames);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(2*frames,40);
  for(let i=0;i<frames;i++) wav.writeInt16LE(Math.round(6500*Math.sin(2*Math.PI*i*hz/rate)),44+2*i);
  return wav;
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL,headless:true,
    args:['--mute-audio','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(12000);
    const origin='http://localhost:'+(process.argv[2]||5189);
    const problems=[];
    page.on('pageerror',e=>problems.push(e.message));
    page.on('console',m=>{if(m.type()==='error')problems.push(m.text().slice(0,100));});
    page.on('requestfailed',r=>{
      if(!(r.url().startsWith('blob:') && r.resourceType()==='media' &&
        r.failure()?.errorText==='net::ERR_ABORTED')) problems.push(r.failure()?.errorText);
    });
    page.on('response',r=>{if(r.status()>=400)problems.push(r.status());});
    const btn=name=>page.getByRole('button',{name,exact:true}).first();
    const upload=page.getByLabel('本地伴奏文件');
    const select=(name,buffer)=>upload.setInputFiles({name,mimeType:'audio/wav',buffer});
    const kit=process.env.VS_KIT && path.join(process.env.VS_KIT,'fixtures','A1-ref.wav');
    const wav=kit ? fs.readFileSync(kit) : tone(8,440);
    await page.addInitScript(()=>{
      window.opens=0;
      window.streams=[];
      window.signal='silence';
      window.files=new Set();
      const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=file=>{
        const url=create(file);
        if(file instanceof File) window.files.add(url);
        return url;
      };
      URL.revokeObjectURL=url=>{window.files.delete(url);revoke(url);};
      window.Audio=class extends Audio {
        constructor(...args){super(...args);window.backing=this;}
      };
      // Capture the original samples before the recorder and realtime worker see them.
      window.AudioWorkletNode=class extends AudioWorkletNode {
        constructor(...args){
          super(...args);
          if(args[1]==='vocal-capture-processor') {
            const chunks=[];
            window.streams.push(chunks);
            this.port.addEventListener('message',e=>chunks.push(e.data.slice()));
          }
        }
      };
      navigator.mediaDevices.getUserMedia=async()=>{
        ++window.opens;
        if(window.signal==='deny')throw new DOMException('denied','NotAllowedError');
        const context=new AudioContext();
        await context.resume();
        const dest=context.createMediaStreamDestination();
        const osc=context.createOscillator(), gain=context.createGain();
        osc.frequency.value=220;
        if(window.signal==='harmonic')osc.type='sawtooth';
        gain.gain.value=window.signal==='silence' ? 0 : .12;
        osc.connect(gain).connect(dest);
        osc.start();
        window.track=dest.stream.getAudioTracks()[0];
        const stop=window.track.stop.bind(window.track);
        window.track.stop=()=>{stop();void context.close();};
        return dest.stream;
      };
    });
    // Supply the unmodified build HTML so third-party scripts injected by a proxy
    // cannot enter the isolated offline audio test.
    await page.route(origin+'/',route=>route.fulfill({path:'dist/index.html',contentType:'text/html'}));
    await page.goto(origin);
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await page.context().setOffline(true);
    page.on('request',r=>{if(![origin,'blob:','data:'].some(s=>r.url().startsWith(s)))problems.push('unexpected network');});
    const store=which=>page.evaluate(async which=>{
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('vocalscope-db');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      const rows=await new Promise((resolve,reject)=>{
        const req=db.transaction(which).objectStore(which).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      db.close();
      if(which==='recordings_frames')return (await Promise.all(rows.map(b=>b.text()))).map(s=>JSON.parse(s).filter(f=>f.voiced).length);
      return rows.length;
    },'recordings_'+which);
    const download=async()=>{
      const event=page.waitForEvent('download');
      await btn('导出 WAV').click();
      const d=await event;
      return fs.readFileSync(await d.path());
    };
    const shot=async (name,selector)=>{
      for(const width of [360,390,1440]){
        await page.setViewportSize({width,height:width===1440?900:800});
        const result=await page.locator(selector).evaluate(el=>{
          el.scrollIntoView({block:'center'});
          return [document.documentElement.scrollWidth<=innerWidth,
            ...Array.from(el.querySelectorAll('button,input[type=range]'),b=>b.getBoundingClientRect().height>=44),
            ...Array.from(el.querySelectorAll('button'),b=>b.scrollWidth<=b.clientWidth+1)];
        });
        assert.ok(result.every(Boolean),name+' layout '+width+' '+result);
        await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition)
          .map(a=>a.finished.catch(error=>{if(error.name!=='AbortError')throw error;}))));
        if(process.env.VS_SCREEN_DIR)await page.screenshot({path:path.join(process.env.VS_SCREEN_DIR,name+'-'+width+'.png')});
      }
    };
    await btn('伴奏跟唱').click();
    await select('synthetic.wav',wav);
    await btn('只试听').waitFor();
    await upload.setInputFiles([]);
    await select('broken.wav',Buffer.from('not audio'));
    await page.getByText(/无法读取伴奏/).waitFor();
    assert.equal(await btn('只试听').count(),1);
    if(process.env.VS_MEDIA_DIR){
      for(const ext of ['mp3','m4a']){
        await upload.setInputFiles(path.join(process.env.VS_MEDIA_DIR,'test.'+ext));
        await page.locator('.backing-file span').getByText('test.'+ext).waitFor();
        await page.getByLabel('我已佩戴耳机').check();
        await btn('只试听').click();
        await page.waitForFunction(()=>window.backing.currentTime>.15);
        await btn('暂停').click();
      }
      console.log('PASS: real MP3 and M4A playback');
    }
    await select('A1-'+('测试长文件名'.repeat(6))+'.wav',wav);
    await page.locator('.backing-file span').getByText(/A1-/).waitFor();
    await page.getByLabel('我已佩戴耳机').check();
    await shot('backing','.backing');
    await btn('只试听').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.backing.currentTime>.18);
    await page.keyboard.press('Space');
    await btn('继续').waitFor();
    await page.getByLabel('伴奏音量').focus();
    await page.keyboard.press('r');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>window.opens),0);
    await btn('继续').click();
    await page.waitForFunction(()=>!window.backing.paused);
    const oscillators=await page.evaluate(()=>{
      window.notes=0;
      const create=AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator=function(){++window.notes;return create.call(this);};
      return window.notes;
    });
    await page.locator('.roll-stage canvas').first().click({position:{x:15,y:60}});
    assert.equal(await page.evaluate(()=>window.notes),oscillators,'no piano over backing playback');
    await btn('开声练习').click();
    assert.ok(await page.evaluate(()=>window.backing.paused && window.files.size===1));
    await btn('实时检测').click();
    await btn('伴奏跟唱').click();
    await page.evaluate(()=>{window.signal='deny';});
    await btn('跟唱并录制').click();
    await page.getByText(/麦克风权限被拒绝/).waitFor();
    assert.ok(await page.evaluate(()=>window.backing.paused));
    await page.evaluate(()=>{window.signal='silence';});
    await btn('专业模式').click();
    await btn('跟唱并录制').click();
    await btn('取消倒数').waitFor();
    for(const label of ['门限偏移','A4 基准频率','快捷切换声部档案']) {
      assert.ok(await page.getByLabel(label,{exact:true}).isDisabled(),'countdown must freeze '+label);
    }
    await btn('取消倒数').click();
    await btn('返回简洁模式').click();
    assert.equal(await store('meta'),0);
    await btn('跟着检测').click();
    await page.waitForFunction(()=>!window.backing.paused);
    await btn('结束跟唱').click();
    assert.equal(await store('meta'),0);
    console.log('PASS: offline load, cancel, failure, keyboard, preview, navigation, permission, countdown, detection');
    await page.getByLabel('伴奏位置').press('End');
    await page.getByLabel('伴奏位置').press('ArrowLeft');
    await page.getByLabel('伴奏位置').evaluate(el=>{
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      set.call(el,Number(el.max)-1.65);
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await btn('跟唱并录制').click();
    await btn('结束并保存').waitFor();
    assert.ok(await page.getByLabel('伴奏位置').isDisabled());
    assert.ok(await page.getByLabel('伴奏音量').isEnabled());
    await btn('立即复盘').click();
    assert.equal(await store('meta'),1);
    assert.deepEqual(await store('frames'),[0]);
    const silence=await download();
    assert.ok(silence.length>44000 && silence.length<220000);
    assert.ok(silence.subarray(44).every(n=>n===0));
    assert.equal(await page.getByText('原调命中').count(),0);
    console.log('PASS: natural end, silent input WAV, no voiced frames and no reference score');
    await btn('实时检测').click();
    await btn('伴奏跟唱').click();
    await page.getByLabel('伴奏位置').press('Home');
    await page.evaluate(()=>{window.signal='harmonic';});
    await btn('只播不唱检查').click();
    await page.getByText(/可能有串音/).waitFor();
    await btn('结束跟唱').click();
    await page.evaluate(()=>{
      const original=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(...args){
        if(this.name==='recordings_audio'){
          IDBObjectStore.prototype.add=original;
          throw new DOMException('test','QuotaExceededError');
        }
        return original.apply(this,args);
      };
      document.activeElement.blur();
    });
    await page.keyboard.press('r');
    await btn('结束并保存').waitFor();
    await page.waitForFunction(()=>window.backing.currentTime>2.4);
    await btn('结束并保存').evaluate(b=>{b.click(); b.click();});
    await page.getByText(/原声仅临时保留/).waitFor();
    assert.ok(await btn('跟唱并录制').isDisabled());
    const rescued=await download();
    const raw=await page.evaluate(()=>{
      const pcm=window.streams.at(-1);
      const all=new Int16Array(pcm.reduce((n,c)=>n+c.length,0));
      let offset=0;
      for(const chunk of pcm)for(const v of chunk)all[offset++]=v<0?v*32768:v*32767;
      let data='';
      const bytes=new Uint8Array(all.buffer);
      for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return btoa(data);
    });
    const offset=Buffer.from(raw,'base64').indexOf(rescued.subarray(44));
    assert.ok(offset>=0 && rescued.length>150000 && rescued.subarray(44).some(v=>v!==0));
    await btn('重新保存').click();
    await btn('立即复盘').click();
    assert.equal(await store('meta'),2);
    assert.ok((await download()).equals(rescued));
    console.log('PASS: sustained input warning, double stop, local rescue + retry, identical raw samples', (rescued.length-44)/2);
    await btn('混合试听').click();
    await shot('mix','.mix-controls');
    await btn('播放录音').click();
    await page.waitForFunction(()=>!window.backing.paused && window.backing.currentTime>.2);
    assert.ok(await page.evaluate(()=>window.backing.volume+document.querySelector('audio').volume<1));
    await page.getByLabel('伴奏延时').press('ArrowRight');
    await btn('归零').click();
    await btn('人声独听').click();
    assert.ok(await page.evaluate(()=>window.backing.paused));
    if(await btn('暂停播放').count()) await btn('暂停播放').click();
    await btn('选择参考旋律').click();
    await page.getByLabel('导入参考清唱').setInputFiles({
      name:'guide.wav',mimeType:'audio/wav',buffer:tone(4,330)
    });
    await btn('三轨联动').click();
    const allPaused=()=>page.evaluate(()=>window.backing.paused &&
      document.querySelectorAll('audio').length===2 && [...document.querySelectorAll('audio')].every(el=>el.paused));
    const linked=()=>page.waitForFunction(()=>!window.backing.paused && document.querySelector('audio').currentTime>.15 &&
      document.querySelector('audio[aria-label="参考原声"]').currentTime>.1 &&
      !document.querySelector('audio[aria-label="参考原声"]').paused);
    await page.getByLabel('播放进度').press('Home');
    await btn('播放录音').click();
    await linked();
    await page.getByLabel('复盘人声音量').press('Home');
    await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
    assert.ok(await allPaused(),'route changes must silence all tracks before restoring the voice volume');
    await btn('我已重新确认耳机连接').click();
    assert.ok(await btn('混合试听').isEnabled());
    await btn('三轨联动').click();
    await page.getByLabel('播放进度').press('Home');
    await btn('播放录音').click();
    await linked();
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press('r');
    await btn('停止并保存录音').waitFor();
    assert.ok(await allPaused(),'all three review tracks must stop before recording');
    console.log('PASS: recorded anchor, linked reference and device/recording interruptions');
    assert.ok(await btn('播放录音').isDisabled() && await btn('混合试听').isDisabled());
    await btn('停止并保存录音').getByText('00:01').waitFor();
    await btn('停止并保存录音').click();
    await btn('录制当前练唱').waitFor();
    assert.equal(await store('meta'),3);
    await btn('实时检测').click();
    assert.ok(await page.evaluate(()=>window.backing.paused));
    await btn('伴奏跟唱').click();
    await btn('跟唱并录制').click();
    await btn('结束并保存').waitFor();
    await page.waitForFunction(()=>window.backing.currentTime>.7);
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    });
    await btn('立即复盘').waitFor();
    assert.equal(await store('meta'),4);
    assert.ok(await page.evaluate(()=>window.backing.paused));
    assert.ok(!await page.getByLabel('我已佩戴耳机').isChecked());
    await page.getByLabel('我已佩戴耳机').check();
    await btn('跟唱并录制').click();
    await btn('结束并保存').waitFor();
    await page.waitForFunction(()=>window.backing.currentTime>.65);
    await page.evaluate(()=>{
      Object.defineProperty(window.track,'readyState',{value:'ended'});
      window.track.dispatchEvent(new Event('ended'));
    });
    await btn('立即复盘').waitFor();
    assert.equal(await store('meta'),5);
    assert.ok(await page.evaluate(()=>window.backing.paused));
    await btn('移除').click();
    assert.ok(await page.evaluate(()=>window.files.size===0));
    await btn('立即复盘').click();
    await page.getByText(/再次跟唱请到实时检测/).waitFor();
    assert.equal(await btn('混合试听').count(),0);
    await page.reload();
    await btn('伴奏跟唱').click();
    await btn('选择伴奏').waitFor();
    assert.equal(await store('meta'),5);
    assert.equal(await page.evaluate(()=>window.files.size),0);
    console.log('PASS: mix, level headroom, seek, background rescue, route change, input loss, URL release, offline reload');
    assert.deepEqual(problems,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
