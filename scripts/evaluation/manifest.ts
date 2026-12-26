import fs from 'node:fs';
import path from 'node:path';
import type { Label, Segment } from './metrics';

const sources = ['ccmusic','vocadito','vocalset','gtsinger','personal','synthetic'] as const;
export interface Sample {
  id: string;
  source: typeof sources[number];
  permission: string;
  split: 'history' | 'dev' | 'holdout';
  singer: string;
  device: string;
  audio: string;
  preset: 'male' | 'female';
  condition?: string;
  f0?: string;
  segments?: Segment[];
  fileLabel?: Label;
}

function record(v: unknown): v is Record<string,unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function text(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.trim() === v;
}
function relative(v: unknown): v is string {
  return text(v) && !v.includes(':') && !v.includes('\\') && v.split('/').every(x => x && x !== '..' && x !== '.');
}
function validSegments(v: unknown) {
  if (!Array.isArray(v) || !v.length) return false;
  let last = 0;
  for (const r of v) {
    if (!record(r) || typeof r.start !== 'number' || typeof r.end !== 'number' ||
        !Number.isFinite(r.start) || !Number.isFinite(r.end) || r.start < last || r.end <= r.start ||
        (r.register === undefined && r.breathy === undefined) ||
        (r.register !== undefined && !['chest','falsetto','mix'].some(label => label === r.register)) ||
        (r.breathy !== undefined && typeof r.breathy !== 'boolean')) return false;
    last = r.end;
  }
  return true;
}

function sample(v:unknown): v is Sample {
  return record(v) && text(v.id) && sources.some(name => name === v.source) &&
    text(v.permission) && !/^(unknown|pending|待核实)$/i.test(v.permission) &&
    (v.split === 'history' || v.split === 'dev' || v.split === 'holdout') &&
    text(v.singer) && text(v.device) && relative(v.audio) &&
    (v.preset === 'male' || v.preset === 'female') &&
    (v.condition === undefined || text(v.condition)) &&
    (v.f0 === undefined || relative(v.f0)) &&
    (v.segments === undefined || validSegments(v.segments)) &&
    (v.fileLabel === undefined || v.fileLabel === 'chest' || v.fileLabel === 'falsetto');
}

// 清单、盲测锁与按歌手汇总必须使用同一个身份键。
export const singerKey = (value: string) => value.normalize('NFKC').trim().toLowerCase();

export function validate(input: unknown): Sample[] {
  if (!Array.isArray(input) || !input.length) throw Error('样本清单为空');
  const ids = new Set<string>();
  const singers = new Map<string,string>();
  return input.map((row,i) => {
    if (!sample(row)) throw Error('样本清单第 ' + (i+1) + ' 项的授权、标签或路径无效');
    if (ids.has(row.id)) throw Error('样本编号重复 ' + row.id);
    ids.add(row.id);
    const key = singerKey(row.singer);
    const unknown = /^(?:unknown|anonymous|na|n\/a|未知|待核实|-|\?)$/.test(key);
    if (unknown && row.split !== 'history') throw Error('缺少可确认的歌手编号 ' + row.id);
    if (!unknown) {
      if (singers.has(key) && singers.get(key) !== row.split) throw Error('歌手跨集合 ' + row.id);
      singers.set(key,row.split);
    }
    if ((row.source === 'ccmusic') !== (row.split === 'history') ||
        (row.source === 'ccmusic') !== !!row.fileLabel ||
        (row.source === 'synthetic' && row.split !== 'dev')) throw Error('无效的历史、开发或盲测分组 ' + row.id);
    if (row.source === 'vocadito' && (!row.f0 || row.segments)) throw Error('Vocadito 只评估 F0 ' + row.id);
    if (row.source === 'vocalset' && (!row.condition || row.segments || row.f0)) throw Error('VocalSet 只做分条件统计 ' + row.id);
    if (row.source === 'ccmusic' && (row.segments || row.f0)) throw Error('CCMUSIC 保留文件级标签');
    if (!row.f0 && !row.segments && !row.condition && !row.fileLabel) throw Error('缺少标注或观察条件 ' + row.id);
    return row;
  });
}

export function localFile(root:string, name:string) {
  if (!relative(name)) throw Error('输入路径须为相对路径');
  const base = fs.realpathSync(root);
  const file = fs.realpathSync(path.resolve(base,name));
  const rel = path.relative(base,file);
  if (rel === '..' || rel.startsWith('..'+path.sep) || path.isAbsolute(rel) || !fs.statSync(file).isFile()) {
    throw Error('文件超出数据目录或并非普通文件');
  }
  return file;
}

export function checkIsolation(files: {id:string;digest:string;split?:string}[]) {
  const seen = new Map<string,typeof files[number]>();
  let retained = 0;
  for (const file of files) {
    const prior = seen.get(file.digest);
    if (prior) {
      if (prior.split !== 'history' || file.split !== 'history') throw Error('重复录音 ' + prior.id + ' / ' + file.id);
      retained++;
    }
    seen.set(file.digest,file);
  }
  return retained;
}
