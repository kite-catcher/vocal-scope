import { Capacitor, registerPlugin } from '@capacitor/core';
import { archiveDuration } from '../audio/session';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PitchFrame, PracticeRecording, VocalRegister } from '../audio/types';
import { StableRange } from '../audio/dsp/stableRange';
import { midiToNoteInfo } from '../audio/musicTheory';

interface VocalScopeDB extends DBSchema {
  recordings: {
    key: string;
    value: PracticeRecording;
    indexes: { 'by-date': number };
  };
}

let dbPromise: Promise<IDBPDatabase<VocalScopeDB>> | null = null;

function getDb(): Promise<IDBPDatabase<VocalScopeDB>> {
  if (!dbPromise) {
    dbPromise = openDB<VocalScopeDB>('vocalscope-db', 1, {
      upgrade(db) {
        const store = db.createObjectStore('recordings', { keyPath: 'id' });
        store.createIndex('by-date', 'createdAt');
      },
    });
  }
  return dbPromise;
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

export async function listRecordings(): Promise<PracticeRecording[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('recordings', 'by-date');
  // 旧存档只在读取时按新规则重算，保留原始录音和帧。
  return all.reverse().map(rec => ({ ...rec, ...summarizeFrames(rec.frames), durationSec: archiveDuration(rec) }));
}

export async function saveRecording(rec: PracticeRecording): Promise<void> {
  const db = await getDb();
  // 原声和曲线都要求严格持久化，提交失败交由调用方提供重试或导出。
  const tx = db.transaction('recordings', 'readwrite', { durability: 'strict' });
  await Promise.all([tx.store.put(rec), tx.done]);
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('recordings', id);
}

export async function exportRecordingCsv(rec: PracticeRecording): Promise<void> {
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

interface WavWriter {
  choose(options: { filename: string; mimeType: 'audio/wav' | 'text/csv' }): Promise<{ canceled: boolean }>;
  append(options: { data: string }): Promise<void>;
  close(): Promise<void>;
}
const writer = registerPlugin<WavWriter>('WavWriter');

// Android WebView 不接管 blob: 下载。由系统文件选择器授权单个目标，分块写入。
export async function exportRecordingWav(rec: PracticeRecording): Promise<void> {
  if (!rec.audioBlob) return;
  return exportBlob(rec.audioBlob, `${sanitizeFilename(rec.title)}.wav`, 'audio/wav');
}

let choosingOrWriting = false;

async function exportBlob(blob: Blob, filename: string, mimeType: 'audio/wav' | 'text/csv') {
  if (Capacitor.getPlatform() !== 'android') return triggerDownload(blob, filename);
  if (choosingOrWriting) throw new Error('请先完成当前导出');
  choosingOrWriting = true;
  try {
    if ((await writer.choose({ filename, mimeType })).canceled) return;
    await writeChunks(blob);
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
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'vocalscope-recording';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
