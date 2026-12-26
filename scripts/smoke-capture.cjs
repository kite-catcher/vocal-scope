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
    const issues = [];
    page.on('pageerror',e=>issues.push(e.message));
    page.on('console',m=>{ if(m.type()==='error') issues.push(m.text().slice(0,120)); });
    page.on('requestfailed',r=>issues.push(r.url().slice(0,120)));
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
      window.tokens=0;
      Object.defineProperty(navigator,'wakeLock',{value:{request:async type=>{
        if (type!=='screen') throw Error('Unexpected lock');
        window.tokens++;
        return Object.assign(new EventTarget(),{released:false,release:async()=>{window.tokens--;}});
      }}});
    });
    await page.goto('http://localhost:'+(process.argv[2]||4173));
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
    await page.waitForFunction(()=>document.querySelector('audio')?.readyState===4);
    assert.ok(await page.locator('audio').evaluate(el=>el.duration>=1));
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
    assert.deepEqual(issues,[]);
    console.log('PASS: capture status, low rate, wake lock, mute/resume, disconnect, retained WAV and reconnect');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
