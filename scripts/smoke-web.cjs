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
    if (process.env.VS_SCREEN_DIR) await page.screenshot({path: process.env.VS_SCREEN_DIR + '/' + label + '.png'});
  }
  async function download(label, extension) {
    const event = page.waitForEvent('download');
    await button(label).click();
    const file = await event;
    assert.ok(file.suggestedFilename().endsWith(extension));
    return fs.readFileSync(await file.path());
  }
  async function review(name, freq) {
    if (freq) {
      await page.locator('input[type=file]').setInputFiles({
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
  await layout('monitor-PC');
  await button('录制当前练唱').click();
  await button('停止并保存录音').getByText('00:01').waitFor();
  await button('清空音高曲线').click();
  await button('重置音域').click();
  await button('停止并保存录音').click();
  await page.getByText(/已保存：练唱录音/).waitFor();
  await button('停止检测').click();
  await button('存档与复盘').click();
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
    await layout('monitor-' + width);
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
  await button('重解析并另存').click();
  await page.getByRole('heading', {name: 'offline-test · 重解析', exact: true}).waitFor();
  await page.waitForFunction(() => document.querySelector('audio')?.readyState === 4);
  assert.ok((await download('导出 WAV', '.wav')).equals(tone(659.255)));
  await button('返回列表').click();
  for (const name of ['offline-test', 'offline-test · 重解析']) {
    await page.getByRole('heading', {name, exact: true}).waitFor();
  }
  for (const req of canceledMedia) {
    assert.equal(req.url(), played.src);
    const tail = completedMedia.find(r => r.url() === req.url() && /^bytes=[1-9]\d*-$/.test(r.headers().range));
    assert.ok(tail, 'No resumed local WAV range');
    const res = await tail.response();
    assert.equal(res.status(), 206);
    const offset = Number(tail.headers().range.slice(6, -1));
    assert.equal(res.headers()['content-range'], 'bytes ' + offset + '-' + (wav.length - 1) + '/' + wav.length);
    console.log('Local WAV resumed at byte', offset, 'and played to end', played.end);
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
