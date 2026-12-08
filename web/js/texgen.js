// texgen.js — Synergy Remix's texture generator ("Solar Texture Studio" scripts), ported.
//
// The intro runs sixteen .sts scripts at startup through one generator object (the static
// at 0x426420). This is that generator: the same ten 256x256 layers, the same scratch
// buffer, the same PRNG and seed byte, the same trig tables, and one function per opcode,
// each transcribed from its handler (addresses in the comments). The format is in
// work/re/STS_FORMAT.md; the per-record oracle and its gate are
// work/verify/texgen-vs-oracle.mjs.
//
// PIXELS: a layer is 65536 little-endian dwords, row-major, x fastest; the byte at offset
// 4*i+k is "channel k" (0 = the low byte). Alpha (byte 3) is carried and computed exactly
// like the others — several operators touch it, so it is part of the state.
//
// FLOATING POINT: the generator runs after CreateDevice without D3DCREATE_FPU_PRESERVE
// (recorded flags 0x80), which sets the x87 to 24-bit precision. `fp` below rounds each
// x87 arithmetic result to that precision: Math.fround of one +,-,*,/ of float operands is
// exactly the 24-bit result (double rounding is innocuous for these ops). Integers enter
// through FILD and are exact.
//
// GDI TEXT (opcode 0x10) cannot be computed here: it is whatever the GDI of the machine
// drew. Its contribution is the blue byte of a 256x256 DIB, passed in as `glyphs[n]` in
// execution order (n = 0 is the "Loading..." text). See STS_FORMAT.md.

export const LAYERS = 10;
const N = 65536;

let fp = Math.fround;                       // x87 at 24-bit precision; see the header
export function setPrecision(bits) { fp = bits === 24 ? Math.fround : (x) => x; }

// ---- the constructor's tables (0x40a27c). PI is the literal 3.141592654 at 0x412598.
const PI = 3.141592654;
export const tables = (() => {
  const c90 = new Float32Array(1024), c94 = new Float32Array(1024);
  for (let i = 0, k = 0; i < 0x800; i += 2, k++) {
    const a = (i * PI) * 0.0009765625;           // fild; fmul [0x412598]; fmul [0x412590]
    c90[k] = Math.cos(a);                        // cos of the full value (fstp qword [esp])
    c94[k] = Math.sin(Math.fround(a));           // sin of the value stored as float
  }
  // 0x40a367: a = (i+i) * PI * 0x412588 (1/256), stored as float; c9c = sin, c8c = cos.
  const c9c = new Float32Array(256), c8c = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const a = Math.fround(((i + i) * PI) * 0.00390625); c9c[i] = Math.sin(a); c8c[i] = Math.cos(a); }
  return { c90, c94, c9c, c8c };       // all four equal the intro's memory (TABLES, 2026-12-06)
})();

// ---- helpers
const chMask = (c) => (c === 0 ? 0xff : c === 1 ? 0xff00 : c === 2 ? 0xff0000 : c) >>> 0;      // 0x407a9a
const chKeep = (c) => (c === 0 ? 0xffffff00 : c === 1 ? 0xffff00ff : c === 2 ? 0xff00ffff : c) >>> 0; // 0x407ac6
const sat = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);       // packuswb on one signed word
const clampFtol = (x) => { const v = Math.trunc(x); return v < 0 ? 0 : v > 255 ? 255 : v; };

export class Generator {
  constructor() {
    this.layer = Array.from({ length: LAYERS }, () => new Uint32Array(N));
    this.bytes = this.layer.map((l) => new Uint8Array(l.buffer));
    this.scratch = new Uint32Array(N);
    this.seed = 0x17;                               // byte at 0x426c98 before any script
    this.glyphs = []; this.glyphIndex = 0;
  }
  reset() { for (const l of this.layer) l.fill(0); this.scratch.fill(0); }   // 0x40a8e8

  // PRNG, 0x407b17: a hash of n and the seed byte; returns the low byte.
  rand(n) {
    const c = (n + 0x11e0) | 0, s = this.seed;
    const A = (Math.imul(c + 3, c) + s * 0x57) | 0;
    const B = (Math.imul(c, c) + s * 0x1a79) | 0;
    const sq = Math.imul(A, A);
    const r = ((sq << 3) | (sq >>> 29)) | 0;        // rol eax, 3
    let e = (r + B + (r & 1)) | 0;                  // adc: CF is the bit rol moved into bit 0
    e = ((e ^ 0x0fffffff) + 3) | 0;
    e = Math.imul(e, B);
    e = ((e << 14) | (e >>> 18)) | 0;               // rol eax, 0xe
    return Math.imul(e, A) & 0xff;
  }

  // Bilinear sample, 0x407fb9: coordinates in layer units (1 = 256 texels).
  sample(src, fx, fy) {
    const ix = Math.trunc(Math.fround(fx) * 256) | 0, iy = Math.trunc(Math.fround(fy) * 256) | 0;
    const x = (ix & 0xffff) >>> 8 & 0xff, y = (iy >>> 8) & 0xff;
    const x1 = (x + 1) & 0xff, y1 = (y + 1) & 0xff;
    const p00 = src[(y << 8) | x], p10 = src[(y << 8) | x1], p01 = src[(y1 << 8) | x], p11 = src[(y1 << 8) | x1];
    const fxf = ix & 0xff, fyf = iy & 0xff, gx = 255 - fxf, gy = 255 - fyf;
    let out = 0;
    for (let k = 0; k < 32; k += 8) {
      const top = ((((p00 >>> k) & 0xff) * gx) >>> 8) + ((((p10 >>> k) & 0xff) * fxf) >>> 8);
      const bot = ((((p01 >>> k) & 0xff) * gx) >>> 8) + ((((p11 >>> k) & 0xff) * fxf) >>> 8);
      out |= sat((((top * gy) & 0xffff) >>> 8) + (((bot * fyf) & 0xffff) >>> 8)) << k;
    }
    return out >>> 0;
  }

  // Run one 9-byte record. `strings` is the script's string list (op 0x10 only).
  exec(r) {
    const op = r[0], f = OPS[op];
    if (!f) throw new Error(`opcode 0x${op.toString(16)} has no handler in the intro`);
    f(this, r);
  }
}

// ---- the operators, by opcode. r = the record: r[0] opcode, r[1..8] = b1..b8.
const OPS = {};

// 0x61 Layer Sub, 0x407bde: psubusb, all four bytes.
OPS[0x61] = (g, r) => {
  const d = g.bytes[r[1]], s = g.bytes[r[2]];
  for (let i = 0; i < 4 * N; i++) { const v = d[i] - s[i]; d[i] = v < 0 ? 0 : v; }
};

// 0x64 Layer Multiply, 0x407c15. The source channel value of the two pixels of a qword is
// packed (packssdw) as words [v0, v1, v0, v1], and BOTH pixels' four bytes are multiplied
// by that vector: bytes 0 and 2 by v0, bytes 1 and 3 by v1. Transcribed as it runs.
OPS[0x64] = (g, r) => {
  const d = g.bytes[r[1]], s = g.layer[r[2]], c = r[3], sh = (c << 3) & 0xff, m = (0xff << (sh & 31)) >>> 0;
  for (let q = 0; q < N; q += 2) {
    const v0 = ((s[q] & m) >>> 0) >>> (sh & 31) & 0xffff, v1 = ((s[q + 1] & m) >>> 0) >>> (sh & 31) & 0xffff;
    const f = [v0, v1, v0, v1];
    for (let p = 0; p < 2; p++) for (let k = 0; k < 4; k++) {
      const i = 4 * (q + p) + k;
      d[i] = sat(((d[i] * f[k]) & 0xffff) >>> 8);
    }
  }
};

// 0x22 Distort Offset, 0x407c98: out[y][x] = in[(y+Y)&255][(x+X)&255], via the scratch.
OPS[0x22] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch, X = r[2], Y = r[3];
  for (let i = 0; i < N; i++) {
    const e = (i + (Y << 8)) & 0xffff;
    t[i] = l[(e & 0xff00) | ((e + X) & 0xff)];
  }
  l.set(t);
};

// 0x65 Layer Shade, 0x407d02: every byte of dest += (source channel - 128), saturated.
OPS[0x65] = (g, r) => {
  const d = g.bytes[r[1]], s = g.layer[r[2]], sh = (r[3] << 3) & 0xff;
  for (let p = 0; p < N; p++) {
    const v = ((s[p] >>> (sh & 31)) & 0xff) - 128;       // mask then psrlq: the channel's byte
    for (let k = 0; k < 4; k++) d[4 * p + k] = sat(d[4 * p + k] + v);
  }
};

// 0x66 Layer Copy, 0x407dce -> 0x407af2(layer b1, layer b2): layer b1 <- layer b2.
OPS[0x66] = (g, r) => { g.layer[r[1]].set(g.layer[r[2]]); };

// 0x62 Layer Mix, 0x407e77: d*(255-ratio)>>8 + s*ratio>>8 per byte.
OPS[0x62] = (g, r) => {
  const d = g.bytes[r[1]], s = g.bytes[r[2]], a = r[3], b = 255 - a;
  for (let i = 0; i < 4 * N; i++) d[i] = sat(((d[i] * b) >>> 8) + ((s[i] * a) >>> 8));
};

// 0x23 Map Distort, 0x408358: sample layer b1 at (x + X/256*ax, y + Y/256*ay), X and Y
// read from channels b6, b7 of layers b2, b3; amplitudes b4/256, b5/256. Via the scratch.
OPS[0x23] = (g, r) => {
  const l = g.layer[r[1]], LX = g.layer[r[2]], LY = g.layer[r[3]], t = g.scratch;
  const ax = Math.fround(r[4] * 0.00390625), ay = Math.fround(r[5] * 0.00390625);
  const mx = chMask(r[6]), my = chMask(r[7]), sx = (r[6] << 3) & 31, sy = (r[7] << 3) & 31;
  let i = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
    const vx = ((LX[i] & mx) >>> 0) >>> sx, vy = ((LY[i] & my) >>> 0) >>> sy;
    t[i] = g.sample(l, fp(x + fp(vx * ax)), fp(fp(vy * ay) + y));
  }
  l.set(t);
};

// 0x08 Generate Square, 0x40845f: a white (0x00ffffff) frame of thickness b6 around the
// rectangle centre (b2, b3), half-size (b4, b5), each bound clamped to 0..255.
OPS[0x08] = (g, r) => {
  const l = g.layer[r[1]], cx = r[2], cy = r[3], w = r[4], h = r[5], t = r[6];
  const lo = (v) => (v < 0 ? 0 : v), hi = (v) => (v > 255 ? 255 : v);
  const x0 = lo(cx - w), x1 = hi(cx + w), y0 = lo(cy - h), y1 = hi(cy + h);
  const xo0 = lo(cx - t - w), xo1 = hi(cx + w + t), yo0 = lo(cy - t - h), yo1 = hi(cy + h + t);
  const set = (x, y) => { l[((y & 0xff) << 8) | (x & 0xff)] = 0xffffff; };
  for (let y = yo0; y < y0; y++) for (let x = xo0; x < xo1; x++) set(x, y);
  for (let y = y0; y < y1; y++) { for (let x = xo0; x < x0; x++) set(x, y); for (let x = x1; x < xo1; x++) set(x, y); }
  for (let y = y1; y < yo1; y++) for (let x = xo0; x < xo1; x++) set(x, y);
};

// Catmull-Rom-like cubic, 0x4089dd, in x87 order. p0..p3 are integers, t a float.
function cubic(p0, p1, p2, p3, t) {
  const A = fp(p0 - p1), P = fp(fp(p3 - p2) - A);
  const Q = fp(fp(fp(A - P) * t) * t);
  const S = fp(Q + fp(fp(p2 - p0) * t));
  const U = fp(S + fp(fp(fp(P * t) * t) * t));
  return fp(U + p1);
}

// 0x01 Generate Subplasma, 0x4086dd: density D (b2), channel (b3), seed (b4).
OPS[0x01] = (g, r) => {
  const l = g.layer[r[1]], D = r[2], c = r[3];
  g.seed = r[4];
  clearChannel(l, c);
  const grid = new Uint8Array(D * D), rows = new Uint8Array(D * 256);
  for (let k = 0; k < D * D; k++) grid[k] = g.rand(0x38 + k);
  const step = D ? Math.trunc(256 / D) : 0, m = (D - 1) & 0xff, sh = (c << 3) & 0xff;
  // horizontal: each grid row into a 256-wide row, written sequentially
  let o = 0;
  for (let row = 0; row < D; row++) for (let j = 0; j < D; j++) {
    const b = row * D, p1 = grid[b + j], p2 = grid[b + ((j + 1) & m)], p3 = grid[b + ((j + 2) & m)], p0 = grid[b + ((j - 1) & m)];
    for (let t = 0; t < step; t++) rows[o++] = clampFtol(cubic(p0, p1, p2, p3, fp(t / step)));
  }
  // vertical: per column, OR the channel into the layer
  for (let x = 0; x < 256; x++) {
    let dst = x;
    for (let row = 0; row < D; row++) {
      const p0 = rows[(((row - 1) & m) << 8) + x], p1 = rows[(row << 8) + x], p2 = rows[(((row + 1) & m) << 8) + x], p3 = rows[(((row + 2) & m) << 8) + x];
      for (let t = 0; t < step; t++, dst += 256) {
        const v = clampFtol(cubic(p0, p1, p2, p3, fp(t / step)));
        if (dst < N) l[dst] = (l[dst] | (v << (sh & 31))) >>> 0;
      }
    }
  }
};

// 0x10 Generate Windows Font, 0x409192. GDI draws white text (CreateFontA: height b6,
// weight b7*100, italic b8&1, underline b8&2, ANTIALIASED_QUALITY; face by b5 from the
// table at 0x40937f; TextOutA at (b3, b4)) into a black 256x256 DIB. Then, per pixel, the
// DIB's blue byte g: if g != 0 the layer pixel becomes g*0x010101 (alpha 0); else it is
// left as it was (0x409322..0x409346). The glyph mask is the recorded GDI output.
export const FONT_FACES = ['Arial', 'Courier', 'Verdana', 'Microsoft Sans Serif', 'Times New Roman', 'Tahoma', 'Impact', 'Georgia', 'Comic Sans MS'];
OPS[0x10] = (g, r) => {
  const l = g.layer[r[1]], m = g.glyphs[g.glyphIndex++];
  if (!m) throw new Error(`font record needs glyph mask ${g.glyphIndex - 1}, which was not supplied`);
  for (let i = 0; i < N; i++) if (m[i]) l[i] = m[i] * 0x010101;
};

// 0x04 Generate Cells, 0x408a18: N points (b2) from the PRNG (seed b4), x = rand(k+12+0xde),
// y = rand(k+12); per texel the nearest point under wrap-around distance (a component over
// 128 becomes 255 - it); value = sqrt(d2) * ((N+10) * intensity(b3) * 0.0009), truncated,
// over 255 -> 255, OR-ed into channel b5.
OPS[0x04] = (g, r) => {
  const l = g.layer[r[1]], n = r[2], inten = r[3], c = r[5], sh = (c << 3) & 0xff;
  g.seed = r[4];
  clearChannel(l, c);
  const X = new Int32Array(n), Y = new Int32Array(n);
  for (let k = 0; k < n; k++) { X[k] = g.rand(12 + k + 0xde); Y[k] = g.rand(12 + k); }
  const scale = fp(fp((n + 10) * inten) * 0.0009000000427477062);
  const wrap = (v) => { v = v < 0 ? -v : v; return v > 128 ? 255 - v : v; };
  let i = 0, bi = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
    let best = 0xffffff;
    for (let k = 0; k < n; k++) {
      const dx = wrap(X[k] - x), dy = wrap(Y[k] - y), d2 = dy * dy + dx * dx;
      if (d2 < best) { best = d2; bi = k; }
    }
    const dx = wrap(X[bi] - x), dy = wrap(Y[bi] - y);
    let v = Math.trunc(fp(fp(Math.sqrt(dy * dy + dx * dx)) * scale)) >>> 0;
    if (v > 255) v = 255;
    l[i] = (l[i] | (v << (sh & 31))) >>> 0;
  }
};

// 0x0a Generate Environment Map With Cutoff, 0x408c12: radius b2, cutoff b3, channel b4.
// a = R*0.25 + 64; cc = cut/256 * a; inv = 255 / (a - cc + 0.001); per texel
// s = sqrt((x-128)^2 + (y-128)^2) - cc; s < 0 -> 255, else 255 - min(s*inv, 255), truncated.
OPS[0x0a] = (g, r) => {
  const l = g.layer[r[1]], c = r[4], sh = (c << 3) & 31;
  const a = fp(fp(r[2] * 0.25) + 64), cut = r[3];
  clearChannel(l, c);
  const cc = fp(fp(cut * 0.00390625) * a);
  const inv = fp(255 / fp(fp(a - cc) + 0.0010000000474974513));
  let i = 0;
  for (let y = 0; y < 256; y++) {
    const ty = fp(y - 128), ty2 = fp(ty * ty);
    for (let x = 0; x < 256; x++, i++) {
      const tx = fp(x - 128);
      const s = fp(fp(Math.sqrt(fp(fp(tx * tx) + ty2))) - cc);
      let v;
      if (s < 0) v = 0xff;
      else { let u = fp(s * inv); if (u > 255) u = 255; v = Math.trunc(fp(255 - u)); }
      l[i] = (l[i] | (v << sh)) >>> 0;
    }
  }
};

// 0x02 Generate Perlin Noise, 0x408e69: channel b2, seed b3. Six octaves, F = 2..64; per
// octave a FxF grid from the PRNG (counter from 0xf5, continuing across octaves), cosine-
// interpolated (c90 at -512*t/step) along rows, then columns scaled by 0.5^o, clamped,
// truncated and ADDED (carries included) into the channel.
// The grid quirk, transcribed: octave o writes its F*F values at offset F(o-1)^2 of one
// buffer but interpolates from offset 0 (the row pointer is reset before the horizontal
// pass, not before the fill), so it reads the previous octaves' values too.
OPS[0x02] = (g, r) => {
  const l = g.layer[r[1]], c = r[2], sh = (c << 3) & 0xff;
  g.seed = r[3];
  clearChannel(l, c);
  const grid = new Uint8Array(0x10000), rows = new Uint8Array(0x10000), cosT = tables.c90;
  let rc = 0xf5, fillAt = 0, F = 2;
  const interp = (a, b, t, s) => {
    const idx = Math.trunc(fp(fp(t / s) * -512));
    const f = fp(fp(1 - cosT[-idx]) * 0.5);
    return fp(fp(fp(1 - f) * a) + fp(b * f));
  };
  const clampF = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let o = 1; o < 7; o++, F = (F << 1) & 0xff) {
    for (let k = 0; k < F * F; k++) grid[fillAt + k] = g.rand(rc++);
    const step = Math.trunc(256 / F) & 0xff, m = (F - 1) & 0xff, amp = Math.pow(0.5, o);
    let out = 0;
    for (let row = 0; row < F; row++) {
      const b = row * F;
      for (let j = 0; j < F; j++) {
        const a = grid[b + j], bb = grid[b + ((j + 1) & m)];
        for (let t = 0; t < step; t++) rows[out++] = Math.trunc(clampF(interp(a, bb, t, step)));
      }
    }
    for (let x = 0; x < 256; x++) {
      let dst = x;
      for (let row = 0; row < F; row++) {
        const a = rows[(row << 8) + x], bb = rows[(((row + 1) & m) << 8) + x];
        for (let t = 0; t < step; t++, dst += 256) {
          const v = Math.trunc(clampF(fp(interp(a, bb, t, step) * amp)));
          if (dst < N) l[dst] = (l[dst] + (v << (sh & 31))) >>> 0;
        }
      }
    }
    fillAt = F * F;
  }
};

// 0x60 Layer Add, 0x40915b: paddusb, all four bytes.
OPS[0x60] = (g, r) => {
  const d = g.bytes[r[1]], s = g.bytes[r[2]];
  for (let i = 0; i < 4 * N; i++) { const v = d[i] + s[i]; d[i] = v > 255 ? 255 : v; }
};

// RGB -> HSV, 0x409493. Returns float h (degrees, [0,360) or -1 when undefined), s, v.
// The comparisons are the x87 ones decoded from their `test ah` masks; every value is a
// float, every operation rounded by fp.
function rgb2hsv(p) {
  const R = (p >>> 16) & 0xff, G = (p >>> 8) & 0xff, B = p & 0xff;
  const mx1 = R > G ? R : G, max = B > mx1 ? B : mx1;
  const mn1 = R < G ? R : G, min = B < mn1 ? B : mn1;
  const v = max;
  if (max === 0) return { h: -1, s: 0, v };
  const delta = max - min, s = fp(delta / max);
  if (s === 0) return { h: -1, s, v };
  const dR = max - R, dG = max - G, dB = max - B;
  let h;
  if (R === max) h = fp(fp(dB - dG) / delta);
  else if (G === max) h = fp(fp(fp(dR - dB) / delta) + 2);
  else h = fp(fp(fp(dG - dR) / delta) + 4);
  h = fp(h * 60);
  while (h < 0) h = fp(h + 360);
  while (h >= 360) h = fp(h - 360);
  return { h, s, v };
}
// HSV -> RGB, 0x40963b. Channels truncated (_ftol) and, as unsigned, capped at 255 — a
// negative channel therefore becomes 255. The switch's default (i outside 0..5) is kept:
// it yields R = f, G = s, B = v. Alpha is 0.
function hsv2rgb(h, s, v) {
  while (h < 0) h = fp(h + 360);
  while (h >= 360) h = fp(h - 360);
  let R, G, B;
  if (s === 0) { R = G = B = v; }
  else {
    const hh = fp(h * 0.01666666753590107), fl = Math.floor(hh), f = fp(hh - fl);
    const p = fp(fp(1 - s) * v), q = fp(fp(1 - fp(f * s)) * v), t = fp(fp(1 - fp(fp(1 - f) * s)) * v);
    switch (Math.trunc(fl)) {
      case 0: R = v; G = t; B = p; break;
      case 1: R = q; G = v; B = p; break;
      case 2: R = p; G = v; B = t; break;
      case 3: R = p; G = q; B = v; break;
      case 4: R = t; G = p; B = v; break;
      case 5: R = v; G = p; B = q; break;
      default: R = f; G = s; B = v;
    }
  }
  const c = (x) => { const n = Math.trunc(x) >>> 0; return n > 255 ? 255 : n; };
  return ((c(R) << 16) | (c(G) << 8) | c(B)) >>> 0;
}

// 0x4b Hue Map, 0x4093a3: hue += map(b2).channel(b5) * scale(b4*0.01) + increment(b3*1.40625),
// one wrap at 360; s and v kept.
OPS[0x4b] = (g, r) => {
  const l = g.layer[r[1]], map = g.layer[r[2]], inc = fp(r[3] * 1.40625), scale = fp(r[4] * 0.009999999776482582);
  const m = chMask(r[5]), sh = (r[5] << 3) & 31;
  for (let i = 0; i < N; i++) {
    const { h, s, v } = rgb2hsv(l[i]);
    const mv = ((map[i] & m) >>> 0) >>> sh;
    let hh = fp(fp(fp(mv * scale) + h) + inc);
    const ss = s < 0 ? 0 : s;
    if (!(hh < 360)) hh = fp(hh - 360);
    l[i] = hsv2rgb(hh, ss, v);
  }
};

// 0x42 HSV, 0x40979c: hue += (b2<<8 | b3), saturation -= b4/255 (floored at 0).
OPS[0x42] = (g, r) => {
  const l = g.layer[r[1]], dh = (r[2] << 8) | r[3], ds = fp(r[4] * 0.003921568859368563);
  for (let i = 0; i < N; i++) {
    const { h, s, v } = rgb2hsv(l[i]);
    let hh = fp(h + dh), ss = fp(s - ds);
    if (ss < 0) ss = 0;
    if (!(hh < 360)) hh = fp(hh - 360);
    l[i] = hsv2rgb(hh, ss, v);
  }
};

// 0x46 Colorize, 0x40985d: L = max(r,g,b)/255; out = (R1,G1,B1) + L * ((R2,G2,B2) - (R1,G1,B1)),
// truncated and OR-combined without clamping; alpha 0.
OPS[0x46] = (g, r) => {
  const l = g.layer[r[1]], R1 = r[2], G1 = r[3], B1 = r[4], dR = r[5] - R1, dG = r[6] - G1, dB = r[7] - B1;
  for (let i = 0; i < N; i++) {
    const p = l[i], b = p & 0xff, gg = (p >>> 8) & 0xff, rr = (p >>> 16) & 0xff;
    const m1 = rr > gg ? rr : gg, mx = b > m1 ? b : m1;
    const L = fp(mx * 0.003921568859368563);
    const R = Math.trunc(fp(fp(dR * L) + R1)), G = Math.trunc(fp(fp(dG * L) + G1)), B = Math.trunc(fp(fp(dB * L) + B1));
    l[i] = ((((R << 8) | G) << 8) | B) >>> 0;
  }
};

// 0x43 Emboss, 0x409984: per channel (R, G, B) the sum of the right/lower-right neighbours
// minus the left/upper-left ones, + 128, clamped; alpha 0. Neighbour order (k = 0..7):
// (y-1,x-1) (y,x-1) (y+1,x-1) (y-1,x) | (y+1,x) (y-1,x+1) (y,x+1) (y+1,x+1); k0..3 subtract,
// k4..7 add. Coordinates wrap in a byte. Via the scratch.
OPS[0x43] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch;
  const DY = [-1, 0, 1, -1, 1, -1, 0, 1], DX = [-1, -1, -1, 0, 0, 1, 1, 1];
  const cl = (v) => (v > 255 ? 255 : v < 0 ? 0 : v);
  let i = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
    let R = 0x80, G = 0x80, B = 0x80;
    for (let k = 0; k < 8; k++) {
      const p = l[(((y + DY[k]) & 0xff) << 8) | ((x + DX[k]) & 0xff)], sg = k < 4 ? -1 : 1;
      R += sg * ((p >>> 16) & 0xff); G += sg * ((p >>> 8) & 0xff); B += sg * (p & 0xff);
    }
    t[i] = ((cl(R) << 16) | (cl(G) << 8) | cl(B)) >>> 0;
  }
  l.set(t);
};

// 0x45 Contrast, 0x409b21: per byte (alpha too) ((b - 127) * c >> 7) + 128, saturated.
OPS[0x45] = (g, r) => {
  const d = g.bytes[r[1]], c = r[2];
  for (let i = 0; i < 4 * N; i++) d[i] = sat(((((d[i] - 127) * c) << 16) >> 16 >> 7) + 128);
};

// 0x81 Directional Blur, 0x409c26. The intro reads: b2 = a DIRECTION LAYER, b3 = its
// channel, b4 = the sample count n (the tool labels b2 "Channel" and b3 "Number Of
// Pixels"; the handler is the authority). Per texel: angle a = that channel's byte;
// n bilinear samples of layer b1 from (x, y) stepping (c8c[a], c9c[a]); the R, G, B sums
// divided by n (unsigned). Alpha 0. Via the scratch.
OPS[0x81] = (g, r) => {
  const l = g.layer[r[1]], dir = g.layer[r[2]], sh = (r[3] << 3) & 0xff, n = r[4], t = g.scratch;
  const { c8c, c9c } = tables;
  let i = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
    const a = (dir[i] >>> (sh & 31)) & 0xff, dx = c8c[a], dy = c9c[a];
    let fx = x, fy = y, R = 0, G = 0, B = 0;
    for (let k = 0; k < n; k++) {
      const p = g.sample(l, fx, fy);
      fx = fp(fx + dx); fy = fp(fy + dy);
      R += (p >>> 16) & 0xff; G += (p >>> 8) & 0xff; B += p & 0xff;
    }
    t[i] = n ? (((Math.trunc(R / n) << 8 | Math.trunc(G / n)) << 8) | Math.trunc(B / n)) >>> 0 : 0;
  }
  l.set(t);
};

// 0x80 Normal Blur, 0x409d46: b2 passes of the average of the four DIAGONAL neighbours,
// computed with packed masks: floor(sum/4) per channel, alpha 0. Via the scratch.
OPS[0x80] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch;
  for (let pass = 0; pass < r[2]; pass++) {
    let i = 0;
    for (let y = 0; y < 256; y++) {
      const up = ((y - 1) & 0xff) << 8, dn = ((y + 1) & 0xff) << 8;
      for (let x = 0; x < 256; x++, i++) {
        const xl = (x - 1) & 0xff, xr = (x + 1) & 0xff;
        const q = [l[up | xl], l[up | xr], l[dn | xl], l[dn | xr]];
        let R = 0, G = 0, B = 0;
        for (const p of q) { R += (p >>> 16) & 0xff; G += (p >>> 8) & 0xff; B += p & 0xff; }
        t[i] = (((R >>> 2) << 16) | ((G >>> 2) << 8) | (B >>> 2)) >>> 0;
      }
    }
    l.set(t);
  }
};

// 0x83 Zoom Blur, 0x409ea2: amount A (b2). Per texel, polar about (127.5, 127.5): radius
// r = sqrt(dx^2+dy^2), angle index trunc(atan2(dy, dx) * 162.97452) & 1023 into the
// 1024-entry cos/sin tables; A pairs of bilinear samples at radii r+2k and r-2k; the
// R, G, B sums divided by 2A. Alpha 0. Via the scratch.
OPS[0x83] = (g, r) => {
  const l = g.layer[r[1]], A = r[2], t = g.scratch, { c90, c94 } = tables, K = 127.5;
  let i = 0;
  for (let y = 0; y < 256; y++) {
    const ty = fp(y - K), ty2 = fp(ty * ty);
    for (let x = 0; x < 256; x++, i++) {
      const tx = fp(x - K);
      const rad = Math.fround(Math.sqrt(fp(fp(tx * tx) + ty2)));
      const k = Math.trunc(fp(atan2(ty, tx) * 162.97451782226562)) & 0x3ff;
      const c = c90[k], s = c94[k];
      let d1 = rad, d2 = rad, R = 0, G = 0, B = 0;
      for (let j = 0; j < A; j++) {
        let p = g.sample(l, fp(fp(d1 * c) + K), fp(fp(d1 * s) + K));
        R += (p >>> 16) & 0xff; G += (p >>> 8) & 0xff; B += p & 0xff;
        p = g.sample(l, fp(fp(d2 * c) + K), fp(fp(d2 * s) + K));
        R += (p >>> 16) & 0xff; G += (p >>> 8) & 0xff; B += p & 0xff;
        d1 = fp(d1 + 2); d2 = fp(d2 - 2);
      }
      const n = 2 * A;
      t[i] = n ? (((Math.trunc(R / n) << 8 | Math.trunc(G / n)) << 8) | Math.trunc(B / n)) >>> 0 : 0;
    }
  }
  l.set(t);
};
// atan2 as the intro's CRT returns it, before the 24-bit multiply. Settled against the
// oracle: see texgen-compare.mjs --atan.
let atan2 = (y, x) => Math.atan2(y, x);
export function setAtan2(f) { atan2 = f; }

// 0x85 Blur Gaussian, 0x40a062: radius R (b2). Kernel R x R: w = max(0, R/2 - dist) with
// dist from (k - R/2), weights trunc(w * 65536) as integers; norm = 1 / (sum of the float
// w). Per texel the window starts at (x - (R>>1), y - (R>>1)), wrapping in a byte; per
// channel sum += (c * wi) >>> 16; out = trunc(sum * norm), OR-combined. Alpha 0.
OPS[0x85] = (g, r) => {
  const l = g.layer[r[1]], R = r[2], t = g.scratch;
  const Rf = R, half = fp(0.5 * Rf), ker = new Int32Array(R * R);
  let sum = 0, k = 0;
  for (let ky = 0; ky < Rf; ky = fp(ky + 1)) {
    const dy = fp(ky - half), dy2 = fp(dy * dy);
    for (let kx = 0; kx < Rf; kx = fp(kx + 1)) {
      const dx = fp(kx - half);
      let w = fp(half - Math.fround(Math.sqrt(fp(fp(dx * dx) + dy2))));
      if (w < 0) w = 0;
      ker[k++] = Math.trunc(fp(65536 * w));
      sum = fp(w + sum);
    }
  }
  const norm = fp(1 / sum), hb = R >> 1;
  let i = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
    let sr = 0, sg = 0, sb = 0, kk = 0;
    for (let j = 0; j < R; j++) {
      const Y = (y - hb + j) & 0xff;
      for (let q = 0; q < R; q++) {
        const p = l[(Y << 8) | ((x - hb + q) & 0xff)], w = ker[kk++];
        sr += (((p >>> 16) & 0xff) * w) >>> 16; sg += (((p >>> 8) & 0xff) * w) >>> 16; sb += ((p & 0xff) * w) >>> 16;
      }
    }
    const o = (v) => Math.trunc(fp(v * norm));
    t[i] = (((o(sr) << 8 | o(sg)) << 8) | o(sb)) >>> 0;
  }
  l.set(t);
};

// 0x407b79: AND every pixel with the channel's inverse mask.
function clearChannel(l, c) { const k = chKeep(c); for (let i = 0; i < N; i++) l[i] = (l[i] & k) >>> 0; }

// ---- the driver: 0x406dca's sequence. scripts = the sixteen script byte arrays in table
// order; glyphs = the font masks in execution order. Returns the texture images in the
// order the engine uploads them: [loading, script 0 .. script 15], each 262144 bytes
// (BGRA as the dwords lie in memory). onRecord(script, rec, generator) runs after each
// record, as the intro's loading bar does; onLoading(image) runs once the loading text
// exists, before the first script (where 0x40a486 builds the loading screen, 0x40c6bc).
export const SCRIPT_TEXTURE_IDS = [0, 1, 2, 3, 4, 13, 14, 15, 16, 10, 12, 17, 19, 20, 21, 22];
export const LOADING_TEXTURE_ID = 18;
export function generateAll(scripts, glyphs, onRecord, onLoading) {
  const g = new Generator(); g.glyphs = glyphs;
  g.reset();
  g.exec(Uint8Array.of(0x10, 0, 0, 5, 5, 6, 0x50, 2, 0));   // "Loading...", 0x406e6c..0x406e8a
  const out = [new Uint8Array(g.bytes[0])];
  if (onLoading) onLoading(out[0]);
  scripts.forEach((sc, si) => {
    g.reset();                                              // 0x40a8e8
    const n = sc[1];
    for (let k = 0; k < n; k++) {
      g.exec(sc.subarray(2 + 9 * k, 11 + 9 * k));
      if (onRecord) onRecord(si, k, g);
    }
    out.push(new Uint8Array(g.bytes[0]));                   // 0x40a60a: layer 0 out
  });
  return out;
}

// ---- the one texture the generator does not make: 0x406fd4..0x40709a, 32x32, id 11.
// A sphere-shaded spot: v = 255 - min(255, trunc(255 * sqrt(2s - s^2))), s = 0.05 * r,
// r the distance from (15.5, 15.5). Grey, alpha 0, row-major from the top. Runs on the
// main thread after CreateDevice, at 24-bit precision (the result is the same at 53).
export const SPOT_TEXTURE_ID = 11;
export function spotTexture() {
  const out = new Uint8Array(32 * 32 * 4);
  const C = 15.5, K = Math.fround(0.05);
  let i = 0;
  for (let y = 0; y < 32; y++) {
    const dy = y - C, dy2 = Math.fround(dy * dy);
    for (let x = 0; x < 32; x++, i++) {
      const dx = x - C;
      const sR = fp(Math.sqrt(fp(fp(dx * dx) + dy2)) * K);
      const t = fp(fp(sR + sR) - fp(sR * sR));
      let v = Math.trunc(fp(Math.sqrt(t) * 255)) >>> 0;
      if (v > 255) v = 255;
      const c = 255 - v;
      out[4 * i] = c; out[4 * i + 1] = c; out[4 * i + 2] = c; out[4 * i + 3] = 0;
    }
  }
  return out;
}

export { OPS, cubic, chMask, chKeep, rgb2hsv, hsv2rgb };
