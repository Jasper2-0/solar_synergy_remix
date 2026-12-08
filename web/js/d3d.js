// d3d.js — the IDirect3DDevice8 the engine draws through, over the shared MiniD3D8 shim
// (shared/threestate/js/minid3d8.js, vendored into ./shared/ by tools/sync-shared-runtime).
//
// engine.js calls a device with D3D8's own method names and argument shapes (DEVICE_METHODS);
// the gates' LogDevice records those calls, this adapter draws them. It covers exactly the
// surface the full-show recording uses (work/verify/device-surface.mjs holds the two equal)
// and throws on anything else, so a call the intro never makes cannot be drawn by a guess.
//
// What D3D8 has that MiniD3D8 is called differently for:
//   - vertex and index buffers are byte arrays the engine locks and writes; a draw hands
//     their bytes to MiniD3D8's DrawIndexedPrimitiveUP (stream 0, INDEX16, base vertex 0:
//     the engine never sets another), the WHOLE vertex buffer (numVertices is only a hint,
//     and the intro's is sometimes short: see DrawIndexedPrimitive);
//   - textures: the engine writes level 0 of an R5G6B5 texture (0x40e285); D3DTSS_MIPFILTER
//     is never set (NONE), so only level 0 is ever sampled and only level 0 is uploaded,
//     expanded to 8 bits per channel by bit replication;
//   - the render target (radial): an A8R8G8B8 256x256 RENDERTARGET texture, its surface 0
//     the target, the device's single depth surface shared;
//   - the post-CreateDevice state is D3D8's own (DEFAULTS below), not Sonnet's baseline:
//     the intro relies on AMBIENT 0, POINT/NONE filters it overrides, NORMALIZENORMALS off,
//     and normals through the inverse transpose of WORLD.
import {
  MiniD3D8, D3DFMT_INDEX16,
  D3DRS_AMBIENT, D3DRS_ZFUNC, D3DCMP_LESSEQUAL, D3DRS_LIGHTING,
  D3DTSS_MAGFILTER, D3DTSS_MINFILTER, D3DTSS_MIPFILTER, D3DTEXF_POINT, D3DTEXF_NONE, D3DTEXF_LINEAR,
} from './shared/minid3d8.js';

const FMT_A8R8G8B8 = 21, FMT_R5G6B5 = 23, USAGE_RENDERTARGET = 1;

// R5G6B5 -> 0xAARRGGBB, each channel widened by replicating its top bits
export function r5g6b5ToARGB(src16, n, out = new Uint32Array(n)) {
  for (let i = 0; i < n; i++) {
    const p = src16[i], r = p >>> 11, g = (p >>> 5) & 0x3f, b = p & 0x1f;
    out[i] = (0xff000000 | ((r << 3 | r >>> 2) << 16) | ((g << 2 | g >>> 4) << 8) | (b << 3 | b >>> 2)) >>> 0;
  }
  return out;
}

export class D3DDevice {
  // opts.mips (the remaster's; main.js): every texture uploads its full mip chain (D3D8's box
  // filter, MiniD3D8's) and the default MIPFILTER, which the intro never sets, is LINEAR:
  // trilinear sampling where the intro sampled level 0 only. With 1024x1024 textures, level 0
  // alone aliases into moire wherever a texture is minified. opts.anisotropy passes through.
  // opts.antialias (the canvas's multisampling) and opts.rtSamples (render targets drawn
  // multisampled, resolved when the target is switched away: MiniD3D8's remaster option)
  // are the remaster's too; the intro had neither.
  constructor(canvas, opts = {}) {
    this.mini = new MiniD3D8(canvas, opts);
    this.mips = !!opts.mips;
    this.rtSamples = opts.rtSamples | 0;
    this.stream = null; this.stride = 0; this.indices = null;
    this.owned = [];                                   // GL textures, for release()
    this.mini.setNormalTransform('inverse');           // D3D's fixed-function normal transform
    // D3D8's post-CreateDevice state where MiniD3D8's constructor (Sonnet's) differs and the
    // intro reads it without setting it (device-surface.mjs lists what it does set)
    this.mini.SetRenderState(D3DRS_AMBIENT, 0);
    this.mini.SetRenderState(D3DRS_ZFUNC, D3DCMP_LESSEQUAL);
    this.mini.SetRenderState(D3DRS_LIGHTING, 1);
    for (let s = 0; s < 2; s++) {
      this.mini.SetTextureStageState(s, D3DTSS_MAGFILTER, D3DTEXF_POINT);
      this.mini.SetTextureStageState(s, D3DTSS_MINFILTER, D3DTEXF_POINT);
      this.mini.SetTextureStageState(s, D3DTSS_MIPFILTER, this.mips ? D3DTEXF_LINEAR : D3DTEXF_NONE);
    }
  }

  // ---- resources
  CreateVertexBuffer(len, usage, fvf, pool) { return this._buffer(len); }
  CreateIndexBuffer(len, usage, fmt, pool) {
    if (fmt !== 101) throw new Error(`d3d: index format ${fmt} (only INDEX16, 101, is recorded)`);
    return this._buffer(len);
  }
  _buffer(len) {
    const b = { data: new Uint8Array(len) };
    b.Lock = (off = 0, size = 0) => b.data.subarray(off, off + (size || len - off));
    b.Unlock = () => {};
    return b;
  }
  CreateTexture(w, h, levels, usage, fmt, pool) {
    const mini = this.mini;
    if (usage === USAGE_RENDERTARGET) {
      if (fmt !== FMT_A8R8G8B8) throw new Error(`d3d: render-target format ${fmt} (only A8R8G8B8 is recorded)`);
      const handle = mini.createRenderTargetTexture(w, h, true, { samples: this.rtSamples });
      this.owned.push(() => handle);
      return { handle, GetSurfaceLevel: (l) => { if (l) throw new Error('d3d: render-target level ' + l); return handle; } };
    }
    if (fmt !== FMT_R5G6B5 || usage !== 0) throw new Error(`d3d: texture format ${fmt} usage ${usage} (only R5G6B5, usage 0, is recorded)`);
    const t = { handle: null, level0: new Uint16Array(w * h) };
    const own = () => t.handle;
    this.owned.push(own);
    // IUnknown::Release, for the remaster's texture upgrade (show.js upgradeTextures)
    t.Release = () => { if (t.handle) mini.destroyTexture(t.handle); t.handle = null; this.owned = this.owned.filter((f) => f !== own); };
    t.LockRect = (level) => {
      if (level) throw new Error('d3d: only level 0 is ever written (0x40e285)');
      return { data: new Uint8Array(t.level0.buffer), pitch: 2 * w };
    };
    t.UnlockRect = () => {
      if (t.handle) mini.destroyTexture(t.handle);
      t.handle = mini.createTexture(r5g6b5ToARGB(t.level0, w * h), w, h, { levels: this.mips ? 0 : 1 });
    };
    return t;
  }

  // Not a D3D8 method: a remaster texture whose levels were prepared off the main thread
  // (texprep.js: the same 565, mip and RGBA steps createTexture/UnlockRect take, done in a
  // worker), so the frame that swaps it in only uploads. levels: [{ width, height, rgba }].
  // The handle is the one MiniD3D8.createTexture returns.
  createPreparedTexture(levels) {
    const mini = this.mini, gl = mini.gl, { width: w, height: h } = levels[0];
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texStorage2D(gl.TEXTURE_2D, levels.length, gl.RGBA8, w, h);
    levels.forEach((l, i) => gl.texSubImage2D(gl.TEXTURE_2D, i, 0, 0, l.width, l.height, gl.RGBA, gl.UNSIGNED_BYTE, l.rgba));
    gl.bindTexture(gl.TEXTURE_2D, null);
    mini._invalidateTexBinding();                     // as createTexture leaves it
    const t = { handle: { tex, width: w, height: h, levels: levels.length, hasMips: levels.length > 1, flipV: false } };
    const own = () => t.handle;
    this.owned.push(own);
    t.Release = () => { if (t.handle) mini.destroyTexture(t.handle); t.handle = null; this.owned = this.owned.filter((f) => f !== own); };
    return t;
  }

  // Not a D3D8 method: frees every GL texture this device made (the inspector rebuilds the
  // show from frame 0 on a fresh device; the old one's textures would otherwise leak).
  release() { for (const h of this.owned) { const x = h(); if (x) this.mini.destroyTexture(x); } this.owned = []; }

  // ---- render targets
  GetRenderTarget() { return this.mini.GetRenderTarget() ?? this.mini.backBufferSurface; }
  GetDepthStencilSurface() { return this.mini.depthSurface; }
  SetRenderTarget(color, depth) { this.mini.SetRenderTarget(color, depth); }

  // ---- frame
  BeginScene() { this.mini.BeginScene(); }
  EndScene() { this.mini.EndScene(); }
  Present() { this.mini.Present(); }
  Clear(count, rects, flags, color, z, stencil) {
    if (count || rects) throw new Error('d3d: Clear with rectangles (never recorded)');
    this.mini.Clear(0, null, flags, color, z, stencil);
  }
  SetViewport(v) { this.mini.SetViewport(v.X, v.Y, v.Width, v.Height, v.MinZ, v.MaxZ); }

  // ---- state
  SetTransform(state, m) { this.mini.SetTransform(state, m); }
  SetMaterial(m) { this.mini.SetMaterial(m); }
  SetLight(i, l) { this.mini.SetLight(i, l); }
  LightEnable(i, e) { this.mini.LightEnable(i, e); }
  SetRenderState(s, v) { this.mini.SetRenderState(s, v); }
  SetTexture(stage, t) {
    if (stage > 1) { if (t) throw new Error(`d3d: a texture on stage ${stage}`); return; }
    this.mini.SetTexture(stage, t ? t.handle : null);
  }
  SetTextureStageState(stage, type, v) { this.mini.SetTextureStageState(stage, type, v); }
  SetVertexShader(fvf) { this.mini.SetVertexShader(fvf); }
  SetStreamSource(n, vb, stride) {
    if (n) throw new Error(`d3d: stream ${n} (only stream 0 is recorded)`);
    this.stream = vb; this.stride = stride;
  }
  SetIndices(ib, base) {
    if (base) throw new Error(`d3d: base vertex ${base} (only 0 is recorded)`);
    this.indices = ib;
  }

  // ---- draws
  DrawIndexedPrimitive(type, minIndex, numVertices, startIndex, count) {
    const ib = this.indices.data;
    const idx = new Uint16Array(ib.buffer, ib.byteOffset + 2 * startIndex, 3 * count);
    if (type !== 4) throw new Error(`d3d: primitive type ${type} (only TRIANGLELIST, 4, is recorded)`);
    // numVertices is a hint to D3D, and the intro's is short: a list of n billboards draws n
    // triangles over 3n vertices but passes n (toroid's and credits' single-billboard lists:
    // indices 0..2, numVertices 1). The driver reads what the indices name, so the whole
    // vertex buffer goes up; WebGL would drop the draw (INVALID_OPERATION) otherwise.
    const all = Math.floor(this.stream.data.length / this.stride);
    this.mini.DrawIndexedPrimitiveUP(type, 0, all, count, idx, D3DFMT_INDEX16, this.stream.data, this.stride);
  }
}
