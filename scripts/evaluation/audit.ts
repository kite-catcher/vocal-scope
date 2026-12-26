import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {localFile, validate, singerKey, checkIsolation, type Sample} from './manifest';
import {readWav} from './audio';
import {parseF0} from './metrics';

export const digest = (input:string|Buffer) => createHash('sha256').update(input).digest('hex');

export function readEntry(root:string, item:Sample) {
  const {samples,sampleRate} = readWav(fs.readFileSync(localFile(root,item.audio)));
  const csv = item.f0 ? fs.readFileSync(localFile(root,item.f0),'utf8') : undefined;
  const reference = csv === undefined ? [] : parseF0(csv);
  const seconds = samples.length/sampleRate;
  if ((reference.at(-1)?.time ?? 0)>seconds+.008 || (item.segments?.at(-1)?.end ?? 0)>seconds+.001) {
    throw Error('标注超出录音时长 ' + item.id);
  }
  return {samples,sampleRate,reference, digest:digest(Buffer.from(samples.buffer)),f0Digest:csv ? digest(csv) : null};
}

export function inspect(root:string, data:unknown) {
  const entries = validate(data).map(item => {
    const {digest,f0Digest,sampleRate,samples} = readEntry(root,item);
    return {...item,digest,f0Digest,sampleRate,length:samples.length};
  });
  checkIsolation(entries);
  return entries;
}

type Group = {split:string;source:string;singer:string;digest:string};
export function resolveSeal(entries:Group[]) {
  const people = (split:string) => new Set(entries.filter(e=>e.split===split && e.source!=='synthetic').map(e=>singerKey(e.singer)));
  const dev = people('dev'), held = people('holdout');
  if (!dev.size || !held.size || [...held].some(id=>dev.has(id))) throw Error('需有独立的开发与留出歌手');
  return {version:1, fingerprint:digest(JSON.stringify(entries)), devSingers:dev.size, holdoutSingers:held.size};
}
export function verifySeal(entries:Group[], saved:unknown) {
  const expected = resolveSeal(entries);
  if (!saved || typeof saved !== 'object' || !('version' in saved) || saved.version !== expected.version ||
      !('fingerprint' in saved) || saved.fingerprint !== expected.fingerprint) throw Error('清单、音频或标注已改变，不能沿用原盲测锁');
}
