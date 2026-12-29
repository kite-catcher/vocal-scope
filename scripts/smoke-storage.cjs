// Runs the real IndexedDB implementation at a disposable loopback origin. Never opens an app profile.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('node:http');
const assert = require('node:assert/strict');
const { once } = require('node:events');

async function seed(broken) {
  const open = indexedDB.open('vocalscope-db', 1);
  open.onupgradeneeded = () => {
    const store = open.result.createObjectStore('recordings', { keyPath: 'id' });
    store.createIndex('by-date', 'createdAt');
    const tone = {
      timeSec: 0, frequencyHz: 440, midiFloat: 69, noteName: 'A4', cents: 0, voiced: true,
      confidence: .95, loudnessDb: -12, engine: 'swiftf0',
      register: { register: 'chest', labelZh: '真声', subLabelZh: '参考', chestRatio: .92,
        headRatio: .08, closureScore: 71, breathinessScore: 22, confidence: .9 },
      acoustics: { rmsDb: -13, h1h2Db: 3, h1h2RobustDb: 4, harmonicEnergyRatioDb: 2,
        upperHarmonicRatioDb: -8, spectralTiltDbPerOct: -5, alphaRatioDb: -6, highBandRatioDb: -18,
        hnrDb: 21, cppDb: 1.1, spectralCentroidHz: 1300, harmonicsDb: [-10, -14, -21] }
    };
    const record = {
      title: 'WAV 样本', note: '旧备注', sampleRate: 48000, durationSec: 1, minMidi: 3,
      frames: Array.from({length: 11}, (_, i) => ({ ...tone, timeSec: i * .016 }))
    };
    const data = new Uint8Array(44 + 96_000);
    data.set([82,73,70,70]);
    data.set([87,65,86,69], 8);
    data[data.length - 1] = 121;
    store.add({ ...record, id: 'live-1', createdAt: 1, durationSec: 99, audioBlob: new Blob([data], {type: 'audio/wav'}) });
    store.add({ ...record, id: 'no-audio', createdAt: 2 });
    store.add({ ...record, id: 'raw-only', createdAt: 3, audioBlob: new Blob([data]), frames: [] });
    if (broken) store.add({ ...record, id: 'z-broken', createdAt: 4, frames: null });
  };
  await new Promise((resolve, reject) => {
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  });
}

async function checkMigration() {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const s = window.store;
  const txs = [];
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    txs.push({ stores: [...tx.objectStoreNames], mode: tx.mode, durability: tx.durability });
    return tx;
  };
  const original = await s.listRecordings();
  check(original.length === 3 && original[0].id === 'raw-only', '保留旧记录顺序与无曲线存档');
  check(original.every(m => !('frames' in m) && !('audioBlob' in m)), '列表不反序列化曲线或录音');
  check(txs.at(-1).stores.join() === 'recordings_meta', '列表只访问元数据表');
  check(original[2].frameCount === 11 && original[2].durationSec === 1 && original[2].minMidi === 69,
    '旧摘要按稳定音域和原声时长重算');
  check((await s.loadRecording('raw-only')).frames.length === 0, '无曲线存档可读');
  check(!(await s.loadRecording('no-audio')).audioId, '无原声存档可读');
  const detail = await s.loadRecording('live-1');
  check(!txs.at(-1).stores.includes('recordings_audio') && !detail.audioBlob &&
    detail.frames.length === 11 && detail.frames[0].acoustics.harmonicsDb[1] === -14, '详情按需读取曲线');
  check(await (await s.loadAudio(detail.audioId)).slice(-1).arrayBuffer().then(b => new Uint8Array(b)[0] === 121),
    '原声完整');
  await s.updateRecordingNote('live-1', '只写备注');
  check(txs.at(-1).stores.join() === 'recordings_meta' && txs.at(-1).durability === 'strict', '备注不重写曲线与音频');
  await s.saveRecording({ ...detail, id: 'review-2', title: '新解析', createdAt: 4 });
  check(txs.at(-1).durability === 'strict', '严格提交');
  const replay = await s.loadRecording('review-2');
  check(replay.audioId === detail.audioId, '共享原声');
  const usage = await s.getRecordingStorage();
  check(usage.audioCount === 2 && usage.audioBytes === 192088 && usage.frameCount === 33, '按实际引用汇总');
  Object.defineProperty(navigator.storage, 'estimate', {
    configurable: true, value: async () => ({usage: 99 * 1024 ** 2, quota: 100 * 1024 ** 2})
  });
  check((await s.getRecordingStorage()).lowSpace, '配额不足预警');
  delete navigator.storage.estimate;
  const before = await s.listRecordings();
  let rejected = false;
  try { await s.saveRecording({ ...detail, id: 'bad', audioId: 'does-not-exist' }); }
  catch { rejected = true; }
  check(rejected && JSON.stringify(await s.listRecordings()) === JSON.stringify(before), '拒绝孤立引用且无部分写入');
  const backup = await s.createRecordingBackup();
  check(backup.size > usage.audioBytes && backup.size < usage.audioBytes + 70000, '原声二进制只备份一次');
  await s.deleteRecording('live-1');
  check((await s.loadAudio(detail.audioId)).size === 96044, '删除一个引用保留音频');
  await s.deleteRecording('review-2');
  rejected = false;
  try { await s.loadAudio(detail.audioId); } catch { rejected = true; }
  check(rejected, '最后一个引用删除后回收音频');
  const without = await s.listRecordings();
  check(await backup.slice(0, 13).text() === 'VocalScope/1\n', '旧版备份文件头不变');
  const lastByte = new Uint8Array(await backup.slice(-1).arrayBuffer());
  lastByte[0] ^= 1; // 固定替换字符可能与原字节相同。
  for (const invalid of [new Blob(['bad']), backup.slice(0, -1), new Blob([backup.slice(0, -1), lastByte])]) {
    rejected = false;
    try { await s.restoreRecordingBackup(invalid); } catch { rejected = true; }
    check(rejected && JSON.stringify(await s.listRecordings()) === JSON.stringify(without),
      '无效、截断或被改动的备份应整批拒绝');
  }
  const restored = await s.restoreRecordingBackup(backup);
  check(restored.restored === 2 && restored.skipped === 2, '跳过现有记录，恢复删除的原件与重解析');
  const record = await s.loadRecording('live-1');
  check(record.note === '只写备注' && record.frames.length === 11 && record.audioId === (await s.loadRecording('review-2')).audioId,
    '恢复备注、帧和共享关系');
  await s.updateRecordingNote('live-1', '新备注');
  const repeat = await s.restoreRecordingBackup(backup);
  check(!repeat.restored && repeat.skipped === 4 && (await s.loadRecording('live-1')).note === '新备注',
    '重复恢复不覆盖当前记录');
  await s.deleteRecording('review-2');
  await s.restoreRecordingBackup(backup);
  check((await s.loadRecording('review-2')).audioId === record.audioId &&
    (await s.getRecordingStorage()).audioCount === 2, '部分恢复时复用现有同源音频');
  for (const m of await s.listRecordings()) await s.deleteRecording(m.id);
  check((await s.getRecordingStorage()).audioBytes === 0, '删除全部记录后无孤儿原声');
  // 模拟恢复到第二条曲线时空间不足，检查元数据、曲线、共享音频全部回滚。
  const add = IDBObjectStore.prototype.add;
  let writes = 0;
  IDBObjectStore.prototype.add = function (...args) {
    if (this.name === 'recordings_frames' && ++writes === 2) throw new DOMException('空间不足', 'QuotaExceededError');
    return add.apply(this, args);
  };
  rejected = false;
  try { await s.restoreRecordingBackup(backup); } catch { rejected = true; }
  finally { IDBObjectStore.prototype.add = add; }
  check(rejected && writes === 2 && !(await s.listRecordings()).length, '写入中断时整批回滚');
  const full = await s.restoreRecordingBackup(backup);
  check(full.restored === 4 && (await s.getRecordingStorage()).audioBytes === 192088, '全量恢复');
  const detail2 = await s.loadRecording('live-1');
  check(new Uint8Array(await (await s.loadAudio(detail2.audioId)).arrayBuffer()).at(-1) === 121, '恢复音频末字节');
  const { audioId, ...newRec } = detail2;
  const audioBlob = await s.loadAudio(audioId);
  await s.saveRecording({ ...newRec, id: 'live-5', frames: [], audioBlob });
  const saved = await s.loadRecording('live-5');
  let duplicate;
  try { await s.saveRecording({ ...newRec, id:'live-5', audioBlob:new Blob(['different']) }); }
  catch (error) { duplicate = error; }
  check(duplicate?.message.includes('录音编号') && !(await s.loadRecording('live-5')).frames.length,
    '同键新建不能覆盖原声或曲线');
  const separate = await s.createRecording({ ...newRec, id:'live-5', audioBlob });
  check(separate.id.startsWith('live-') && separate.id !== saved.id && separate.audioId !== saved.audioId,
    '仅新建冲突可换号，使用独立原声');
  await s.deleteRecording(separate.id);
  await s.updateAnalysis({ ...saved, frames:newRec.frames });
  check((await s.loadRecording('live-5')).audioId === saved.audioId && (await s.getRecordingStorage()).audioCount === 3,
    '先存原声再存帧，不增加音频副本');
  const temp = await s.saveRecording({...newRec,id:'analysis',frames:[],audioBlob});
  const prior = await s.loadRecording('analysis');
  check(temp?.audioId && temp.audioId === prior.audioId, '新原声需要返回已提交的 ID');
  await s.updateRecordingNote('analysis','另一页刚刚更新');
  const changed = await s.updateAnalysis({...prior,title:'旧标题',durationSec:99,frames:detail2.frames});
  check(changed.note === '另一页刚刚更新' && changed.durationSec === prior.durationSec &&
    changed.title === prior.title && changed.frameCount === 11, '只提交分析字段，保留新备注、标题和原时长');
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === 'recordings_frames') throw new DOMException('模拟曲线失败','QuotaExceededError');
    return put.apply(this,args);
  };
  let failure;
  try { await s.updateAnalysis(prior); } catch(e) { failure=e; }
  finally { IDBObjectStore.prototype.put = put; }
  const rolled = await s.loadRecording('analysis');
  check(failure?.name === 'QuotaExceededError' && rolled.frameCount===11 && rolled.frames.length===11,
    '曲线失败必须回滚元数据与帧');
  const stale = async () => {
    try { await s.updateAnalysis(prior); } catch(e) { return e.message.includes('变更'); }
    return false;
  };
  await s.deleteRecording('analysis');
  check(await stale() && !(await s.listRecordings()).some(r=>r.id==='analysis'), '旧页面不能复活已删除原声');
  const replacement = await s.saveRecording({...newRec,id:'analysis',audioBlob});
  check(replacement.audioId!==prior.audioId && await stale(), '同 ID 换原声时拒绝旧分析');
  await s.deleteRecording('analysis');
  const silent = await s.loadRecording('no-audio');
  check(!(await s.updateAnalysis(silent)).audioId,'无原声旧档可以更新曲线');
  // 任一步同步失败，事务内此前排队的请求也会被中止，不能留下未捕获的拒绝。
  for (const [table, method] of [['recordings_audio','add'], ['recordings_meta','add'], ['recordings_frames','add']]) {
    const write = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (this.name === table) throw new DOMException('空间不足', 'QuotaExceededError');
      return write.apply(this, args);
    };
    let saveError;
    try { await s.saveRecording({ ...newRec, id: 'live-interrupted', audioBlob }); }
    catch (e) { saveError = e; }
    finally { IDBObjectStore.prototype[method] = write; }
    check(saveError?.name === 'QuotaExceededError' && !(await s.listRecordings()).some(m => m.id === 'live-interrupted'),
      table + ' 写入失败原子回滚且保留可重试原因');
  }
  // 从系统文件选择器获得的备份通常是 File，而非内存 Blob。
  const actual = new File([backup], 'test.vsbackup', {type: 'application/octet-stream'});
  check((await s.restoreRecordingBackup(actual)).skipped === 4, '可重新读取 File 备份');
  // 不等待异步校验，模拟在恢复过程中编辑备注。后发写入必须排在恢复提交之后。
  await s.deleteRecording('review-2');
  const operations = await Promise.allSettled([
    s.restoreRecordingBackup(actual),
    s.updateRecordingNote('review-2', '恢复后的备注'),
    s.restoreRecordingBackup(new Blob(['broken'])),
    s.updateRecordingNote('live-1', '异常后仍可写入'),
  ]);
  check(operations.map(x => x.status).join() === 'fulfilled,fulfilled,rejected,fulfilled', '恢复与备注按调用顺序提交，失败不阻塞后续写入');
  check((await s.loadRecording('review-2')).note === '恢复后的备注' &&
    (await s.loadRecording('live-1')).note === '异常后仍可写入', '恢复不覆盖后发备注');
  return (await indexedDB.databases()).find(db => db.name === 'vocalscope-db')?.version;
}

async function checkRollback() {
  let rejected = false;
  try { await window.store.listRecordings(); } catch { rejected = true; }
  if (!rejected) throw new Error('损坏记录应中止整次迁移');
  const open = indexedDB.open('vocalscope-db');
  return new Promise((resolve, reject) => {
    open.onsuccess = () => {
      const db = open.result;
      if (db.version !== 1 || !db.objectStoreNames.contains('recordings')) {
        reject(new Error('迁移失败后没有保留原版数据库'));
        db.close();
        return;
      }
      const count = db.transaction('recordings').objectStore('recordings').count();
      count.onsuccess = () => { resolve([db.version, ...db.objectStoreNames, count.result]); db.close(); };
      count.onerror = () => reject(count.error);
    };
    open.onerror = () => reject(open.error);
  });
}

async function seedStress() {
  const s = window.store;
  const original = await s.loadRecording('live-1');
  const { audioId, ...fields } = original;
  const raw = new Uint8Array(17_280_044);
  raw.set(new Uint8Array(await (await s.loadAudio(audioId)).arrayBuffer()));
  const frames = Array.from({length: 11250}, (_, i) => ({ ...original.frames[0], timeSec: i * .016 }));
  for (const m of await s.listRecordings()) await s.deleteRecording(m.id);
  for (let i = 0; i < 20; i++) {
    raw[44] = i;
    await s.saveRecording({ ...fields, id: 'live-' + i, createdAt: i, frames, durationSec: 180,
      audioBlob: new Blob([raw], {type: 'audio/wav'}) });
  }
}

async function stress() {
  const s = window.store;
  const start = performance.now();
  const list = await s.listRecordings();
  const listMs = performance.now() - start;
  if (list.length !== 20 || list.some(m => m.frameCount !== 11250 || m.audioBytes !== 17280044)) {
    throw new Error('长录音列表不完整');
  }
  const startBackup = performance.now();
  const archive = await s.createRecordingBackup();
  const backupMs = performance.now() - startBackup;
  for (const m of list) await s.deleteRecording(m.id);
  const startRestore = performance.now();
  const result = await s.restoreRecordingBackup(new File([archive], 'long.vsbackup'));
  const restoreMs = performance.now() - startRestore;
  const usage = await s.getRecordingStorage();
  if (result.restored !== 20 || usage.frameCount !== 225000 || usage.audioBytes !== 345600880) {
    throw new Error('压力测试还原失败');
  }
  for (const rec of await s.listRecordings()) {
    const raw = await s.loadAudio(rec.audioId);
    if (new Uint8Array(await raw.slice(44, 45).arrayBuffer())[0] !== rec.createdAt) throw new Error('原声错位');
  }
  return { listMs, backupMs, restoreMs, bytes: archive.size, frames: usage.frameCount, audioBytes: usage.audioBytes };
}

(async () => {
  const { build } = await import('vite');
  const bundle = await build({
    configFile: false, logLevel: 'error',
    build: { write: false, minify: false, lib: {
      entry: 'src/storage/recordingStore.ts', name: 'store', formats: ['iife']
    }}
  });
  const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find(x => x.type === 'chunk').code;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><meta charset="utf-8">');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, headless: true });
    try {
      for (const broken of [false, true]) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto('http://127.0.0.1:' + server.address().port);
        await page.addScriptTag({ content: code });
        await page.evaluate(seed, broken);
        if (broken) assert.deepEqual(await page.evaluate(checkRollback), [1, 'recordings', 4]);
        else assert.equal(await page.evaluate(checkMigration), 2);
        if (!broken) {
          const second = await context.newPage();
          await second.goto(page.url());
          await second.addScriptTag({ content: code });
          // 暂停第一个标签页的文件读取，在第二个标签页尝试更新即将恢复的记录。
          await page.evaluate(async () => {
            const s = window.store;
            const backup = await s.createRecordingBackup();
            await s.deleteRecording('review-2');
            const read = backup.slice.bind(backup);
            const gate = new Promise(resolve => { window.resumeRead = resolve; });
            backup.slice = (...args) => {
              const piece = read(...args);
              backup.slice = read;
              piece.text = async () => { window.readStarted = true; await gate; return read(...args).text(); };
              return piece;
            };
            window.restore = s.restoreRecordingBackup(backup);
          });
          await page.waitForFunction(() => window.readStarted);
          await second.evaluate(() => {
            window.pendingNote = window.store.updateRecordingNote('review-2', '跨页备注');
          });
          await second.waitForFunction(async () => (await navigator.locks.query()).pending
            .some(item => item.name === 'vocalscope-recording-writer'), undefined, {timeout: 5000});
          await page.evaluate(() => { window.resumeRead(); return window.restore; });
          await second.evaluate(() => window.pendingNote);
          assert.equal(await page.evaluate(async () => (await window.store.loadRecording('review-2')).note), '跨页备注');
          await second.close();
          console.log('PASS: same-page write order, error recovery and cross-tab exclusion');
        }
        if (!broken && process.argv.includes('--stress')) {
          await page.evaluate(seedStress);
          await page.reload();
          await page.addScriptTag({ content: code });
          console.log('PASS: 20 × 180 s synthetic storage', await page.evaluate(stress));
        }
        await context.close();
        assert.deepEqual(errors, []);
        console.log(broken ? 'PASS: v1 rollback' : 'PASS: v1 migration, lazy reads, audio lifetime, backup and restore');
      }
    } finally { await browser.close(); }
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
