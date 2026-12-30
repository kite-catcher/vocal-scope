// 在独立临时上下文使用浏览器模拟麦克风。故障注入只改变测试页的报告值和音轨状态。
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    channel:process.env.PLAYWRIGHT_CHANNEL, headless:true,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']
  });
  try {
    const page = await browser.newPage({viewport:{width:360,height:800}});
    page.setDefaultTimeout(12000);
    const issues = [], failed = [], completed = [];
    const origin='http://localhost:'+(process.argv[2]||4173);
    page.on('pageerror',e=>issues.push(e.message));
    page.on('console',m=>{ if(m.type()==='error') issues.push(m.text().slice(0,120)); });
    page.on('requestfailed',r=>failed.push(r));
    page.on('requestfinished',r=>{if (r.resourceType()==='media') completed.push(r);});
    page.on('response',r=>{if(r.status()>=400) issues.push(r.status());});
    await page.addInitScript(()=>{
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async options=>{
        const stream=await open(options);
        const track=stream.getAudioTracks()[0];
        window.testTrack=track;
        track.getSettings=()=>({sampleRate:window.testRate??16000,noiseSuppression:false,echoCancellation:true,latency:.015});
        return stream;
      };
      const NativeCtx = window.AudioContext;
      window.AudioContext = class extends NativeCtx {
        constructor(...args) {
          super(...args);
          window.testAudioCtx = this;
        }
      };
      window.tokens=0;
      Object.defineProperty(navigator,'wakeLock',{value:{request:async type=>{
        if (type!=='screen') throw Error('Unexpected lock');
        window.tokens++;
        return Object.assign(new EventTarget(),{released:false,release:async()=>{window.tokens--;}});
      }}});
    });
    await page.goto(origin);
    const button=name=>page.getByRole('button',{name,exact:true}).first();
    await button('专业模式').click();
    const parameters=page.getByRole('button',{name:/参数设置/});
    await parameters.click();
    const wake=page.getByRole('switch',{name:'检测时保持亮屏'});
    await wake.click();
    assert.equal(await page.evaluate(()=>window.tokens),0);
    await parameters.click();
    assert.equal(await parameters.getAttribute('aria-expanded'),'false');
    await button('录制当前练唱').click();
    await button('停止并保存录音').getByText('00:01').waitFor();
    await page.getByText('屏幕将保持常亮').waitFor();
    const panel=page.getByRole('region',{name:'采音诊断'});
    const disclosure=panel.getByRole('button',{name:/采音诊断/});
    assert.equal(await disclosure.getAttribute('aria-expanded',{timeout:2500}),'true');
    for(const value of ['16000 Hz','15 ms','未报告',/输入采样率较低/]) await panel.getByText(value,{exact:true}).waitFor();
    for(const width of [360,390,1440]) {
      await page.setViewportSize({width,height:width===1440?900:800});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await panel.evaluate(el=>el.scrollIntoView({block:'center'}));
      if (process.env.VS_SCREEN_DIR) await page.screenshot({path:process.env.VS_SCREEN_DIR+'/diagnostics-'+width+'.png'});
    }
    await page.evaluate(()=>{
      Object.defineProperty(window.testTrack,'muted',{value:true,configurable:true});
      window.testTrack.dispatchEvent(new Event('mute'));
    });
    await page.getByText(/麦克风输入暂停/).waitFor();
    await page.evaluate(()=>{
      delete window.testTrack.muted;
      window.testTrack.dispatchEvent(new Event('unmute'));
    });
    await page.getByText(/麦克风输入暂停/).waitFor({state:'hidden'});
    await page.evaluate(()=>{ window.testTrack.stop(); window.testTrack.dispatchEvent(new Event('ended')); });
    await page.getByText(/麦克风已断开/).waitFor();
    await page.getByText(/已保存：练唱录音/).waitFor();
    await button('开始检测').waitFor();
    assert.equal(await page.evaluate(()=>window.tokens),0);
    await button('存档与复盘').click();
    await button('逐帧复盘').click();
    await button('播放录音').click();
    await page.waitForFunction(()=>document.querySelector('audio')?.ended);
    const played=await page.locator('audio').evaluate(async el=>{
      const wav=await (await fetch(el.currentSrc)).arrayBuffer();
      const header=new DataView(wav);
      return {url:el.currentSrc, duration:el.duration, end:el.currentTime, ready:el.readyState,
        error:el.error?.code, bytes:wav.byteLength, data:header.getUint32(40,true), rate:header.getUint32(28,true)};
    });
    assert.equal(played.ready,4);
    assert.equal(played.error,undefined);
    assert.ok(played.duration>=1);
    assert.equal(played.data+44,played.bytes);
    assert.ok(Math.abs(played.end-played.data/played.rate)<.001);
    await page.evaluate(()=>{window.testRate=48000;});
    await button('实时检测').click();
    await button('开始检测').click();
    await button('停止检测').waitFor();
    await page.getByText(/麦克风已断开/).waitFor({state:'hidden'});
    await panel.getByText(/48 kHz/).waitFor();
    assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('.pro-group').nth(1).getByRole('switch',{name:'检测时保持亮屏'}).count(),1);
    const body = await page.locator('.pro-body').boundingBox();
    assert.ok(Math.abs((await panel.boundingBox()).width-body.width)<2);
    const chart = await page.locator('.roll-stage').boundingBox();
    assert.ok(chart.y+220<900,'desktop chart leaves too few visible keys: '+chart.y);
    if(process.env.VS_SCREEN_DIR) await page.screenshot({animations:'disabled',path:process.env.VS_SCREEN_DIR+'/diagnostics-desktop.png'});
    await disclosure.click();
    await panel.getByText('输入延迟',{exact:true}).waitFor();
    await disclosure.click();
    assert.equal(await disclosure.getAttribute('aria-expanded'),'false');
    await button('停止检测').click();
    await page.waitForFunction(()=>window.tokens===0);

    // 模拟 iOS AudioContext interrupted（来电/系统中断）：停录并保存已录部分，返回后不悄悄续录且可重新开启。
    await button('录制当前练唱').click();
    await button('停止并保存录音').getByText('00:01').waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(window.testAudioCtx,'state',{value:'interrupted',configurable:true});
      window.testAudioCtx.dispatchEvent(new Event('statechange'));
    });
    await page.getByText(/音频会话已被系统中断/).waitFor();
    await page.getByText(/已保存：练唱录音/).waitFor();
    await button('开始检测').waitFor();
    assert.equal(await page.evaluate(()=>window.tokens),0);

    // 静音和会话暂停重叠时，即使设备未发出 unmute 也应保存，不能等待前台恢复。
    await button('录制当前练唱').click();
    await button('停止并保存录音').getByText('00:01').waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(window.testTrack,'muted',{value:true,configurable:true});
      window.testTrack.dispatchEvent(new Event('mute'));
    });
    await page.getByText(/麦克风输入暂停/).waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(window.testAudioCtx,'state',{value:'suspended',configurable:true});
      window.testAudioCtx.dispatchEvent(new Event('statechange'));
    });
    await page.getByText(/音频会话已被系统中断/).waitFor();
    await page.getByText(/已保存：练唱录音/).waitFor();
    await button('开始检测').waitFor();
    assert.equal(await page.evaluate(()=>window.tokens),0);

    // 模拟清唱录制时切入后台/锁屏（visibilitychange hidden）：自动停录并保存，返回后仍可正常再录。
    await button('录制当前练唱').click();
    await button('停止并保存录音').getByText('00:01').waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText(/页面已切入后台或锁屏/).waitFor();
    await page.getByText(/已保存：练唱录音/).waitFor();
    await button('开始检测').waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:false,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // 返回前台不悄悄续录
    await button('开始检测').waitFor();

    // 与 smoke-web 一致。逐个核验 Chromium 暂停的本地预取，必须续传到同一份原声末尾。
    for (const request of failed) {
      assert.equal(request.resourceType(),'media');
      assert.ok(request.url().startsWith('blob:'+origin+'/'));
      assert.equal(request.url(),played.url);
      assert.equal(request.failure()?.errorText,'net::ERR_ABORTED');
      assert.equal(request.headers().range,'bytes=0-');
      const tail=completed.find(r=>r.url()===played.url && /^bytes=[1-9]\d*-$/.test(r.headers().range));
      assert.ok(tail,'原声预取中断且未续传');
      const response=await tail.response();
      assert.equal(response.status(),206);
      const offset=Number(tail.headers().range.slice(6,-1));
      assert.ok(offset<played.bytes);
      assert.equal(response.headers()['content-range'],'bytes '+offset+'-'+(played.bytes-1)+'/'+played.bytes);
      console.log('Local WAV resumed at byte',offset,'and played to end',played.end);
    }
    assert.deepEqual(issues,[]);
    console.log('PASS: capture status, low rate, wake lock, mute/resume, disconnect, retained WAV and reconnect');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
