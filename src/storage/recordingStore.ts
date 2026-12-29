import { Capacitor, registerPlugin } from '@capacitor/core';
import { archiveDuration } from '../audio/session';
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type OpenDBCallbacks } from 'idb';
import type { PitchFrame, PracticeRecording, VocalRegister } from '../audio/types';
import { StableRange } from '../audio/dsp/stableRange';
import { midiToNoteInfo } from '../audio/musicTheory';
import { encodeBackup, decodeBackup, sameAudio, type Snapshot } from './recordingBackup';

export type RecordingMeta = Omit<PracticeRecording, 'frames' | 'audioBlob'> & {
  audioId?: string;
  audioBytes: number;
  frameCount: number;
  frameBytes: number;
};
export type RecordingDetail = PracticeRecording & { audioId?: string };

const stores = ['recordings_meta', 'recordings_frames', 'recordings_audio'] as const;
interface VocalScopeDB extends DBSchema {
  recordings: { key: string; value: PracticeRecording }; // 仅 v1 迁移使用
  recordings_meta: {
    key: string;
    value: RecordingMeta;
    indexes: { 'by-date': number; 'by-audio': string };
  };
  recordings_frames: { key: string; value: Blob };
  recordings_audio: { key: string; value: Blob };
}

let dbPromise: Promise<IDBPDatabase<VocalScopeDB>> | undefined;

function abortActive(tx: Pick<IDBTransaction, 'abort' | 'error'>) {
  if (tx.error) return;
  try { tx.abort(); }
  catch (error) {
    // IndexedDB 可能已因同一个失败请求自动回滚。保留触发回滚的原始错误。
    if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
  }
}

function randomId() {
  // 创建录音时就分配独立原声 ID，避免在同毫秒或跨设备恢复时依赖录音标题及时间。
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
}

type RecordingKind = 'live' | 'review' | 'rec';
export function newRecordingId(kind: RecordingKind) {
  return kind + '-' + randomId();
}

class RecordingConflict extends Error {}

function prepareAnalysis(rec: RecordingDetail) {
  const { frames, audioBlob, ...rest } = rec;
  if (!Array.isArray(frames) || !Number.isFinite(rec.createdAt) || !rec.id ||
      (audioBlob != null && !(audioBlob instanceof Blob))) {
    throw new Error('存档的录音、时间或曲线无效');
  }
  // 每条曲线单独存为 UTF-8 Blob。备份和原子恢复可复用 Blob，无需同时反序列化整库帧。
  const curve = new Blob([JSON.stringify(frames)], {type: 'application/json'});
  const stats = { ...summarizeFrames(frames), frameCount:frames.length, frameBytes:curve.size };
  return { rest, stats, curve };
}

function splitRecording(rec: RecordingDetail, audioId?: string, audioBytes = 0) {
  const { rest, stats, curve } = prepareAnalysis(rec);
  const meta: RecordingMeta = { ...rest, ...stats, durationSec:archiveDuration(rec), audioId, audioBytes };
  return { curve, meta };
}

type Upgrade = NonNullable<OpenDBCallbacks<VocalScopeDB>['upgrade']>;
async function migrateV1(db: IDBPDatabase<VocalScopeDB>, tx: Parameters<Upgrade>[3]) {
  // 只能 await 同一升级事务内的 IDB 请求。任一步失败，浏览器连同表结构一起回滚。
  const legacy = tx.objectStore('recordings');
  const count = await legacy.count();
  const metadata = tx.objectStore('recordings_meta');
  const curves = tx.objectStore('recordings_frames');
  const audio = tx.objectStore('recordings_audio');
  let audioCount = 0;
  let cursor = await legacy.openCursor();
  while (cursor) {
    const item = cursor.value;
    const audioId = item.audioBlob ? randomId() : undefined;
    const { meta, curve } = splitRecording(item, audioId, item.audioBlob?.size);
    await metadata.add(meta);
    await curves.add(curve, item.id);
    if (audioId && item.audioBlob) {
      await audio.add(item.audioBlob, audioId);
      audioCount++;
    }
    cursor = await cursor.continue();
  }
  if (await metadata.index('by-date').count() !== count || await curves.count() !== count ||
      await metadata.index('by-audio').count() !== audioCount || await audio.count() !== audioCount) {
    throw new Error('录音迁移数量不一致');
  }
  db.deleteObjectStore('recordings');
}

function connect() {
  let upgradeFailure: Error | undefined;
  return new Promise<IDBPDatabase<VocalScopeDB>>((resolve, reject) => {
    let blocked = false;
    const opening = openDB<VocalScopeDB>('vocalscope-db', 2, {
      upgrade(db, oldVersion, _version, tx) {
        const meta = db.createObjectStore('recordings_meta', {keyPath: 'id'});
        meta.createIndex('by-date', 'createdAt');
        meta.createIndex('by-audio', 'audioId');
        db.createObjectStore('recordings_frames');
        db.createObjectStore('recordings_audio');
        if (oldVersion === 1) {
          void Promise.all([migrateV1(db, tx), tx.done]).catch(error => {
            upgradeFailure = new Error('旧录音迁移失败，原库已保留。' + String(error));
            abortActive(tx);
          });
        }
      },
      blocked() {
        blocked = true;
        reject(new Error('请关闭其他仍在使用旧版的页面，重新打开应用以升级录音库。'));
      },
      blocking() {
        void opening.then(db => db.close());
        dbPromise = undefined;
      },
      terminated() { dbPromise = undefined; },
    });
    void opening.then(db => blocked ? db.close() : resolve(db), error => reject(upgradeFailure ?? error));
  });
}

function getDb() {
  return dbPromise ??= connect().catch(error => {
    dbPromise = undefined;
    throw error;
  });
}

type WriteTransaction = IDBPTransaction<VocalScopeDB, typeof stores, 'readwrite'>;
async function writeAll<T>(update: (tx: WriteTransaction) => Promise<T>) {
  const db = await getDb();
  const tx = db.transaction(stores, 'readwrite', {durability: 'strict'});
  // 同时等待实际请求及提交。业务校验或序列化异常不会自动终止事务，必须显式回滚。
  const [result] = await Promise.all([
    update(tx).catch(error => {
      abortActive(tx);
      throw error;
    }),
    tx.done,
  ]);
  return result;
}

export function summarizeFrames(frames: PitchFrame[]): {
  durationSec: number;
  minMidi: number;
  maxMidi: number;
  chestMaxMidi: number;
  avgStabilityCents: number;
  registerDistribution: Record<VocalRegister, number>;
} {
  const dist: Record<VocalRegister, number> = {
    chest: 0,
    strong_mix: 0,
    light_mix: 0,
    falsetto: 0,
    breathy: 0,
    unvoiced: 0,
  };
  const range = new StableRange();
  let centsAbsSum = 0;
  let voicedCount = 0;

  for (const f of frames) {
    range.push(f);
    dist[f.register.register] = (dist[f.register.register] ?? 0) + 1;
    if (f.voiced && f.midiFloat > 0) {
      voicedCount++;
      centsAbsSum += Math.abs(f.cents);
    }
  }

  const lastTime = frames.length > 0 ? frames[frames.length - 1].timeSec : 0;
  return {
    durationSec: lastTime,
    ...range.snapshot(),
    avgStabilityCents:
      voicedCount > 0 ? Math.round((centsAbsSum / voicedCount) * 10) / 10 : 0,
    registerDistribution: dist,
  };
}

export interface PitchRegisterBin {
  midi: number;
  noteName: string;
  total: number;
  counts: Record<VocalRegister, number>;
}

export interface RecordingReport {
  totalVoicedFrames: number;
  voicedDurationSec: number;
  perRegister: Record<VocalRegister, { frames: number; seconds: number; pct: number }>;
  peakHighFrame: PitchFrame | null;
  peakLowFrame: PitchFrame | null;
  detectedPassaggioMidi: number | null;
  pitchBins: PitchRegisterBin[];
}

const REPORT_REGISTERS: VocalRegister[] = ['chest', 'strong_mix', 'light_mix', 'falsetto', 'breathy'];

/**
 * 为整首录音生成声区占比、最高/最低音定位帧与音高-声区换声点分布报告。
 */
export function analyzeRecordingReport(frames: PitchFrame[]): RecordingReport {
  const counts: Record<VocalRegister, number> = {
    chest: 0,
    strong_mix: 0,
    light_mix: 0,
    falsetto: 0,
    breathy: 0,
    unvoiced: 0,
  };
  const frameStep =
    frames.length >= 2
      ? Math.max(0.008, Math.min(0.05, (frames[frames.length - 1].timeSec - frames[0].timeSec) / (frames.length - 1)))
      : 0.016;

  const binMap = new Map<number, PitchRegisterBin>();
  let totalVoiced = 0;
  const range = new StableRange();
  for (const f of frames) {
    range.push(f);
    if (!f.voiced || f.midiFloat <= 0) continue;
    totalVoiced++;
    counts[f.register.register] = (counts[f.register.register] ?? 0) + 1;

    const m = Math.round(f.midiFloat);
    let bin = binMap.get(m);
    if (!bin) {
      bin = {
        midi: m,
        noteName: midiToNoteInfo(m).noteName,
        total: 0,
        counts: { chest: 0, strong_mix: 0, light_mix: 0, falsetto: 0, breathy: 0, unvoiced: 0 },
      };
      binMap.set(m, bin);
    }
    bin.total++;
    bin.counts[f.register.register]++;
  }

  const perRegister = {} as Record<VocalRegister, { frames: number; seconds: number; pct: number }>;
  for (const key of [...REPORT_REGISTERS, 'unvoiced'] as VocalRegister[]) {
    const c = counts[key] ?? 0;
    perRegister[key] = {
      frames: c,
      seconds: Math.round(c * frameStep * 10) / 10,
      pct: totalVoiced > 0 && key !== 'unvoiced' ? Math.round((c / totalVoiced) * 1000) / 10 : 0,
    };
  }

  const pitchBins = Array.from(binMap.values())
    .filter((b) => b.total >= 3)
    .sort((a, b) => a.midi - b.midi);

  // 估算本曲实测主换声过渡音高：真声占比首次跌破 50% 而混/假声占主导的音高
  let detectedPassaggioMidi: number | null = null;
  let sawChest = false;
  for (const b of pitchBins) {
    const chestFrac = b.counts.chest / b.total;
    const upperFrac = (b.counts.strong_mix + b.counts.light_mix + b.counts.falsetto) / b.total;
    if (chestFrac >= 0.5) sawChest = true;
    if (sawChest && chestFrac < 0.5 && upperFrac >= 0.5) {
      detectedPassaggioMidi = b.midi;
      break;
    }
  }

  return {
    totalVoicedFrames: totalVoiced,
    voicedDurationSec: Math.round(totalVoiced * frameStep * 10) / 10,
    perRegister,
    peakHighFrame: range.high,
    peakLowFrame: range.low,
    detectedPassaggioMidi,
    pitchBins,
  };
}

export async function listRecordings(): Promise<RecordingMeta[]> {
  const db = await getDb();
  return (await db.getAllFromIndex('recordings_meta', 'by-date')).reverse();
}

export async function loadRecording(id: string): Promise<RecordingDetail> {
  const db = await getDb();
  const tx = db.transaction(['recordings_meta', 'recordings_frames']);
  const [meta, curve] = await Promise.all([
    tx.objectStore('recordings_meta').get(id), tx.objectStore('recordings_frames').get(id), tx.done,
  ]);
  if (!meta || !curve) throw new Error('找不到这条录音，请刷新存档列表');
  const frames: PitchFrame[] = JSON.parse(await curve.text());
  if (!Array.isArray(frames) || frames.length !== meta.frameCount) throw new Error('录音曲线不完整');
  return { ...meta, frames };
}

export async function loadAudio(audioId: string): Promise<Blob> {
  const audio = await (await getDb()).get('recordings_audio', audioId);
  if (!audio) throw new Error('找不到这条录音的原声');
  return audio;
}

// 恢复先在事务外读取、校验文件，再一次性提交。串行化整个操作，避免预检后被删除或替换。
let writeTail = Promise.resolve();
function serialized<Args extends unknown[], Result>(operation: (...args: Args) => Promise<Result>) {
  return (...args: Args): Promise<Result> => {
    const perform = () => operation(...args);
    const result = writeTail.then(async () => {
      if (navigator.locks) return await navigator.locks.request('vocalscope-recording-writer', perform);
      return await perform();
    });
    // 调用方接收原始错误，仅将队尾复位，下一次写入仍能运行。
    writeTail = result.then(() => undefined, () => undefined);
    return result;
  };
}

export const saveRecording = serialized(async (rec: RecordingDetail) => {
  if (rec.audioBlob && rec.audioId) throw new Error('不能同时提交新原声和已有原声编号。');
  return writeAll(async tx => {
    const meta = tx.objectStore('recordings_meta');
    if (await meta.get(rec.id)) throw new RecordingConflict('录音编号已存在，旧录音未修改。');
    // 只有重解析另存才可以明确指定已有原声。补写帧必须走 updateAnalysis。
    let audioId = rec.audioId;
    let audioBytes = 0;
    let fresh: Blob | undefined;
    if (audioId) {
      const source = await meta.index('by-audio').get(audioId);
      if (!source) throw new Error('原声已删除，无法另存此次分析');
      audioBytes = source.audioBytes;
    } else if (rec.audioBlob) {
      fresh = rec.audioBlob;
      audioId = randomId();
      audioBytes = fresh.size;
    }
    const part = splitRecording(rec, audioId, audioBytes);
    // 每次发起请求后立即接住它的结果。后续调用同步抛错时，回滚不会留下悬空的 Promise。
    if (fresh && audioId) await tx.objectStore('recordings_audio').add(fresh, audioId);
    await meta.add(part.meta);
    await tx.objectStore('recordings_frames').add(part.curve, rec.id);
    return part.meta;
  });
});

// 仅在明确的新建主键冲突时换号一次。提交失败由调用方保留临时 WAV。
export async function createRecording(rec: RecordingDetail) {
  try {
    return await saveRecording(rec);
  } catch (error) {
    if (!(error instanceof RecordingConflict)) throw error;
    const kind = rec.id.startsWith('live-') ? 'live' : rec.id.startsWith('review-') ? 'review' : 'rec';
    return saveRecording({ ...rec, id:newRecordingId(kind) });
  }
}

// 串行写锁不保证页面持有的详情仍然新鲜。只合并本次分析，保留其他页面保存的备注。
export const updateAnalysis = serialized(async (rec: RecordingDetail) => {
  const { stats, curve } = prepareAnalysis(rec);
  return writeAll(async tx => {
    const meta = tx.objectStore('recordings_meta');
    const current = await meta.get(rec.id);
    if (!current || current.audioId !== rec.audioId) {
      throw new Error('原录音已删除或变更，请刷新存档后重试。');
    }
    const next: RecordingMeta = {
      ...current, ...stats, durationSec:current.durationSec, analysis:rec.analysis,
    };
    await meta.put(next);
    await tx.objectStore('recordings_frames').put(curve, rec.id);
    return next;
  });
});

export const updateRecordingNote = serialized(async (id: string, note: string) => {
  const db = await getDb();
  const tx = db.transaction('recordings_meta', 'readwrite', {durability: 'strict'});
  await Promise.all([
    tx.store.get(id).then(record => {
      if (!record) throw new Error('找不到这条录音，请刷新存档列表');
      return tx.store.put({ ...record, note });
    }),
    tx.done,
  ]);
});

export const deleteRecording = serialized(async (id: string) => {
  await writeAll(async tx => {
    const meta = tx.objectStore('recordings_meta');
    const item = await meta.get(id);
    if (!item) return;
    await meta.delete(id);
    await tx.objectStore('recordings_frames').delete(id);
    // 元数据索引是引用计数的唯一来源。删除和检查在同一读写事务内完成。
    if (item.audioId && await meta.index('by-audio').count(item.audioId) === 0) {
      await tx.objectStore('recordings_audio').delete(item.audioId);
    }
  });
});

export type RecordingStorage = Awaited<ReturnType<typeof getRecordingStorage>>;
export async function getRecordingStorage(list?: readonly RecordingMeta[]) {
  const recordings = list ?? await listRecordings();
  const audio = new Map<string, number>();
  let frameCount = 0, frameBytes = 0;
  for (const rec of recordings) {
    if (rec.audioId) audio.set(rec.audioId, rec.audioBytes);
    frameCount += rec.frameCount;
    frameBytes += rec.frameBytes;
  }
  const audioBytes = Array.from(audio.values()).reduce((sum, size) => sum + size, 0);
  let quota: number | undefined, usage: number | undefined;
  try {
    const estimate = await navigator.storage?.estimate?.();
    quota = estimate?.quota;
    usage = estimate?.usage;
  } catch (error) {
    console.warn('系统未提供存储配额，仍可统计本地录音大小。', error);
  }
  // 预留至少约三分钟 48 kHz 单声道 WAV 与曲线的空间。
  const lowSpace = quota !== undefined && usage !== undefined &&
    (usage >= quota * .9 || quota - usage < 32 * 1024 * 1024);
  return { audioBytes, audioCount: audio.size, frameCount, frameBytes, quota, usage, lowSpace };
}

export async function createRecordingBackup(): Promise<Blob> {
  const db = await getDb();
  const tx = db.transaction(stores);
  const snapshot: Snapshot = { records: [], audio: new Map() };
  // 同一只读事务冻结快照，只保留 Blob 句柄。校验在事务外分块执行。
  const collect = async () => {
    for (const meta of await tx.objectStore('recordings_meta').getAll()) {
      const frames = await tx.objectStore('recordings_frames').get(meta.id);
      if (!frames || frames.size !== meta.frameBytes) throw new Error('存档缺少曲线，备份已取消。');
      snapshot.records.push({ meta, frames });
      if (meta.audioId && !snapshot.audio.has(meta.audioId)) {
        const data = await tx.objectStore('recordings_audio').get(meta.audioId);
        if (!data || data.size !== meta.audioBytes) throw new Error('存档缺少原声，备份已取消。');
        snapshot.audio.set(meta.audioId, data);
      }
    }
  };
  await Promise.all([collect(), tx.done]);
  return encodeBackup(snapshot);
}

export const restoreRecordingBackup = serialized(async (file: Blob) => {
  const snapshot = await decodeBackup(file);
  const db = await getDb();
  // 导入旧备份时数据库中可能仍有共享原声。先逐字节核验，避免把不同来源的音频错误关联。
  const reusable = new Set<string>();
  for (const [id, audio] of snapshot.audio) {
    const existing = await db.get('recordings_audio', id);
    if (existing && await sameAudio(existing, audio)) reusable.add(id);
  }
  return writeAll(async tx => {
    const metadata = tx.objectStore('recordings_meta');
    const originals = tx.objectStore('recordings_audio');
    const mapped = new Map<string, string>();
    let restored = 0, skipped = 0;
    for (const { meta, frames } of snapshot.records) {
      if (await metadata.getKey(meta.id)) { skipped++; continue; }
      if (meta.audioId) {
        const from = meta.audioId;
        if (!mapped.has(from)) {
          const audio = snapshot.audio.get(from);
          if (!audio) throw new Error('备份缺少原声');
          const collision = await originals.getKey(from);
          let to = from;
          if (!collision || !reusable.has(from)) {
            if (collision) to = randomId();
            await originals.add(audio, to);
          }
          mapped.set(from, to);
        }
        meta.audioId = mapped.get(from);
      }
      await metadata.add(meta);
      await tx.objectStore('recordings_frames').add(frames, meta.id);
      restored++;
    }
    return { restored, skipped };
  });
});

export type ExportOutcome = 'saved' | 'requested' | 'canceled';

export async function exportRecordingBackup(): Promise<ExportOutcome> {
  const backup = await createRecordingBackup();
  const date = new Date().toISOString().slice(0, 10);
  return exportBlob(backup, `VocalKite-${date}.vsbackup`, 'application/octet-stream');
}

export async function exportRecordingCsv(input: RecordingMeta | RecordingDetail): Promise<ExportOutcome> {
  const rec = 'frames' in input ? input : await loadRecording(input.id);
  const header = [
    'time_sec',
    'frequency_hz',
    'midi',
    'note',
    'cents',
    'voiced',
    'confidence',
    'loudness_db',
    'register',
    'chest_ratio',
    'closure_score',
    'breathiness_score',
    'h1_h2_db',
    'alpha_ratio_db',
    'spectral_tilt',
    'hnr_db',
    'cpp_db',
  ].join(',');

  const rows = rec.frames.map((f) =>
    [
      f.timeSec.toFixed(3),
      f.frequencyHz.toFixed(2),
      f.midiFloat.toFixed(2),
      f.noteName,
      f.cents,
      f.voiced ? '1' : '0',
      f.confidence.toFixed(3),
      f.loudnessDb.toFixed(1),
      f.register.register,
      f.register.chestRatio.toFixed(3),
      f.register.closureScore,
      f.register.breathinessScore,
      f.acoustics.h1h2Db.toFixed(2),
      f.acoustics.alphaRatioDb.toFixed(2),
      f.acoustics.spectralTiltDbPerOct.toFixed(2),
      f.acoustics.hnrDb.toFixed(2),
      f.acoustics.cppDb.toFixed(2),
    ].join(',')
  );

  // 加 UTF-8 BOM 方便 Excel 直接打开不乱码
  const csv = '\uFEFF' + [header, ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  return exportBlob(blob, `${sanitizeFilename(rec.title)}.csv`, 'text/csv');
}

type ExportMime = 'audio/wav' | 'text/csv' | 'application/octet-stream';
interface WavWriter {
  choose(options: { filename: string; mimeType: ExportMime }): Promise<{ canceled: boolean }>;
  append(options: { data: string }): Promise<void>;
  close(): Promise<void>;
}
const writer = registerPlugin<WavWriter>('WavWriter');

// Android WebView 不接管 blob: 下载。由系统文件选择器授权单个目标，分块写入。
export async function exportRecordingWav(rec: RecordingMeta | RecordingDetail): Promise<ExportOutcome> {
  const blob = ('audioBlob' in rec ? rec.audioBlob : undefined) ?? (rec.audioId ? await loadAudio(rec.audioId) : undefined);
  if (!blob) throw new Error('该录音没有可导出的原声');
  return exportBlob(blob, `${sanitizeFilename(rec.title)}.wav`, 'audio/wav');
}

let choosingOrWriting = false;

async function exportBlob(blob: Blob, filename: string, mimeType: ExportMime): Promise<ExportOutcome> {
  if (Capacitor.getPlatform() !== 'android') {
    triggerDownload(blob, filename);
    return 'requested';
  }
  if (choosingOrWriting) throw new Error('请先完成当前导出');
  choosingOrWriting = true;
  try {
    if ((await writer.choose({ filename, mimeType })).canceled) return 'canceled';
    await writeChunks(blob);
    return 'saved';
  } finally {
    choosingOrWriting = false;
  }
}

async function writeChunks(blob: Blob) {
  try {
    const size = 192 * 1024;
    for (let i = 0; i < blob.size; i += size) {
      const part = blob.slice(i, i + size);
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(part);
      });
      await writer.append({ data });
    }
  } finally {
    await writer.close();
  }
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'vocalkite-recording';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}
