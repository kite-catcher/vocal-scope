// 在临时 Edge 配置中导入合成 WAV，检查复盘另存、双向导出和窄屏布局。
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

function singing(frequency, weak) {
  const rate = 48000, n = 4 * rate;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i/rate;
    const phase = 2*Math.PI*frequency*t + .55*Math.sin(2*Math.PI*4*t);
    const level = t>=3.5 ? 0 : weak && t>=1 ? .0005 : .1;
    const x = level*(1+.28*Math.sin(14*t))*(Math.sin(phase) +
      (.55+.12*Math.cos(16*t))*Math.sin(2*phase) + (.35+.1*Math.sin(19*t))*Math.sin(3*phase)
      +.23*Math.sin(4*phase)+.12*Math.sin(5*phase));
    wav.writeInt16LE(Math.round(32767*x), 44+2*i);
  }
  return wav;
}

async function check(page) {
  const origin = 'http://localhost:' + (Number(process.argv[2]) || 4173);
  const errors = [], aborted = [], played = new Set(), complete = [];
  page.setDefaultTimeout(12000);
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('requestfinished', r => { if (r.resourceType()==='media') complete.push(r); });
  page.on('requestfailed', r => {
    if (r.resourceType()==='media' && r.url().startsWith('blob:'+origin+'/') &&
        r.failure().errorText==='net::ERR_ABORTED' && r.headers().range==='bytes=0-') aborted.push(r);
    else errors.push(r.url()+' '+r.failure().errorText);
  });
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status()+' '+r.url()); });
  const button = name => page.getByRole('button', { name, exact:true });
  async function download(name) {
    const transfer = page.waitForEvent('download');
    await button(name).click();
    return fs.readFileSync(await (await transfer).path());
  }
  async function csv() {
    // Edge 可能中止 WAV 预取。逐次播放到末尾并核对续传字节范围。
    const src = await page.locator('audio').evaluate(async el => {
      el.playbackRate = 4;
      await el.play();
      return el.src;
    });
    await page.waitForFunction(() => document.querySelector('audio')?.ended);
    const info = await page.locator('audio').evaluate(el => [el.currentTime,el.duration,el.error?.code ?? 0]);
    assert.deepEqual(info,[4,4,0]);
    played.add(src);
    return (await download('导出 CSV')).toString().split('\n').slice(1).map(l => l.split(','));
  }
  async function layout(label) {
    for (const width of [1440, 390, 360]) {
      await page.setViewportSize({width, height: width===1440 ? 900 : 800});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label+' '+width);
      if (process.env.VS_SCREEN_DIR) await page.screenshot({path:process.env.VS_SCREEN_DIR+'/'+label+'-'+width+'.png'});
    }
  }

  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const stroke = proto.stroke, clear = proto.clearRect, line = proto.lineTo;
    proto.clearRect = function (...args) {
      this.canvas.guide = null;
      return clear.apply(this, args);
    };
    proto.lineTo = function (x,y) {
      if (this.lineWidth === 5 && this.getLineDash().join() === '7,8') {
        this.lastGuide = {x,y};
      }
      return line.call(this,x,y);
    };
    proto.stroke = function (...args) {
      if (this.lineWidth === 5 && this.getLineDash().join() === '7,8') {
        this.canvas.guide = this.lastGuide;
        this.lastGuide = null;
      }
      return stroke.apply(this,args);
    };
  });
  await page.goto(origin);
  await page.getByText('SwiftF0 AI', {exact:true}).first().waitFor();
  await button('存档与复盘').click();
  const original = singing(220, true);
  await page.locator('input[accept*="audio"]').setInputFiles({name:'mixed.wav', mimeType:'audio/wav', buffer:original});
  await page.getByRole('heading', {name:'mixed', exact:true}).waitFor();
  const toggle = page.getByRole('switch',{name:'增强弱声'});
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  const base = await csv();
  await toggle.click();
  await button('重解析并另存').click();
  await page.getByRole('heading', {name:'mixed · 弱声增强', exact:true}).waitFor();
  const enhanced = await csv();
  assert.equal(enhanced.length, base.length);
  let count = 0;
  enhanced.forEach((r,i) => {
    const f = base[i];
    if (f[5]==='1' || r[5]==='0') return assert.deepEqual(r, f);
    count++;
    assert.equal(f[0],r[0]);
    assert.equal(f[7],r[7]);
    assert.ok(+r[0]>=1.02 && +r[0]<3.52 && Math.abs(+r[1]-220)<6);
  });
  assert.ok(count>40, '补检帧数 '+count);
  await page.getByText('智能补检新增 '+(count*.016).toFixed(2)+' 秒音高',{exact:false}).waitFor();
  assert.deepEqual(await download('导出 WAV'), original);
  await layout('weak');
  await button('返回列表').click();
  await page.getByText(/原声 1 份/).first().waitFor();
  await page.getByRole('heading',{name:'mixed',exact:true}).locator('..').locator('..')
    .getByRole('button',{name:'逐帧复盘'}).click();
  await button('重解析并另存').waitFor();
  assert.deepEqual(await csv(), base);
  assert.deepEqual(await download('导出 WAV'), original);
  console.log('PASS: original WAV, CSV, shared recording, recovered',count,'frames, widths 1440/390/360');
  const panel = page.getByRole('region',{name:'参考旋律对照'});
  await panel.getByRole('button',{name:/参考旋律/}).click();
  const file = page.locator('input[aria-label="导入参考清唱"]');
  const ref = singing(330,false);
  await file.setInputFiles({name:'test-reference.wav', mimeType:'audio/wav', buffer:ref});
  await panel.getByText(/test-reference/).waitFor();
  const canvas = page.locator('.roll-stage canvas');
  const guide = async () => {
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    return canvas.evaluate(c=>c.guide);
  };
  const start = await guide();
  assert.ok(start && start.y>0, '参考导轨已绘制');
  await layout('dual');
  const initial = await guide();
  await button('参考降低半音').click();
  const down = await guide();
  assert.ok(down.y > initial.y, '降调时轨迹向下');
  await button('原调').click();
  assert.deepEqual(await guide(),initial);
  await button('还原移调').click();
  assert.deepEqual(await guide(),down);
  for(let i=1;i<12;i++) await button('参考降低半音').click();
  assert.ok(await button('参考降低半音').isDisabled());
  await button('原调').click();
  for(let i=0;i<12;i++) await button('参考升高半音').click();
  assert.ok(await button('参考升高半音').isDisabled());
  await button('原调').click();
  await button('参考延后 0.05 秒').click();
  assert.ok((await guide()).x > initial.x, '延后时轨迹向右');
  await button('归零').click();
  assert.deepEqual(await guide(),initial);
  await button('参考提前 0.05 秒').click();
  await button('试听参考').click();
  const refAudio = page.locator('audio[aria-label="参考原声"]');
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').currentTime>.2);
  const refUrl = await refAudio.evaluate(el=>el.src);
  assert.ok(await page.locator('audio').first().evaluate(el=>el.paused));
  await button('播放录音').click();
  assert.ok(await refAudio.evaluate(el=>el.paused));
  await button('暂停播放').click();
  await button('试听参考').click();
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').ended);
  played.add(refUrl);
  await button('移除参考').click();
  assert.equal(await guide(),null);
  assert.equal(await page.locator('audio').count(),1);
  await panel.getByRole('combobox').selectOption({index:1});
  await panel.getByText(/参考虚线.*mixed/).waitFor();
  assert.ok(await guide(), '存档参考可见');
  await button('参考延后 0.05 秒').click();
  await page.getByRole('slider', {name:'播放进度'}).press('Home');
  await button('试听参考').click();
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').currentTime > .1);
  const savedUrl = await refAudio.evaluate(el=>el.src);
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').paused);
  assert.ok(await refAudio.evaluate(el=>el.currentTime >= 3.95 && el.currentTime <= 4 && !el.error));
  played.add(savedUrl);
  await button('移除参考').click();
  const silence = Buffer.from(ref);
  silence.fill(0,44);
  await file.setInputFiles({name:'silent.wav',mimeType:'audio/wav',buffer:silence});
  await panel.getByText(/没有检测到参考音高/).waitFor();
  assert.equal(await guide(),null);
  assert.deepEqual(await csv(),base);
  await button('返回列表').click();
  await page.getByText(/原声 1 份/).first().waitFor();
  assert.equal(await button('逐帧复盘').count(),2);
  console.log('PASS: reference import/archive, guide moves, ±12 bounds, exclusive playback, cleanup, silent input');
  for (const request of aborted) {
    assert.ok(played.has(request.url()));
    const next = complete.find(r => r.url()===request.url() && /^bytes=[1-9]\d*-$/.test(r.headers().range));
    assert.ok(next, '缺少预取中止后的续传');
    const response = await next.response();
    assert.equal(response.status(),206);
    const start = Number(next.headers().range.slice(6,-1));
    assert.equal(response.headers()['content-range'], 'bytes '+start+'-'+(original.length-1)+'/'+original.length);
  }
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL, headless:true, args:['--mute-audio']});
  try { await check(await browser.newPage({viewport:{width:1440,height:900}})); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
