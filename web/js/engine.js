// engine.js — Synergy Remix's engine ("Smelly 2"), the layer every effect draws through.
//
// Transcribed from the UPX-unpacked intro (image base 0x400000); each function names the
// address it ports. The engine talks to a D3D8 device through the methods below, with
// D3D8's argument order and D3D8's struct layouts as plain objects; both the page's
// MiniD3D8 and the gates' LogDevice (work/tools/logdevice.mjs) implement exactly this
// surface (DEVICE_METHODS; the gate asserts both have every one).
//
// Floats: the main thread runs with the x87 at 24-bit precision (CreateDevice without
// FPU_PRESERVE; MAINTHREAD x87cw=007f in every recording), so each arithmetic result is
// rounded to single precision: fp() after every operation the intro performs.
//
// Objects keep the intro's field names as the offsets they live at, so a reader can hold
// this file against the disassembly: r.f0c0 is the renderer's +0xc0.

const fp = Math.fround;
const f2u = (() => { const dv = new DataView(new ArrayBuffer(4)); return (f) => { dv.setFloat32(0, f, true); return dv.getUint32(0, true); }; })();

export const DEVICE_METHODS = [
  'CreateVertexBuffer', 'CreateIndexBuffer', 'CreateTexture',
  'BeginScene', 'EndScene', 'Present', 'Clear', 'SetViewport',
  'SetTransform', 'SetMaterial', 'SetLight', 'LightEnable',
  'SetRenderState', 'SetTexture', 'SetTextureStageState', 'SetVertexShader',
  'SetStreamSource', 'SetIndices', 'DrawIndexedPrimitive',
  'GetRenderTarget', 'GetDepthStencilSurface', 'SetRenderTarget',
];

// D3D8 constants the engine passes (d3d8types.h).
export const D3DRS = { ZENABLE: 7, ZWRITEENABLE: 14, SRCBLEND: 19, DESTBLEND: 20, CULLMODE: 22,
  ALPHABLENDENABLE: 27, FOGENABLE: 28, SPECULARENABLE: 29, LIGHTING: 137 };
export const D3DTSS = { COLOROP: 1, ALPHAOP: 4, MAGFILTER: 16, MINFILTER: 17, TEXCOORDINDEX: 11, TEXTURETRANSFORMFLAGS: 24 };
export const D3DUSAGE_WRITEONLY = 0x8, D3DUSAGE_DYNAMIC = 0x200;
export const D3DLOCK_DISCARD = 0x2000;
export const FVF_SPRITE = 0x144;      // XYZRHW | DIFFUSE | TEX1, 28 bytes

// ---------------------------------------------------------------- buffers
// 0x40ea09: the vertex-buffer wrapper. (+8 a, +0xc b: the buffer holds a*b bytes; +0x10
// dynamic; usage 0x208 when dynamic, 8 when not; pool DEFAULT.)
export class VertexBuffer {
  constructor(dev, a, b, dynamic, fvf) {
    this.f08 = a; this.f0c = b; this.f10 = dynamic ? 1 : 0; this.f11 = 0; this.ptr = null;
    this.vb = dev.CreateVertexBuffer(a * b, dynamic ? 0x208 : 8, fvf, 0);
  }
  // 0x40ea6f: Lock(0, 0, 0) unless already locked; the bytes as a DataView
  lock() { if (!this.f11) { const b = this.vb.Lock(0, 0, 0); this.ptr = new DataView(b.buffer, b.byteOffset, b.byteLength); this.f11 = 1; } return this.ptr; }
  unlock() { if (this.f11) this.vb.Unlock(); this.f11 = 0; }      // 0x40eab4
}
// 0x401a8c / 0x401a54: the index-buffer wrapper. +8 count, +0xc 2 (bytes per index),
// +0x10 base vertex 0, +0x14 usage (0x208 dynamic, else 8); INDEX16 (101), pool DEFAULT.
export class IndexBuffer {
  constructor(dev, count, dynamic) {
    this.f08 = count; this.f0c = 2; this.f10 = 0; this.f14 = dynamic ? 0x208 : 8;
    this.ib = dev.CreateIndexBuffer(count * 2, this.f14, this.f0c !== 2 ? 102 : 101, 0);
  }
  lock() { const b = this.ib.Lock(0, 0, 0); return new DataView(b.buffer, b.byteOffset, b.byteLength); }   // 0x401a19
  unlock() { this.ib.Unlock(); }                  // 0x4019fb
}

// ---------------------------------------------------------------- textures
// 0x40e17f (ctor) / 0x40e1ad (size) / 0x40e1be (create) / 0x40e285 (upload).
// +8 the 32-bit source pixels (dwords 0xAARRGGBB), +0xc w, +0x10 h, +0x18 "has alpha",
// +0x19 render target, +0x14 app+0x9c.
export class Texture {
  constructor(app) {
    this.tex = null; this.f04 = 0; this.pixels = null; this.w = 256; this.h = 256;
    this.f14 = app.f09c; this.alpha = 0; this.rt = 0; this.f1c = 0;
  }
  // 0x40e1be. Only the first CreateTexture that succeeds is made; a device without
  // R5G6B5 would take the fallbacks, which neither device here needs.
  create(dev) {
    if (this.rt) this.tex = dev.CreateTexture(256, 256, 0, 1, 21, 0);
    else this.tex = dev.CreateTexture(this.w, this.h, 0, 0, this.alpha ? 21 : 23, 1);
  }
  // 0x40e285: level 0 only, 8888 -> 565 by truncation:
  //   ((p >> 19) << 11 | ((p >> 10) & 0x3f) << 5 | (p >> 3) & 0x1f) & 0xffff.
  // The mip levels the CreateTexture(levels=0) allocates are never written; D3DTSS_MIPFILTER
  // is never set (NONE), so they are never sampled either.
  upload() {
    const { data, pitch } = this.tex.LockRect(0);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const src = this.pixels, rowStep = ((pitch / 2) | 0) * 2;
    for (let y = 0, s = 0, d = 0; y < this.h; y++, d += rowStep) {
      for (let x = 0; x < this.w; x++, s++) {
        const p = src[s];
        dv.setUint16(d + 2 * x, ((((p >>> 10) & 0x3f) | ((p >>> 19) << 6)) << 5 | ((p >>> 3) & 0x1f)) & 0xffff, true);
      }
    }
    this.tex.UnlockRect(0);
  }
}
// The remaster's upgrade (show.js upgradeTextures): the same Texture object, so every
// material, billboard list and sprite that holds it draws the new one; the old device
// texture is released.
Texture.prototype.replace = function (dev, pixels, w, h) {
  const old = this.tex;
  this.pixels = pixels; this.w = w; this.h = h;
  this.create(dev); this.upload();
  old?.Release?.();
};
// The same, from levels prepared in a worker (texprep.js; d3d.js createPreparedTexture):
// the live page's swap, which then only uploads.
Texture.prototype.replacePrepared = function (dev, levels) {
  const old = this.tex;
  this.tex = dev.createPreparedTexture(levels);
  this.pixels = null; this.w = levels[0].width; this.h = levels[0].height;
  old?.Release?.();
};
// The remaster's baked image (the end logo, show.js upgradeLogo): 8 bits per channel, its
// own size, prepared in a worker; `extent` is the billboard it is drawn on (credits.js),
// `final` keeps the later generated set from replacing it.
Texture.prototype.replaceImage = function (dev, levels, extent) {
  this.replacePrepared(dev, levels);
  this.extent = extent; this.final = true;
};
// app+0x54: the texture list. 0x40e3d7 add(pixels, w, h, alpha, id); 0x40e3a9 get(id).
export class TextureList {
  constructor(app) { this.app = app; this.items = []; this.ids = []; }
  add(dev, pixels, w, h, alpha, id) {
    const t = new Texture(this.app);
    this.ids.push(id);
    t.pixels = pixels; t.w = w; t.h = h; t.alpha = alpha ? 1 : 0;
    t.create(dev); t.upload();
    this.items.push(t);
    return t;
  }
  // 0x40e3a9: scans for the id; returns the entry it stopped one past. An absent id
  // returns the last entry (the loop runs out), as the intro's does.
  get(id) {
    let i = 0, found = 0;
    while (i < this.items.length && !found) { if (this.ids[i] === id) found = 1; i++; }
    return this.items[i - 1];
  }
}
// 0x40e17f / 0x40e1be: a texture to render into. +0 the texture, +0xc/+0x10 256x256, +0x14
// app+0x9c (16), +0x18 alpha, +0x19 render target. As a render target (+0x19 set, radial's
// case): levels 0, usage RENDERTARGET, pool DEFAULT, A8R8G8B8 then X1R5G5B5, A1R5G5B5,
// X8R8G8B8 on failure. Otherwise a MANAGED texture (A8R8G8B8 with alpha, else R5G6B5 ...;
// unused by the show and not modelled).
export class RenderTarget {
  // 256x256 in the intro; app.rtSize is the remaster's (show.js)
  constructor(app) { this.app = app; this.w = this.h = app.rtSize ?? 256; this.f14 = app.f09c; this.alpha = 0; this.rt = 0; this.tex = null; }
  create(dev) {
    if (!this.rt) throw new Error('RenderTarget: only the render-target path (0x40e1d4) is modelled');
    for (const fmt of [0x15, 0x17, 0x18, 0x16]) {
      this.tex = dev.CreateTexture(this.w, this.h, 0, 1, fmt, 0);
      if (this.tex) return;
    }
  }
}
// pixels as the intro's dwords from the generator's BGRA bytes
export function dwords(bytes) { return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2); }

// ---------------------------------------------------------------- sprites
// 0x40acc9: a screen-space quad in fractions of the viewport. [0] w, [1] h, [2] x, [3] y,
// +0x10 the texture, +0x14 the colour (0xffffffff).
export class Sprite {
  constructor(tex, x, y, w, h) { this.w = fp(w); this.h = fp(h); this.x = fp(x); this.y = fp(y); this.tex = tex; this.color = 0xffffffff; }
}

// ---------------------------------------------------------------- the renderer
// app+0xc. Constructed by 0x40c8f5 after CreateDevice.
export class Renderer {
  constructor(app, dev) {
    this.app = app; this.dev = dev;
    // +0xa0: the full viewport; +0xb8: the show's 4:3 area centred in it.
    this.vpFull = { X: 0, Y: 0, Width: app.f080, Height: app.f084, MinZ: 0, MaxZ: 1 };
    this.f0c0 = app.f090; this.f0c4 = app.f094;
    this.vpShow = { X: (app.f080 - app.f090) >>> 1, Y: (app.f084 - app.f094) >>> 1, Width: app.f090, Height: app.f094, MinZ: 0, MaxZ: 1 };
    this.f0bc = this.vpShow.Y;
    // 0x40c871 (the renderer's constructor proper). Cached render state (the setters
    // below say which compare before emitting): +0x90 alpha blend 0, +0x9c cull 3,
    // +0xd0 specular 0, +0xd1 z enable 1, +0xd2 z write 1, +0xd3 lighting 1, +0xd4 fog 0.
    this.f090 = 0; this.f094 = 0; this.f098 = 0; this.f09c = 3;
    this.f0d0 = 0; this.f0d1 = 1; this.f0d2 = 1; this.f0d3 = 1; this.f0d4 = 0;
    // +0x50: the sphere-map texture matrix 0x40d431 hands to D3DTS_TEXTUREn: u = 0.5 nx + 0.5,
    // v = -0.5 ny + 0.5 (m[10] is 0: the memset leaves it).
    this.f050 = Float32Array.of(0.5, 0, 0, 0, 0, -0.5, 0, 0, 0, 0, 0, 0, 0.5, -0.5, 0, 1);
    this.fog = null;                                // +0xf8, the last fog 0x40d3a5 set
    this.f0fc = new VertexBuffer(dev, 10, 100, 1, FVF_SPRITE);
    this.f100 = new IndexBuffer(dev, 6, 0);
    this.spriteVB = dev.CreateVertexBuffer(0x70, D3DUSAGE_DYNAMIC, FVF_SPRITE, 0);   // [0x426cb0]
  }
  beginScene() { this.dev.BeginScene(); }                        // 0x40ca9a
  endScene() { this.dev.EndScene(); }                            // 0x40caa7
  present() { this.dev.Present(null, null, null, null); }        // 0x40d6f6
  viewportFull() { this.dev.SetViewport(this.vpFull); }          // 0x40ca15
  viewportShow() { this.dev.SetViewport(this.vpShow); }          // 0x40ca29
  // 0x40d6ae: flags bit0 -> TARGET, bit1 -> ZBUFFER; z 1.0, stencil 0
  clear(flags, color) { this.dev.Clear(0, null, ((flags & 1) ? 1 : 0) | ((flags & 2) ? 2 : 0), color >>> 0, 1, 0); }
  setFog(v) { v &= 0xff; if (this.f0d4 !== v) { this.f0d4 = v; this.dev.SetRenderState(D3DRS.FOGENABLE, v); } }   // 0x40d380 (cached)
  setZEnable(v) { this.f0d1 = v & 0xff; this.dev.SetRenderState(D3DRS.ZENABLE, v & 0xff); }        // 0x40d4f8
  setLighting(v) { this.f0d3 = v & 0xff; this.dev.SetRenderState(D3DRS.LIGHTING, v & 0xff); }      // 0x40d536
  setCull(v) { this.f09c = v; this.dev.SetRenderState(D3DRS.CULLMODE, v); }                      // 0x40d4dc
  setAlphaBlend(v) { this.dev.SetRenderState(D3DRS.ALPHABLENDENABLE, v & 0xff); this.f090 = v & 0xff; }   // 0x40cb4e
  setZWrite(v) { this.f0d2 = v & 0xff; this.dev.SetRenderState(D3DRS.ZWRITEENABLE, v & 0xff); }    // 0x40d517
  setSrcBlend(v) { this.dev.SetRenderState(D3DRS.SRCBLEND, v); this.f098 = v; }                  // 0x40cb0a
  setDestBlend(v) { this.dev.SetRenderState(D3DRS.DESTBLEND, v); this.f094 = v; }                // 0x40cb2c
  // 0x40d431(stage, mode): mode 0 -> TEXCOORDINDEX 0 then TTF 0 ... see below.
  texGen(stage, mode) {
    const d = this.dev;
    if (mode === 0) { d.SetTextureStageState(stage, D3DTSS.TEXCOORDINDEX, 0); d.SetTextureStageState(stage, D3DTSS.TEXTURETRANSFORMFLAGS, 0); return; }
    d.SetTransform(stage === 0 ? 0x10 : stage === 1 ? 0x11 : stage, this.f050);
    d.SetTextureStageState(stage, D3DTSS.TEXTURETRANSFORMFLAGS, 2);
    d.SetTextureStageState(stage, D3DTSS.TEXCOORDINDEX, mode === 1 ? 0x10000 : 0x30000);
  }
  setIndices(ibw) { this.dev.SetIndices(ibw.ib, ibw.f10); }     // 0x40d574
  setShader(fvf) { this.dev.SetVertexShader(fvf); }              // 0x40ca3d (via app+0x58's list)
  setTexture(stage, t) { this.dev.SetTexture(stage, t.tex); }    // 0x40d680
  draw(type, minIndex, numVertices, startIndex, count) { this.dev.DrawIndexedPrimitive(type, minIndex, numVertices, startIndex, count); }  // 0x40cb73

  setSpecular(v) { this.f0d0 = v & 0xff; this.dev.SetRenderState(D3DRS.SPECULARENABLE, v & 0xff); }   // 0x40d4bd
  setWorld(m) { this.dev.SetTransform(0x100, m); }               // 0x40cac9
  setView(m) { this.dev.SetTransform(2, m); }                    // 0x40cae1
  setProj(m) {                                                   // 0x40cab4
    // the remaster's taller show area (App.setShowHeight): the band's rows where they were;
    // not while radial draws into its square target (app.inTarget)
    if (this.app.projY !== 1 && !this.app.inTarget) { m = Float32Array.from(m); m[5] = fp(m[5] * this.app.projY); }
    this.dev.SetTransform(3, m);
  }
  setStream(vbw) { this.dev.SetStreamSource(0, vbw.vb, vbw.f0c); }   // 0x40d558(0, wrapper): stride = wrapper +0xc
  setLight(i, L) { this.dev.SetLight(i, L); this.dev.LightEnable(i, L.enable); }   // 0x40ca67
  // 0x40d3a5: FOGVERTEXMODE (140) = mode, FOGCOLOR (34), RANGEFOGENABLE (48) = +0x15; then
  // LINEAR (3): FOGSTART (36), FOGEND (37); otherwise FOGDENSITY (38).
  setFogParams(f) {
    const d = this.dev;
    d.SetRenderState(140, f.mode); d.SetRenderState(34, f.color >>> 0); d.SetRenderState(48, f.range & 0xff);
    if (f.mode === 3) { d.SetRenderState(36, f2u(f.start)); d.SetRenderState(37, f2u(f.end)); }
    else d.SetRenderState(38, f2u(f.density));
    this.fog = f;
  }
  // 0x40d58d: the material, its textures, their stage ops (COLOROP, ALPHAOP, MAG/MIN
  // filter LINEAR), and the remaining stages up to 8 disabled.
  applyMaterial(m) {
    const d = this.dev;
    d.SetMaterial(m);
    for (let i = 0; i < m.count; i++) this.setTexture(i, m.tex[i]);
    for (let i = 0; i < m.count; i++) {
      d.SetTextureStageState(i, 1, m.colorop[i]); d.SetTextureStageState(i, 4, m.alphaop[i]);
      d.SetTextureStageState(i, 16, 2); d.SetTextureStageState(i, 17, 2);
    }
    for (let i = m.count; i < 8; i++) { d.SetTextureStageState(i, 1, 1); d.SetTextureStageState(i, 4, 1); }
  }
  // 0x40cba9: one scene object.
  drawObject(o, L) {
    const world = o.worldMatrix(L), mesh = o.mesh;
    mesh.commit();                                                // 0x40b991
    this.setWorld(world);
    this.applyMaterial(o.material);
    this.setShader(mesh.fvf);
    this.setSrcBlend(o.srcBlend); this.setDestBlend(o.destBlend);
    this.setAlphaBlend(o.alpha); this.setSpecular(o.specular);
    this.setCull(o.cull); this.setZWrite(o.zwrite); this.setZEnable(o.zenable);
    this.setIndices(mesh.ib);
    this.setStream(mesh.vb);
    let k = 0;
    for (; k < 2; k++) this.texGen(k, o.texgen[k]);
    let type = k, count = 2;                                      // a mode other than 0/1 draws with what the loop left
    if (o.prim === 0) { count = mesh.ntri * 3 - 2; type = 3; }
    else if (o.prim === 1) { type = 4; count = mesh.ntri; }
    this.draw(type, 0, mesh.nv, 0, count);
  }

  // 0x40cfee(camera, list): every visible billboard as a camera-facing quad, corners
  // (-w, h) (w, h) (-w, -h) (w, -h) turned by the camera's view matrix (0x40b520) and added
  // to the position; one indexed draw for the list.
  drawBillboards(cam, list) {
    const d = this.dev;
    this.state2D();
    this.setIndices(list.ib);
    d.SetVertexShader(0x142);
    d.SetStreamSource(0, list.vb, 0x18);
    d.SetTexture(0, list.tex ? list.tex.tex : null);
    const M = cam.view;
    const b8 = list.vb.Lock(0, 0), v = new DataView(b8.buffer, b8.byteOffset, b8.byteLength);
    const ib = list.ib.lock();
    let nv = 0, last = 0, base = 2, quad = 0, iw = 0;
    const vert = (off, c, P, u, w, color) => {
      const q = rowsTimesB(M, c);
      v.setFloat32(off, fp(q[0] + P[0]), true); v.setFloat32(off + 4, fp(q[1] + P[1]), true); v.setFloat32(off + 8, fp(q[2] + P[2]), true);
      v.setUint32(off + 12, color >>> 0, true); v.setFloat32(off + 16, u, true); v.setFloat32(off + 20, w, true);
    };
    for (const b of list.items) {
      if (!b.visible) continue;
      const w = b.w, h = b.h, o = 0x60 * quad;
      vert(o, [-w, h, 0], b.pos, b.uv[0], b.uv[1], b.color[0]);
      vert(o + 0x18, [w, h, 0], b.pos, b.uv[2], b.uv[3], b.color[0]);
      vert(o + 0x30, [-w, -h, 0], b.pos, b.uv[4], b.uv[5], b.color[0]);
      vert(o + 0x48, [w, -h, 0], b.pos, b.uv[6], b.uv[7], b.color[0]);
      const k = base - 2;
      [k, k + 1, k + 2, k + 3, k + 2, k + 1].forEach((x) => { ib.setUint16(iw, x, true); iw += 2; });
      last = 2 * quad + 1; nv = base + 1; base += 4; quad++;
    }
    list.vb.Unlock();
    list.ib.unlock();
    d.DrawIndexedPrimitive(4, 0, nv + 1, 0, last + 1);
    this.state3D();
  }
  // 0x40ccbf: the 2D state.
  state2D() {
    const d = this.dev;
    d.SetTextureStageState(1, D3DTSS.COLOROP, 1);
    d.SetTextureStageState(1, D3DTSS.ALPHAOP, 1);
    this.setLighting(0); this.setCull(1); this.setAlphaBlend(1); this.setZWrite(0);
    this.setSrcBlend(2); this.setDestBlend(2); this.texGen(0, 0);
  }
  // 0x40cd27: back to 3D.
  state3D() { this.setLighting(1); this.setCull(3); this.setZWrite(1); }

  // 0x40cd45: one sprite. The quad's corners in pixels of the show area (+0xc0, +0xc4),
  // moved down by the letterbox (+0xbc) when fullscreen (app+0x7c == 0).
  drawSprite(s) {
    const d = this.dev;
    this.state2D();
    this.setIndices(this.f100);
    this.setShader(FVF_SPRITE);
    this.setTexture(0, s.tex);
    const v = new DataView(new ArrayBuffer(0x70));
    const vbBytes = this.spriteVB.Lock(0, 0x70, D3DLOCK_DISCARD);
    const ib = this.f100.lock();
    const W = this.f0c0, H = this.f0c4;
    const x0 = fp(s.x * W), y = fp(s.y * H);
    const y0 = this.app.f07c === 0 ? fp(this.f0bc + y) : y;
    const pw = fp(s.w * W), ph = fp(s.h * H);
    const x1 = fp(x0 + pw), y1 = fp(ph + y0);
    const put = (i, x, yy, u, vv) => {
      const o = 28 * i;
      v.setFloat32(o, x, true); v.setFloat32(o + 4, yy, true); v.setFloat32(o + 8, 0, true); v.setFloat32(o + 12, 1, true);
      v.setUint32(o + 16, s.color >>> 0, true); v.setFloat32(o + 20, u, true); v.setFloat32(o + 24, vv, true);
    };
    put(0, x0, y0, 0, 0); put(1, x1, y0, 1, 0); put(2, x0, y1, 0, 1); put(3, x1, y1, 1, 1);
    vbBytes.set(new Uint8Array(v.buffer));
    [0, 1, 2, 1, 3, 2].forEach((k, i) => ib.setUint16(2 * i, k, true));
    this.f100.unlock();
    this.spriteVB.Unlock();
    d.SetStreamSource(0, this.spriteVB, 0x1c);
    this.draw(4, 0, 4, 0, 2);
    this.state3D();
  }
}

// ---------------------------------------------------------------- the loading screen
// 0x40c6bc: a 64x64 white texture (the list does not hold it; [0x426cac]), the bar sprite
// over it at (0, 0.45) 1.0 x 0.1, and the "Loading..." texture (id 18) as a full sprite.
export class LoadingScreen {
  constructor(app, dev) {
    const t = new Texture(app); t.w = 64; t.h = 64;
    t.create(dev);
    t.pixels = new Uint32Array(64 * 64).fill(0xffffffff);        // operator new + memset 0xff
    t.upload();
    app.white = t;                                                 // [0x426cac]
    this.progress = 0;
    this.bar = new Sprite(t, 0, fp(0.45), 1, fp(0.1));
    this.text = new Sprite(app.textures.get(18), 0, 0, 1, 1);
  }
  // 0x40c819, after every record: the bar's width is the progress.
  frame(r) {
    this.bar.w = this.progress;
    r.dev.Clear(0, null, 3, 0, 1, 0);
    r.beginScene();
    r.drawSprite(this.text);
    r.drawSprite(this.bar);
    r.endScene();
    r.present();
  }
}
// 0x40a4d8 / 0x40a5e9: progress after record k of script s of n scripts with m records:
//   step = 1 / (n - 1); base = s * step; progress = (k / m) * step + base, each at 24 bits.
export function loadingProgress(n, s, k, m) {
  const step = fp(1 / (n - 1));
  const base = fp(s * step);
  return fp(fp(fp(k / m) * step) + base);
}

// ================================================================ the scene graph
// Matrices are Float32Array(16), D3D row-major (m[12..14] the translation).

export function identity(m) { m.fill(0); m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1; return m; }   // 0x40b2eb
// 0x40b1e3 out = A * B (row vectors). Element (i, j) is summed in the intro's order:
//   ((A[i][3]*B[3][j] + A[i][0]*B[0][j]) + A[i][1]*B[1][j]) + A[i][2]*B[2][j]
export function matMul(A, B, out = new Float32Array(16)) {
  const t = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = fp(fp(B[12 + j] * A[4 * i + 3]) + fp(B[j] * A[4 * i]));
    s = fp(s + fp(B[4 + j] * A[4 * i + 1]));
    t[4 * i + j] = fp(s + fp(B[8 + j] * A[4 * i + 2]));
  }
  out.set(t); return out;
}
export function matMulInPlace(A, B) { return matMul(A, B, A); }                       // 0x40b242
// 0x40b310 / 0x40b388 / 0x40b3ff: rotations from an identity; sin and cos stored as floats.
export function rotX(m, a, L) { const s = fp(L.sin(a)), c = fp(L.cos(a)); identity(m); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
export function rotY(m, a, L) { const s = fp(L.sin(a)), c = fp(L.cos(a)); identity(m); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }
export function rotZ(m, a, L) { const s = fp(L.sin(a)), c = fp(L.cos(a)); identity(m); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }
// 0x40b477: translation added to row 3
export function translate(m, v) { m[12] = fp(v[0] + m[12]); m[13] = fp(v[1] + m[13]); m[14] = fp(v[2] + m[14]); }
// 0x40b498: the diagonal (the rest stays as it was)
export function scaleDiag(m, x, y, z) { m[0] = x; m[5] = y; m[10] = z; m[15] = 1; }

// 3-vectors (0x40e804 normalize, 0x40e927 sub, 0x40e95c cross, 0x40e9a7 dot)
export function normalize(v, L) {
  const [x, y, z] = v;
  const q = fp(fp(fp(x * x) + fp(y * y)) + fp(z * z));
  const r = fp(1 / L.sqrt(q));
  v[0] = fp(r * x); v[1] = fp(r * y); v[2] = fp(r * z);
}
export const sub3 = (a, b) => [fp(a[0] - b[0]), fp(a[1] - b[1]), fp(a[2] - b[2])];
export const cross3 = (a, b) => [fp(fp(a[1] * b[2]) - fp(b[1] * a[2])), fp(fp(b[0] * a[2]) - fp(a[0] * b[2])), fp(fp(b[1] * a[0]) - fp(a[1] * b[0]))];
export const scale3 = (v, s) => [fp(s * v[0]), fp(s * v[1]), fp(s * v[2])];            // 0x40e85c
export const add3 = (a, b) => [fp(b[0] + a[0]), fp(b[1] + a[1]), fp(b[2] + a[2])];       // 0x40e88f (this a, other b)
export const dot3 = (a, b) => fp(fp(fp(b[2] * a[2]) + fp(b[1] * a[1])) + fp(b[0] * a[0]));
// 0x40b4b4: M * v over the rows of M, summed z, y, then x
// fmul by a double constant (fmul qword [..]) at the 24-bit control word: the EXACT product
// rounded once to single. fround(a * D) rounds twice (to double, then to single) and differs
// exactly when the double product lands on a single-precision midpoint; the exact error
// term (Dekker's two-product) says which way the true product lies.
const SPLIT = 134217729;   // 2^27 + 1
function twoProdErr(a, b, p) {
  let t = SPLIT * a; const ah = t - (t - a), al = a - ah;
  t = SPLIT * b; const bh = t - (t - b), bl = b - bh;
  return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
}
const f32 = new Float32Array(1), u32v = new Uint32Array(f32.buffer);
function nextFloatToward(r, dir) {   // the adjacent single from r in the direction of dir's sign
  f32[0] = r;
  if (r === 0) { u32v[0] = 1; return dir > 0 ? f32[0] : -f32[0]; }
  const away = (dir > 0) === (r > 0);
  u32v[0] += away ? 1 : -1; return f32[0];
}
// How an m64 operand enters the x87 at the 24-bit control word. A real x87 loads it
// exactly (the precision control rounds results only): X87.m64 = (D) => D. The oracle's
// x87 is QEMU's, whose softfloat rounds the float64 -> floatx80 conversion to the precision
// control: (D) => fp(D). The port is the hardware; the gate switches to the oracle's
// platform (effects-vs-oracle.mjs, --platform).
export const X87 = { m64: (D) => D };
export function fmulD(a, D) {
  D = X87.m64(D);
  const p = a * D, r = fp(p), m = p - r;
  if (m === 0) return r;
  const r2 = nextFloatToward(r, m);
  if (2 * m !== r2 - r) return r;                     // not a midpoint: one rounding suffices
  const e = twoProdErr(a, D, p);
  if (e === 0) return r;                              // a true tie: round-to-even already chose r
  return (e > 0) === (m > 0) ? r2 : r;
}

// fadd by a double constant (fadd qword [..]) at the 24-bit control word: the exact sum
// rounded once (two-sum error term, as fmulD)
export function faddD(a, D) {
  D = X87.m64(D);
  const p = a + D, r = fp(p), m = p - r;
  if (m === 0) return r;
  const r2 = nextFloatToward(r, m);
  if (2 * m !== r2 - r) return r;
  const bb = p - a, e = (a - (p - bb)) + (D - bb);
  if (e === 0) return r;
  return (e > 0) === (m > 0) ? r2 : r;
}

// 0x40b520: M * v over the rows of M, each in its own order (y first)
export function rowsTimesB(m, v) {
  return [
    fp(fp(fp(m[1] * v[1]) + fp(m[2] * v[2])) + fp(v[0] * m[0])),
    fp(fp(fp(m[5] * v[1]) + fp(m[4] * v[0])) + fp(m[6] * v[2])),
    fp(fp(fp(m[9] * v[1]) + fp(m[8] * v[0])) + fp(m[10] * v[2])),
  ];
}
export function rowsTimes(m, v) {
  return [
    fp(fp(fp(v[2] * m[2]) + fp(v[1] * m[1])) + fp(v[0] * m[0])),
    fp(fp(fp(v[2] * m[6]) + fp(v[1] * m[5])) + fp(v[0] * m[4])),
    fp(fp(fp(v[2] * m[10]) + fp(v[1] * m[9])) + fp(v[0] * m[8])),
  ];
}


// The CRT's math as the intro's main thread receives it, at the 24-bit control word: the
// single-precision rounding of the true value. OBSERVED on the oracle (sync4, SR_X87TRIG:
// sin/cos/tan replaced by fsin/fcos/fptan): 26,032 sin (529 of them sin(0)), 26,928 cos,
// 8 tan and 14,910 sqrt results, every one equal to fround(Math.f(x)). HYPOTHESIS: that
// fsin/fcos/fptan is what MSVCRT's sin/cos/tan amount to on Windows, and that the oracle's
// x87 (qemu) rounding them to the precision control matches the silicon well enough;
// the bounded deviation is written up in NOTES, "libm". Wine's own msvcrt sin/cos at this
// control word agree with the correctly rounded float for only ~40% of calls (sync3).
export const CRT = {
  sin: (x) => fp(Math.sin(x)), cos: (x) => fp(Math.cos(x)), tan: (x) => fp(Math.tan(x)),
  sqrt: (x) => fp(Math.sqrt(x)), floor: Math.floor, atan2: Math.atan2, pow: Math.pow,
};

// ---------------------------------------------------------------- camera (0x40a9bf)
// [0..2] eye, [3..5] target, [6..8] up; +0x24 right, +0x30 up', +0x3c forward;
// +0x48 fov factor, +0x4c aspect; +0x50 the view matrix, +0x90 the projection;
// +0xd0 view dirty, +0xd1 projection dirty.
export class Camera {
  constructor() {
    this.eye = [0, 0, fp(-3)]; this.at = [0, 0, 0]; this.up = [0, 1, 0];
    this.right = [0, 0, 0]; this.up2 = [0, 0, 0]; this.fwd = [0, 0, 0];
    this.view = identity(new Float32Array(16)); this.proj = identity(new Float32Array(16));
    this.fov = 1; this.aspect = fp(0.75); this.viewDirty = 1; this.projDirty = 1;
  }
  // 0x40aa85(eye, at, roll): copies, the up vector from the roll (no dirty flag of its own)
  place(eye, at, roll, L) { this.eye = eye.slice(); this.at = at.slice(); this.up = [fp(L.sin(roll)), fp(L.cos(roll)), 0]; }
  setFov(f) { this.projDirty = 1; this.fov = fp(f); }                                    // 0x40ab68
  setAspect(a) { this.projDirty = 1; this.aspect = fp(a); }                              // 0x40ab79
  set(eye, at, up) { this.eye = eye.slice(); this.at = at.slice(); this.up = up.slice(); this.viewDirty = 1; }   // 0x40aad0
  setEye(e) { this.eye = e.slice(); this.viewDirty = 1; }                                // 0x40aafb
  setAt(a) { this.at = a.slice(); this.viewDirty = 1; }                                  // 0x40ab12
  setRoll(a, L) { this.up = [fp(L.sin(a)), fp(L.cos(a)), 0]; this.viewDirty = 1; }       // 0x40ab2a (sin -> x, cos -> y)
  // 0x40ab8a: look-at
  buildView(L) {
    this.fwd = sub3(this.at, this.eye); normalize(this.fwd, L);
    this.right = cross3(this.up, this.fwd); normalize(this.right, L);
    this.up2 = cross3(this.fwd, this.right);
    const v = this.view, e = this.eye;
    v[0] = this.right[0]; v[4] = this.right[1]; v[8] = this.right[2]; v[12] = -dot3(this.right, e);
    v[1] = this.up2[0]; v[5] = this.up2[1]; v[9] = this.up2[2]; v[13] = -dot3(this.up2, e);
    v[2] = this.fwd[0]; v[6] = this.fwd[1]; v[10] = this.fwd[2]; v[14] = -dot3(this.fwd, e);
    v[3] = 0; v[7] = 0; v[11] = 0; v[15] = 1;
    this.viewDirty = 0;
  }
  // 0x40ac71 / 0x40b26b: perspective with near 1, far 100; fov 60deg * fov factor.
  buildProj(L) {
    const K = fp(1.0471975803375244);
    const fx = fp(this.fov * K), fy = fp(fp(this.aspect * this.fov) * K);
    const m = identity(this.proj);
    const w = fp(1 / L.tan(fp(fx * 0.5))), h = fp(1 / L.tan(fp(fy * 0.5)));
    const far = 100, near = 1, Q = fp(far / fp(far - near));
    m.fill(0); m[0] = w; m[5] = h; m[10] = Q; m[11] = 1; m[14] = -fp(Q * near);
    this.projDirty = 0;
  }
}

// ---------------------------------------------------------------- light (0x40ae4e)
// A D3DLIGHT8 as it lies in memory, plus the enable byte at +0x68.
const col = (r, g, b, a) => ({ r: fp(r), g: fp(g), b: fp(b), a: fp(a) });
export class Light {
  constructor(type) {
    this.Type = type; this.Diffuse = col(1, 1, 1, 1); this.Specular = col(1, 1, 1, 1); this.Ambient = col(0.5, 0.5, 0.5, 0.5);
    this.Position = [0, 0, 0]; this.Direction = [0, 0, 0]; this.Range = 0; this.Falloff = 0;
    this.Attenuation0 = 0; this.Attenuation1 = 0; this.Attenuation2 = 0; this.Theta = 0; this.Phi = 0; this.enable = 0;
  }
  setEnable(e) { this.enable = e & 0xff; }                                               // 0x40ae75
  setPosition(x, y, z) { this.Position = [fp(x), fp(y), fp(z)]; }                       // 0x40ae7f
  setDirection(x, y, z) { this.Direction = [fp(x), fp(y), fp(z)]; }                     // 0x40ae97
  setDiffuse(r, g, b, a) { this.Diffuse = col(r, g, b, a); }                             // 0x40aeaf
  setSpecular(r, g, b, a) { this.Specular = col(r, g, b, a); }                           // 0x40aece
  setAmbient(r, g, b, a) { this.Ambient = col(r, g, b, a); }                             // 0x40aeed
  setAttenuation(v, k) { if (k === 0) this.Attenuation0 = fp(v); else if (k === 1) this.Attenuation1 = fp(v); else if (k === 2) this.Attenuation2 = fp(v); }   // 0x40af0c
  setRange(r) { this.Range = fp(r); }                                                    // 0x40af37
}

// ---------------------------------------------------------------- material (0x40b04a)
// A D3DMATERIAL8 (+0..+0x44), up to eight textures (+0x44) with their stage ops (the
// 0x40d943 table at +0x64: colorop [k], alphaop [k + 8]), count at +0x68.
export class Material {
  constructor() {
    this.Diffuse = col(1, 1, 1, 1); this.Ambient = col(1, 1, 1, 1); this.Specular = col(1, 1, 1, 1);
    this.Emissive = col(0, 0, 0, 0); this.Power = fp(10);                                 // 0x40b0b3: power 10.0 [0x412224]
    this.tex = []; this.colorop = [4, 1, 1, 1, 1, 1, 1, 1]; this.alphaop = [1, 1, 1, 1, 1, 1, 1, 1];
    this.count = 0;
  }
  setDiffuse(r, g, b, a) { this.Diffuse = col(r, g, b, a); }                             // 0x40b171
  setAmbient(r, g, b, a) { this.Ambient = col(r, g, b, a); }                             // 0x40b18f
  setSpecular(r, g, b, a) { this.Specular = col(r, g, b, a); }                           // 0x40b1ae
  setPower(p) { this.Power = fp(p); }                                                    // 0x40b1cd
  // 0x40b134(tex id, colorop, alphaop)
  addTexture(app, id, colorop, alphaop) {
    this.colorop[this.count] = colorop; this.alphaop[this.count] = alphaop;
    this.tex[this.count] = app.textures.get(id); this.count++;
  }
}
// 0x40d943's table: [0..7] = 1 then [0] = 4 (colorop), [8..15] = 1 (alphaop), the rest
// (2s and 1s beyond +0x40) unused by the apply below.

// ---------------------------------------------------------------- mesh (0x40b583)
// (vertices, triangles, flags, shader fvf). flags & 2: dynamic (positions and normals kept
// apart at +0x18/+0x1c and copied into the VB by 0x40b991); stride 0x20.
// +0x18/+0x1c come from operator new (0x40b5d4 / 0x40b5dd) and are never cleared: a vertex
// committed before it is written carries whatever the heap held (tunnel's vertex 0 does, for
// one frame). The port zeroes them, as good a value as any; the gate seeds the oracle's.
export class Mesh {
  constructor(dev, nv, ntri, flags, fvf) {
    this.nv = nv; this.ntri = ntri; this.flags = flags; this.fvf = fvf; this.stride = 0x20;
    this.dirty = 0; this.dynamic = (flags >>> 1) & 1; this.f33 = (flags >>> 2) & 1;
    if (this.dynamic) { this.pos = new Float32Array(nv * 3); this.nrm = new Float32Array(nv * 3); }
    this.ib = new IndexBuffer(dev, ntri * 3, this.f33);   // 0x401a8c(3 * triangles, flags bit 2)
    this.vb = new VertexBuffer(dev, nv, this.stride, this.dynamic, fvf);
    this.bytes = new Uint8Array(nv);               // +0x24, unused by the draw
  }
  lockVB() { return this.vb.lock(); }              // 0x40b6be
  unlockVB() { this.vb.unlock(); }                 // 0x40b6e6
  lockIB() { return this.ib.lock(); }              // 0x40b6c6
  unlockIB() { this.ib.unlock(); }                 // 0x40b6de
  positions() { this.dirty = 1; return this.pos; } // 0x40b6ce
  normals() { this.dirty = 1; return this.nrm; }   // 0x40b6d6
  // 0x40b6ee: smooth normals. Face normals (e2 x e1, normalised), summed per vertex and
  // divided by the number of faces that touch it. Locks the IB (its unlock is in the stream).
  computeNormals(L) {
    const cnt = new Uint8Array(this.nv);                 // +0x24, memset 0
    const ib = this.lockIB();
    const P = this.pos, N = this.nrm;
    N.fill(0);
    for (let t = 0; t < this.ntri; t++) {
      const i0 = ib.getUint16(6 * t, true), i1 = ib.getUint16(6 * t + 2, true), i2 = ib.getUint16(6 * t + 4, true);
      const a = 3 * i0, b = 3 * i1, c = 3 * i2;
      const e1x = fp(P[b] - P[a]), e1y = fp(P[b + 1] - P[a + 1]), e1z = fp(P[b + 2] - P[a + 2]);
      const e2x = fp(P[c] - P[a]), e2y = fp(P[c + 1] - P[a + 1]), e2z = fp(P[c + 2] - P[a + 2]);
      const nx = fp(fp(e2z * e1y) - fp(e2y * e1z));
      const ny = fp(fp(e2x * e1z) - fp(e2z * e1x));
      const nz = fp(fp(e2y * e1x) - fp(e2x * e1y));
      const inv = fp(1 / L.sqrt(fp(fp(fp(nz * nz) + fp(ny * ny)) + fp(nx * nx))));
      const ux = fp(nx * inv), uy = fp(inv * ny), uz = fp(inv * nz);
      for (const k of [a, b, c]) N[k] = fp(ux + N[k]);
      for (const k of [a, b, c]) N[k + 1] = fp(uy + N[k + 1]);
      for (const k of [a, b, c]) N[k + 2] = fp(uz + N[k + 2]);
      cnt[i0]++; cnt[i1]++; cnt[i2]++;
    }
    for (let v = 0; v < this.nv; v++) {
      const f = fp(1 / cnt[v]);
      N[3 * v] = fp(f * N[3 * v]); N[3 * v + 1] = fp(f * N[3 * v + 1]); N[3 * v + 2] = fp(f * N[3 * v + 2]);
    }
    this.unlockIB();
    this.dirty = 1;                                      // +0x31
  }
  // 0x40b91b(du, dv): every vertex's u += du, v += dv, in the VB
  scrollUV(du, dv) {
    const v = this.lockVB();
    for (let i = 0; i < this.nv; i++) { v.setFloat32(32 * i + 0x18, fp(du + v.getFloat32(32 * i + 0x18, true)), true); v.setFloat32(32 * i + 0x1c, fp(dv + v.getFloat32(32 * i + 0x1c, true)), true); }
    this.unlockVB();
  }
  // 0x40b953: every normal negated
  flipNormals() { for (let i = 0; i < 3 * this.nv; i++) this.nrm[i] = -this.nrm[i]; this.dirty = 1; }
  // 0x40b991: a dirty dynamic mesh of shader 3 (0x112) copies positions and normals into
  // the first 24 bytes of each vertex.
  commit() {
    if (this.dirty && this.dynamic && this.fvf === 0x112) {
      const v = this.vb.lock();
      for (let i = 0; i < this.nv; i++) {
        for (let k = 0; k < 3; k++) { v.setFloat32(32 * i + 4 * k, this.pos[3 * i + k], true); v.setFloat32(32 * i + 12 + 4 * k, this.nrm[3 * i + k], true); }
      }
      this.vb.unlock();
    }
    this.dirty = 0;
  }
}

// ---------------------------------------------------------------- scene object (0x40b9ea)
// [0] mesh, [1] material, [2] src blend 2, [3] dest blend 1, [4] cull 3, [5] primitive 1
// (triangle list), [6..7] the stages' texgen modes 0; +0x3c alpha blend 0, +0x3d specular 0,
// +0x3e z enable 1, +0x3f z write 1, +0x40 visible 1; +0x144 position, +0x150 rotation,
// +0x15c scale (1, 1, 1); +0x44 the world matrix 0x40bb62 builds.
export class SceneObject {
  constructor(mesh) {
    this.mesh = mesh; this.material = new Material();
    this.srcBlend = 2; this.destBlend = 1; this.cull = 3; this.prim = 1; this.texgen = [0, 0];
    this.alpha = 0; this.specular = 0; this.zenable = 1; this.zwrite = 1; this.visible = 1;
    this.pos = [0, 0, 0]; this.rot = [0, 0, 0]; this.scale = [1, 1, 1];
    this.world = identity(new Float32Array(16));
    this.mx = identity(new Float32Array(16)); this.my = identity(new Float32Array(16)); this.mz = identity(new Float32Array(16));
  }
  setBlend(src, dst) { this.srcBlend = src; this.destBlend = dst; }              // 0x40bc26
  setRotation(x, y, z) { this.rot = [fp(x), fp(y), fp(z)]; }                       // 0x40bb03
  setPosition(x, y, z) { this.pos = [fp(x), fp(y), fp(z)]; }                       // 0x40bb24
  setScale(x, y, z) { this.scale = [fp(x), fp(y), fp(z)]; }                        // 0x40bb41
  // 0x40bb62: S * Rx * Ry * Rz, then the position added to row 3.
  worldMatrix(L) {
    rotX(this.mx, this.rot[0], L); rotY(this.my, this.rot[1], L); rotZ(this.mz, this.rot[2], L);
    const w = identity(this.world);
    scaleDiag(w, this.scale[0], this.scale[1], this.scale[2]);
    matMulInPlace(w, this.mx); matMulInPlace(w, this.my); matMulInPlace(w, this.mz);
    translate(w, this.pos);
    return w;
  }
}

// ---------------------------------------------------------------- fog (an effect's 0x18 block)
// [0] mode, [1] density, [2] colour, [3] start, [4] end, +0x14 enable, +0x15 range fog
export class Fog {
  constructor(mode, density, color, start, end, enable, range) {
    this.mode = mode; this.density = fp(density); this.color = color >>> 0; this.start = fp(start); this.end = fp(end);
    this.enable = enable & 0xff; this.range = range & 0xff;
  }
}

// ---------------------------------------------------------------- scene (0x40d71a, 0x3b4 bytes)
// cameras +0 (count +0x398), objects +0x28 (+0x39c), lights +0x1b8 (+0x3a0), billboard
// lists +0x368 (+0x3ac); +0x390 the renderer, +0x394 fog, +0x3b0 the current camera.
export class Scene {
  constructor(r) { this.r = r; this.cameras = []; this.objects = []; this.lights = []; this.billboards = []; this.fog = null; this.cam = 0; }
  addCamera(c) { this.cameras.push(c); return this.cameras.length - 1; }          // 0x40d758
  addObject(o) { this.objects.push(o); return this.objects.length - 1; }          // 0x40d771
  addLight(l) { this.lights.push(l); return this.lights.length - 1; }             // 0x40d78b
  addBillboards(b) { this.billboards.push(b); return this.billboards.length - 1; }   // 0x40d7a8
  // 0x40d7c5
  render(L) {
    const r = this.r;
    if (!this.fog) r.setFog(0);
    else { r.setFog(this.fog.enable); if (this.fog.enable) r.setFogParams(this.fog); }
    // 0x40d82f: camera 0, whatever +0x3b0 says
    const c = this.cameras[0];
    if (c.viewDirty) c.buildView(L);
    if (c.projDirty) c.buildProj(L);
    r.setView(c.view); r.setProj(c.proj);
    this.lights.forEach((l, i) => r.setLight(i, l));                              // 0x40d877
    this.renderObjects(L);
    this.renderBillboards();
  }
  // 0x40d91b(i): object i alone (visible or not)
  drawObjectAt(i, L) { this.r.drawObject(this.objects[i], L); }
  // 0x40d8aa: every visible object
  renderObjects(L) { for (const o of this.objects) if (o.visible) this.r.drawObject(o, L); }
  // 0x40d8e0: every billboard list, seen from the current camera (+0x3b0)
  renderBillboards() { for (const b of this.billboards) this.r.drawBillboards(this.cameras[this.cam], b); }
}

// ---------------------------------------------------------------- sphere mesh (0x40be37)
// (rings a, segments b, radius r, closed): a pole, a-2 rings of b vertices, a pole; the
// ring's seam is open (b-1 quads) unless closed == 1. Positions/normals into the mesh's
// arrays (copied into the VB at the first draw), u, v into the VB now. Transcribed with
// its quirks: uv is written for rings 1..a-3 only (the last ring keeps zeros, its first
// vertex gets (5, 5)), and the bottom cap fans from nv - c - 1, one past the last ring's
// first vertex when the seam is open.
export function sphereMesh(dev, a, b, r, closed, L, D = 1) {
  if (D > 1) return sphereMeshDense(dev, a, b, r, closed, L, D);
  const nv = (a - 2) * b + 2, c = closed === 1 ? b : b - 1, ntri = (a - 2) * c * 2;
  const mesh = new Mesh(dev, nv, ntri, 2, 0x112);
  const ib = mesh.lockIB();
  const put = (t, A, B, C) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, C, true); };
  let t = c;
  for (let k = 0; k < a - 3; k++) {
    const k0 = k * b, k1 = (k + 1) * b;
    for (let j = 0; j < c; j++) {
      const n = (j + 1) % b;
      put(t++, k1 + n + 1, k0 + n + 1, k0 + j + 1);
      put(t++, k1 + j + 1, k1 + n + 1, k0 + j + 1);
    }
  }
  for (let j = 0; j < c; j++) put(j, 0, j + 1, ((j + 1) % b) + 1);
  const base = nv - c - 1;
  for (let j = 0; j < c; j++) put(ntri - c + j, nv - 1, ((j + 1) % b) + base, j + base);
  mesh.unlockIB();
  const P = mesh.positions(), N = mesh.normals();
  const v = mesh.lockVB();
  const uv = (i, u, w) => { v.setFloat32(32 * i + 0x18, u, true); v.setFloat32(32 * i + 0x1c, w, true); };
  const du = fp(5 / (b - 1)), fa = fp(a - 1), dv = fp(5 / fa);
  uv(0, 0, 0);
  let vi = 1;
  for (let k = 1; k < a - 2; k++) {
    const w = fp(k * dv);
    for (let j = 0; j < b; j++) uv(vi + (k - 1) * b + j, fp(j * du), w);
  }
  uv(1 + (a - 3) * b, 5, 5);
  mesh.unlockVB();
  P.set([0, fp(-r), 0], 0); N.set([0, -1, 0], 0);
  const fc = fp(c);
  for (let k = 1; k < a - 1; k++) {
    const th = fp(fp(k * fp(3.1415927410125732)) / fa);
    for (let j = 0; j < b; j++, vi++) {
      const ph = fp(fp(j * fp(6.2831854820251465)) / fc);
      const x = fp(fp(L.sin(ph) * L.sin(th)) * r);
      const y = -fp(L.cos(th) * r);
      const z = -fp(fp(L.cos(ph) * L.sin(th)) * r);
      const q = [x, y, z];
      P.set(q, 3 * vi); normalize(q, L); N.set(q, 3 * vi);
    }
  }
  P.set([0, fp(r), 0], 3 * (nv - 1)); N.set([0, 1, 0], 3 * (nv - 1));
  return mesh;
}

// ---------------------------------------------------------------- billboards (0x40e07f, 0x40e0b7)
// One billboard, 0x48 bytes: +0 visible 1, +4 position (not initialised: heap), +0x10 w,
// +0x14 h (not initialised), +0x18..+0x24 four colours 0x00ffffff (only the first is drawn),
// +0x28 the corners' u, v: (0,0) (1,0) (0,1) (1,1).
export class Billboard {
  constructor() { this.visible = 1; this.pos = [0, 0, 0]; this.w = 0; this.h = 0; this.color = [0xffffff, 0xffffff, 0xffffff, 0xffffff]; this.uv = [0, 0, 1, 0, 0, 1, 1, 1]; }
  setColor(c) { this.color = [c >>> 0, c >>> 0, c >>> 0, c >>> 0]; }                     // 0x40e06c
}
// A list of n: +8 the billboards, +0xc texture, +0x10 a raw VB of 4 vertices of 0x18 bytes
// each (FVF 0x142, usage 0), +0x14 an index buffer of 6n, dynamic.
export class BillboardList {
  constructor(app, n) {
    this.n = n; this.f04 = 1; this.f05 = 0; this.tex = null;
    this.items = Array.from({ length: n }, () => new Billboard());
    this.vb = app.dev.CreateVertexBuffer(n * 3 * 32, 0, 0x142, 0);
    this.ib = new IndexBuffer(app.dev, n * 6, 1);
  }
}

// ---------------------------------------------------------------- tube mesh (0x40bc37)
// (rows a, segments b, length len, radius r0 at the far end .. r1): a*b vertices, rows from
// y = len/2 stepping -len/a (the ring lies in xz: x = cos*r, z = -sin*r), the radius growing by (r1 - r0)/a per row; the seam is open
// (b-1 quads a row). Normals by 0x40b6ee; uv left to the caller.
export function tubeMesh(dev, a, b, len, r0, r1, L, D = 1) {
  if (D > 1) return tubeMeshDense(dev, a, b, len, r0, r1, L, D);
  const mesh = new Mesh(dev, a * b, (2 * a - 2) * (b - 1), 2, 0x112);
  const ib = mesh.lockIB();
  let t = 0;
  const put = (A, B, C) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, C, true); t++; };
  for (let i = 0; i < a - 1; i++) {
    const k0 = b * i, k1 = b + b * i;
    for (let j = 0; j < b - 1; j++) { put(k0 + j, k1 + j, k0 + j + 1); put(k1 + j, k1 + j + 1, k0 + j + 1); }
  }
  mesh.unlockIB();
  let z = fp(len * 0.5), r = fp(r0);
  const fa = fp(a), dz = fp(len / fa), dr = fp(fp(r1 - r0) / fa), fb = fp(b - 1);
  const P = mesh.positions();
  let vi = 0;
  for (let row = a; row > 0; row--) {
    for (let j = 0; j < b; j++, vi++) {
      const ang = fp(fp(j * fp(6.2831854820251465)) / fb);
      P[3 * vi] = fp(L.cos(ang) * r); P[3 * vi + 1] = z; P[3 * vi + 2] = -fp(L.sin(ang) * r);   // 0x40bdae..0x40be03: (x, z, -y) — the tube runs along y
    }
    z = fp(z - dz); r = fp(dr + r);
  }
  mesh.computeNormals(L);
  return mesh;
}

// ---------------------------------------------------------------- plane mesh (0x40c2f8)
// (columns a, rows b, width w, height h): a*b vertices from (-w/2, h/2) stepping w/a right
// and h/b down, z 0, normal (0, -1, 0) as the intro writes it; u = col/a, v = row/b.
export function planeMesh(dev, a, b, w, h, D = 1) {
  if (D > 1) return planeMeshDense(dev, a, b, w, h, D);
  const mesh = new Mesh(dev, a * b, (2 * a - 2) * (b - 1), 2, 0x112);
  const x0 = fp(w * -0.5), y0 = fp(h * 0.5), fa = fp(a), inv = fp(1 / fa), dx = fp(inv * w);
  const invb = fp(1 / fp(b)), dy = -fp(invb * h);
  const ib = mesh.lockIB();
  let t = 0;
  const put = (A, B, C) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, C, true); t++; };
  for (let i = 0; i < b - 1; i++) {
    const k0 = i * a, k1 = (i + 1) * a;
    for (let j = 0; j < a - 1; j++) { put(k0 + j, k0 + j + 1, k1 + j); put(k0 + j + 1, k1 + j + 1, k1 + j); }
  }
  mesh.unlockIB();
  const P = mesh.positions(), N = mesh.normals();
  let y = y0, vi = 0;
  for (let r = 0; r < b; r++) {
    let x = x0;
    for (let c = 0; c < a; c++, vi++) { P.set([x, y, 0], 3 * vi); N.set([0, -1, 0], 3 * vi); x = fp(x + dx); }
    y = fp(y + dy);
  }
  const v = mesh.lockVB();
  vi = 0;
  for (let r = 0; r < b; r++) {
    const tv = fp(r * invb);
    for (let c = 0; c < fa; c = fp(c + 1), vi++) { v.setFloat32(32 * vi + 0x18, fp(c * inv), true); v.setFloat32(32 * vi + 0x1c, tv, true); }
  }
  mesh.unlockVB();
  return mesh;
}

// ================================================================ the remaster's dense meshes
// app.detail = D > 1 (main.js `?detail=`, the remaster's): every mesh gets D-1 vertices between
// each two of the intro's, along every axis the effect computes. Dense vertex k stands at the
// intro's k/D; when D divides k it IS the intro's vertex: the same expression on the same
// operands (k/D is an exact integer there), or the intro's running sum at that step, so its
// position and uv are bit-equal to the original's (gate dense-geometry). In between:
//   - an analytic quantity (an angle, a sine of the row) is evaluated at the fraction;
//   - a running sum (a row's z, a radius growing per row) is the intro's sum at the step
//     before plus the fraction of the step;
//   - a table index the intro floors (cosT[k * 1024 / n]) is interpolated between the two
//     floored neighbours and the angle evaluated exactly (tableCos).
// Normals are the intro's smooth-normal routine over the dense triangles, so they differ from
// the original's even at shared vertices: finer faces, finer averages. Not the intro's.
export const denseN = (n, D) => (n - 1) * D + 1;          // an open axis: n samples -> (n-1)D+1
// mesh.coarse[i]: the dense index of the intro's vertex i (the gate's pairing)
const putTri = (ib, t, A, B, C) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, C, true); };
// the angle of a 1024-step table entry at a real index x, as 0x40df2a forms it for integers
export const tableAngle = (x) => fp(fp(x * fp(6.2831854820251465)) * 0.0009765625);
// cos/sin of the table at dense position k of an axis whose original entries are idx(k0)
// (floored): the table's own value on the intro's vertices, exact trig between
export function tableTrig(app, idx, k, D) {
  const k0 = Math.floor(k / D), f = (k - k0 * D) / D;
  if (f === 0) { const i = idx(k0) & 0x3ff; return [app.cosT[i], app.sinT[i]]; }
  const x = idx(k0) + f * (idx(k0 + 1) - idx(k0));
  const a = tableAngle(x);
  return [app.L.cos(a), app.L.sin(a)];
}
// a running sum's dense value: S[k0] (the intro's) plus the fraction of the step
export const denseSum = (S, step, k, D) => { const k0 = Math.floor(k / D), f = (k - k0 * D) / D; return f === 0 ? S[k0] : fp(S[k0] + fp(f * step)); };

function sphereMeshDense(dev, a, b, r, closed, L, D) {
  const A = denseN(a, D), B = closed === 1 ? b * D : denseN(b, D);
  const nv = (A - 2) * B + 2, c = closed === 1 ? B : B - 1, ntri = (A - 2) * c * 2;
  const mesh = new Mesh(dev, nv, ntri, 2, 0x112);
  const ib = mesh.lockIB();
  let t = c;
  for (let k = 0; k < A - 3; k++) {
    const k0 = k * B, k1 = (k + 1) * B;
    for (let j = 0; j < c; j++) {
      const n = (j + 1) % B;
      putTri(ib, t++, k1 + n + 1, k0 + n + 1, k0 + j + 1);
      putTri(ib, t++, k1 + j + 1, k1 + n + 1, k0 + j + 1);
    }
  }
  for (let j = 0; j < c; j++) putTri(ib, j, 0, j + 1, ((j + 1) % B) + 1);
  const base = nv - c - 1;
  for (let j = 0; j < c; j++) putTri(ib, ntri - c + j, nv - 1, ((j + 1) % B) + base, j + base);
  mesh.unlockIB();
  // uv: the intro's on its own vertices (rings 1..a-3 written; ring a-2 zeros, its first
  // vertex (5, 5); the poles zeros). A dense vertex between two of the intro's takes what the
  // original's triangles interpolate along that edge: linear between the two.
  const du = fp(5 / (b - 1)), fa = fp(a - 1), dv = fp(5 / fa);
  const lerp = (p, q, f) => [fp(p[0] + fp(f * fp(q[0] - p[0]))), fp(p[1] + fp(f * fp(q[1] - p[1])))];
  const ring = (k0, j) => {                              // the intro's ring k0 at dense column j
    if (k0 <= 0 || k0 >= a - 1) return [0, 0];
    if (k0 <= a - 3) return [fp((j / D) * du), fp(k0 * dv)];
    const j0 = Math.floor(j / D), f = (j - j0 * D) / D, at = (jj) => (jj % b === 0 && jj < b ? [5, 5] : [0, 0]);
    return f === 0 ? at(j0) : lerp(at(j0), at(j0 + 1), f);
  };
  const v = mesh.lockVB();
  const uv = (i, p) => { v.setFloat32(32 * i + 0x18, p[0], true); v.setFloat32(32 * i + 0x1c, p[1], true); };
  for (let k = 1; k < A - 1; k++) {
    const k0 = Math.floor(k / D), f = (k - k0 * D) / D;
    for (let j = 0; j < B; j++) uv(1 + (k - 1) * B + j, f === 0 ? ring(k0, j) : lerp(ring(k0, j), ring(k0 + 1, j), f));
  }
  uv(0, [0, 0]);
  mesh.unlockVB();
  const P = mesh.positions(), N = mesh.normals();
  P.set([0, fp(-r), 0], 0); N.set([0, -1, 0], 0);
  const fc = fp(closed === 1 ? b : b - 1);
  let vi = 1;
  for (let k = 1; k < A - 1; k++) {
    const th = fp(fp((k / D) * fp(3.1415927410125732)) / fa);
    for (let j = 0; j < B; j++, vi++) {
      const ph = fp(fp((j / D) * fp(6.2831854820251465)) / fc);
      const x = fp(fp(L.sin(ph) * L.sin(th)) * r);
      const y = -fp(L.cos(th) * r);
      const z = -fp(fp(L.cos(ph) * L.sin(th)) * r);
      const q = [x, y, z];
      P.set(q, 3 * vi); normalize(q, L); N.set(q, 3 * vi);
    }
  }
  P.set([0, fp(r), 0], 3 * (nv - 1)); N.set([0, 1, 0], 3 * (nv - 1));
  const nb = (a - 2) * b + 2;
  mesh.coarse = Int32Array.from({ length: nb }, (_, i) => i === 0 ? 0 : i === nb - 1 ? nv - 1 : 1 + (Math.floor((i - 1) / b) + 1) * D * B - B + ((i - 1) % b) * D);
  return mesh;
}

function tubeMeshDense(dev, a, b, len, r0, r1, L, D) {
  const A = denseN(a, D), B = denseN(b, D);
  const mesh = new Mesh(dev, A * B, (2 * A - 2) * (B - 1), 2, 0x112);
  const ib = mesh.lockIB();
  let t = 0;
  for (let i = 0; i < A - 1; i++) {
    const k0 = B * i, k1 = B + B * i;
    for (let j = 0; j < B - 1; j++) { putTri(ib, t++, k0 + j, k1 + j, k0 + j + 1); putTri(ib, t++, k1 + j, k1 + j + 1, k0 + j + 1); }
  }
  mesh.unlockIB();
  // the intro's per-row running z and r
  const Z = [], R = [];
  let z = fp(len * 0.5), r = fp(r0);
  const fa = fp(a), dz = fp(len / fa), dr = fp(fp(r1 - r0) / fa), fb = fp(b - 1);
  for (let row = 0; row < a; row++) { Z.push(z); R.push(r); z = fp(z - dz); r = fp(dr + r); }
  const P = mesh.positions();
  let vi = 0;
  for (let row = 0; row < A; row++) {
    const zz = denseSum(Z, -dz, row, D), rr = denseSum(R, dr, row, D);
    for (let j = 0; j < B; j++, vi++) {
      const ang = fp(fp((j / D) * fp(6.2831854820251465)) / fb);
      P[3 * vi] = fp(L.cos(ang) * rr); P[3 * vi + 1] = zz; P[3 * vi + 2] = -fp(L.sin(ang) * rr);
    }
  }
  mesh.computeNormals(L);
  mesh.coarse = Int32Array.from({ length: a * b }, (_, i) => Math.floor(i / b) * D * B + (i % b) * D);
  return mesh;
}

function planeMeshDense(dev, a, b, w, h, D) {
  const A = denseN(a, D), B = denseN(b, D);
  const mesh = new Mesh(dev, A * B, (2 * A - 2) * (B - 1), 2, 0x112);
  const x0 = fp(w * -0.5), y0 = fp(h * 0.5), fa = fp(a), inv = fp(1 / fa), dx = fp(inv * w);
  const invb = fp(1 / fp(b)), dy = -fp(invb * h);
  const ib = mesh.lockIB();
  let t = 0;
  for (let i = 0; i < B - 1; i++) {
    const k0 = i * A, k1 = (i + 1) * A;
    for (let j = 0; j < A - 1; j++) { putTri(ib, t++, k0 + j, k0 + j + 1, k1 + j); putTri(ib, t++, k0 + j + 1, k1 + j + 1, k1 + j); }
  }
  mesh.unlockIB();
  const X = [], Y = [];
  for (let c = 0, x = x0; c < a; c++) { X.push(x); x = fp(x + dx); }
  for (let r = 0, y = y0; r < b; r++) { Y.push(y); y = fp(y + dy); }
  const P = mesh.positions(), N = mesh.normals();
  let vi = 0;
  for (let r = 0; r < B; r++) { const y = denseSum(Y, dy, r, D); for (let c = 0; c < A; c++, vi++) { P.set([denseSum(X, dx, c, D), y, 0], 3 * vi); N.set([0, -1, 0], 3 * vi); } }
  const v = mesh.lockVB();
  vi = 0;
  for (let r = 0; r < B; r++) {
    const tv = fp((r / D) * invb);
    for (let c = 0; c < A; c++, vi++) { v.setFloat32(32 * vi + 0x18, fp((c / D) * inv), true); v.setFloat32(32 * vi + 0x1c, tv, true); }
  }
  mesh.unlockVB();
  mesh.coarse = Int32Array.from({ length: a * b }, (_, i) => Math.floor(i / a) * D * A + (i % a) * D);
  return mesh;
}
