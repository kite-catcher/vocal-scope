// 声鸢 VocalKite 标志源（方案 A1 · 流光导轨声鸢）。仅用 Node 内置模块，兼容现有构建命令：
// node scripts/generate-icons.mjs             -> public/
// node scripts/generate-icons.mjs --android   -> android/app/src/main/res/（先创建 Android 工程）
// node scripts/generate-icons.mjs --artwork   -> artwork/（可选的透明素材和展示图）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bgColor = '#0066E6';

// ---------------------------------------------------------------------------
// 1. 共享几何定义（1000 x 1000 设计空间，SVG 与纯 Node PNG 光栅器严格共用）
// ---------------------------------------------------------------------------
// 迎风微弧张力折纸纸鸢：顶部 T=(788,196), 左翼 L=(542,226), 右翼 R=(802,432), 尾尖 B=(498,522), 锁音核 C=(674,326)
const KITE = {
  T: [788, 196],
  L: [542, 226],
  R: [802, 432],
  B: [498, 522],
  C: [674, 326],
  qTL: [654, 184],
  qTR: [822, 304],
  qBL: [512, 372],
  qBR: [656, 492],
};

// 光学居中锚点（将整体纸鸢+音高尾带的视觉质心精确落在 500,500）
const CENTER_X = 492;
const CENTER_Y = 486;

const STAFF_YS = [315, 505, 695];
const BAND_YS = [
  [346, 408],
  [536, 598],
];

function evalQuad(p0, p1, p2, t) {
  const s = 1 - t;
  return [
    s * s * p0[0] + 2 * s * t * p1[0] + t * t * p2[0],
    s * s * p0[1] + 2 * s * t * p1[1] + t * t * p2[1],
  ];
}

function evalCubic(p0, p1, p2, p3, t) {
  const s = 1 - t;
  const s2 = s * s, t2 = t * t;
  return [
    s2 * s * p0[0] + 3 * s2 * t * p1[0] + 3 * s * t2 * p2[0] + t2 * t * p3[0],
    s2 * s * p0[1] + 3 * s2 * t * p1[1] + 3 * s * t2 * p2[1] + t2 * t * p3[1],
  ];
}

function sampleCubicChain(segments, stepsPerSeg) {
  const pts = [];
  let totalLen = 0;
  for (let seg = 0; seg < segments.length; seg++) {
    const [p0, p1, p2, p3] = segments[seg];
    const start = seg === 0 ? 0 : 1;
    for (let i = start; i <= stepsPerSeg; i++) {
      const [x, y] = evalCubic(p0, p1, p2, p3, i / stepsPerSeg);
      if (pts.length) {
        const prev = pts[pts.length - 1];
        totalLen += Math.hypot(x - prev[0], y - prev[1]);
      }
      pts.push([x, y, totalLen]);
    }
  }
  for (const p of pts) p.push(totalLen > 0 ? p[2] / totalLen : 0); // [x, y, arcLen, t]
  return { pts, totalLen };
}

// 实唱四声区 S 形音高尾带（从左下胸声起音流畅攀升连入风筝尾尖）
const TAIL_SEGS = [
  [[186, 768], [264, 812], [336, 756], [378, 666]],
  [[378, 666], [414, 588], [456, 566], [502, 518]],
];
const TAIL_PATH_D = 'M 186 768 C 264 812, 336 756, 378 666 C 414 588, 456 566, 502 518';
const TAIL_CHAIN = sampleCubicChain(TAIL_SEGS, 40);

// 金色参考旋律虚线导轨（呼应 v1.6 参考对比与移调对齐）
const GUIDE_SEGS = [
  [[184, 704], [266, 710], [326, 626], [384, 548]],
  [[384, 548], [430, 486], [474, 452], [526, 420]],
];
const GUIDE_PATH_D = 'M 184 704 C 266 710, 326 626, 384 548 C 430 486, 474 452, 526 420';
const GUIDE_CHAIN = sampleCubicChain(GUIDE_SEGS, 32);

// 横骨架弧线 L -> C -> R
const CROSS_CHAIN = (() => {
  const pts = [];
  for (let i = 0; i <= 32; i++) {
    pts.push(evalQuad(KITE.L, KITE.C, KITE.R, i / 32));
  }
  return pts;
})();

// 四个迎风弧面折纸多边形（用于纯 Node 精确光栅化）
function sampleQuadEdge(p0, ctrl, p1, n = 20) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(evalQuad(p0, ctrl, p1, i / n));
  return out;
}

const FACET_POLYS = [
  // 0: TL (T -> qTL -> L -> C)
  [...sampleQuadEdge(KITE.T, KITE.qTL, KITE.L), KITE.C],
  // 1: TR (T -> C -> R -> qTR -> T)
  [KITE.T, KITE.C, ...sampleQuadEdge(KITE.R, KITE.qTR, KITE.T).slice(0, -1)],
  // 2: BL (L -> qBL -> B -> C)
  [...sampleQuadEdge(KITE.L, KITE.qBL, KITE.B), KITE.C],
  // 3: BR (C -> B -> qBR -> R)
  [KITE.C, ...sampleQuadEdge(KITE.B, KITE.qBR, KITE.R)],
];

// ---------------------------------------------------------------------------
// 2. 色彩主题与平台排版配置
// ---------------------------------------------------------------------------
function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

const PALETTES = {
  // 蓝宝石底板及深底透明版（莹白微蓝玻璃折纸 + 四声区流光尾带）
  dark: {
    facets: [
      ['#FFFFFF', '#EBF6FF', 540, 190, 780, 330],
      ['#E4F4FF', '#B0DBFF', 670, 196, 810, 432],
      ['#F6FBFF', '#CCE6FF', 500, 226, 674, 522],
      ['#C0E2FF', '#84C0FF', 500, 326, 802, 522],
    ],
    tail: [
      [0.00, '#FFC24E'],
      [0.34, '#FF7BA8'],
      [0.66, '#CFA8FF'],
      [0.92, '#EBF6FF'],
      [1.00, '#FFFFFF'],
    ],
    guideColor: '#FFD980',
    guideAlpha: 0.72,
    ribColor: '#FFFFFF',
    ribAlpha: 0.84,
    crossAlpha: 0.54,
    ringColor: '#0066E6',
    ringAlpha1: 0.16,
    ringAlpha2: 0.10,
    dotOuter: '#FFFFFF',
    dotInner: '#0066E6',
    dotGlint: '#A8E0FF',
    sheenAlpha: 0.45,
    shadowRgb: [6, 21, 68],
  },
  // 浅底透明主标志（用于白底宣传、浅色横排字标）
  light: {
    facets: [
      ['#3EB2FF', '#0070F3', 540, 190, 780, 330],
      ['#0066E6', '#103594', 670, 196, 810, 432],
      ['#2188FF', '#0055C4', 500, 226, 674, 522],
      ['#0C44AD', '#0B2366', 500, 326, 802, 522],
    ],
    tail: [
      [0.00, '#F59E0B'],
      [0.36, '#EC4899'],
      [0.72, '#8B5CF6'],
      [1.00, '#0066E6'],
    ],
    guideColor: '#F59E0B',
    guideAlpha: 0.72,
    ribColor: '#FFFFFF',
    ribAlpha: 0.88,
    crossAlpha: 0.65,
    ringColor: '#FFFFFF',
    ringAlpha1: 0.22,
    ringAlpha2: 0.12,
    dotOuter: '#FFFFFF',
    dotInner: '#F59E0B',
    dotGlint: '#FFF4CC',
    sheenAlpha: 0.28,
    shadowRgb: [10, 35, 95],
  },
  // 纯单色深蓝墨（印刷/单色印章）
  ink: {
    mono: '#151B47',
  },
  // 纯单色反白（深色单色水印/角标）
  white: {
    mono: '#FFFFFF',
  },
};

function design(kind, mini = false) {
  // scale 确保：
  // - web (PWA maskable): 最远点半径约 36.1% (< 40% W3C 安全圆)
  // - android (108dp 自适应前景): 最远点半径约 30.6dp (< 33dp 安全圆)
  const spec = {
    app:     { mode: 'dark',  scale: mini ? 1.02 : 0.96, radius: 228, hasBg: true,  shadow: true,  staff: !mini },
    web:     { mode: 'dark',  scale: 0.84,              radius: 0,   hasBg: true,  shadow: true,  staff: true  },
    round:   { mode: 'dark',  scale: 0.84,              radius: 500, hasBg: true,  shadow: true,  staff: true  },
    android: { mode: 'dark',  scale: 0.62,              radius: null, hasBg: false, shadow: true,  staff: false },
    sign:    { mode: 'light', scale: 1.04,              radius: null, hasBg: false, shadow: false, staff: false },
    reverse: { mode: 'dark',  scale: 1.04,              radius: null, hasBg: false, shadow: false, staff: false },
    ink:     { mode: 'ink',   scale: 1.04,              radius: null, hasBg: false, shadow: false, staff: false },
    white:   { mode: 'white', scale: 1.04,              radius: null, hasBg: false, shadow: false, staff: false },
  }[kind];
  if (!spec) throw new Error('未知图标类型 ' + kind);
  return { ...spec, mini, tx: 500 - CENTER_X * spec.scale, ty: 500 - CENTER_Y * spec.scale };
}

// ---------------------------------------------------------------------------
// 3. 矢量 SVG 生成（用于 Web/PWA SVG、artwork 矢量源与 wordmarks 嵌入）
// ---------------------------------------------------------------------------
export function buildMarkFragment(mode, prefix = 'vk', mini = false, withShadow = false) {
  const pal = PALETTES[mode];
  const tailW = mini ? 70 : 56;
  const dotR = mini ? 36 : 30;
  const dotInR = mini ? 17 : 14;
  const clipPathD = 'M 788 196 Q 654 184 542 226 Q 512 372 498 522 Q 656 492 802 432 Q 822 304 788 196 Z';

  if (pal.mono) {
    const c = pal.mono;
    // 纯单色版：用清晰的负形镂空骨架与中心圆环表现四面折纸和锁音焦点
    return {
      defs: `<mask id="${prefix}-mono-cut">
      <rect x="0" y="0" width="1000" height="1000" fill="#FFFFFF"/>
      <line x1="788" y1="196" x2="498" y2="522" stroke="#000000" stroke-width="18" stroke-linecap="round"/>
      <path d="M 542 226 Q 674 326 802 432" fill="none" stroke="#000000" stroke-width="16" stroke-linecap="round"/>
      <circle cx="674" cy="326" r="34" fill="#000000"/>
    </mask>`,
      body: `<path d="${GUIDE_PATH_D}" fill="none" stroke="${c}" stroke-opacity="0.48" stroke-width="16" stroke-linecap="round" stroke-dasharray="22 26"/>
    <path d="${TAIL_PATH_D}" fill="none" stroke="${c}" stroke-width="${tailW}" stroke-linecap="round"/>
    <path d="${clipPathD}" fill="${c}" mask="url(#${prefix}-mono-cut)"/>
    <circle cx="674" cy="326" r="15" fill="${c}"/>`,
    };
  }

  const facetGrads = pal.facets.map(([c0, c1, x1, y1, x2, y2], i) =>
    `<linearGradient id="${prefix}-f${i}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0%" stop-color="${c0}"/><stop offset="100%" stop-color="${c1}"/></linearGradient>`
  ).join('\n    ');
  const tailStops = pal.tail.map(([o, c]) => `<stop offset="${Math.round(o * 100)}%" stop-color="${c}"/>`).join('');
  const tailGrad = `<linearGradient id="${prefix}-tail" gradientUnits="userSpaceOnUse" x1="186" y1="780" x2="510" y2="510">${tailStops}</linearGradient>`;
  const guideGrad = `<linearGradient id="${prefix}-gold" gradientUnits="userSpaceOnUse" x1="184" y1="704" x2="526" y2="420"><stop offset="0%" stop-color="${pal.guideColor}" stop-opacity="0.28"/><stop offset="48%" stop-color="${pal.guideColor}" stop-opacity="${pal.guideAlpha}"/><stop offset="100%" stop-color="${pal.guideColor}" stop-opacity="0.22"/></linearGradient>`;
  const shadowDef = withShadow
    ? `<filter id="${prefix}-sh" x="-24%" y="-24%" width="148%" height="152%"><feDropShadow dx="0" dy="20" stdDeviation="20" flood-color="#061544" flood-opacity="0.38"/></filter>
    <filter id="${prefix}-sf" x="-22%" y="-22%" width="144%" height="144%"><feDropShadow dx="0" dy="14" stdDeviation="15" flood-color="#061544" flood-opacity="0.28"/></filter>`
    : '';
  const clipDef = mini ? '' : `<clipPath id="${prefix}-clip"><path d="${clipPathD}"/></clipPath>`;
  const shAttr = withShadow ? ` filter="url(#${prefix}-sh)"` : '';
  const sfAttr = withShadow ? ` filter="url(#${prefix}-sf)"` : '';

  const guideEl = mini ? '' : `<path d="${GUIDE_PATH_D}" fill="none" stroke="url(#${prefix}-gold)" stroke-width="15" stroke-linecap="round" stroke-dasharray="22 26"/>`;
  const ringsEl = mini ? '' : `<g clip-path="url(#${prefix}-clip)">
      <circle cx="674" cy="326" r="88" fill="none" stroke="${pal.ringColor}" stroke-opacity="${pal.ringAlpha1}" stroke-width="10"/>
      <circle cx="674" cy="326" r="146" fill="none" stroke="${pal.ringColor}" stroke-opacity="${pal.ringAlpha2}" stroke-width="9"/>
    </g>`;

  return {
    defs: [facetGrads, tailGrad, guideGrad, clipDef, shadowDef].filter(Boolean).join('\n    '),
    body: `${guideEl}
    <path d="${TAIL_PATH_D}" fill="none" stroke="url(#${prefix}-tail)" stroke-width="${tailW}" stroke-linecap="round"${sfAttr}/>
    <path d="${TAIL_PATH_D}" fill="none" stroke="#FFFFFF" stroke-opacity="${pal.sheenAlpha}" stroke-width="${mini ? 18 : 15}" stroke-linecap="round"/>
    <g${shAttr}>
      <path d="M 788 196 Q 654 184 542 226 L 674 326 Z" fill="url(#${prefix}-f0)"/>
      <path d="M 788 196 L 674 326 L 802 432 Q 822 304 788 196 Z" fill="url(#${prefix}-f1)"/>
      <path d="M 542 226 Q 512 372 498 522 L 674 326 Z" fill="url(#${prefix}-f2)"/>
      <path d="M 674 326 L 498 522 Q 656 492 802 432 Z" fill="url(#${prefix}-f3)"/>
      ${ringsEl}
      <line x1="788" y1="196" x2="498" y2="522" stroke="${pal.ribColor}" stroke-width="${mini ? 12 : 8}" stroke-opacity="${pal.ribAlpha}" stroke-linecap="round"/>
      <path d="M 542 226 Q 674 326 802 432" fill="none" stroke="${pal.ribColor}" stroke-width="${mini ? 9 : 6}" stroke-opacity="${pal.crossAlpha}" stroke-linecap="round"/>
      <circle cx="674" cy="326" r="${dotR}" fill="${pal.dotOuter}"/>
      <circle cx="674" cy="326" r="${dotInR}" fill="${pal.dotInner}"/>
      <circle cx="670" cy="322" r="${mini ? 5 : 4}" fill="${pal.dotGlint}"/>
    </g>`,
  };
}

export function svg(size, kind, mini = false) {
  const cfg = design(kind, mini);
  const mark = buildMarkFragment(cfg.mode, 'vk', mini, cfg.shadow);
  const bgDefs = cfg.hasBg
    ? `    <linearGradient id="vk-bg" x1="0.1" y1="0" x2="0.88" y2="1"><stop offset="0%" stop-color="#35AEFF"/><stop offset="48%" stop-color="#0066E6"/><stop offset="100%" stop-color="#102468"/></linearGradient>
    <radialGradient id="vk-glow" cx="0.24" cy="0.16" r="0.72"><stop offset="0%" stop-color="#8FE2FF" stop-opacity="0.46"/><stop offset="56%" stop-color="#2FA4FF" stop-opacity="0.06"/><stop offset="100%" stop-color="#0B1E59" stop-opacity="0"/></radialGradient>
    <radialGradient id="vk-halo" cx="0.67" cy="0.33" r="0.34"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.44"/><stop offset="52%" stop-color="#9BE0FF" stop-opacity="0.16"/><stop offset="100%" stop-color="#0066E6" stop-opacity="0"/></radialGradient>
    <linearGradient id="vk-staff" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="16%" stop-color="#FFFFFF" stop-opacity="0.22"/><stop offset="84%" stop-color="#FFFFFF" stop-opacity="0.22"/><stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>
    <linearGradient id="vk-band" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#06143E" stop-opacity="0"/><stop offset="20%" stop-color="#06143E" stop-opacity="0.14"/><stop offset="80%" stop-color="#06143E" stop-opacity="0.14"/><stop offset="100%" stop-color="#06143E" stop-opacity="0"/></linearGradient>`
    : '';
  const bgEls = cfg.hasBg
    ? `  <rect width="1000" height="1000" rx="${cfg.radius}" fill="url(#vk-bg)"/>
  <rect width="1000" height="1000" rx="${cfg.radius}" fill="url(#vk-glow)"/>
  <rect width="1000" height="1000" rx="${cfg.radius}" fill="url(#vk-halo)"/>` +
      (cfg.radius === 228
        ? `\n  <rect x="14" y="14" width="972" height="972" rx="216" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="10"/>`
        : '') +
      (cfg.staff
        ? `\n  <rect x="120" y="346" width="760" height="62" rx="12" fill="url(#vk-band)"/>
  <rect x="120" y="536" width="760" height="62" rx="12" fill="url(#vk-band)"/>
  <g stroke="url(#vk-staff)" stroke-width="10" stroke-linecap="round"><line x1="138" y1="315" x2="862" y2="315"/><line x1="138" y1="505" x2="862" y2="505"/><line x1="138" y1="695" x2="862" y2="695"/></g>`
        : '')
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1000 1000" role="img" aria-label="声鸢 VocalKite">
  <title>声鸢 VocalKite</title>
  <defs>
${bgDefs}
    ${mark.defs}
  </defs>
${bgEls}
  <g transform="translate(${cfg.tx.toFixed(2)} ${cfg.ty.toFixed(2)}) scale(${cfg.scale})">
    ${mark.body}
  </g>
</svg>
`;
}

// ---------------------------------------------------------------------------
// 4. 零外部依赖纯 Node 解析 SDF + 精确多边形光栅化（SVG 与 PNG 严格一致）
// ---------------------------------------------------------------------------
const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

function blendOver(dst, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 1e-6) return;
  dst[0] = (sr * sa + dst[0] * da * (1 - sa)) / outA;
  dst[1] = (sg * sa + dst[1] * da * (1 - sa)) / outA;
  dst[2] = (sb * sa + dst[2] * da * (1 - sa)) / outA;
  dst[3] = outA;
}

function sampleStops(stopsRgb, t) {
  if (t <= stopsRgb[0][0]) return stopsRgb[0][1];
  for (let i = 1; i < stopsRgb.length; i++) {
    if (t <= stopsRgb[i][0]) {
      const [t0, c0] = stopsRgb[i - 1];
      const [t1, c1] = stopsRgb[i];
      const u = (t - t0) / Math.max(1e-6, t1 - t0);
      return [lerp(c0[0], c1[0], u), lerp(c0[1], c1[1], u), lerp(c0[2], c1[2], u)];
    }
  }
  return stopsRgb[stopsRgb.length - 1][1];
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const l2 = vx * vx + vy * vy;
  const u = l2 > 0 ? clamp(((px - ax) * vx + (py - ay) * vy) / l2) : 0;
  const dx = px - (ax + vx * u);
  const dy = py - (ay + vy * u);
  return [Math.sqrt(dx * dx + dy * dy), u];
}

function distToChain(px, py, chain) {
  const pts = chain.pts;
  let bestD2 = Infinity;
  let bestArc = 0;
  let bestT = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const l2 = vx * vx + vy * vy;
    const u = l2 > 0 ? clamp(((px - a[0]) * vx + (py - a[1]) * vy) / l2) : 0;
    const dx = px - (a[0] + vx * u);
    const dy = py - (a[1] + vy * u);
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestArc = a[2] + (b[2] - a[2]) * u;
      bestT = a[3] + (b[3] - a[3]) * u;
    }
  }
  return [Math.sqrt(bestD2), bestArc, bestT];
}

function distToPolyline(px, py, pts) {
  let bestD2 = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const l2 = vx * vx + vy * vy;
    const u = l2 > 0 ? clamp(((px - a[0]) * vx + (py - a[1]) * vy) / l2) : 0;
    const dx = px - (a[0] + vx * u);
    const dy = py - (a[1] + vy * u);
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) bestD2 = d2;
  }
  return Math.sqrt(bestD2);
}

// 精确有向距离场（多边形内部为负、外部为正）
function signedDistPoly(px, py, poly) {
  let inside = false;
  let minD2 = Infinity;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
    const vx = xj - xi, vy = yj - yi;
    const l2 = vx * vx + vy * vy;
    const u = l2 > 0 ? clamp(((px - xi) * vx + (py - yi) * vy) / l2) : 0;
    const dx = px - (xi + vx * u);
    const dy = py - (yi + vy * u);
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) minD2 = d2;
  }
  const d = Math.sqrt(minD2);
  return inside ? -d : d;
}

// 预合并外轮廓多边形（用于快速裁剪、投影和共振圆环）
const OUTER_KITE_POLY = [
  ...sampleQuadEdge(KITE.T, KITE.qTL, KITE.L).slice(0, -1),
  ...sampleQuadEdge(KITE.L, KITE.qBL, KITE.B).slice(0, -1),
  ...sampleQuadEdge(KITE.B, KITE.qBR, KITE.R).slice(0, -1),
  ...sampleQuadEdge(KITE.R, KITE.qTR, KITE.T).slice(0, -1),
];

function evalLinearGrad(px, py, g) {
  const t = clamp(((px - g.x1) * g.dx + (py - g.y1) * g.dy) * g.invLen2);
  return [
    lerp(g.c0[0], g.c1[0], t),
    lerp(g.c0[1], g.c1[1], t),
    lerp(g.c0[2], g.c1[2], t),
  ];
}

function preparePalette(mode) {
  const pal = PALETTES[mode];
  if (pal.mono) {
    return { mono: hexToRgb(pal.mono) };
  }
  return {
    facets: pal.facets.map(([c0, c1, x1, y1, x2, y2]) => {
      const dx = x2 - x1, dy = y2 - y1;
      return { c0: hexToRgb(c0), c1: hexToRgb(c1), x1, y1, dx, dy, invLen2: 1 / (dx * dx + dy * dy) };
    }),
    tail: pal.tail.map(([o, c]) => [o, hexToRgb(c)]),
    guideRgb: hexToRgb(pal.guideColor),
    guideAlpha: pal.guideAlpha,
    ribRgb: hexToRgb(pal.ribColor),
    ribAlpha: pal.ribAlpha,
    crossAlpha: pal.crossAlpha,
    ringRgb: hexToRgb(pal.ringColor),
    ringAlpha1: pal.ringAlpha1,
    ringAlpha2: pal.ringAlpha2,
    dotOuter: hexToRgb(pal.dotOuter),
    dotInner: hexToRgb(pal.dotInner),
    dotGlint: hexToRgb(pal.dotGlint),
    sheenAlpha: pal.sheenAlpha,
    shadowRgb: pal.shadowRgb,
  };
}

const BG_TOP = [53, 174, 255];
const BG_MID = [0, 102, 230];
const BG_BOT = [16, 36, 104];

function raster(size, kind, mini = false) {
  const cfg = design(kind, mini);
  const pal = preparePalette(cfg.mode);
  const raw = Buffer.alloc(size * (1 + size * 4));
  const aa = 1000 / (size * cfg.scale);
  const bgAa = 1000 / size;
  const tailHalfW = (mini ? 70 : 56) * 0.5;
  const sheenHalfW = (mini ? 18 : 15) * 0.5;
  const ribHalfW = (mini ? 12 : 8) * 0.5;
  const crossHalfW = (mini ? 9 : 6) * 0.5;
  const dotR = mini ? 36 : 30;
  const dotInR = mini ? 17 : 14;
  const glintR = mini ? 5 : 4;
  const pxBuf = [0, 0, 0, 0];

  for (let y = 0; y < size; y++) {
    const sy = ((y + 0.5) / size) * 1000;
    const rowOff = y * (1 + size * 4);
    const py = (sy - cfg.ty) / cfg.scale;

    for (let x = 0; x < size; x++) {
      const sx = ((x + 0.5) / size) * 1000;
      const px = (sx - cfg.tx) / cfg.scale;

      pxBuf[0] = 0; pxBuf[1] = 0; pxBuf[2] = 0; pxBuf[3] = 0;

      // 1. 蓝宝石底板（带圆角/圆形外轮廓遮罩）
      let maskCov = 1;
      if (cfg.hasBg) {
        if (cfg.radius > 0) {
          const half = 500 - cfg.radius;
          const edge = Math.hypot(
            Math.max(0, Math.abs(sx - 500) - half),
            Math.max(0, Math.abs(sy - 500) - half)
          );
          maskCov = clamp(0.5 + (cfg.radius - edge) / bgAa);
        }
        if (maskCov > 0) {
          const gt = clamp(((sx / 1000 - 0.1) * 0.78 + sy / 1000) / 1.6084);
          let r, g, b;
          if (gt < 0.48) {
            const u = gt / 0.48;
            r = lerp(BG_TOP[0], BG_MID[0], u);
            g = lerp(BG_TOP[1], BG_MID[1], u);
            b = lerp(BG_TOP[2], BG_MID[2], u);
          } else {
            const u = (gt - 0.48) / 0.52;
            r = lerp(BG_MID[0], BG_BOT[0], u);
            g = lerp(BG_MID[1], BG_BOT[1], u);
            b = lerp(BG_MID[2], BG_BOT[2], u);
          }
          // 左上柔和玻璃光晕
          const gd = Math.hypot((sx - 240) / 720, (sy - 160) / 720);
          const ga = Math.pow(clamp(1 - gd), 2.1) * 0.36;
          r = lerp(r, 143, ga); g = lerp(g, 226, ga); b = lerp(b, 255, ga);
          // 纸鸢后方柔光圈
          const hd = Math.hypot((sx - 670) / 340, (sy - 330) / 340);
          const ha = Math.pow(clamp(1 - hd), 1.9) * 0.34;
          r = lerp(r, 255, ha); g = lerp(g, 255, ha); b = lerp(b, 255, ha);

          pxBuf[0] = r; pxBuf[1] = g; pxBuf[2] = b; pxBuf[3] = 1;

          // 钢琴卷帘暗带与音高标尺线
          if (cfg.staff) {
            const bxFade = clamp(Math.min((sx - 120) / 152, (880 - sx) / 152));
            if (bxFade > 0) {
              for (const [by0, by1] of BAND_YS) {
                if (sy >= by0 - bgAa && sy <= by1 + bgAa) {
                  const covY = clamp(0.5 + Math.min(sy - by0, by1 - sy) / bgAa);
                  blendOver(pxBuf, 6, 20, 62, covY * bxFade * 0.14);
                }
              }
            }
            const sxFade = clamp(Math.min((sx - 138) / 116, (862 - sx) / 116));
            if (sxFade > 0) {
              for (const ly of STAFF_YS) {
                const d = Math.abs(sy - ly);
                if (d < 5 + bgAa) {
                  blendOver(pxBuf, 255, 255, 255, clamp(0.5 + (5 - d) / bgAa) * sxFade * 0.22);
                }
              }
            }
          }
        }
      }

      if (maskCov > 0) {
        // 2. 金色参考旋律虚线导轨（非 mini 时绘制）
        if (!mini && px > 150 && px < 560 && py > 385 && py < 740) {
          const [dg, arcG, tG] = distToChain(px, py, GUIDE_CHAIN);
          if (dg < 18 + aa) {
            const period = 48;
            const mod = arcG % period;
            const dDash = mod <= 22 ? 0 : Math.min(mod - 22, period - mod);
            const dist = Math.hypot(dg, dDash);
            const cov = clamp(0.5 + (7.5 - dist) / aa);
            if (cov > 0) {
              if (pal.mono) {
                blendOver(pxBuf, pal.mono[0], pal.mono[1], pal.mono[2], cov * 0.48);
              } else {
                const fade = tG < 0.48 ? lerp(0.28, pal.guideAlpha, tG / 0.48) : lerp(pal.guideAlpha, 0.22, (tG - 0.48) / 0.52);
                blendOver(pxBuf, pal.guideRgb[0], pal.guideRgb[1], pal.guideRgb[2], cov * fade);
              }
            }
          }
        }

        // 3. 实唱四声区音高尾带（先柔影再主体再高光丝）
        if (px > 110 && px < 570 && py > 450 && py < 880) {
          if (cfg.shadow && !pal.mono) {
            const [ds] = distToChain(px, py - 16, TAIL_CHAIN);
            const shA = clamp((tailHalfW + 34 - ds) / 42) * 0.26;
            if (shA > 0) blendOver(pxBuf, pal.shadowRgb[0], pal.shadowRgb[1], pal.shadowRgb[2], shA);
          }
          const [dt, , tTail] = distToChain(px, py, TAIL_CHAIN);
          const tailCov = clamp(0.5 + (tailHalfW - dt) / aa);
          if (tailCov > 0) {
            if (pal.mono) {
              blendOver(pxBuf, pal.mono[0], pal.mono[1], pal.mono[2], tailCov);
            } else {
              const rgb = sampleStops(pal.tail, tTail);
              blendOver(pxBuf, rgb[0], rgb[1], rgb[2], tailCov);
              const sheenCov = clamp(0.5 + (sheenHalfW - dt) / aa) * pal.sheenAlpha;
              if (sheenCov > 0) blendOver(pxBuf, 255, 255, 255, sheenCov);
            }
          }
        }

        // 4. 迎风微弧折纸纸鸢主体（边界框裁剪加速）
        if (px > 440 && px < 870 && py > 140 && py < 600) {
          if (cfg.shadow && !pal.mono) {
            const sdSh = signedDistPoly(px, py - 20, OUTER_KITE_POLY);
            if (sdSh < 44) {
              const shA = clamp((40 - sdSh) / 56) * 0.34;
              blendOver(pxBuf, pal.shadowRgb[0], pal.shadowRgb[1], pal.shadowRgb[2], shA);
            }
          }

          const sdOuter = signedDistPoly(px, py, OUTER_KITE_POLY);
          const outerCov = clamp(0.5 - sdOuter / aa);
          if (outerCov > 0) {
            if (pal.mono) {
              // 纯单色负形镂空骨架 + 锁音中心
              const [dSpine] = distToSegment(px, py, KITE.T[0], KITE.T[1], KITE.B[0], KITE.B[1]);
              const dCross = distToPolyline(px, py, CROSS_CHAIN);
              const dCenter = Math.hypot(px - KITE.C[0], py - KITE.C[1]);
              const cutSpine = clamp(0.5 + (9 - dSpine) / aa);
              const cutCross = clamp(0.5 + (8 - dCross) / aa);
              const cutRing = clamp(0.5 + (34 - dCenter) / aa);
              const keepDot = clamp(0.5 + (15 - dCenter) / aa);
              const cut = Math.max(cutSpine, cutCross, cutRing) * (1 - keepDot);
              const monoCov = outerCov * (1 - cut);
              if (monoCov > 0) blendOver(pxBuf, pal.mono[0], pal.mono[1], pal.mono[2], monoCov);
            } else {
              // 计算当前像素所在的折纸面并做内接缝柔和抗锯齿
              let bestFi = 0;
              let bestSd = Infinity;
              for (let fi = 0; fi < 4; fi++) {
                const sd = signedDistPoly(px, py, FACET_POLYS[fi]);
                if (sd < bestSd) {
                  bestSd = sd;
                  bestFi = fi;
                }
              }
              const rgb = evalLinearGrad(px, py, pal.facets[bestFi]);
              blendOver(pxBuf, rgb[0], rgb[1], rgb[2], outerCov);

              // 内嵌微弱声学共振同心光弧
              if (!mini) {
                const dc = Math.hypot(px - KITE.C[0], py - KITE.C[1]);
                const r1 = Math.abs(dc - 88);
                if (r1 < 5 + aa) {
                  blendOver(pxBuf, pal.ringRgb[0], pal.ringRgb[1], pal.ringRgb[2],
                    clamp(0.5 + (5 - r1) / aa) * outerCov * pal.ringAlpha1);
                }
                const r2 = Math.abs(dc - 146);
                if (r2 < 4.5 + aa) {
                  blendOver(pxBuf, pal.ringRgb[0], pal.ringRgb[1], pal.ringRgb[2],
                    clamp(0.5 + (4.5 - r2) / aa) * outerCov * pal.ringAlpha2);
                }
              }

              // 十字风筝主骨高光
              const [dSpine] = distToSegment(px, py, KITE.T[0], KITE.T[1], KITE.B[0], KITE.B[1]);
              if (dSpine < ribHalfW + aa) {
                blendOver(pxBuf, pal.ribRgb[0], pal.ribRgb[1], pal.ribRgb[2],
                  clamp(0.5 + (ribHalfW - dSpine) / aa) * pal.ribAlpha);
              }
              const dCross = distToPolyline(px, py, CROSS_CHAIN);
              if (dCross < crossHalfW + aa) {
                blendOver(pxBuf, pal.ribRgb[0], pal.ribRgb[1], pal.ribRgb[2],
                  clamp(0.5 + (crossHalfW - dCross) / aa) * pal.crossAlpha);
              }

              // 中心锁音焦点核
              const dc = Math.hypot(px - KITE.C[0], py - KITE.C[1]);
              if (dc < dotR + aa) {
                blendOver(pxBuf, pal.dotOuter[0], pal.dotOuter[1], pal.dotOuter[2], clamp(0.5 + (dotR - dc) / aa));
                if (dc < dotInR + aa) {
                  blendOver(pxBuf, pal.dotInner[0], pal.dotInner[1], pal.dotInner[2], clamp(0.5 + (dotInR - dc) / aa));
                }
                const dg = Math.hypot(px - (KITE.C[0] - 4), py - (KITE.C[1] - 4));
                if (dg < glintR + aa) {
                  blendOver(pxBuf, pal.dotGlint[0], pal.dotGlint[1], pal.dotGlint[2], clamp(0.5 + (glintR - dg) / aa));
                }
              }
            }
          }
        }

        // 5. 圆角玻璃内高光描边（仅 app 圆角方框）
        if (cfg.hasBg && cfg.radius === 228) {
          const edge = Math.hypot(
            Math.max(0, Math.abs(sx - 500) - 272),
            Math.max(0, Math.abs(sy - 500) - 272)
          );
          const rimD = Math.abs(edge - 214);
          if (rimD < 5 + bgAa) {
            blendOver(pxBuf, 255, 255, 255, clamp(0.5 + (5 - rimD) / bgAa) * maskCov * 0.18);
          }
        }
      }

      const finalA = cfg.hasBg ? maskCov : pxBuf[3];
      const off = rowOff + 1 + x * 4;
      raw[off]     = Math.round(clamp(pxBuf[0], 0, 255));
      raw[off + 1] = Math.round(clamp(pxBuf[1], 0, 255));
      raw[off + 2] = Math.round(clamp(pxBuf[2], 0, 255));
      raw[off + 3] = Math.round(clamp(finalA * 255, 0, 255));
    }
  }
  return raw;
}

function chunk(type, buf) {
  const prefix = Buffer.alloc(4), crc = Buffer.alloc(4);
  prefix.writeUInt32BE(buf.length);
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), buf]);
  let n = 0xffffffff;
  for (const b of payload) {
    n ^= b;
    for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  }
  crc.writeUInt32BE((n ^ 0xffffffff) >>> 0);
  return Buffer.concat([prefix, payload, crc]);
}

function png(size, kind, mini = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raster(size, kind, mini), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico() {
  const sizes = [16, 24, 32, 48, 64];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const entries = sizes.map((n, i) => {
    const image = png(n, 'app', n <= 32), p = 6 + 16 * i;
    header[p] = header[p + 1] = n;
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(image.length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += image.length;
    return image;
  });
  return Buffer.concat([header, ...entries]);
}

function save(file, body) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  if (!fs.existsSync(absolute) || !fs.readFileSync(absolute).equals(Buffer.from(body))) {
    fs.writeFileSync(absolute, body);
  }
}

function android() {
  const res = 'android/app/src/main/res';
  const bg = res + '/values/ic_launcher_background.xml';
  const file = path.join(root, bg);
  if (!fs.existsSync(file)) throw new Error('请先创建 Android 平台并核对启动图标背景资源。');
  const xml = fs.readFileSync(file, 'utf8');
  // 兼容 Capacitor 默认白底、旧版 #222875 与当前蓝宝石底 #0066E6，保留用户其他自定义色值。
  const pattern = /(<color\s+name=["']ic_launcher_background["']\s*>\s*)(#FFFFFF|#222875|#0066E6)(\s*<\/color>)/ig;
  if ([...xml.matchAll(pattern)].length !== 1) throw new Error('检测到自定义启动图标背景，请核对后合并。');
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    const p = path.join(root, res, 'mipmap-anydpi-v26', name + '.xml');
    const adaptive = fs.readFileSync(p, 'utf8');
    if (!adaptive.includes('@color/ic_launcher_background') || !adaptive.includes('@mipmap/ic_launcher_foreground')) {
      throw new Error('自适应图标引用与模板不同，请核对 ' + name + '.xml');
    }
  }
  save(bg, xml.replace(pattern, (_, a, _b, c) => a + bgColor + c));
  for (const [d, r] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const base = res + '/mipmap-' + d + '/ic_launcher';
    save(base + '.png', png(48 * r, 'app'));
    save(base + '_round.png', png(48 * r, 'round'));
    save(base + '_foreground.png', png(108 * r, 'android'));
  }
}

function web() {
  for (const n of [192, 512]) {
    save('public/icons/icon-' + n + '.png', png(n, 'web'));
    save('public/icons/icon-' + n + '.svg', svg(n, 'app'));
  }
  save('public/favicon.ico', ico());
}

function artwork() {
  for (const [name, kind] of Object.entries({
    mark: 'sign',
    'mark-dark': 'reverse',
    ink: 'ink',
    white: 'white',
    app: 'app',
    square: 'web',
  })) {
    save('artwork/VocalKite-' + name + '.svg', svg(1024, kind));
    save('artwork/VocalKite-' + name + '.png', png(1024, kind));
  }
  save('artwork/VocalKite-micro.svg', svg(32, 'app', true));
  for (const n of [16, 24, 32]) save('artwork/VocalKite-' + n + '.png', png(n, 'app', true));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (!args.length) web();
  else if (args.length === 1 && args[0] === '--android') android();
  else if (args.length === 1 && args[0] === '--artwork') artwork();
  else throw new Error('可选参数为 --android 或 --artwork');
}
