// tunnel — vtable 0x412484: init 0x404991, render 0x4048d1, camera 0x40504a, path 0x404878,
// ring table 0x4050ca, ring advance 0x404f41, trigger 0x405047 (`ret 8`: nothing).
// A tube of 20-vertex rings laid along a closed Lissajous path (0x404878, radius 30). At
// init 0x4050ca builds all 200 rings (positions, normals, uv) into a heap table (+0xa4,
// 0x1f400 bytes) and puts a billboard on every vertex (+0xac, 4000). The mesh itself holds
// 50 rings: each step of 1/(10 pi) seconds (+0x3c) the render copies the next ring of the
// table into the next VB row and joins it to the previous row in the IB (0x404f41), so the
// tunnel is drawn as it is laid. 200 grey billboards (+0xa8) hang around the path; the
// camera rides the path, looking 0.1 ahead.
import { Mesh, SceneObject, Light, Camera, Fog, BillboardList, normalize, sub3, cross3, scale3, add3, fmulD, denseN } from '../engine.js';
const fp = Math.fround;
const C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
const K = {
  c1e0: 2, c1e4: 0, c1cc: C(0x3dcccccd), c380: C(0xc1f00000), c1b8: C(0x3f333333), c224: 10,
  c390: C(0x4405a2c1), c38c: C(0x43de3625), c2b0: C(0x3fa66666), c388: C(0x425a2c08),
  c338: C(0x3fb33333), c384: C(0x4632a333), c230: 1.5, c1c8: 3, c3a8: C(0x407ea5dd),
  c1d0: C(0x3e4ccccd), c394: C(0x3ef47645),
  d3b8: 6.283185307, d3b0: 0.005025125628140704, d3a0: 0.05263157894736842, d398: 25.132741228,
};
// 0x40e8c4: the vector negated (in place, and returned)
const neg3 = (v) => [-v[0], -v[1], -v[2]];

export class Tunnel {
  constructor(app) { this.app = app; this.L = app.L; }
  // The ring cursors (+0x28/+0x2c/+0x30), the step clock (+0x34) and the VB/IB rows the
  // advance writes all carry from frame to frame.
  get stateful() { return true; }
  init() {                                              // 0x404991
    const app = this.app;
    this.f38 = 0; this.f3c = 0;                         // +0x38..+0x60 zeroed; +0x64..+0x94 vectors zeroed
    this.f40 = [0, 0, 0]; this.f4c = [0, 0, 0]; this.f58 = [0, 0, 0];
    this.up = [0, 0, 0]; this.at = [0, 0, 0]; this.eye = [0, 0, 0];     // +0x64, +0x70, +0x7c
    this.f88 = [0, 0, 0]; this.f94 = [0, 0, 0];
    this.f34 = 0;
    // a ring of 20 vertices; the remaster's (app.detail D > 1) has D - 1 more between each two,
    // around the ring only: the rings along the path are laid by the step clock
    const P = this.ringN = denseN(20, app.detail);
    this.table = new DataView(new ArrayBuffer(200 * P * 32));             // +0xa4: 200 rings x 20 vertices x 0x20 (0x1f400)
    this.mesh = new Mesh(app.dev, 50 * P, 49 * (P - 1) * 2, 6, 0x112);  // +0x14: 1000, 1862 (shader 3; flags 6: dynamic VB and IB)
    if (app.detail > 1) this.mesh.coarse = Int32Array.from({ length: 1000 }, (_, i) => Math.floor(i / 20) * P + (i % 20) * app.detail);
    const o = this.obj = new SceneObject(this.mesh);                     // +0x18
    o.texgen[1] = 1; o.alpha = 1; o.setBlend(2, 2); o.zwrite = 0; o.visible = 1;
    o.setPosition(0, 0, 0);
    const m = o.material;
    m.setAmbient(K.c1b8, K.c1b8, K.c1b8, K.c1b8); m.setDiffuse(1, 1, 1, 1); m.setSpecular(1, 1, 1, 1);
    m.setPower(K.c224);
    m.addTexture(app, 2, 4, 1); m.addTexture(app, 3, 6, 1);
    const bb = this.dots = new BillboardList(app, 4000);                 // +0xac
    bb.tex = app.textures.get(0xb); bb.f04 = 1;
    for (const b of bb.items) { b.visible = 1; b.w = C(0x3dcccccd); b.h = C(0x3dcccccd); b.setColor(0xffff34); }
    const l = this.light = new Light(3);
    l.setDirection(0, 0, 1); l.setAmbient(1, 1, 1, 1); l.setDiffuse(1, 1, 1, 1); l.setEnable(1);
    this.eye = [0, 0, C(0xc1f00000)]; this.at = [0, 0, 3]; this.up = [0, 1, 0];
    const cam = this.cam = new Camera();
    cam.set(this.eye, this.at, this.up);
    const s = this.scene;
    this.f20 = s.addLight(l);
    this.f1c = s.addObject(o);
    this.f24 = s.addCamera(cam); s.cam = this.f24;
    // the 0x18 fog block: +0x4 density and +0x15 range fog are never written (heap;
    // HYPOTHESIS: zero)
    s.fog = new Fog(3, 0, 0, 0, 35, 1, 0);
    this.f28 = 0; this.f2c = 50; this.f30 = 0;
    this.buildTable();
    const ib = this.mesh.lockIB();                                       // memset(ib, 0, 0x2ba4)
    for (let i = 0; i < 6 * this.mesh.ntri; i++) ib.setUint8(i, 0);   // 0x2ba4
    this.mesh.unlockIB();
    this.mesh.lockVB(); this.mesh.unlockVB();
    this.f38 = C(0x40c90fdb); this.f3c = C(0x3d00adfd);
    this.fa0 = new Float32Array(200);                                    // +0xa0
    const big = this.big = new BillboardList(app, 200);                  // +0xa8
    big.tex = app.textures.get(0xc); big.f04 = 1;
    const L = this.L;
    for (let i = 0; i < 200; i++) {
      const fi = i;                                                      // fild: exact
      const sp = fp(fi * K.c390);
      const p = this.path(sp);
      p[0] = fp(fp(L.cos(fp(fi * K.c38c)) * K.c2b0) + p[0]);
      p[1] = fp(fp(L.sin(fp(fi * K.c388)) * K.c338) + p[1]);
      p[2] = fp(fp(L.cos(fp(fi * K.c384)) * K.c230) + p[2]);
      this.fa0[i] = sp;
      const b = big.items[i];
      b.visible = 1; b.h = 1; b.pos = p; b.w = 1; b.setColor(0x444444);
    }
    s.addBillboards(big);
    s.addBillboards(bb);
  }
  // 0x404878(s): the path, radius -30: (cos s, sin 2s, sin s)
  path(s) {
    const L = this.L;
    const x = fp(L.cos(s) * K.c380);
    const y = fp(L.sin(fp(s + s)) * K.c380);
    const z = fp(L.sin(s) * K.c380);
    return [x, y, z];
  }
  // 0x4050ca: the 200 rings into the table (+0xa4), a billboard on every vertex, and the
  // full 49-row IB (which init then zeroes).
  buildTable() {
    const L = this.L, mesh = this.mesh, T = this.table, dots = this.dots.items, P = this.ringN, DD = this.app.detail;
    mesh.positions();
    mesh.lockVB();
    let k = 0;                                                           // [ebp-0x8]
    this.f4c = [0, 1, 0];
    for (let i = 0; i < 200; i++) {
      const si = fmulD(fmulD(i, K.d3b8), K.d3b0);                        // [ebp-0x14]
      this.f88 = this.path(si);
      const i1 = i + 1;
      this.f94 = this.path(fmulD(fmulD(i1, K.d3b8), K.d3b0));
      this.f40 = sub3(this.f94, this.f88); normalize(this.f40, L);       // 0x40e927, 0x40e804
      this.f4c = cross3(this.f4c, this.f40); normalize(this.f4c, L);     // 0x40e95c
      this.f4c = cross3(this.f40, this.f4c); normalize(this.f4c, L);
      this.f58 = cross3(this.f4c, this.f40);
      const t2 = fmulD(fmulD(fp(i * K.c1c8), K.d3b8), K.d3b0);           // [ebp-0x2c]
      const tv = fp(si * K.c3a8);                                         // [ebp-0x18]
      for (let jj = 0; jj < P; jj++) {
        const j = jj / DD;                                               // D > 1: the remaster's, between the intro's
        const a = fmulD(fmulD(j, K.d3b8), K.d3a0);                       // [ebp-0x1c] (x st(1) = the double 1/19)
        const c = L.cos(fmulD(fmulD(j, K.d398), K.d3a0));
        const R = fp(fp(fp(L.cos(si) * K.c1d0) + fp(c * K.c2b0)) + K.c1c8);   // [ebp-0x24]
        const ang = fp(a + t2);
        const cA = L.cos(ang), sA = L.sin(ang);
        const A = scale3(this.f4c, sA), B = scale3(this.f58, cA);       // 0x40e85c
        const D = [fp(B[0] + A[0]), fp(B[1] + A[1]), fp(B[2] + A[2])];  // [ebp-0x38]
        const V = add3(this.f88, scale3(D, R));                          // 0x40e88f
        const off = 32 * k;
        T.setFloat32(off, V[0], true); T.setFloat32(off + 4, V[1], true); T.setFloat32(off + 8, V[2], true);
        T.setFloat32(off + 0x18, fp(a * K.c394), true);
        T.setFloat32(off + 0x1c, tv, true);
        const n = neg3(D);                                               // 0x40e8c4
        T.setFloat32(off + 0xc, n[0], true); T.setFloat32(off + 0x10, n[1], true); T.setFloat32(off + 0x14, n[2], true);
        if (jj % DD === 0) dots[20 * i + j].pos = V;                     // a dot on each of the intro's vertices
        k++;
      }
    }
    mesh.unlockVB();
    const ib = mesh.lockIB();
    let t = 0;
    const put = (A, B, Cc) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, Cc, true); t++; };
    for (let i = 0; i < 49; i++) {
      const r0 = P * i, r1 = P * i + P;
      for (let j = 0; j < P - 1; j++) { put(j + r1 + 1, j + r0 + 1, j + r0); put(j + r1 + 1, j + r0, j + r1); }
    }
    mesh.unlockIB();
  }
  // 0x404f41: table ring +0x2c into VB row +0x28; IB row +0x30 joins row +0x28 to the one
  // before it (49 for row 0); the cursors run mod 49, 200, 50.
  advance() {
    const mesh = this.mesh, P = this.ringN, RB = 32 * P;                 // a ring's bytes, 0x280
    const vb = mesh.lockVB();
    new Uint8Array(vb.buffer, vb.byteOffset + this.f28 * RB, RB)
      .set(new Uint8Array(this.table.buffer, this.f2c * RB, RB));        // memcpy 0x280
    mesh.unlockVB();
    const ib = mesh.lockIB();
    const base = this.f30 * 12 * (P - 1);                                // 0xe4
    let prev = (this.f28 - 1) << 16 >> 16;                               // 16-bit dec
    if (prev < 0) prev = 0x31;
    const p20 = P * prev, c20 = (this.f28 * P) & 0xffff;
    let n = 0;
    const put = (A, B, Cc) => { const o = base + 6 * n; ib.setUint16(o, A & 0xffff, true); ib.setUint16(o + 2, B & 0xffff, true); ib.setUint16(o + 4, Cc & 0xffff, true); n++; };
    for (let j = 0; j < P - 1; j++) { put(j + c20 + 1, j + p20 + 1, j + p20); put(j + c20 + 1, j + p20, c20 + j); }
    mesh.unlockIB();
    this.f30 = (this.f30 + 1) % 49;
    this.f2c = (this.f2c + 1) % 200;
    this.f28 = (this.f28 + 1) % 50;
  }
  // 0x40504a(t): eye on the path at t, looking at the path at t + 0.1
  camera(t) {
    const e = this.path(t);
    const a = this.path(fp(t + K.c1cc));
    this.at = a; this.eye = e;
    const cam = this.scene.cameras[this.scene.cam];
    cam.setEye(this.eye);
    cam.setAt(this.at);
  }
  trigger() {}                                          // 0x405047: nothing
  render(t) {                                           // 0x4048d1
    t = fp(t + K.c1e0);
    this.camera(t);
    const o = this.scene.objects[this.f1c];
    o.setRotation(0, 0, 0); o.setPosition(0, 0, 1); o.prim = 1;
    this.scene.render(this.L);
    let d = fp(t - this.f34);
    if (!(d > this.f3c)) return;                        // test ah,0x41; jne: d <= +0x3c or unordered
    while (d > this.f3c) { this.advance(); d = fp(d - this.f3c); }
    this.f34 = t;
    if (d > K.c1e4) this.f34 = fp(t - d);
  }
}
