// Renders a crisp 256x256 Marketplace icon (media/icon.png) matching the shield + Git merge emblem in media/icon.svg.
// Zero dependencies: 4x4 supersampled SDF renderer writing PNG via Node's built-in zlib.
// Usage: node scripts/generate-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;
const SS = 4; // 4x4 supersampling
const CORNER = 56;

// Palette: deep midnight indigo -> electric violet -> teal glow
const C_TL = [26, 23, 74];     // #1A174A
const C_MID = [67, 56, 202];   // #4338CA
const C_BR = [13, 148, 136];   // #0D9488
const GLOW = [56, 189, 248];   // #38BDF8 sky cyan glow
const WHITE = [255, 255, 255];
const CYAN_HI = [165, 243, 252]; // #A5F3FC

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a, b, t) {
  const k = clamp(t, 0, 1);
  return a + (b - a) * k;
}

function mixColor(c1, c2, t) {
  const k = clamp(t, 0, 1);
  return [
    c1[0] + (c2[0] - c1[0]) * k,
    c1[1] + (c2[1] - c1[1]) * k,
    c1[2] + (c2[2] - c1[2]) * k,
  ];
}

function blendOver(dst, src, alpha) {
  const a = clamp(alpha, 0, 1);
  return [
    dst[0] * (1 - a) + src[0] * a,
    dst[1] * (1 - a) + src[1] * a,
    dst[2] * (1 - a) + src[2] * a,
  ];
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - halfW + r;
  const qy = Math.abs(py - cy) - halfH + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function cubicPoints(p0, p1, p2, p3, steps = 48) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return pts;
}

// Shield polygon (closed, smooth curved bottom)
const SHIELD_POLY = [
  [128, 34],
  [202, 62],
  [202, 122],
  ...cubicPoints([202, 122], [202, 174], [168, 206], [128, 224], 32).slice(1),
  ...cubicPoints([128, 224], [88, 206], [54, 174], [54, 122], 32).slice(1),
  [54, 62],
];

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function sdPoly(px, py, poly) {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSegment(px, py, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < minD) minD = d;
  }
  return pointInPoly(px, py, poly) ? -minD : minD;
}

// Git merge branches inside the shield
const BRANCH_LEFT = cubicPoints([94, 106], [94, 134], [116, 138], [128, 152], 36);
const BRANCH_RIGHT = cubicPoints([162, 106], [162, 134], [140, 138], [128, 152], 36);
const BRANCH_STEM = [[128, 152], [128, 162]];

function distToPolyline(px, py, pts) {
  let minD = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < minD) minD = d;
  }
  return minD;
}

const NODES = [
  { x: 94, y: 94, r: 15, hole: 7.5 },
  { x: 162, y: 94, r: 15, hole: 7.5 },
  { x: 128, y: 170, r: 16, hole: 7.5 },
];

function evalGlyphDist(px, py) {
  const dLeft = distToPolyline(px, py, BRANCH_LEFT) - 6.2;
  const dRight = distToPolyline(px, py, BRANCH_RIGHT) - 6.2;
  const dStem = distToPolyline(px, py, BRANCH_STEM) - 6.2;
  let d = Math.min(dLeft, dRight, dStem);

  for (const n of NODES) {
    const distCenter = Math.hypot(px - n.x, py - n.y);
    const ring = Math.max(distCenter - n.r, n.hole - distCenter);
    d = Math.min(d, ring);
  }
  // Cut clean holes inside node centers so branch lines don't poke into ring centers
  for (const n of NODES) {
    const holeDist = n.hole - Math.hypot(px - n.x, py - n.y);
    if (holeDist > 0) {
      d = Math.max(d, holeDist);
    }
  }
  return d;
}

function samplePixel(px, py) {
  const boxD = sdRoundedBox(px, py, SIZE / 2, SIZE / 2, SIZE / 2 - 2, SIZE / 2 - 2, CORNER);
  if (boxD > 0) {
    return [0, 0, 0, 0];
  }

  // Smooth 3-stop diagonal background gradient
  const diag = clamp((px * 0.55 + py * 0.85) / (SIZE * 1.18), 0, 1);
  let col = diag < 0.52
    ? mixColor(C_TL, C_MID, diag / 0.52)
    : mixColor(C_MID, C_BR, (diag - 0.52) / 0.48);

  // Subtle top-center ambient glow
  const glowDist = Math.hypot(px - 128, py - 92) / 145;
  const glowAmt = Math.pow(clamp(1 - glowDist, 0, 1), 2.2) * 0.28;
  col = blendOver(col, GLOW, glowAmt);

  // Subtle top glass sheen
  if (py < 120) {
    const sheen = clamp((120 - py) / 120, 0, 1) * 0.08;
    col = blendOver(col, WHITE, sheen);
  }

  // Crisp inner border bevel
  if (boxD > -3.2) {
    const bevelAlpha = clamp((boxD + 3.2) / 3.2, 0, 1) * 0.22;
    col = blendOver(col, WHITE, bevelAlpha);
  }

  // Shield drop shadow
  const shieldShadowD = sdPoly(px, py - 6, SHIELD_POLY);
  if (shieldShadowD < 14) {
    const sAlpha = clamp(1 - Math.max(shieldShadowD, 0) / 14, 0, 1) * 0.24;
    col = blendOver(col, [10, 10, 30], sAlpha);
  }

  // Shield translucent glass body + crisp border
  const shieldD = sdPoly(px, py, SHIELD_POLY);
  if (shieldD <= 0) {
    const fillGrad = mix(0.16, 0.07, clamp((py - 34) / 190, 0, 1));
    col = blendOver(col, WHITE, fillGrad);
  }
  const shieldBorder = Math.abs(shieldD) - 4.2;
  if (shieldBorder <= 0) {
    const borderCol = mixColor(WHITE, CYAN_HI, clamp((py - 34) / 190, 0, 1) * 0.55);
    col = blendOver(col, borderCol, 0.92);
  }

  // Git merge emblem drop shadow
  const glyphShadowD = evalGlyphDist(px, py - 4);
  if (glyphShadowD < 7) {
    const gsAlpha = clamp(1 - Math.max(glyphShadowD, 0) / 7, 0, 1) * 0.26;
    col = blendOver(col, [10, 10, 35], gsAlpha);
  }

  // Git merge emblem crisp white -> ice-cyan gradient
  const glyphD = evalGlyphDist(px, py);
  if (glyphD <= 0) {
    const gCol = mixColor(WHITE, CYAN_HI, clamp((py - 78) / 115, 0, 1) * 0.45);
    col = gCol;
  }

  return [col[0], col[1], col[2], 255];
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const s = samplePixel(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        r += s[0] * (s[3] / 255);
        g += s[1] * (s[3] / 255);
        b += s[2] * (s[3] / 255);
        a += s[3];
      }
    }
    const n = SS * SS;
    const avgA = a / n;
    const o = y * (SIZE * 4 + 1) + 1 + x * 4;
    if (avgA > 0) {
      const premulDiv = a / 255;
      raw[o] = clamp(Math.round(r / premulDiv), 0, 255);
      raw[o + 1] = clamp(Math.round(g / premulDiv), 0, 255);
      raw[o + 2] = clamp(Math.round(b / premulDiv), 0, 255);
      raw[o + 3] = clamp(Math.round(avgA), 0, 255);
    }
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.join(__dirname, '..', 'media', 'icon.png');
fs.writeFileSync(out, png);
console.log(`Wrote ${out} (${SIZE}x${SIZE}, ${png.length} bytes)`);
