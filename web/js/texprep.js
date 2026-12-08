// texprep.js — the remaster's late textures, prepared off the main thread (texgen-worker.js):
// every step the main thread used to take between the generator's pixels and the GL upload,
// in the same order with the same functions, so the bytes uploaded are unchanged:
//
//   generated 8888 --Texture.upload's truncation (0x40e285)--> R5G6B5
//     --d3d.js r5g6b5ToARGB--> ARGB --MiniD3D8 buildMipsD3D8Box (if mips)--> levels
//     --MiniD3D8 argbToRGBA--> RGBA bytes per level
//
// The baked logo (8 bits per channel, no 565) skips the truncation. The main thread then
// only uploads (d3d.js createPreparedTexture). Measured before (2026-12-07, headful, M5):
// the 1024 set's swap cost 99 ms in one frame, 87 of them these conversions; the logo's 19.
// Gate texprep-identity holds prepare() against that main-thread path, byte for byte.
import { buildMipsD3D8Box, argbToRGBA } from './shared/minid3d8.js';
import { r5g6b5ToARGB } from './d3d.js';

// Texture.upload's level 0, as Uint16 (engine.js 0x40e285, the same expression)
export function to565(src, n) {
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) { const p = src[i]; out[i] = ((((p >>> 10) & 0x3f) | ((p >>> 19) << 6)) << 5 | ((p >>> 3) & 0x1f)) & 0xffff; }
  return out;
}

// argb: Uint32Array of 0xAARRGGBB. Returns [{ width, height, rgba }], level 0 first: the full
// chain when mips (D3D8's Levels = 0, as d3d.js asks for under opts.mips), else level 0.
export function prepare(argb, w, h, { quantize, mips }) {
  const n = w * h, src = quantize ? r5g6b5ToARGB(to565(argb, n), n) : argb;
  const levels = mips ? buildMipsD3D8Box(src, w, h, 0) : [{ width: w, height: h, data: src }];
  return levels.map((l) => ({ width: l.width, height: l.height, rgba: argbToRGBA(l.data, l.width * l.height) }));
}
