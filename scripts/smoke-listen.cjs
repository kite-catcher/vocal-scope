// 真实 Web Audio 和浏览器文件句柄。用临时私有目录替代操作系统选目录弹窗，绝不改动个人进度。
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');

(async()=>{
  const task=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL,args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1320,height:850}});
    page.setDefaultTimeout(4500);
    const issues=[];
    page.on('pageerror',e=>issues.push(e.message));
    page.on('console',m=>{if(m.type()==='error')issues.push(m.text().slice(0,100))});
    const local='http://localhost/';
    await page.route('**/*',r=>r.request().url()===local
      ? r.fulfill({path:'scripts/evaluation/listen.html',contentType:'text/html'})
      : r.request().url().startsWith('file:')?r.continue():r.abort());
    page.on('request',r=>{if(!r.url().startsWith('file:')&&r.url()!==local) issues.push('external request')});
    page.on('requestfailed',r=>issues.push(r.failure().errorText));
    await page.addInitScript(()=>{
      window.pickNative=typeof window.showDirectoryPicker==='function';
      window.showDirectoryPicker=()=>navigator.storage.getDirectory();
    });
    await page.goto(pathToFileURL(path.resolve('scripts/evaluation/listen.html')).href);
    assert.ok(await page.evaluate(()=>window.pickNative));
    await page.locator('#open').waitFor();
    // file: 下浏览器不提供 OPFS。只在隔离的本地测试源内模拟手动选目录，页面内容由 Playwright 本地读取。
    await page.goto(local);
    const get = s=>page.locator('#'+s);
    const click=async id=>get(id).click();
    const saved=async()=>page.waitForFunction(()=>document.getElementById('state').textContent==='进度已保存');
    await page.evaluate(async task=>{
      const dir=await navigator.storage.getDirectory();
      const h=await dir.getFileHandle('核听任务.json',{create:true});
      const f=await h.createWritable();await f.write(JSON.stringify(task));await f.close();
    },task);
    await click('open');
    await get('wave').waitFor();
    assert.equal(await get('numbers').locator('button').count(),task.clips.length);
    await click('play');
    await page.waitForFunction(()=>document.querySelector('#play').textContent.includes('停止'));
    await page.waitForFunction(()=>document.querySelector('#play').textContent.includes('播放'));
    if(process.env.VS_SCREEN_DIR)await page.screenshot({path:path.join(process.env.VS_SCREEN_DIR,'listen.png')});
    for(const key of ['3','Q','A'])await page.keyboard.press(key);
    await saved();
    await page.keyboard.press('Enter');
    assert.match(await get('piece').textContent(),/02/);
    await click('skip');
    assert.equal(await get('progress').textContent(),'2 / '+task.clips.length);
    await saved();
    await page.reload();await click('open');
    await get('wave').waitFor();
    assert.equal(await get('progress').textContent(),'2 / '+task.clips.length);
    await get('numbers').locator('button').first().click();
    assert.equal(await page.locator('[data-key="3"]').getAttribute('aria-pressed'),'true');
    await click('next');
    await click('next');
    for(const key of ['2','W','S'])await page.keyboard.press(key);
    await saved();
    await click('export');
    await page.getByText(/已导出 1 段/).waitFor();
    const result=await page.evaluate(async()=>{
      const d=await navigator.storage.getDirectory();
      for await(const [name,h] of d.entries())if(name.startsWith('segments-'))return JSON.parse(await (await h.getFile()).text());
    });
    const {start,end}=task.clips[0];
    assert.deepEqual(result,[{start,end,register:'falsetto',breathy:true}]);
    for(const width of [1440,1024,768,390,375,360]) {
      await page.setViewportSize({width,height:820});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await click('focusPlay'); await page.waitForFunction(()=>document.querySelector('#play').textContent.includes('停止')); await click('next');
    }
    if(process.env.VS_SCREEN_DIR)await page.screenshot({path:path.join(process.env.VS_SCREEN_DIR,'listen-phone.png'),fullPage:true});
    await page.evaluate(async()=>{
      const d=await navigator.storage.getDirectory();
      const h=await d.getFileHandle('核听进度.json');
      const f=await h.createWritable();await f.write('{"id":"other"}');await f.close();
    });
    await page.keyboard.press('1');
    await page.getByText(/进度文件已变化/).waitFor();
    assert.ok(await get('export').isDisabled());
    assert.deepEqual(issues,[]);
    console.log('PASS: local browser filesystem, playback, autosave/reopen, skip, high-confidence export, conflict, mobile and network');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
