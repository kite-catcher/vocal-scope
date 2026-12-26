import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const expected = join('ort', 'ort-wasm-simd-threaded.wasm');
const files = readdirSync('dist', {recursive: true}).filter(name => /(^|[\\/])ort-wasm-.*\.wasm$/.test(name));
if (files.length !== 1 || files[0] !== expected ||
    !readFileSync(join('dist', expected)).equals(readFileSync(join('public', expected)))) {
  throw new Error('ORT WASM 缺失、重复或与 public/ort 不匹配：' + files.join(', '));
}

// 既检查物理文件，也检查 PWA 离线清单。Workbox 不应重复预缓存同一 URL。
const sw = readFileSync('dist/sw.js','utf8');
const urls = Array.from(sw.matchAll(/\burl:\s*["']([^"']+)["']/g), m => m[1]);
const duplicates = urls.filter((url,index) => urls.indexOf(url)!==index);
const missing = ['ort/ort-wasm-simd-threaded.wasm','ort/ort-wasm-simd-threaded.mjs',
  'worklets/vocal-processor.js','models/swiftf0.onnx','icons/icon-192.png','icons/icon-512.png','favicon.ico']
  .filter(url => !urls.includes(url));
if (duplicates.length || missing.length) {
  throw new Error('PWA 重复条目 ' + duplicates.join(', ') + '；缺失条目 ' + missing.join(', '));
}
