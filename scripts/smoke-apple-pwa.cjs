// 桌面浏览器的 PWA 预检。使用临时存储、合成 WAV 和本地 dist，不打开麦克风。
// 从仓库根目录运行 node scripts/smoke-apple-pwa.cjs，需 Playwright、Chromium 和 WebKit。
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

function makeWav() {
  const rate = 48000, samples = 2 * rate;
  const data = Buffer.alloc(44 + samples * 2);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  }
  return data;
}

const wav = makeWav();
// 仅查询本次生成的一条合成录音。Blob.size 也可能与实际读到的字节数不同。
async function savedBytes(page) {
  const stored = await page.evaluate(async () => {
    const request = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await request(indexedDB.open('vocalscope-db'));
    try {
      const values = {};
      for (const key of ['recordings_frames', 'recordings_audio']) {
        const records = await request(db.transaction(key).objectStore(key).getAll());
        if (records.length !== 1) throw new Error(key + ': expected one entry, found ' + records.length);
        const data = await records[0].arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
        values[key] = { size: records[0].size, bytes: data.byteLength, hash: Array.from(hash).join('.') };
      }
      return values;
    } finally {
      db.close();
    }
  });
  for (const [key, blob] of Object.entries(stored)) console.log(key, 'size', blob.size, 'read', blob.bytes);
  return stored;
}

const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const entry = page => page.getByRole('heading', { name: 'pwa-tone', exact: true });

async function download(page, name, extension) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  assert.ok(file.suggestedFilename().endsWith(extension), file.suggestedFilename());
  return fs.readFile(await file.path());
}

async function offlineStart(page, origin) {
  const ready = () => page.getByText('SwiftF0 AI', { exact: true }).first().waitFor();
  await page.goto(origin);
  await ready();
  const info = await page.evaluate(async () => {
    const manifest = document.querySelector('link[rel="manifest"]');
    const { display, start_url, scope, icons } = await (await fetch(manifest.href)).json();
    const appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
    const keys = [appleIcon.href, ...icons.map(icon => new URL(icon.src, manifest.href).href)];
    const sizes = await Promise.all(keys.map(async url => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }));
    return { display, start_url, scope, sizes, secure: isSecureContext,
      mic: !!navigator.mediaDevices?.getUserMedia, webAudio: !!(window.AudioContext || window.webkitAudioContext),
      worklet: !!window.AudioWorkletNode };
  });
  console.log('PWA', JSON.stringify(info));
  assert.ok(info.secure);
  assert.equal(info.display, 'standalone');
  for (const link of [info.start_url, info.scope]) assert.equal(new URL(link, origin).href, origin);
  assert.deepEqual(info.sizes, [[192, 192], [192, 192], [512, 512]]);
  await page.evaluate(() => {
    const signal = AbortSignal.timeout(15000);
    return new Promise((resolve, reject) => {
      signal.onabort = () => reject(new Error('Service worker activation timed out'));
      navigator.serviceWorker.ready.then(reg => {
        const worker = reg.active;
        if (!worker) return reject(new Error('Missing active worker'));
        const check = () => {
          if (worker.state === 'activated') resolve(true);
          if (worker.state === 'redundant') reject(new Error('Service worker installation failed'));
        };
        worker.addEventListener('statechange', check);
        check();
      }, reject);
    });
  });
  // 首个页面可能未被接管，离开后在断网状态从启动 URL 重新导航。
  await page.goto('about:blank');
  await page.context().setOffline(true);
  const launch = await page.goto(origin);
  assert.ok(launch.ok(), 'offline start');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ready();
  const results = await page.evaluate(async () => {
    const urls = ['models/swiftf0.onnx', 'ort/ort-wasm-simd-threaded.wasm',
      'ort/ort-wasm-simd-threaded.mjs', 'worklets/vocal-processor.js'];
    return Promise.all(urls.map(async url => {
      const response = await fetch(url);
      return [url, response.ok, (await response.arrayBuffer()).byteLength];
    }));
  });
  for (const [url, ok, bytes] of results) {
    assert.ok(ok, url);
    assert.equal(bytes, (await fs.stat(path.join('dist', url))).size, url);
  }
  console.log('Offline reload, SwiftF0 and four assets OK');
}

async function navigation(page) {
  for (const [width, height] of [[320, 568], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    for (const name of ['实时检测', '校准与音域', '开声练习', '存档与复盘']) {
      const tab = page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true });
      await tab.click();
      assert.equal(await tab.getAttribute('aria-current'), 'page', name);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const [full, view] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(full <= view, name + ' ' + width + ': ' + full + ' > ' + view);
      const micBox = await button(page, '开始检测').boundingBox();
      const recBox = await button(page, '录制当前练唱').boundingBox();
      assert.ok(micBox && micBox.height >= 40 && micBox.x + micBox.width <= width, 'mic visible ' + width);
      assert.ok(recBox && recBox.height >= 40 && recBox.x + recBox.width <= width, 'record visible ' + width);
    }
    console.log('Navigation OK', width, height);
  }
  // 验证放大字体（模拟辅助功能大字号）下导航与主控不溢出且可到达焦点
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
  try {
    const [full, view] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(full <= view, 'large font overflow: ' + full + ' > ' + view);
    await button(page, '开始检测').focus();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('开始检测')), true);
  } finally {
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  }
}

async function restore(page, buffer, expected) {
  page.once('dialog', dialog => dialog.accept());
  await page.getByLabel('选择录音备份').setInputFiles({
    name: 'pwa.vsbackup', mimeType: 'application/octet-stream', buffer,
  });
  await page.getByRole('region', { name: '本机存储' }).getByText(expected).waitFor();
  assert.equal(await entry(page).count(), 1);
}

async function check(browserType, origin, backup) {
  // 用全新的临时用户目录模拟普通浏览，关闭时由 Playwright 清理。Windows WebKit
  // 的非持久上下文无法向 IndexedDB 写入 Blob，不能作为正常存档场景。
  const context = await browserType.launchPersistentContext('', {
    ...devices['iPhone 13'], headless: true,
    channel: browserType === chromium ? process.env.PLAYWRIGHT_CHANNEL : undefined,
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    console.log(browserType.name(), context.browser()?.version());
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 200)); });
    page.on('requestfailed', req => errors.push(req.url().slice(0, 130) + ' ' + req.failure()?.errorText));
    page.on('response', res => { if (res.status() >= 400) errors.push(res.url() + ' ' + res.status()); });
    try {
      await offlineStart(page, origin);
      await navigation(page);
      if (!backup) {
        await page.locator('input[accept*="audio"]').setInputFiles({
          name: 'pwa-tone.wav', mimeType: 'audio/wav', buffer: wav,
        });
        await page.locator('h2').filter({ hasText: 'pwa-tone' }).waitFor();
        await button(page, '返回列表').click();
        await page.getByText(/离线 SwiftF0 AI 分析/).first().waitFor();
        backup = await download(page, '导出备份', '.vsbackup');
        await page.getByRole('region', { name: '本机存储' }).getByText(/已请求下载备份.*确认保存/).waitFor();
        await page.getByRole('region', { name: '本机存储' }).getByText(/添加到主屏幕/).waitFor();
        console.log('Offline WAV analysis and backup OK', backup.length);
      } else {
        await restore(page, backup, '已恢复 1 条，跳过 0 条已有记录。');
        console.log('Cross-browser restore reported one entry');
      }
      const before = await savedBytes(page);
      for (const blob of Object.values(before)) assert.equal(blob.bytes, blob.size);
      await restore(page, backup, '已恢复 0 条，跳过 1 条已有记录。');
      await page.goto('about:blank');
      await page.goto(origin);
      await page.getByText('SwiftF0 AI', { exact: true }).first().waitFor();
      await button(page, '存档与复盘').click();
      await entry(page).waitFor();
      const after = await savedBytes(page);
      await button(page, '逐帧复盘').click();
      const failure = page.getByText(/打开录音失败/);
      await page.locator('h2').filter({ hasText: 'pwa-tone' }).or(failure).waitFor();
      if (await failure.isVisible()) throw new Error(await failure.innerText());
      for (const key of Object.keys(before)) {
        assert.equal(after[key].bytes, before[key].bytes, key + ': byte length changed after reopen');
        assert.equal(after[key].hash, before[key].hash, key + ': content changed after reopen');
      }
      assert.ok((await download(page, '导出 WAV', '.wav')).equals(wav), 'WAV content changed');
      await page.getByText(/已请求下载原声 WAV.*确认保存/).waitFor();
      console.log('Duplicate skipped, offline reload and byte-identical WAV OK');
    } finally {
      if (errors.length) console.error('Page errors', errors.slice(0, 6));
    }
    assert.equal(errors.length, 0);
    return backup;
  } finally {
    await context.close();
  }
}

async function main() {
  const { staticHandler } = await import('./serve.mjs');
  const server = http.createServer(staticHandler(path.resolve('dist')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port + '/';
    const backup = await check(chromium, origin);
    await check(webkit, origin, backup);
    console.log('PASS desktop PWA preflight. iOS microphone, interruptions and Files require a real iPhone.');
  } finally {
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
