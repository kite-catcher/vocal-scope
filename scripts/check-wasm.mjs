import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const expected = join('ort', 'ort-wasm-simd-threaded.wasm');
const files = readdirSync('dist', {recursive: true}).filter(name => /(^|[\\/])ort-wasm-.*\.wasm$/.test(name));
if (files.length !== 1 || files[0] !== expected ||
    !readFileSync(join('dist', expected)).equals(readFileSync(join('public', expected)))) {
  throw new Error('ORT WASM 缺失、重复或与 public/ort 不匹配：' + files.join(', '));
}
