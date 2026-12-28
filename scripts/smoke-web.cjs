// Run against a local production build. No access to a real microphone or existing storage.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');

function tone(freq) {
  const n = 96000;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(48000, 24);
  b.writeUInt32LE(96000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const x = 2 * Math.PI * i * freq / 48000;
    const wave = [1, .5, .35, .2, .14, .1].reduce((y, a, k) => y + a * Math.sin((k + 1) * x), 0);
    b.writeInt16LE(Math.round(Math.min(i / 500, (n - i) / 500, 1) * 11500 * wave), 44 + 2 * i);
  }
  return b;
}

async function smoke(context) {
  const origin = 'http://localhost:' + (Number(process.argv[2]) || 4173);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [], canceledMedia = [], completedMedia = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 200));
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('requestfailed', r => {
    // Chromium can suspend a local WAV prefetch and request the tail on play.
    // Verify every such cancellation against the exact URL, byte range and playback below.
    if (r.resourceType() === 'media' && r.url().startsWith('blob:' + origin + '/') &&
        r.failure()?.errorText === 'net::ERR_ABORTED' && r.headers().range === 'bytes=0-') {
      canceledMedia.push(r);
    } else errors.push(r.url().slice(0, 120) + ' ' + r.failure()?.errorText);
  });
  page.on('requestfinished', r => {
    if (r.resourceType() === 'media') completedMedia.push(r);
  });
  page.on('response', r => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status());
  });

  // Observe note labels drawn by the real renderer, including redraws after switching takes.
  await page.addInitScript(() => {
    window.observerCount = 0;
    window.ResizeObserver = class extends ResizeObserver {
      constructor(fn) { super(fn); window.observerCount++; }
    };
    const proto = CanvasRenderingContext2D.prototype;
    const fill = proto.fillText, clear = proto.clearRect;
    proto.clearRect = function (...a) {
      this.canvas.labels = [];
      return clear.apply(this, a);
    };
    proto.fillText = function (...a) {
      if (a[1] === 52 && /^[A-G][0-9]$/.test(a[0])) (this.canvas.labels ??= []).push(a[0]);
      return fill.apply(this, a);
    };
  });
  const button = name => page.getByRole('button', { name, exact: true }).first();
  async function layout(label) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(widths[0] <= widths[1], label + ' width ' + widths);
    if (process.env.VS_SCREEN_DIR) {
      await page.evaluate(() => Promise.all(document.getAnimations()
        .filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => undefined))));
      await page.screenshot({path: process.env.VS_SCREEN_DIR + '/' + label + '.png'});
    }
  }
  async function download(label, extension) {
    const event = page.waitForEvent('download');
    await button(label).click();
    const file = await event;
    assert.ok(file.suggestedFilename().endsWith(extension));
    if (extension === '.vsbackup') assert.match(file.suggestedFilename(), /^VocalKite-\d{4}-\d{2}-\d{2}\.vsbackup$/);
    return fs.readFileSync(await file.path());
  }
  async function review(name, freq) {
    if (freq) {
      await page.locator('input[accept*="audio"]').setInputFiles({
        name: name + '.wav', mimeType: 'audio/wav', buffer: tone(freq)
      });
    } else {
      await page.locator('h3').filter({hasText: name}).locator('..').locator('..')
        .getByRole('button', {name: '逐帧复盘'}).click();
    }
    const title = page.locator('h2').filter({hasText: name});
    await title.waitFor();
    await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
    const info = await title.locator('..').innerText();
    await page.waitForFunction(() => document.querySelector('canvas')?.labels?.length);
    await layout('archive-' + page.viewportSize().width);
    const axis = await page.evaluate(() => document.querySelector('canvas').labels);
    const note = name === 'low-test' ? 'A2' : 'E5';
    assert.ok(info.includes(note + ' – ' + note), info);
    assert.ok(axis.includes(note) && !axis.includes(note === 'A2' ? 'E5' : 'A2') && axis.length <= 12, axis.join(' '));
    console.log(page.viewportSize().width, name, axis[0], axis.at(-1));
    if (freq === 110) {
      const csv = (await download('导出 CSV', '.csv')).toString();
      assert.ok(csv.startsWith('\uFEFFtime_sec,frequency_hz'));
      assert.equal(csv.split('\n').length, 126);
      assert.ok((await download('导出 WAV', '.wav')).equals(tone(110)));
    }
    await button('返回列表').click();
  }

  await page.goto(origin);
  await page.getByText('SwiftF0 AI', {exact: true}).first().waitFor();
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active);
  assert.match(await page.title(), /声鸢 VocalKite/);
  for (const width of [320,360,390,768,1024,1080,1440]) {
    await page.setViewportSize({width, height:width < 768 ? 800 : 900});
    await layout('brand-'+width);
    assert.equal(await page.locator('.app-brand strong').innerText(),width < 1080 ? '声鸢' : '声鸢 VocalKite');
    assert.equal(await page.locator('.app-brand img').isVisible(),width >= 350);
    assert.ok(await page.evaluate(() => {
      const bar = [...document.querySelectorAll('.app-bar > *')].filter(el=>el.offsetWidth)
        .map(el=>el.getBoundingClientRect());
      return bar.every((r,i)=>r.left>=0 && r.right<=innerWidth && (!i || r.left>=bar[i-1].right-1));
    }), '顶栏重叠 '+width);
    await button('录制当前练唱').focus();
    await page.keyboard.press('Tab');
    assert.ok(await button('开始检测').evaluate(el=>el===document.activeElement));
  }
  await layout('monitor-PC');
  const guarded = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  // 占住真实写锁，控制首次提交或重试，不依赖机器时序。
  const holdWriter = () => page.evaluate(() => new Promise(ready => {
    window.writer = navigator.locks.request('vocalscope-recording-writer', () => new Promise(release => {
      window.releaseWriter = release;
      ready();
    }));
  }));
  const waitForWrite = async () => {
    await page.waitForFunction(async () => (await navigator.locks.query()).pending.some(l=>l.name==='vocalscope-recording-writer'));
    assert.equal(await guarded(),true,'原声写入期间应保护');
    await page.evaluate(() => { window.releaseWriter(); return window.writer; });
  };
  assert.equal(await guarded(),false);
  await button('录制当前练唱').click();
  await button('停止并保存录音').getByText('00:01').waitFor();
  assert.equal(await guarded(),true,'录制时应保护');
  const leaving = page.waitForEvent('dialog');
  await page.close({runBeforeUnload:true});
  const dialog = await leaving;
  assert.equal(dialog.type(),'beforeunload');
  await dialog.dismiss();
  await button('停止并保存录音').getByText('00:02').waitFor();
  await holdWriter();
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      if (args[0].type!=='analyze_offline') return send.apply(this,args);
      Worker.prototype.postMessage = send;
      window.resumeAnalysis = () => send.apply(this,args);
    };
  });
  await button('清空音高曲线').click();
  await button('重置音域').click();
  await button('停止并保存录音').click();
  await waitForWrite();
  await page.waitForFunction(()=>!!window.resumeAnalysis);
  assert.equal(await guarded(),false,'原声提交后不再阻止离开');
  const peer = await context.newPage();
  await peer.goto(origin);
  await peer.getByRole('button',{name:'存档与复盘'}).click();
  await peer.getByText(/点击添加练唱备注/).click();
  await peer.getByRole('textbox').fill('分析中在另一页保存');
  await peer.getByRole('button',{name:'保存备注'}).click();
  await peer.getByText('分析中在另一页保存').waitFor();
  await peer.close();
  await page.evaluate(()=>window.resumeAnalysis());
  await page.getByText(/已保存：练唱录音/).waitFor();
  assert.equal(await guarded(),false);
  await button('停止检测').click();
  await button('存档与复盘').click();
  await button('逐帧复盘').waitFor();
  assert.equal(await page.getByText('分析中在另一页保存').count(),1,'补写曲线不得覆盖备注');
  await button('逐帧复盘').click();
  await button('返回列表').waitFor();
  await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
  const live = await page.locator('body').innerText();
  assert.match(live, /时长 [1-9]\d*\.\ds/);
  assert.doesNotMatch(live, /暂无曲线|曲线分析失败|旧曲线有时间错位/);
  await button('播放录音').click();
  await page.waitForFunction(() => document.querySelector('audio')?.ended);
  const played = await page.locator('audio').evaluate(el => ({
    src: el.src, seconds: el.duration, end: el.currentTime, error: el.error?.code
  }));
  const wav = await download('导出 WAV', '.wav');
  assert.equal(played.error, undefined);
  assert.equal(played.end, played.seconds);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.ok(Math.abs(played.end - (wav.length - 44) / wav.readUInt32LE(28)) < .001);
  await button('返回列表').click();

  await review('low-test', 110);
  await review('high-test', 659.255);
  await review('low-test');
  await review('high-test');
  for (const width of [390, 360]) {
    await page.setViewportSize({width, height: width === 390 ? 844 : 800});
    await review('high-test');
    await review('low-test');
    await button('实时检测').click();
    for (const height of (width === 360 ? [688, 800] : [844])) {
      await page.setViewportSize({width, height});
      await layout(height === 688 ? 'monitor-compact' : 'monitor-' + width);
      const chart = await page.locator('.roll-stage').boundingBox();
      const nav = await page.locator('.bottom-tabs').boundingBox();
      assert.ok(chart.height >= 190 && chart.y + chart.height <= nav.y,
        '底栏覆盖音高曲线 ' + [width,height,chart.y + chart.height,nav.y]);
    }
    for (const name of ['重置音域', '专业模式']) assert.ok((await button(name).boundingBox()).height >= 44);
    await button('专业模式').click();
    await layout('professional-' + width);
    await button('返回简洁模式').click();
    await button('校准与音域').click();
    await layout('calibration-' + width);
    await button('开声练习').click();
    await layout('practice-' + width);
    await button('存档与复盘').click();
  }
  await context.setOffline(true);
  await page.reload();
  await button('存档与复盘').click();
  await review('high-test');
  await review('offline-test', 659.255);
  assert.ok((await page.locator('body').innerText()).includes('离线 SwiftF0 AI 分析'));
  // Reanalyzing should create a new record without changing the original.
  await page.getByRole('heading', {name: 'offline-test', exact: true}).locator('..').locator('..')
    .getByRole('button', {name: '逐帧复盘'}).click();
  await button('重解析并另存').waitFor();
  const slider = page.getByLabel('复盘判定倾向微调');
  const initialObservers = await page.evaluate(() => window.observerCount);
  for (const value of ['7', '-12', '0']) {
    await slider.fill(value);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  assert.equal(await page.evaluate(() => window.observerCount), initialObservers, 'tuning recreated resize observers');
  await button('重解析并另存').click();
  await page.getByRole('heading', {name: 'offline-test · 重解析', exact: true}).waitFor();
  await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
  assert.ok((await download('导出 WAV', '.wav')).equals(tone(659.255)));
  await button('返回列表').click();
  for (const name of ['offline-test', 'offline-test · 重解析']) {
    await page.getByRole('heading', {name, exact: true}).waitFor();
  }
  const storage = page.getByRole('region', {name:'本机存储'});
  assert.match(await storage.innerText(), /原声 4 份/);
  await layout('storage-360');
  const entry = page.getByRole('heading', {name:'offline-test', exact:true}).locator('..').locator('..').locator('..');
  await entry.getByText(/离线 SwiftF0 AI 分析/).click();
  await entry.getByRole('textbox').fill('离线备份测试');
  await button('保存备注').click();
  await entry.getByText('离线备份测试').waitFor();
  const snapshot = await download('导出备份', '.vsbackup');
  const restore = async (buffer, cancel = false) => {
    page.once('dialog', dialog => cancel ? dialog.dismiss() : dialog.accept());
    await page.getByLabel('选择录音备份').setInputFiles({
      name: 'archive.vsbackup', mimeType: 'application/octet-stream', buffer,
    });
  };
  page.once('dialog', dialog => dialog.accept());
  await entry.getByRole('button', {name: '删除'}).click();
  await entry.waitFor({state:'detached'});
  assert.match(await storage.innerText(), /原声 4 份/);
  await restore(snapshot, true);
  assert.equal(await entry.count(), 0);
  await restore(snapshot.subarray(0, -1));
  await page.getByText(/备份校验失败/).waitFor();
  assert.equal(await entry.count(), 0);
  await button('关闭提示').click();
  await restore(snapshot);
  await storage.getByText('已恢复 1 条，跳过 4 条已有记录。').waitFor();
  await entry.getByText('离线备份测试').waitFor();
  await restore(snapshot);
  await storage.getByText('已恢复 0 条，跳过 5 条已有记录。').waitFor();
  await page.reload();
  await button('存档与复盘').click();
  await entry.getByText('离线备份测试').waitFor();
  await entry.getByRole('button', {name: '逐帧复盘'}).click();
  await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
  assert.ok((await download('导出 WAV', '.wav')).equals(tone(659.255)));
  await button('返回列表').click();
  await page.setViewportSize({width:1440, height:900});
  await layout('storage-PC');
  console.log('PASS: stable observers, shared audio, notes, backup, cancel, damaged file, merge and offline recovery');
  // 模拟原声首次写库失败，保留下载、关页拦截与重试三条路径。
  await context.setOffline(false);
  await page.evaluate(() => {
    navigator.storage.estimate = async () => ({usage: 90 * 1024 * 1024, quota: 100 * 1024 * 1024});
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'recordings_audio') {
        IDBObjectStore.prototype.add = add;
        throw new DOMException('测试存储空间不足', 'QuotaExceededError');
      }
      return add.apply(this, args);
    };
  });
  await button('实时检测').click();
  await button('录制当前练唱').click();
  await button('停止并保存录音').getByText('00:01').waitFor();
  await button('停止并保存录音').click();
  await page.getByText(/原声仅临时保留/).waitFor();
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', {cancelable:true}))), false);
  const rescued = await download('导出 WAV', '.wav');
  assert.equal(rescued.readUInt32LE(40), rescued.length - 44);
  await holdWriter();
  await button('重新保存').click();
  await waitForWrite();
  await page.getByText(/已保存：练唱录音/).waitFor();
  await button('停止检测').click();
  await button('存档与复盘').click();
  await storage.getByText(/可用空间不足/).waitFor();
  assert.match(await storage.innerText(), /原声 5 份/);
  await button('逐帧复盘').click();
  await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
  await button('播放录音').click();
  await page.waitForFunction(() => document.querySelector('audio')?.ended);
  const retried = await page.locator('audio').evaluate(el => ({
    src: el.src, seconds: el.duration, end: el.currentTime, error: el.error?.code
  }));
  assert.equal(retried.error, undefined);
  assert.equal(retried.end, retried.seconds);
  assert.ok(Math.abs(retried.end - (rescued.length - 44) / rescued.readUInt32LE(28)) < .001);
  assert.ok((await download('导出 WAV', '.wav')).equals(rescued));
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', {cancelable:true}))), true);
  console.log('PASS: low space warning, raw WAV rescue, unload protection and retry');
  for (const req of canceledMedia) {
    const media = req.url() === played.src ? played : retried;
    const bytes = media === played ? wav.length : rescued.length;
    assert.equal(req.url(), media.src);
    const tail = completedMedia.find(r => r.url() === req.url() && /^bytes=[1-9]\d*-$/.test(r.headers().range));
    assert.ok(tail, 'No resumed local WAV range');
    const res = await tail.response();
    assert.equal(res.status(), 206);
    const offset = Number(tail.headers().range.slice(6, -1));
    assert.equal(res.headers()['content-range'], 'bytes ' + offset + '-' + (bytes - 1) + '/' + bytes);
    console.log('Local WAV resumed at byte', offset, 'and played to end', media.end);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: live save/playback, desktop/mobile, CSV/WAV, offline reload + import');
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio']
  });
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}});
    try { await smoke(context); } finally { await context.close(); }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
