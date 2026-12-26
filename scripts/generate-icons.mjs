import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

// VocalScope 声域视界统一 Apple 风格标志：
// 蓝宝石渐变圆角方框 + 精微五线音高标尺 + 胸声暖琥珀过渡至头声莹白的流畅旋律曲线 + 锁音高光焦点。
// SVG 与纯 Node SDF PNG 共享同一条参数曲线，确保 Web / PWA / Favicon / Android 图标完全一致。
const CURVE_SAMPLES = 96;
const curvePts = Array.from({ length: CURVE_SAMPLES + 1 }, (_, i) => {
  const t = i / CURVE_SAMPLES; // 0..1：左下方胸声起音 → 柔美微沉 → 流畅上扬至右上方实时锁音点
  const x = 0.195 + 0.575 * t;
  const smooth = t * t * (3 - 2 * t);
  const y = 0.695 - 0.395 * smooth + 0.058 * Math.sin(t * Math.PI * 1.65);
  return [x, y, t];
});
// 轨迹终点即为实时锁音高光点（像实时音高游标正在绘制旋律）
const [FOCUS_X, FOCUS_Y] = curvePts[CURVE_SAMPLES];
const STAFF_YS = [0.31, 0.50, 0.69];

function makeSvg(size) {
  const poly = curvePts
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${(x * 1000).toFixed(1)} ${(y * 1000).toFixed(1)}`)
    .join(' ');
  const staff = STAFF_YS.map(
    y => `<line x1="150" y1="${Math.round(y * 1000)}" x2="850" y2="${Math.round(y * 1000)}" />`
  ).join('');
  const fx = (FOCUS_X * 1000).toFixed(1);
  const fy = (FOCUS_Y * 1000).toFixed(1);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1000 1000">
  <defs>
    <linearGradient id="bg" x1="0.1" y1="0" x2="0.88" y2="1">
      <stop offset="0%" stop-color="#2FA4FF"/>
      <stop offset="48%" stop-color="#0066E6"/>
      <stop offset="100%" stop-color="#142C7A"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.28" cy="0.18" r="0.72">
      <stop offset="0%" stop-color="#7FD3FF" stop-opacity="0.42"/>
      <stop offset="60%" stop-color="#2FA4FF" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#0B1E59" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ribbon" x1="0.16" y1="0.72" x2="0.84" y2="0.24">
      <stop offset="0%" stop-color="#FFD07A"/>
      <stop offset="34%" stop-color="#FF9FB8"/>
      <stop offset="72%" stop-color="#E8F4FF"/>
      <stop offset="100%" stop-color="#FFFFFF"/>
    </linearGradient>
    <linearGradient id="staffFade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="18%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="82%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="halo" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.85"/>
      <stop offset="45%" stop-color="#B8E4FF" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#7FD3FF" stop-opacity="0"/>
    </radialGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#07184A" flood-opacity="0.34"/>
    </filter>
  </defs>
  <rect width="1000" height="1000" rx="228" fill="url(#bg)"/>
  <rect width="1000" height="1000" rx="228" fill="url(#glow)"/>
  <rect x="14" y="14" width="972" height="972" rx="216" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="10"/>
  <g stroke="url(#staffFade)" stroke-width="14" stroke-linecap="round">${staff}</g>
  <path d="${poly}" fill="none" stroke="url(#ribbon)" stroke-width="82" stroke-linecap="round" stroke-linejoin="round" filter="url(#drop)"/>
  <path d="${poly}" fill="none" stroke="#FFFFFF" stroke-opacity="0.42" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="${fx}" cy="${fy}" r="132" fill="url(#halo)"/>
  <circle cx="${fx}" cy="${fy}" r="62" fill="#FFFFFF" filter="url(#drop)"/>
  <circle cx="${fx}" cy="${fy}" r="24" fill="#0A7AFF"/>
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

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function sampleRibbonColor(t) {
  const c0 = [255, 208, 122]; // #FFD07A 暖胸声
  const c1 = [255, 159, 184]; // #FF9FB8 柔混声
  const c2 = [232, 244, 255]; // #E8F4FF 清亮高音
  const c3 = [255, 255, 255]; // #FFFFFF 纯净头声
  if (t < 0.34) return mixRgb(c0, c1, t / 0.34);
  if (t < 0.72) return mixRgb(c1, c2, (t - 0.34) / 0.38);
  return mixRgb(c2, c3, (t - 0.72) / 0.28);
}

function distToCurve(px, py) {
  let bestD2 = Infinity;
  let bestT = 0;
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    const [ax, ay, at] = curvePts[i];
    const [bx, by, bt] = curvePts[i + 1];
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy;
    const u = len2 > 0 ? clamp(((px - ax) * vx + (py - ay) * vy) / len2) : 0;
    const cx = ax + vx * u;
    const cy = ay + vy * u;
    const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestT = at + (bt - at) * u;
    }
  }
  return [Math.sqrt(bestD2), bestT];
}

function makePng(size, scale = 1, corner = 0) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const aa = 1 / (size * scale);
  const bgTop = [47, 164, 255];
  const bgMid = [0, 102, 230];
  const bgBot = [20, 44, 122];

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size;
    const rowOff = y * (1 + size * 4);
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;

      // 1. 蓝宝石大气渐变 + 左上角柔和镜面光晕
      const gt = clamp((nx * 0.78 + ny) / 1.78);
      let [r, g, b] = gt < 0.48
        ? mixRgb(bgTop, bgMid, gt / 0.48)
        : mixRgb(bgMid, bgBot, (gt - 0.48) / 0.52);

      const glowDist = Math.hypot((nx - 0.28) / 0.72, (ny - 0.18) / 0.72);
      const glowA = Math.pow(clamp(1 - glowDist), 2.1) * 0.34;
      r = lerp(r, 145, glowA);
      g = lerp(g, 222, glowA);
      b = lerp(b, 255, glowA);

      // 坐标映射到前景缩放空间（适配 Android adaptive icon safe zone）
      const px = (nx - 0.5) / scale + 0.5;
      const py = (ny - 0.5) / scale + 0.5;

      // 2. 精微三条音高标尺线（两端柔和渐隐）
      const xFade = clamp(Math.min((px - 0.14) / 0.14, (0.86 - px) / 0.14));
      if (xFade > 0) {
        let minStaff = Infinity;
        for (const sy of STAFF_YS) {
          const d = Math.abs(py - sy);
          if (d < minStaff) minStaff = d;
        }
        const staffCov = clamp(0.5 + (0.007 - minStaff) / aa) * xFade * 0.22;
        if (staffCov > 0) {
          r = lerp(r, 255, staffCov);
          g = lerp(g, 255, staffCov);
          b = lerp(b, 255, staffCov);
        }
      }

      // 3. 旋律丝带投影 + 胸声→头声渐变主弧 + 中心柔光高光
      const [dShadow] = distToCurve(px, py - 0.018);
      const shadowA = clamp((0.088 - dShadow) / 0.055) * 0.28;
      if (shadowA > 0) {
        r = lerp(r, 7, shadowA);
        g = lerp(g, 22, shadowA);
        b = lerp(b, 70, shadowA);
      }

      const [dCurve, tCurve] = distToCurve(px, py);
      const ribbonCov = clamp(0.5 + (0.041 - dCurve) / aa);
      if (ribbonCov > 0) {
        const [rr, rg, rb] = sampleRibbonColor(tCurve);
        r = lerp(r, rr, ribbonCov);
        g = lerp(g, rg, ribbonCov);
        b = lerp(b, rb, ribbonCov);
      }
      const coreCov = clamp(0.5 + (0.011 - dCurve) / aa) * 0.42;
      if (coreCov > 0) {
        r = lerp(r, 255, coreCov);
        g = lerp(g, 255, coreCov);
        b = lerp(b, 255, coreCov);
      }

      // 4. 锁音焦点光晕 + 纯白外环 + 蓝宝石中心核
      const df = Math.hypot(px - FOCUS_X, py - FOCUS_Y);
      if (df < 0.13) {
        const haloA = Math.pow(clamp(1 - df / 0.126), 1.9) * 0.55;
        r = lerp(r, 225, haloA);
        g = lerp(g, 244, haloA);
        b = lerp(b, 255, haloA);
      }
      const outerDot = clamp(0.5 + (0.062 - df) / aa);
      if (outerDot > 0) {
        r = lerp(r, 255, outerDot);
        g = lerp(g, 255, outerDot);
        b = lerp(b, 255, outerDot);
      }
      const innerDot = clamp(0.5 + (0.024 - df) / aa);
      if (innerDot > 0) {
        r = lerp(r, 10, innerDot);
        g = lerp(g, 122, innerDot);
        b = lerp(b, 255, innerDot);
      }

      // 5. 圆角遮罩与玻璃感内高光描边
      let alpha = 255;
      if (corner > 0) {
        const edge = Math.hypot(
          Math.max(0, Math.abs(nx - 0.5) - 0.5 + corner),
          Math.max(0, Math.abs(ny - 0.5) - 0.5 + corner)
        );
        const maskCov = clamp(0.5 + (corner - edge) * size);
        alpha = Math.round(255 * maskCov);
        const rimDist = Math.abs(edge - (corner - 0.014));
        const rimCov = clamp(0.5 + (0.005 - rimDist) * size) * maskCov * 0.18;
        if (rimCov > 0) {
          r = lerp(r, 255, rimCov);
          g = lerp(g, 255, rimCov);
          b = lerp(b, 255, rimCov);
        }
      }

      const pixel = rowOff + 1 + x * 4;
      raw[pixel] = Math.round(clamp(r, 0, 255));
      raw[pixel + 1] = Math.round(clamp(g, 0, 255));
      raw[pixel + 2] = Math.round(clamp(b, 0, 255));
      raw[pixel + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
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

if (process.argv.includes('--android')) {
  const res = path.resolve(__dirname, '../android/app/src/main/res');
  for (const [density, ratio] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const folder = path.join(res, 'mipmap-' + density);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'ic_launcher.png'), makePng(48 * ratio, 1, 0.228));
    fs.writeFileSync(path.join(folder, 'ic_launcher_round.png'), makePng(48 * ratio, 1, 0.5));
    fs.writeFileSync(path.join(folder, 'ic_launcher_foreground.png'), makePng(108 * ratio, 0.68));
  }
} else {
  for (const size of [192, 512]) {
    fs.writeFileSync(path.join(iconsDir, 'icon-' + size + '.svg'), makeSvg(size));
    // PWA / apple-touch-icon 需全出血方底，由系统施加原生圆角遮罩
    fs.writeFileSync(path.join(iconsDir, 'icon-' + size + '.png'), makePng(size, 0.88, 0));
  }
  const favicon = makePng(32, 1, 0.228);
  const header = Buffer.from([0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]);
  header.writeUInt32LE(favicon.length, 14);
  fs.writeFileSync(path.join(iconsDir, '..', 'favicon.ico'), Buffer.concat([header, favicon]));
}
