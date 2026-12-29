import { REGISTER_META } from '../audio/types';
import type { RecordingMeta } from './recordingStore';

/**
 * .vsbackup v1：ASCII 文件标记、4 字节大端清单长度、UTF-8 JSON 清单、按清单顺序
 * 排列的各曲线及去重原声、32 字节分块校验。数据留在本地，备份不加密。
 */
export interface Snapshot {
  records: { meta: RecordingMeta; frames: Blob }[];
  audio: Map<string, Blob>;
}

const magic = 'VocalScope/1\n';
const chunkBytes = 4 * 1024 * 1024;
const checksumBytes = 32;
const maxIndexBytes = 32 * 1024 * 1024;

async function checksum(file: Blob, detached?: (Blob | undefined)[]) {
  if (!crypto.subtle) throw new Error('请在本机应用、localhost 或 HTTPS 页面上使用录音备份。');
  // 只读取一块。对各块 SHA-256 的顺序拼接再做校验，不把所有 WAV 转为字符串。
  const hashes = new Uint8Array(checksumBytes * Math.ceil(file.size / chunkBytes));
  for (let pos = 0; pos < file.size; pos += chunkBytes) {
    const block = await file.slice(pos, pos + chunkBytes).arrayBuffer();
    detached?.push(new Blob([block]));
    const hash = await crypto.subtle.digest('SHA-256', block);
    hashes.set(new Uint8Array(hash), (pos / chunkBytes) * checksumBytes);
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', hashes));
}

export async function sameAudio(a: Blob, b: Blob) {
  if (a.size !== b.size) return false;
  for (let pos = 0; pos < a.size; pos += chunkBytes) {
    const left = new Uint8Array(await a.slice(pos, pos + chunkBytes).arrayBuffer());
    const right = new Uint8Array(await b.slice(pos, pos + chunkBytes).arrayBuffer());
    if (!left.every((value, i) => value === right[i])) return false;
  }
  return true;
}

export async function encodeBackup(snapshot: Snapshot) {
  if (!snapshot.records.length) throw new Error('还没有可备份的录音');
  const manifest = new Blob([JSON.stringify({
    records: snapshot.records.map(r => r.meta),
    audio: Array.from(snapshot.audio, ([id, data]) => ({ id, bytes: data.size })),
  })]);
  if (manifest.size > maxIndexBytes) throw new Error('备份目录过大，无法创建完整备份');
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, manifest.size);
  const contents = new Blob([
    magic, size, manifest, ...snapshot.records.map(r => r.frames), ...snapshot.audio.values(),
  ]);
  return new Blob([contents, await checksum(contents)], {type: 'application/octet-stream'});
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function numeric(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return object(value) && keys.every(key => Number.isFinite(value[key]));
}

function byteCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validPair(value: unknown) {
  return object(value) && (value.targetMidi === undefined || Number.isInteger(value.targetMidi)) &&
    numeric(value.chestRef, 'midi', 'h1h2Db') &&
    numeric(value.falsettoRef, 'midi', 'h1h2Db') &&
    (value.mixRef === undefined || numeric(value.mixRef, 'midi', 'h1h2Db'));
}

function validMeta(v: unknown): v is RecordingMeta {
  if (!numeric(v, 'createdAt', 'durationSec', 'sampleRate', 'minMidi', 'maxMidi', 'chestMaxMidi', 'avgStabilityCents') ||
      typeof v.id !== 'string' || !v.id || typeof v.title !== 'string' || typeof v.note !== 'string' ||
      !byteCount(v.frameCount) || !byteCount(v.frameBytes) || !byteCount(v.audioBytes) ||
      (v.audioId !== undefined && (typeof v.audioId !== 'string' || !v.audioId)) ||
      !numeric(v.registerDistribution, ...Object.keys(REGISTER_META)) || 'frames' in v || 'audioBlob' in v) return false;
  if (v.analysis === undefined) return true;
  if (!numeric(v.analysis, 'originalGateDb', 'a4Hz', 'confidenceThreshold') ||
      typeof v.analysis.enhanced !== 'boolean') return false;
  const count = v.analysis.recoveredFrames;
  if (count !== undefined && (!v.analysis.enhanced || !byteCount(count) || count > v.frameCount)) return false;
  const profile = v.analysis.profile;
  return numeric(profile, 'minMidi', 'maxMidi', 'passaggioLowMidi', 'passaggioHighMidi', 'noiseFloorDb') &&
    typeof profile.id === 'string' && typeof profile.name === 'string' &&
    typeof profile.voiceType === 'string' && /^(fe)?male(_low|_high)?$/.test(profile.voiceType) &&
    validPair(profile) &&
    (profile.otherPairs === undefined || (Array.isArray(profile.otherPairs) && profile.otherPairs.every(validPair)));
}

function validFrame(v: unknown) {
  return numeric(v, 'timeSec', 'frequencyHz', 'midiFloat', 'cents', 'confidence', 'loudnessDb') &&
    typeof v.voiced === 'boolean' && typeof v.noteName === 'string' &&
    (v.noteName === '--' || /^[A-G][#♯b♭]?-?\d+$/.test(v.noteName)) &&
    numeric(v.register, 'chestRatio', 'headRatio', 'closureScore', 'breathinessScore') &&
    typeof v.register.register === 'string' && Object.hasOwn(REGISTER_META, v.register.register) &&
    typeof v.register.labelZh === 'string' && typeof v.register.subLabelZh === 'string' &&
    numeric(v.acoustics, 'rmsDb', 'h1h2Db', 'alphaRatioDb', 'spectralTiltDbPerOct', 'hnrDb', 'cppDb') &&
    Array.isArray(v.acoustics.harmonicsDb) && v.acoustics.harmonicsDb.every(Number.isFinite);
}

async function json(blob: Blob): Promise<unknown> {
  try {
    return JSON.parse(await blob.text());
  } catch (error) {
    throw new Error('无法读取备份中的存档数据', { cause: error });
  }
}

export async function decodeBackup(file: Blob): Promise<Snapshot> {
  const headerSize = magic.length + 4;
  if (file.size < headerSize + checksumBytes || await file.slice(0, magic.length).text() !== magic) {
    throw new Error('无法识别备份，请选择声鸢 VocalKite 或旧版 VocalScope 导出的 .vsbackup 文件');
  }
  const payload = file.slice(0, -checksumBytes);
  const indexSize = new DataView(await file.slice(magic.length, headerSize).arrayBuffer()).getUint32(0);
  if (indexSize > maxIndexBytes || headerSize + indexSize > payload.size) throw new Error('备份目录损坏');
  const trailer = new Uint8Array(await file.slice(-checksumBytes).arrayBuffer());
  // Android SAF 返回的 File 切片能读取，但部分 WebView 将其直接写库会报 InvalidBlob；
  // Windows/iOS WebKit 重开后也可能把入库切片读成整份备份。校验时按块留存并在消费后释放，
  // 每个条目用独立字节重建，兼顾脱离外部句柄与大备份内存峰值。
  const detached: (Blob | undefined)[] | undefined = file instanceof File ? [] : undefined;
  if (!(await checksum(payload, detached)).every((v, i) => v === trailer[i])) {
    throw new Error('备份校验失败，请选择完整且未改动的备份文件');
  }
  let offset = headerSize;
  const read = async (size: number, mime: string) => {
    const targetEnd = offset + size;
    if (targetEnd > payload.size) throw new Error('备份内容已截断');
    const parts: Blob[] = [];
    for (let p = offset; p < targetEnd; ) {
      let end: number;
      let bytes: ArrayBuffer;
      if (detached) {
        const idx = Math.floor(p / chunkBytes);
        const blockStart = idx * chunkBytes;
        const blockEnd = Math.min(blockStart + chunkBytes, payload.size);
        end = Math.min(blockEnd, targetEnd);
        const block = detached[idx];
        if (!block) throw new Error('备份数据读取失败');
        bytes = await block.slice(p - blockStart, end - blockStart).arrayBuffer();
        if (end >= blockEnd) detached[idx] = undefined;
      } else {
        end = Math.min(p + chunkBytes, targetEnd);
        bytes = await payload.slice(p, end).arrayBuffer();
      }
      if (bytes.byteLength !== end - p) throw new Error('备份数据长度异常');
      parts.push(new Blob([bytes]));
      p = end;
    }
    offset = targetEnd;
    return new Blob(parts, { type: mime });
  };
  const manifest = await json(await read(indexSize, 'application/json'));
  if (!object(manifest) || !Array.isArray(manifest.records) || !manifest.records.length || !Array.isArray(manifest.audio)) {
    throw new Error('备份目录不完整');
  }
  const ids = new Set<string>();
  const records: Snapshot['records'] = [];
  const audio = new Map<string, Blob>();
  const referenced = new Set<string>();
  for (const meta of manifest.records) {
    if (!validMeta(meta) || ids.has(meta.id)) throw new Error('存档信息损坏或重复');
    ids.add(meta.id);
    const frames = await read(meta.frameBytes, 'application/json');
    const rows = await json(frames);
    if (!Array.isArray(rows) || rows.length !== meta.frameCount || !rows.every(validFrame)) {
      throw new Error('备份中的曲线不完整');
    }
    records.push({ meta, frames });
    if (meta.audioId) referenced.add(meta.audioId);
  }
  for (const item of manifest.audio) {
    if (!object(item) || typeof item.id !== 'string' || !referenced.has(item.id) ||
        audio.has(item.id) || !byteCount(item.bytes) || item.bytes === 0) throw new Error('备份中的原声目录损坏');
    audio.set(item.id, await read(item.bytes, 'audio/wav'));
  }
  if (offset !== payload.size || records.some(({meta}) =>
      meta.audioId ? audio.get(meta.audioId)?.size !== meta.audioBytes : meta.audioBytes !== 0)) {
    throw new Error('备份中的原声引用或文件长度有误');
  }
  return { records, audio };
}
