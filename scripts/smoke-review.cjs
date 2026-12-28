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

// 独立合成多段频率测试信号。实唱与参考的时间、基频均不同。
function steps(semitones, delay, scale) {
  const wav = singing(220,false);
  const levels = [260, 215, 330, 252, 369, 320, 247, 296];
  for(let i=0;i<4*48000;i++) {
    const sec=(i/48000-delay)/scale;
    const index=Math.floor(sec/.38);
    const hz=levels[index];
    const within=sec-index*.38;
    const amp=hz ? Math.max(0,Math.min(1,(within-.025)/.02,(.36-within)/.02)) : 0;
    const phase=2*Math.PI*(hz||0)*2**(semitones/12)*i/48000;
    const signal=Math.sin(phase)+.42*Math.sin(2*phase)+.3*Math.sin(3*phase)+.23*Math.sin(4*phase);
    wav.writeInt16LE(Math.round(amp*10000*signal),44+i*2);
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
  const progress = page.getByRole('slider',{name:'播放进度'});
  const rate = page.getByLabel('播放倍速');
  async function repeatThree(audio,reference) {
    await progress.press('End');
    await button('AB 循环').click();
    const loop = button('循环 2.0–4.0s');
    assert.equal(await loop.count(),1,'末尾开启循环应取最后两秒');
    await rate.selectOption(reference?'0.5':'1');
    await button(reference?'试听参考':'播放录音').click();
    await progress.fill('1');
    await audio.evaluate(el=>{
      el.turns=0;
      let nearEnd=false;
      el.addEventListener('timeupdate',()=>{
        if (el.currentTime>3.5) nearEnd=true;
        else if (nearEnd && el.currentTime>=1.99 && el.currentTime<2.75) {
          el.turns++;
          nearEnd=false;
        }
      });
    });
    const handle=await audio.elementHandle();
    await page.waitForFunction(el=>el.turns>=3 && !el.paused,handle,{timeout:21000});
    assert.equal(await audio.evaluate(el=>el.playbackRate),reference ? .5 : 1);
    await loop.click();
    await page.waitForFunction(el=>el.ended,handle);
    await rate.selectOption('1');
    await handle.dispose();
  }
  await repeatThree(page.locator('audio'),false);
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
  const headerCheck = async width => {
    await page.setViewportSize({width, height:800});
    const actionBoxes = await Promise.all(['重解析并另存','导出 CSV','导出 WAV'].map(name=>button(name).boundingBox()));
    const back = await button('返回列表').boundingBox();
    const title = await page.getByRole('heading',{name:'mixed · 弱声增强',exact:true}).boundingBox();
    const info = await page.getByText(/智能补检新增/).last().boundingBox();
    const panels = await page.getByRole('region',{name:'参考旋律对照'}).count();
    console.log('review geometry',width,panels,actionBoxes.map(r=>[r.y,r.height]));
    assert.equal(panels,1);
    assert.equal(await page.locator('.roll-stage canvas').count(),1);
    assert.ok(actionBoxes.every(r=>Math.abs(r.y-actionBoxes[0].y)<1 && r.height===actionBoxes[0].height && r.height>=44));
    assert.ok(Math.abs((title.y+title.height/2)-(back.y+back.height/2))<1);
    assert.ok(Math.abs(info.x-back.x)<1);
  };
  for (const width of [1440,390,360]) await headerCheck(width);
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
  const shared = panel.getByText(/同一原声 · 分析对照/);
  const ref = singing(330,false);
  await file.setInputFiles({name:'test-reference.wav', mimeType:'audio/wav', buffer:ref});
  await panel.getByText(/test-reference/).waitFor();
  assert.equal(await shared.count(),0);
  await panel.getByText(/暂不评分/).waitFor();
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
  await repeatThree(refAudio,true);
  console.log('PASS: three loops per track, End, seek, shifted reference at 0.5x, disable and end');
  await button('移除参考').click();
  assert.equal(await guide(),null);
  assert.equal(await page.locator('audio').count(),1);
  await panel.getByRole('combobox').selectOption({index:1});
  await panel.getByText(/参考虚线.*mixed/).waitFor();
  assert.equal(await shared.count(),1,'另存的分析引用同一份原声');
  await layout('shared');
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
  assert.equal(await shared.count(),0);
  const silence = Buffer.from(ref);
  silence.fill(0,44);
  await file.setInputFiles({name:'silent.wav',mimeType:'audio/wav',buffer:silence});
  await panel.getByText(/没有检测到参考音高/).waitFor();
  assert.equal(await shared.count(),0);
  assert.equal(await guide(),null);
  assert.deepEqual(await csv(),base);
  await button('返回列表').click();
  await page.getByText(/原声 1 份/).first().waitFor();
  assert.equal(await button('逐帧复盘').count(),2);
  console.log('PASS: reference import/archive, guide moves, ±12 bounds, exclusive playback, cleanup, silent input');
  const takeName = '同一句的练习记录 · 保持原音频和标题的长名称测试';
  await page.locator('input[accept*="audio"]').setInputFiles({
    name:takeName+'.wav', mimeType:'audio/wav', buffer:steps(-4,.56,1.08)
  });
  await page.getByRole('heading',{name:takeName,exact:true}).waitFor();
  const longTitle = await page.getByRole('heading',{name:takeName,exact:true}).boundingBox();
  const back = await button('返回列表').boundingBox();
  assert.ok(longTitle.x>back.x+back.width && longTitle.x+longTitle.width<=360);
  const takeCsv = await csv();
  const expand = panel.getByRole('button',{name:/参考旋律/});
  await expand.click();
  const evaluation = panel.getByRole('region',{name:'音准评价'});
  const metrics = async () => (await evaluation.locator('dd').allTextContents()).map(parseFloat);
  for (const [key, expected] of [[0,'实唱低 4 个半音'], [8,'实唱低 1 个八度']]) {
    await file.setInputFiles({name:'对照清唱.wav',mimeType:'audio/wav',buffer:steps(key,.08,1)});
    await evaluation.getByText(expected,{exact:true}).waitFor();
    assert.equal(await expand.getAttribute('aria-expanded'),'false');
    const [raw, shifted, coverage] = await metrics();
    console.log(expected, {raw,shifted,coverage});
    assert.ok(raw<5 && shifted>85 && coverage>=shifted);
    assert.ok(await guide());
    assert.ok((await canvas.boundingBox()).y < 400);
    await button('全曲').click();
    await layout(key ? 'octave':'compare');
    await expand.click();
    await button('原调').click();
    assert.equal((await metrics())[1],raw);
    await button('恢复自动').click();
    assert.equal((await metrics())[1],shifted);
    await button('关闭自动对齐').click();
    await button('应用自动对齐').click();
    assert.equal((await metrics())[1],shifted);
    await layout(key ? 'octave-open':'compare-open');
  }
  await page.getByRole('slider',{name:'播放进度'}).press('Home');
  await button('试听参考').click();
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').currentTime>.15);
  const autoAudio = await refAudio.evaluate(el=>el.src);
  const delta = await page.evaluate(()=>Number(document.querySelector('[aria-label="播放进度"]').value)
    -document.querySelector('audio[aria-label="参考原声"]').currentTime);
  assert.ok(delta>.3 && delta<.7, '对齐后的参考播放头偏移 '+delta);
  await page.waitForFunction(()=>document.querySelector('audio[aria-label="参考原声"]').paused);
  played.add(autoAudio);
  await button('移除参考').click();
  assert.deepEqual(await csv(), takeCsv);
  console.log('PASS: aligned audio, original pitch, automatic shifts and octave, score reset, unchanged take');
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
