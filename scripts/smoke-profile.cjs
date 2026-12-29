// 在已构建的 dist 上验证两页校准。每轮用新的浏览器上下文，不打开用户的配置。
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const key = 'vocalscope_profiles_v1';
const slider = p => p.getByLabel('真假声判定微调');
const edit = (p, value) => slider(p).fill(String(value));
const ready = p => p.getByText('SwiftF0 AI', {exact:true}).first().waitFor();

async function pendingSave(browser, url) {
  const context = await browser.newContext();
  try {
    const p = await context.newPage();
    await p.addInitScript(() => {
      const request = navigator.locks.request.bind(navigator.locks);
      const release = new Promise(resolve => window.resumeSave = resolve);
      navigator.locks.request = async (name, ...args) => {
        if (name === 'vocalscope-profile-writer') {
          window.saving = true;
          await release;
        }
        return request(name, ...args);
      };
    });
    await p.goto(url);
    await ready(p);
    await p.getByRole('button',{name:'校准与音域',exact:true}).first().click();
    await edit(p, 7);
    await p.waitForFunction(() => window.saving);
    assert.equal(await p.evaluate(() => window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),
      false, '等待写锁时应保护尚未保存的校准');
    await p.evaluate(() => window.resumeSave());
    await p.waitForFunction(k => JSON.parse(localStorage.getItem(k) || '[]')[0]?.registerBias === .07, key);
    await p.waitForFunction(() => window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
    console.log('PASS 等待写锁期间离页保护，保存后解除');

    // 旧版本只写原键。刷新后仍有差异时，不能永久锁死正常档案或直接放行写入。
    await p.evaluate(k => {
      const rows = JSON.parse(localStorage.getItem(k));
      rows[1].registerBias = .17;
      localStorage.setItem(k, JSON.stringify(rows));
    }, key);
    await p.reload();
    await ready(p);
    await p.evaluate(() => window.resumeSave());
    await p.getByRole('button',{name:'校准与音域',exact:true}).first().click();
    await edit(p, 9);
    const retry = p.getByRole('button',{name:'重试保存',exact:true});
    await retry.waitFor({timeout:5000});
    const values = () => p.evaluate(k => JSON.parse(localStorage.getItem(k)).slice(0,2).map(x=>x.registerBias),key);
    assert.deepEqual(await values(), [.07,.17]);
    const confirm = async accept => {
      const dialog = p.waitForEvent('dialog',{timeout:3000});
      const click = retry.click();
      const prompt = await dialog;
      assert.match(prompt.message(),/核对/);
      if (accept) await prompt.accept();
      else await prompt.dismiss();
      await click;
    };
    await confirm(false);
    assert.deepEqual(await values(), [.07,.17]);
    assert.equal(await p.evaluate(() => window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
    await confirm(true);
    await retry.waitFor({state:'hidden',timeout:5000});
    assert.deepEqual(await values(), [.09,.17]);
    console.log('PASS 旧版写入不一致时保留草稿，取消不写入，核对后合并');
  } finally {
    await context.close();
  }
}

async function failedSaves(browser, url) {
  const context = await browser.newContext();
  try {
    const p = await context.newPage();
    await p.goto(url);
    await ready(p);
    await p.getByRole('button',{name:'校准与音域',exact:true}).first().click();
    await p.evaluate(k => {
      const set = Storage.prototype.setItem;
      window.refused = 0;
      Storage.prototype.setItem = function(key, value) {
        if (key === k && window.refused < 2) {
          ++window.refused;
          throw new DOMException('空间不足','QuotaExceededError');
        }
        return set.call(this,key,value);
      };
    }, key);
    const retry = p.getByRole('button',{name:'重试保存',exact:true});
    await edit(p, 7);
    await retry.waitFor();
    await p.locator('button[aria-pressed=false]').filter({hasText:'男高音'}).first().click();
    await edit(p, 13);
    await p.waitForFunction(() => window.refused === 2);
    await retry.click();
    await p.waitForFunction(k => !!localStorage.getItem(k), key);
    await p.getByRole('alert').filter({hasText:'男高音'}).waitFor({timeout:3000});
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].registerBias,key),.07);
    await retry.click();
    await retry.waitFor({state:'hidden',timeout:3000});
    await p.reload();
    await ready(p);
    assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).slice(0,2).map(r=>r.registerBias),key),[.07,.13]);
    console.log('PASS 两声部分别写入失败后依次重试，刷新保留两份校准');
  } finally {
    await context.close();
  }
}

async function runRound(browser, url, mode, reverse) {
  const context = await browser.newContext({viewport:{width:1440, height:940}});
  const errors = [];
  try {
    const pages = [];
    for (const i of [0,1]) {
      const p = await context.newPage();
      p.setDefaultTimeout(15000);
      p.on('pageerror', e => errors.push(e.message));
      const disable = mode === 'IndexedDB' || (mode === 'mixed' && i === 1);
      await p.addInitScript(({key, disable}) => {
        if (disable) Object.defineProperty(navigator,'locks',{value:undefined});
        window.biases = () => {
          const rows = JSON.parse(localStorage.getItem(key) || '[]');
          return ['preset-male','preset-male-high'].map(id =>
            Math.round(rows.find(p => p.id === id)?.registerBias * 100));
        };
      }, {key, disable});
      await p.goto(url);
      await ready(p);
      assert.equal(await p.evaluate(() => !!navigator.locks), !disable);
      await p.getByRole('button',{name:'校准与音域',exact:true}).first().click();
      pages.push(p);
    }
    const [a,b] = reverse ? pages.reverse() : pages;
    await b.locator('button[aria-pressed=false]').filter({hasText:'男高音'}).first().click();
    await edit(a, 7);
    await b.waitForFunction(() => window.biases()[0] === 7);
    await edit(b, 13);
    await a.waitForFunction(() => window.biases()[1] === 13);
    assert.deepEqual(await a.evaluate(() => window.biases()), [7,13]);

    const edits = [() => edit(a, -9), () => edit(b, -11)];
    await Promise.all((reverse ? edits.reverse() : edits).map(change => change()));
    for (const p of pages) {
      await p.waitForFunction(() => {
        const [male, high] = window.biases();
        return male === -9 && high === -11;
      });
      assert.equal(await p.getByRole('button',{name:'重试保存'}).count(), 0);
    }
    for (const p of pages) {
      await p.reload();
      await ready(p);
      assert.deepEqual(await p.evaluate(() => window.biases()), [-9,-11]);
    }
    assert.deepEqual(errors, []);
  } catch (err) {
    for (const p of context.pages()) {
      if (!p.isClosed()) console.error('校准值', await p.evaluate(() => window.biases?.()));
    }
    throw err;
  } finally {
    await context.close();
  }
}

async function main() {
  const rounds = Number(process.argv[2] || 20);
  assert(Number.isSafeInteger(rounds) && rounds > 0, '每组轮数须为正整数');
  const { staticHandler } = await import('./serve.mjs');
  const server = http.createServer(staticHandler(path.resolve(__dirname, '../dist')));
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless:true});
    const url = 'http://127.0.0.1:' + server.address().port;
    await failedSaves(browser, url);
    await pendingSave(browser, url);
    for (const mode of ['Web Locks','IndexedDB','mixed']) {
      for (let i = 0; i < rounds; ++i) {
        await runRound(browser, url, mode, i % 2 === 1);
        console.log('PASS',mode,i + 1,'双页写入并刷新');
      }
    }
  } finally {
    server.close();
    if (browser) await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
