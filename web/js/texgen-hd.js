// texgen-hd.js — the remaster's texture generator: texgen.js's operators at S x the
// resolution (S = 4: 1024x1024), running the same scripts.
//
// texgen.js is the intro's generator, bit-exact and gated (texgen-vs-oracle). This is a
// REMASTER, additive: the generator re-run on a finer grid, not an upscale of its output.
// Its guard is that at S = 1 every operator here reduces to texgen.js's arithmetic, so it
// equals the intro on all 184 records (texgen-hd-identity.mjs); at S > 1 the same quantities
// are measured in the intro's texel units:
//   - offsets, sizes, radii and displacements in texels are multiplied by S;
//   - an HD texel (x, y) stands at u = (x + 0.5) / S - 0.5 in the intro's texels (centres
//     aligned), where an operator is analytic in position (cells, the environment map);
//   - the noise grids keep their cell counts and PRNG values; a cell spans S times the texels;
//   - blurs keep their reach: Directional and Zoom take S times the samples at 1/S the step;
//     Normal Blur's diagonal average runs S^2 times per pass (the same variance); the
//     Gaussian's cone is S times as wide, applied as a circular convolution by FFT (the
//     intro's window wraps in a byte, so its convolution is circular too);
//   - Zoom Blur's angle is exact at S > 1 (the intro's 1024-step table quantises the angle
//     to 1.1 texels at the rim at 256; at 1024 that would be 4.4 texels of visible banding).
// Integer semantics (saturation, truncation, the MMX lane quirk of Layer Multiply, alpha
// handling) are the intro's at every S.
//
// EXTENT (offline only: work/tools/bake-logo.mjs): opts.extent E = 2 runs the script on a
// canvas E times the intro's, the intro's 256-texel area in its middle (HD texel x stands at
// u = (x - o + 0.5) / S - 0.5, o = 128 S (E - 1)): the wrap at the intro's edge becomes open
// canvas, so blurs and streaks run on past it. Only the operators script #9 (the Synergy
// title) uses are defined there (EXTENT_OPS); cells stay periodic in the intro's 256.
//
// GDI TEXT (0x10): the masks are inputs, as in texgen.js; at S > 1 they are the offline bake
// of work/tools/bake-glyphs.mjs (the recording host's font files, GDI's cell metrics).
import { tables, FONT_FACES } from './texgen.js';
export { FONT_FACES };

let fp = Math.fround;
const chMask = (c) => (c === 0 ? 0xff : c === 1 ? 0xff00 : c === 2 ? 0xff0000 : c) >>> 0;
const chKeep = (c) => (c === 0 ? 0xffffff00 : c === 1 ? 0xffff00ff : c === 2 ? 0xff00ffff : c) >>> 0;
const sat = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const clampFtol = (x) => { const v = Math.trunc(x); return v < 0 ? 0 : v > 255 ? 255 : v; };

export class HDGenerator {
  constructor(S = 4, { extent = 1 } = {}) {
    if (![1, 2, 4, 8].includes(S)) throw new Error(`texgen-hd: scale ${S} (1, 2, 4 or 8)`);
    if (![1, 2].includes(extent)) throw new Error(`texgen-hd: extent ${extent} (1 or 2)`);
    this.S = S; this.E = extent; this.W = 256 * S * extent; this.N = this.W * this.W; this.sh = Math.log2(this.W);
    this.o = 128 * S * (extent - 1);                 // the intro's area's origin, in HD texels
    this.layer = Array.from({ length: 10 }, () => new Uint32Array(this.N));
    this.bytes = this.layer.map((l) => new Uint8Array(l.buffer));
    this.scratch = new Uint32Array(this.N);
    this.seed = 0x17;
    this.glyphs = []; this.glyphIndex = 0;
  }
  reset() { for (const l of this.layer) l.fill(0); this.scratch.fill(0); }
  // the intro's PRNG, 0x407b17 (texgen.js)
  rand(n) {
    const c = (n + 0x11e0) | 0, s = this.seed;
    const A = (Math.imul(c + 3, c) + s * 0x57) | 0;
    const B = (Math.imul(c, c) + s * 0x1a79) | 0;
    const sq = Math.imul(A, A);
    const r = ((sq << 3) | (sq >>> 29)) | 0;
    let e = (r + B + (r & 1)) | 0;
    e = ((e ^ 0x0fffffff) + 3) | 0;
    e = Math.imul(e, B);
    e = ((e << 14) | (e >>> 18)) | 0;
    return Math.imul(e, A) & 0xff;
  }
  // 0x407fb9's bilinear sample, in HD texels: the intro's 8.8 fixed point, wrapping at W
  sample(src, fx, fy) {
    const W = this.W, m = W - 1, sh = this.sh;
    const ix = Math.trunc(Math.fround(fx) * 256) | 0, iy = Math.trunc(Math.fround(fy) * 256) | 0;
    const x = (ix >> 8) & m, y = (iy >> 8) & m;
    const x1 = (x + 1) & m, y1 = (y + 1) & m;
    const p00 = src[(y << sh) | x], p10 = src[(y << sh) | x1], p01 = src[(y1 << sh) | x], p11 = src[(y1 << sh) | x1];
    const fxf = ix & 0xff, fyf = iy & 0xff, gx = 255 - fxf, gy = 255 - fyf;
    let out = 0;
    for (let k = 0; k < 32; k += 8) {
      const top = ((((p00 >>> k) & 0xff) * gx) >>> 8) + ((((p10 >>> k) & 0xff) * fxf) >>> 8);
      const bot = ((((p01 >>> k) & 0xff) * gx) >>> 8) + ((((p11 >>> k) & 0xff) * fxf) >>> 8);
      out |= sat((((top * gy) & 0xffff) >>> 8) + (((bot * fyf) & 0xffff) >>> 8)) << k;
    }
    return out >>> 0;
  }
  // the intro's texel coordinate of HD texel x (centres aligned; x itself at S = 1)
  u(x) { return this.S === 1 && this.E === 1 ? x : (x - this.o + 0.5) / this.S - 0.5; }
  clearChannel(l, c) { const k = chKeep(c); for (let i = 0; i < this.N; i++) l[i] = (l[i] & k) >>> 0; }
  exec(r) {
    const f = OPS[r[0]];
    if (!f) throw new Error(`opcode 0x${r[0].toString(16)} has no handler in the intro`);
    if (this.E > 1 && !EXTENT_OPS.has(r[0])) throw new Error(`texgen-hd: opcode 0x${r[0].toString(16)} is not defined at extent ${this.E}`);
    f(this, r);
  }
}

const OPS = {};
// the operators defined on an extended canvas (script #9's)
const EXTENT_OPS = new Set([0x10, 0x66, 0x85, 0x61, 0x60, 0x83, 0x04, 0x23, 0x22]);
// ---- per-texel operators: resolution-free, the intro's loops over N texels
OPS[0x61] = (g, r) => { const d = g.bytes[r[1]], s = g.bytes[r[2]]; for (let i = 0; i < 4 * g.N; i++) { const v = d[i] - s[i]; d[i] = v < 0 ? 0 : v; } };
OPS[0x60] = (g, r) => { const d = g.bytes[r[1]], s = g.bytes[r[2]]; for (let i = 0; i < 4 * g.N; i++) { const v = d[i] + s[i]; d[i] = v > 255 ? 255 : v; } };
OPS[0x66] = (g, r) => { g.layer[r[1]].set(g.layer[r[2]]); };
OPS[0x62] = (g, r) => { const d = g.bytes[r[1]], s = g.bytes[r[2]], a = r[3], b = 255 - a; for (let i = 0; i < 4 * g.N; i++) d[i] = sat(((d[i] * b) >>> 8) + ((s[i] * a) >>> 8)); };
OPS[0x64] = (g, r) => {
  const d = g.bytes[r[1]], s = g.layer[r[2]], sh = (r[3] << 3) & 0xff, m = (0xff << (sh & 31)) >>> 0;
  for (let q = 0; q < g.N; q += 2) {
    const v0 = ((s[q] & m) >>> 0) >>> (sh & 31) & 0xffff, v1 = ((s[q + 1] & m) >>> 0) >>> (sh & 31) & 0xffff;
    for (let p = 0; p < 2; p++) for (let k = 0; k < 4; k++) { const i = 4 * (q + p) + k; d[i] = sat(((d[i] * ((k & 1) ? v1 : v0)) & 0xffff) >>> 8); }
  }
};
OPS[0x65] = (g, r) => {
  const d = g.bytes[r[1]], s = g.layer[r[2]], sh = (r[3] << 3) & 0xff;
  for (let p = 0; p < g.N; p++) { const v = ((s[p] >>> (sh & 31)) & 0xff) - 128; for (let k = 0; k < 4; k++) d[4 * p + k] = sat(d[4 * p + k] + v); }
};
OPS[0x45] = (g, r) => { const d = g.bytes[r[1]], c = r[2]; for (let i = 0; i < 4 * g.N; i++) d[i] = sat(((((d[i] - 127) * c) << 16) >> 16 >> 7) + 128); };

function rgb2hsv(p) {
  const R = (p >>> 16) & 0xff, G = (p >>> 8) & 0xff, B = p & 0xff;
  const mx1 = R > G ? R : G, max = B > mx1 ? B : mx1, mn1 = R < G ? R : G, min = B < mn1 ? B : mn1;
  const v = max;
  if (max === 0) return [-1, 0, v];
  const delta = max - min, s = fp(delta / max);
  if (s === 0) return [-1, s, v];
  const dR = max - R, dG = max - G, dB = max - B;
  let h;
  if (R === max) h = fp(fp(dB - dG) / delta);
  else if (G === max) h = fp(fp(fp(dR - dB) / delta) + 2);
  else h = fp(fp(fp(dG - dR) / delta) + 4);
  h = fp(h * 60);
  while (h < 0) h = fp(h + 360);
  while (h >= 360) h = fp(h - 360);
  return [h, s, v];
}
function hsv2rgb(h, s, v) {
  while (h < 0) h = fp(h + 360);
  while (h >= 360) h = fp(h - 360);
  let R, G, B;
  if (s === 0) { R = G = B = v; } else {
    const hh = fp(h * 0.01666666753590107), fl = Math.floor(hh), f = fp(hh - fl);
    const p = fp(fp(1 - s) * v), q = fp(fp(1 - fp(f * s)) * v), t = fp(fp(1 - fp(fp(1 - f) * s)) * v);
    switch (Math.trunc(fl)) {
      case 0: R = v; G = t; B = p; break; case 1: R = q; G = v; B = p; break;
      case 2: R = p; G = v; B = t; break; case 3: R = p; G = q; B = v; break;
      case 4: R = t; G = p; B = v; break; case 5: R = v; G = p; B = q; break;
      default: R = f; G = s; B = v;
    }
  }
  const c = (x) => { const n = Math.trunc(x) >>> 0; return n > 255 ? 255 : n; };
  return ((c(R) << 16) | (c(G) << 8) | c(B)) >>> 0;
}
OPS[0x4b] = (g, r) => {
  const l = g.layer[r[1]], map = g.layer[r[2]], inc = fp(r[3] * 1.40625), scale = fp(r[4] * 0.009999999776482582);
  const m = chMask(r[5]), sh = (r[5] << 3) & 31;
  for (let i = 0; i < g.N; i++) {
    const [h, s, v] = rgb2hsv(l[i]);
    let hh = fp(fp(fp((((map[i] & m) >>> 0) >>> sh) * scale) + h) + inc);
    if (!(hh < 360)) hh = fp(hh - 360);
    l[i] = hsv2rgb(hh, s < 0 ? 0 : s, v);
  }
};
OPS[0x42] = (g, r) => {
  const l = g.layer[r[1]], dh = (r[2] << 8) | r[3], ds = fp(r[4] * 0.003921568859368563);
  for (let i = 0; i < g.N; i++) {
    const [h, s, v] = rgb2hsv(l[i]);
    let hh = fp(h + dh), ss = fp(s - ds);
    if (ss < 0) ss = 0;
    if (!(hh < 360)) hh = fp(hh - 360);
    l[i] = hsv2rgb(hh, ss, v);
  }
};
OPS[0x46] = (g, r) => {
  const l = g.layer[r[1]], R1 = r[2], G1 = r[3], B1 = r[4], dR = r[5] - R1, dG = r[6] - G1, dB = r[7] - B1;
  for (let i = 0; i < g.N; i++) {
    const p = l[i], b = p & 0xff, gg = (p >>> 8) & 0xff, rr = (p >>> 16) & 0xff, m1 = rr > gg ? rr : gg, mx = b > m1 ? b : m1;
    const L = fp(mx * 0.003921568859368563);
    const R = Math.trunc(fp(fp(dR * L) + R1)), G = Math.trunc(fp(fp(dG * L) + G1)), B = Math.trunc(fp(fp(dB * L) + B1));
    l[i] = ((((R << 8) | G) << 8) | B) >>> 0;
  }
};

// ---- positional operators: texel quantities x S
// 0x22 Distort Offset: X, Y texels -> S X, S Y
OPS[0x22] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch, W = g.W, m = W - 1, sh = g.sh, X = r[2] * g.S, Y = r[3] * g.S;
  for (let y = 0, i = 0; y < W; y++) { const row = ((y + Y) & m) << sh; for (let x = 0; x < W; x++, i++) t[i] = l[row | ((x + X) & m)]; }
  l.set(t);
};
// 0x23 Map Distort: the displacement X * amplitude, in texels -> x S
OPS[0x23] = (g, r) => {
  const l = g.layer[r[1]], LX = g.layer[r[2]], LY = g.layer[r[3]], t = g.scratch, W = g.W, S = g.S;
  const ax = Math.fround(r[4] * 0.00390625), ay = Math.fround(r[5] * 0.00390625);
  const mx = chMask(r[6]), my = chMask(r[7]), sx = (r[6] << 3) & 31, sy = (r[7] << 3) & 31;
  for (let y = 0, i = 0; y < W; y++) for (let x = 0; x < W; x++, i++) {
    const vx = ((LX[i] & mx) >>> 0) >>> sx, vy = ((LY[i] & my) >>> 0) >>> sy;
    t[i] = g.sample(l, fp(x + fp(fp(vx * ax) * S)), fp(fp(fp(vy * ay) * S) + y));
  }
  l.set(t);
};
// 0x08 Generate Square: every bound x S (the 0..255 clamp in the intro's texels)
OPS[0x08] = (g, r) => {
  const l = g.layer[r[1]], S = g.S, sh = g.sh, cx = r[2], cy = r[3], w = r[4], h = r[5], th = r[6];
  const lo = (v) => (v < 0 ? 0 : v) * S, hi = (v) => (v > 255 ? 255 : v) * S;
  const x0 = lo(cx - w), x1 = hi(cx + w), y0 = lo(cy - h), y1 = hi(cy + h);
  const xo0 = lo(cx - th - w), xo1 = hi(cx + w + th), yo0 = lo(cy - th - h), yo1 = hi(cy + h + th);
  const set = (x, y) => { l[(y << sh) | x] = 0xffffff; };
  for (let y = yo0; y < y0; y++) for (let x = xo0; x < xo1; x++) set(x, y);
  for (let y = y0; y < y1; y++) { for (let x = xo0; x < x0; x++) set(x, y); for (let x = x1; x < xo1; x++) set(x, y); }
  for (let y = y1; y < yo1; y++) for (let x = xo0; x < xo1; x++) set(x, y);
};
function cubic(p0, p1, p2, p3, t) {
  const A = fp(p0 - p1), P = fp(fp(p3 - p2) - A);
  const Q = fp(fp(fp(A - P) * t) * t);
  const S = fp(Q + fp(fp(p2 - p0) * t));
  const U = fp(S + fp(fp(fp(P * t) * t) * t));
  return fp(U + p1);
}
// 0x01 Generate Subplasma: the same D x D grid; a cell spans W / D texels
OPS[0x01] = (g, r) => {
  const l = g.layer[r[1]], D = r[2], c = r[3], W = g.W, N = g.N, sh = g.sh;
  g.seed = r[4];
  g.clearChannel(l, c);
  const grid = new Uint8Array(D * D), rows = new Uint8Array(D * W);
  for (let k = 0; k < D * D; k++) grid[k] = g.rand(0x38 + k);
  const step = D ? Math.trunc(W / D) : 0, m = (D - 1) & 0xff, csh = (c << 3) & 31;
  let o = 0;
  for (let row = 0; row < D; row++) for (let j = 0; j < D; j++) {
    const b = row * D, p1 = grid[b + j], p2 = grid[b + ((j + 1) & m)], p3 = grid[b + ((j + 2) & m)], p0 = grid[b + ((j - 1) & m)];
    for (let t = 0; t < step; t++) rows[o++] = clampFtol(cubic(p0, p1, p2, p3, fp(t / step)));
  }
  for (let x = 0; x < W; x++) {
    let dst = x;
    for (let row = 0; row < D; row++) {
      const p0 = rows[(((row - 1) & m) << sh) + x], p1 = rows[(row << sh) + x], p2 = rows[(((row + 1) & m) << sh) + x], p3 = rows[(((row + 2) & m) << sh) + x];
      for (let t = 0; t < step; t++, dst += W) {
        const v = clampFtol(cubic(p0, p1, p2, p3, fp(t / step)));
        if (dst < N) l[dst] = (l[dst] | (v << csh)) >>> 0;
      }
    }
  }
};
// 0x10 Generate Windows Font: the mask, W x W (texgen.js; the HD masks are baked)
OPS[0x10] = (g, r) => {
  const l = g.layer[r[1]], m = g.glyphs[g.glyphIndex++], A = 256 * g.S;
  if (!m || m.length !== A * A) throw new Error(`font record needs a ${A}x${A} glyph mask ${g.glyphIndex - 1}`);
  if (g.E === 1) { for (let i = 0; i < g.N; i++) if (m[i]) l[i] = m[i] * 0x010101; return; }
  for (let y = 0; y < A; y++) for (let x = 0, j = y * A, i = (y + g.o) * g.W + g.o; x < A; x++, j++, i++) if (m[j]) l[i] = m[j] * 0x010101;   // the area, mid-canvas
};
// 0x04 Generate Cells: the same points, distances in the intro's texels from u(x), u(y)
OPS[0x04] = (g, r) => {
  const l = g.layer[r[1]], n = r[2], inten = r[3], c = r[5], csh = (c << 3) & 31, W = g.W;
  g.seed = r[4];
  g.clearChannel(l, c);
  const X = new Float64Array(n), Y = new Float64Array(n);
  for (let k = 0; k < n; k++) { X[k] = g.rand(12 + k + 0xde); Y[k] = g.rand(12 + k); }
  const scale = fp(fp((n + 10) * inten) * 0.0009000000427477062);
  // at extent > 1 the distance is first taken mod 256 (the intro's period), then wrapped
  const wrap = g.E === 1 ? (v) => { v = v < 0 ? -v : v; return v > 128 ? 255 - v : v; } : (v) => { v = ((v % 256) + 256) % 256; return v > 128 ? 255 - v : v; };
  let i = 0, bi = 0;
  for (let y = 0; y < W; y++) {
    const uy = g.u(y);
    for (let x = 0; x < W; x++, i++) {
      const ux = g.u(x);
      let best = Infinity;
      for (let k = 0; k < n; k++) { const dx = wrap(X[k] - ux), dy = wrap(Y[k] - uy), d2 = dy * dy + dx * dx; if (d2 < best) { best = d2; bi = k; } }
      const dx = wrap(X[bi] - ux), dy = wrap(Y[bi] - uy);
      let v = Math.trunc(fp(fp(Math.sqrt(dy * dy + dx * dx)) * scale)) >>> 0;
      if (v > 255) v = 255;
      l[i] = (l[i] | (v << csh)) >>> 0;
    }
  }
};
// 0x0a Environment Map With Cutoff: the disc about the intro's (128, 128), from u(x), u(y)
OPS[0x0a] = (g, r) => {
  const l = g.layer[r[1]], c = r[4], csh = (c << 3) & 31, W = g.W;
  const a = fp(fp(r[2] * 0.25) + 64), cc = fp(fp(r[3] * 0.00390625) * a);
  g.clearChannel(l, c);
  const inv = fp(255 / fp(fp(a - cc) + 0.0010000000474974513));
  for (let y = 0, i = 0; y < W; y++) {
    const ty = fp(g.u(y) - 128), ty2 = fp(ty * ty);
    for (let x = 0; x < W; x++, i++) {
      const tx = fp(g.u(x) - 128), s = fp(fp(Math.sqrt(fp(fp(tx * tx) + ty2))) - cc);
      let v;
      if (s < 0) v = 0xff; else { let w = fp(s * inv); if (w > 255) w = 255; v = Math.trunc(fp(255 - w)); }
      l[i] = (l[i] | (v << csh)) >>> 0;
    }
  }
};
// 0x02 Perlin Noise: the same octave grids (and their stale-offset quirk); a cell spans
// W / F texels (the intro stores the step in a byte: at W = 256 it is at most 128)
OPS[0x02] = (g, r) => {
  const l = g.layer[r[1]], c = r[2], csh = (c << 3) & 31, W = g.W, N = g.N, sh = g.sh;
  g.seed = r[3];
  g.clearChannel(l, c);
  const grid = new Uint8Array(0x10000), rows = new Uint8Array(64 * W), cosT = tables.c90;
  let rc = 0xf5, fillAt = 0, F = 2;
  const interp = (a, b, t, s) => { const f = fp(fp(1 - cosT[-Math.trunc(fp(fp(t / s) * -512))]) * 0.5); return fp(fp(fp(1 - f) * a) + fp(b * f)); };
  const clampF = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let o = 1; o < 7; o++, F = (F << 1) & 0xff) {
    for (let k = 0; k < F * F; k++) grid[fillAt + k] = g.rand(rc++);
    const step = g.S === 1 ? Math.trunc(256 / F) & 0xff : Math.trunc(W / F), m = (F - 1) & 0xff, amp = Math.pow(0.5, o);
    let out = 0;
    for (let row = 0; row < F; row++) {
      const b = row * F;
      for (let j = 0; j < F; j++) { const a = grid[b + j], bb = grid[b + ((j + 1) & m)]; for (let t = 0; t < step; t++) rows[out++] = Math.trunc(clampF(interp(a, bb, t, step))); }
    }
    for (let x = 0; x < W; x++) {
      let dst = x;
      for (let row = 0; row < F; row++) {
        const a = rows[(row << sh) + x], bb = rows[(((row + 1) & m) << sh) + x];
        for (let t = 0; t < step; t++, dst += W) {
          const v = Math.trunc(clampF(fp(interp(a, bb, t, step) * amp)));
          if (dst < N) l[dst] = (l[dst] + (v << csh)) >>> 0;
        }
      }
    }
    fillAt = F * F;
  }
};
// 0x43 Emboss: the neighbours S texels away
OPS[0x43] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch, W = g.W, m = W - 1, sh = g.sh, S = g.S;
  const DY = [-1, 0, 1, -1, 1, -1, 0, 1], DX = [-1, -1, -1, 0, 0, 1, 1, 1];
  const cl = (v) => (v > 255 ? 255 : v < 0 ? 0 : v);
  for (let y = 0, i = 0; y < W; y++) for (let x = 0; x < W; x++, i++) {
    let R = 0x80, G = 0x80, B = 0x80;
    for (let k = 0; k < 8; k++) {
      const p = l[(((y + S * DY[k]) & m) << sh) | ((x + S * DX[k]) & m)], sg = k < 4 ? -1 : 1;
      R += sg * ((p >>> 16) & 0xff); G += sg * ((p >>> 8) & 0xff); B += sg * (p & 0xff);
    }
    t[i] = ((cl(R) << 16) | (cl(G) << 8) | cl(B)) >>> 0;
  }
  l.set(t);
};
// 0x81 Directional Blur: n S samples, each step one HD texel along the angle (the same reach)
OPS[0x81] = (g, r) => {
  const l = g.layer[r[1]], dir = g.layer[r[2]], csh = (r[3] << 3) & 31, n = r[4] * g.S, t = g.scratch, W = g.W, { c8c, c9c } = tables;
  for (let y = 0, i = 0; y < W; y++) for (let x = 0; x < W; x++, i++) {
    const a = (dir[i] >>> csh) & 0xff, dx = c8c[a], dy = c9c[a];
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
// 0x80 Normal Blur: S^2 diagonal passes per pass (a pass adds a variance of one texel^2)
OPS[0x80] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch, W = g.W, m = W - 1, sh = g.sh;
  for (let pass = 0; pass < r[2] * g.S * g.S; pass++) {
    for (let y = 0, i = 0; y < W; y++) {
      const up = ((y - 1) & m) << sh, dn = ((y + 1) & m) << sh;
      for (let x = 0; x < W; x++, i++) {
        const xl = (x - 1) & m, xr = (x + 1) & m, a = l[up | xl], b = l[up | xr], c = l[dn | xl], d = l[dn | xr];
        const R = ((a >>> 16) & 0xff) + ((b >>> 16) & 0xff) + ((c >>> 16) & 0xff) + ((d >>> 16) & 0xff);
        const G = ((a >>> 8) & 0xff) + ((b >>> 8) & 0xff) + ((c >>> 8) & 0xff) + ((d >>> 8) & 0xff);
        const B = (a & 0xff) + (b & 0xff) + (c & 0xff) + (d & 0xff);
        t[i] = (((R >>> 2) << 16) | ((G >>> 2) << 8) | (B >>> 2)) >>> 0;
      }
    }
    l.set(t);
  }
};
// 0x83 Zoom Blur: about the centre ((W - 1) / 2), A S sample pairs 2 HD texels apart
let atan2 = (y, x) => Math.atan2(y, x);
export function setAtan2(f) { atan2 = f; }
OPS[0x83] = (g, r) => {
  const l = g.layer[r[1]], A = r[2] * g.S, t = g.scratch, W = g.W, { c90, c94 } = tables, K = (W - 1) / 2;
  for (let y = 0, i = 0; y < W; y++) {
    const ty = fp(y - K), ty2 = fp(ty * ty);
    for (let x = 0; x < W; x++, i++) {
      const tx = fp(x - K), rad = Math.fround(Math.sqrt(fp(fp(tx * tx) + ty2)));
      let c, s;
      if (g.S === 1) { const k = Math.trunc(fp(atan2(ty, tx) * 162.97451782226562)) & 0x3ff; c = c90[k]; s = c94[k]; }
      else { const a = Math.atan2(ty, tx); c = Math.cos(a); s = Math.sin(a); }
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
// 0x85 Blur Gaussian: the intro's R x R cone at S = 1, transcribed; at S > 1 the cone
// R S wide, normalised, as a circular convolution by FFT (exact but for float rounding)
OPS[0x85] = (g, r) => {
  const l = g.layer[r[1]], t = g.scratch;
  if (g.S === 1) {
    const R = r[2], half = fp(0.5 * R), ker = new Int32Array(R * R);
    let sum = 0, k = 0;
    for (let ky = 0; ky < R; ky = fp(ky + 1)) {
      const dy = fp(ky - half), dy2 = fp(dy * dy);
      for (let kx = 0; kx < R; kx = fp(kx + 1)) {
        let w = fp(half - Math.fround(Math.sqrt(fp(fp(fp(kx - half) * fp(kx - half)) + dy2))));
        if (w < 0) w = 0;
        ker[k++] = Math.trunc(fp(65536 * w)); sum = fp(w + sum);
      }
    }
    const norm = fp(1 / sum), hb = R >> 1;
    for (let y = 0, i = 0; y < 256; y++) for (let x = 0; x < 256; x++, i++) {
      let sr = 0, sg = 0, sb = 0, kk = 0;
      for (let j = 0; j < R; j++) {
        const Y = (y - hb + j) & 0xff;
        for (let q = 0; q < R; q++) { const p = l[(Y << 8) | ((x - hb + q) & 0xff)], w = ker[kk++]; sr += (((p >>> 16) & 0xff) * w) >>> 16; sg += (((p >>> 8) & 0xff) * w) >>> 16; sb += ((p & 0xff) * w) >>> 16; }
      }
      const o = (v) => Math.trunc(fp(v * norm));
      t[i] = (((o(sr) << 8 | o(sg)) << 8) | o(sb)) >>> 0;
    }
    l.set(t);
    return;
  }
  const W = g.W, RS = r[2] * g.S, half = RS / 2, hb = RS >> 1;
  const ker = new Float64Array(g.N);
  let sum = 0;
  for (let j = 0; j < RS; j++) for (let q = 0; q < RS; q++) {
    const w = Math.max(0, half - Math.hypot(q - half, j - half));
    ker[(((j - hb) & (W - 1)) * W) + ((q - hb) & (W - 1))] += w; sum += w;
  }
  for (let i = 0; i < g.N; i++) ker[i] /= sum;
  const out = new Uint32Array(g.N);
  for (const shift of [16, 8, 0]) {
    const ch = new Float64Array(g.N);
    for (let i = 0; i < g.N; i++) ch[i] = (l[i] >>> shift) & 0xff;
    const res = convolveCircular(ch, ker, W);
    for (let i = 0; i < g.N; i++) { let v = Math.trunc(res[i] + 1e-6); v = v < 0 ? 0 : v > 255 ? 255 : v; out[i] |= v << shift; }
  }
  for (let i = 0; i < g.N; i++) t[i] = out[i] >>> 0;
  l.set(t);
};

// ---- a W x W circular convolution, out[y][x] = sum a[y - j][x - q] k[j][q] (k indexed by
// wrapped offset), by radix-2 FFT. W a power of two.
function fft(re, im, n, inverse) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
function fft2(re, im, W, inverse) {
  const rr = new Float64Array(W), ri = new Float64Array(W);
  for (let y = 0; y < W; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
    fft(rr, ri, W, inverse);
    for (let x = 0; x < W; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < W; y++) { rr[y] = re[y * W + x]; ri[y] = im[y * W + x]; }
    fft(rr, ri, W, inverse);
    for (let y = 0; y < W; y++) { re[y * W + x] = rr[y]; im[y * W + x] = ri[y]; }
  }
}
export function convolveCircular(a, k, W) {
  const n = W * W, ar = Float64Array.from(a), ai = new Float64Array(n), kr = Float64Array.from(k), ki = new Float64Array(n);
  fft2(ar, ai, W, false); fft2(kr, ki, W, false);
  for (let i = 0; i < n; i++) { const r = ar[i] * kr[i] - ai[i] * ki[i]; ai[i] = ar[i] * ki[i] + ai[i] * kr[i]; ar[i] = r; }
  fft2(ar, ai, W, true);
  return ar;
}

// ---- the driver, texgen.js's generateAll at scale S. glyphs: W x W masks in execution order.
export function generateAllHD(S, scripts, glyphs, onRecord) {
  const g = new HDGenerator(S); g.glyphs = glyphs;
  g.reset();
  g.exec(Uint8Array.of(0x10, 0, 0, 5, 5, 6, 0x50, 2, 0));
  const out = [new Uint8Array(g.bytes[0])];
  scripts.forEach((sc, si) => {
    g.reset();
    for (let k = 0; k < sc[1]; k++) { g.exec(sc.subarray(2 + 9 * k, 11 + 9 * k)); onRecord?.(si, k, g); }
    out.push(new Uint8Array(g.bytes[0]));
  });
  return out;
}
