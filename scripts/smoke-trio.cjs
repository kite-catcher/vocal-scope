// 在本地 dist 中验证实际媒体时钟。仅使用临时浏览器与合成 WAV。
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {once}=require('node:events');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {singing,steps}=require('./synthetic-review.cjs');

(async()=>{
  const {staticHandler}=await import('./serve.mjs');
  const server=http.createServer(staticHandler(path.resolve('dist')));
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL,args:['--mute-audio']});
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const problems=[];
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>problems.push(e.message));
    page.on('console',m=>{if (m.type()==='error') problems.push(m.text());});
    await page.addInitScript(()=>{
      window.Audio=class extends Audio {
        constructor(...args) { super(...args); window.backing=this; }
      };
      window.tracks=()=>[document.querySelector('audio'),window.backing,document.querySelector('[aria-label="参考原声"]')];
    });
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    const button=name=>page.getByRole('button',{name,exact:true});
    const control=name=>page.getByLabel(name,{exact:true});
    const mix=page.locator('.mix-controls');
    const source=steps(-4,.56,1.08);
    const wave=(name,buffer)=>({name:name+'.wav',mimeType:'audio/wav',buffer});
    await page.getByText('SwiftF0 AI',{exact:true}).first().waitFor();
    await button('存档与复盘').click();
    await page.locator('input[accept*="audio"]').setInputFiles(wave('take',source));
    await button('添加伴奏').waitFor();
    await control('导入复盘伴奏').setInputFiles(wave('empty',Buffer.alloc(0)));
    await mix.getByRole('alert').waitFor();
    await control('导入复盘伴奏').setInputFiles(wave('合成伴奏测试长文件名'.repeat(4),singing(165,false)));
    assert.ok(await button('三轨联动').isDisabled());
    await button('我已佩戴耳机').click();
    assert.ok(await button('三轨联动').isDisabled());
    await button('选择参考旋律').click();
    await button('导入清唱').waitFor();
    await control('导入参考清唱').setInputFiles(wave('guide',steps(0,.08,1)));
    await page.getByText('实唱低 4 个半音',{exact:true}).waitFor();
    await button('三轨联动').click();
    const progress=control('播放进度');
    const rate=control('播放倍速');
    await progress.fill('1');
    await button('播放录音').click();
    await page.waitForFunction(()=>{
      const [v,b,g]=tracks();
      return tracks().every(a=>!a.paused && !a.seeking) && v.currentTime>1.25 &&
        Math.abs(b.currentTime-v.currentTime)<.09 && v.currentTime-g.currentTime>.35 && v.currentTime-g.currentTime<.76;
    });
    await button('暂停播放').click();
    assert.ok(await page.evaluate(()=>tracks().every(a=>a.paused)));
    for (const width of [320,360,390,844,1440]) {
      await page.setViewportSize({width,height:width===844 ? 390 : 860});
      await mix.scrollIntoViewIfNeeded();
      const layout=await mix.evaluate(el=>[
        document.documentElement.scrollWidth<=innerWidth,el.scrollWidth<=el.clientWidth+1,
        ...Array.from(el.querySelectorAll('button,input[type=range]'),b=>
          b.getBoundingClientRect().height>=44 && b.scrollWidth<=b.clientWidth+1)
      ]);
      assert.ok(layout.every(Boolean),width+'px '+layout);
      if (process.env.VS_SCREEN_DIR) await mix.screenshot({path:path.join(process.env.VS_SCREEN_DIR,'trio-'+width+'.png')});
    }
    console.log('PASS: headset gate, automatic alignment and controls 320/360/390/844/1440');
    await page.setViewportSize({width:390,height:844});
    const toggle=page.locator('button[aria-controls="reference-options"]');
    if (await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
    await button('关闭自动对齐').click();
    await control('平移参考时间').fill('0.5');
    await control('伴奏起点').fill('0.25');
    await control('伴奏延时').fill('100');
    await control('复盘参考旋律音量').press('ArrowRight');
    await button('人声静音').click();
    await rate.selectOption('0.75');
    await progress.fill('0.05');
    await button('播放录音').click();
    await page.waitForFunction(()=>{
      const [v,b,g]=tracks();
      return v.muted && !b.paused && g.paused && v.currentTime<.5;
    });
    const synced=()=>page.waitForFunction(()=>{
      const [v,b,g]=tracks();
      return tracks().every(a=>!a.paused && !a.seeking && a.playbackRate===v.playbackRate) &&
        Math.abs(v.currentTime+.15-b.currentTime)<.09 && Math.abs(v.currentTime-.5-g.currentTime)<.09;
    });
    await synced();
    await button('人声静音').click();
    assert.ok(await page.evaluate(()=>tracks().every(a=>!a.muted) && tracks().reduce((sum,a)=>sum+a.volume,0)<1));
    await button('参考旋律静音').click();
    assert.deepEqual(await page.evaluate(()=>tracks().map(a=>a.muted)),[false,false,true]);
    await button('参考旋律静音').click();
    await progress.fill('2.1');
    await synced();
    await rate.selectOption('0.5');
    await synced();
    await button('暂停播放').click();
    await progress.press('End');
    await button('AB 循环').click();
    await rate.selectOption('1');
    await progress.fill('3.5');
    await button('播放录音').click();
    await page.waitForFunction(()=>tracks()[0].currentTime>=2 && tracks()[0].currentTime<2.8);
    await synced();
    await button('试听参考').click();
    await page.waitForFunction(()=>tracks()[0].paused && tracks()[1].paused && !tracks()[2].paused && !tracks()[2].seeking);
    await button('暂停参考').click();
    await button('循环 2.0–4.0s').click();
    console.log('PASS: entry from silence, independent volume/mute, offsets, seek, rates, AB wrap, reference solo');
    await button('三轨联动').click();
    await progress.fill('1');
    await button('播放录音').click();
    await synced();
    await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
    assert.ok(await page.evaluate(()=>tracks().every(a=>a.paused)));
    await button('我已佩戴耳机').click();
    await button('三轨联动').click();
    await button('播放录音').click();
    await synced();
    await button('移除参考').click();
    await page.waitForFunction(()=>!tracks()[1].paused && !tracks()[0].paused && !tracks()[2]);
    assert.equal(await button('混合试听').getAttribute('aria-pressed'),'true');
    await button('暂停播放').click();
    const exported=page.waitForEvent('download');
    await button('导出 WAV').click();
    assert.deepEqual(fs.readFileSync(await (await exported).path()),source);
    await button('移除复盘伴奏').click();
    assert.ok(await page.evaluate(()=>window.backing.paused && !window.backing.hasAttribute('src')));
    await button('添加伴奏').waitFor();
    console.log('PASS: device change, fallback to duet, release and byte-identical WAV');
    await button('重解析并另存').click();
    await page.getByRole('heading',{name:'take · 重解析',exact:true}).waitFor();
    await control('导入复盘伴奏').setInputFiles(wave('second',singing(165,false)));
    await button('选择参考旋律').click();
    await control('选择参考存档').selectOption({index:1});
    await page.getByText(/同一原声 · 分析对照/).waitFor();
    assert.ok(await button('混合试听').isEnabled());
    assert.ok(await button('三轨联动').isDisabled());
    await button('返回列表').click();
    assert.ok(await page.evaluate(()=>!window.backing.hasAttribute('src')));
    assert.deepEqual(problems,[]);
    console.log('PASS: shared original is never doubled, temporary backing released on exit');
  } finally {server.close();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
