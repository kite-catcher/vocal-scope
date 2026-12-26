import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const ortDistDir = path.join(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const outOrtDir = path.join(rootDir, 'public', 'ort');
const modelPath = path.join(rootDir, 'public', 'models', 'swiftf0.onnx');

fs.mkdirSync(outOrtDir, { recursive: true });
fs.mkdirSync(path.dirname(modelPath), { recursive: true });

if (!fs.existsSync(ortDistDir)) {
  console.error('[prepare-assets] 未找到 onnxruntime-web/dist 目录，请先运行 npm install。');
  process.exit(1);
}

// 清理旧的 ORT 运行时文件，避免不同版本残留超大无用资产
for (const old of fs.readdirSync(outOrtDir)) {
  fs.rmSync(path.join(outOrtDir, old), { force: true });
}

const distFiles = fs.readdirSync(ortDistDir);
// 仅复制纯 CPU WebAssembly 后端所需的最小文件集，排除 jsep/webgpu 大文件
const wantedPatterns = [
  /^ort-wasm-simd-threaded\.wasm$/,
  /^ort-wasm-simd-threaded\.mjs$/,
  /^ort-wasm-simd\.wasm$/,
  /^ort-wasm-simd\.mjs$/,
  /^ort-wasm\.wasm$/,
  /^ort-wasm\.mjs$/,
];

const selected = distFiles.filter((f) => wantedPatterns.some((re) => re.test(f)));
if (selected.length === 0) {
  console.error('[prepare-assets] 在 onnxruntime-web/dist 中未匹配到 WASM 文件，可用文件如下：', distFiles);
  process.exit(1);
}

// 优先仅保留 threaded（单线程模式下也可运行）或非 threaded 版本中最小的一套
const hasThreadedWasm = selected.includes('ort-wasm-simd-threaded.wasm') && selected.includes('ort-wasm-simd-threaded.mjs');
const finalList = hasThreadedWasm
  ? ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']
  : selected;

let totalBytes = 0;
for (const name of finalList) {
  const src = path.join(ortDistDir, name);
  const dst = path.join(outOrtDir, name);
  fs.copyFileSync(src, dst);
  const size = fs.statSync(dst).size;
  totalBytes += size;
  console.log(`[prepare-assets] 已复制 ${name} (${(size / 1024 / 1024).toFixed(2)} MB)`);
}

if (fs.existsSync(modelPath)) {
  const modelSize = fs.statSync(modelPath).size;
  console.log(`[prepare-assets] 检测到 SwiftF0 模型: ${(modelSize / 1024).toFixed(1)} KB`);
  if (modelSize < 100 * 1024) {
    console.warn('[prepare-assets] 警告：SwiftF0 模型体积异常偏小，请重新下载！');
  }
} else {
  console.warn('[prepare-assets] 未检测到 public/models/swiftf0.onnx，请下载官方 MIT 开源模型。');
}

console.log(`[prepare-assets] 完成，ORT WASM 资产总大小: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
