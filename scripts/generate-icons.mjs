import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

function makeSvg(size) {
  const r = Math.round(size * 0.22);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0E1328"/>
      <stop offset="100%" stop-color="#171E3E"/>
    </linearGradient>
    <linearGradient id="waveGrad" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="#F59E0B"/>
      <stop offset="48%" stop-color="#EC4899"/>
      <stop offset="100%" stop-color="#38BDF8"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${r}" fill="url(#bgGrad)"/>
  <g stroke="#232B47" stroke-width="2">
    <line x1="64" y1="144" x2="448" y2="144"/>
    <line x1="64" y1="220" x2="448" y2="220"/>
    <line x1="64" y1="296" x2="448" y2="296"/>
    <line x1="64" y1="372" x2="448" y2="372"/>
  </g>
  <path d="M 64 360 C 128 360, 150 288, 200 288 C 250 288, 268 184, 326 176 C 378 168, 404 128, 448 128" fill="none" stroke="url(#waveGrad)" stroke-width="26" stroke-linecap="round"/>
  <circle cx="200" cy="288" r="16" fill="#F59E0B"/>
  <circle cx="326" cy="176" r="16" fill="#EC4899"/>
  <circle cx="448" cy="128" r="14" fill="#38BDF8"/>
</svg>`;
}

// 纯 Node CRC32 与 PNG 编码器，零第三方图像依赖
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function sampleCurveY(xNorm) {
  // 从真声低位 (0.72) 平滑攀升至混声与假声高位 (0.25)
  const s = 1 / (1 + Math.exp(-(xNorm - 0.52) * 8.0));
  const wave = Math.sin(xNorm * Math.PI * 3.0) * 0.035;
  return 0.72 - 0.46 * s + wave;
}

function makePng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const radius = size * 0.2;
  const lineHalf = size * 0.042;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    const ny = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const nx = x / (size - 1);
      // 圆角背景遮罩（maskable 仍填充深色背景）
      const bgR = Math.round(lerp(11, 20, nx * 0.6 + ny * 0.4));
      const bgG = Math.round(lerp(15, 25, nx * 0.6 + ny * 0.4));
      const bgB = Math.round(lerp(28, 52, nx * 0.6 + ny * 0.4));
      let r = bgR;
      let g = bgG;
      let b = bgB;
      let a = 255;

      // 参考水平网格线
      for (const gy of [0.28, 0.43, 0.58, 0.73]) {
        if (Math.abs(ny - gy) * size < 1.3 && nx > 0.12 && nx < 0.88) {
          r = 35;
          g = 43;
          b = 71;
        }
      }

      // 渐变声区曲线与柔光
      if (nx >= 0.12 && nx <= 0.88) {
        const cy = sampleCurveY(nx);
        const dist = Math.abs(ny - cy) * size;
        // 渐变色: 琥珀橙 -> 玫红 -> 天青蓝
        let cr, cg, cb;
        if (nx < 0.5) {
          const t = (nx - 0.12) / 0.38;
          cr = lerp(245, 236, t);
          cg = lerp(158, 72, t);
          cb = lerp(11, 153, t);
        } else {
          const t = (nx - 0.5) / 0.38;
          cr = lerp(236, 56, t);
          cg = lerp(72, 189, t);
          cb = lerp(153, 248, t);
        }
        if (dist < lineHalf * 2.4) {
          const glow = Math.max(0, 1 - dist / (lineHalf * 2.4)) * 0.35;
          r = Math.round(lerp(r, cr, glow));
          g = Math.round(lerp(g, cg, glow));
          b = Math.round(lerp(b, cb, glow));
        }
        if (dist <= lineHalf) {
          const edge = Math.min(1, (lineHalf - dist) / 1.5 + 0.35);
          r = Math.round(lerp(r, cr, edge));
          g = Math.round(lerp(g, cg, edge));
          b = Math.round(lerp(b, cb, edge));
        }
      }

      // 轻微圆角裁切（保留背景颜色兼容 maskable）
      const dx = Math.max(0, radius - x, x - (size - 1 - radius));
      const dy = Math.max(0, radius - y, y - (size - 1 - radius));
      if (dx * dx + dy * dy > radius * radius * 1.15) {
        r = 9;
        g = 11;
        b = 20;
      }

      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(iconsDir, 'icon-192.svg'), makeSvg(192));
fs.writeFileSync(path.join(iconsDir, 'icon-512.svg'), makeSvg(512));
fs.writeFileSync(path.join(iconsDir, 'icon-192.png'), makePng(192));
fs.writeFileSync(path.join(iconsDir, 'icon-512.png'), makePng(512));
// ICO 目录直接封装同一枚 PNG，供请求 /favicon.ico 的浏览器使用。
const favicon = makePng(32);
const header = Buffer.from([0,0,1,0,1,0,32,32,0,0,1,0,32,0,0,0,0,0,22,0,0,0]);
header.writeUInt32LE(favicon.length,14);
fs.writeFileSync(path.join(iconsDir, '..', 'favicon.ico'), Buffer.concat([header,favicon]));
console.log('[generate-icons] 已生成 icon-192/512 SVG 与 PNG 图标');
