// toroid — vtable 0x412370: init 0x403f79, render 0x404227, trigger 0x403998; deform
// 0x4039eb, index buffer 0x403c45, light 0x403d03, materials 0x403df6; constructor
// 0x407521 (the +0x160 identity). A 20x15 superellipsoid ring (each coordinate a signed
// power of the table's cos/sin, the exponents breathing with |sin t|) drawn as fifteen
// sphere-mapped copies tumbling on a line, or (after trigger 2) five scaled copies; and
// four two-billboard lists (textures 13..16) that slide in from the left and fade.
// Every float op below is the intro's, in its order, each rounded to single (the main
// thread's x87 runs at the 24-bit control word).
import { Mesh, SceneObject, Light, Camera, BillboardList, identity, fmulD, faddD, tableTrig } from '../engine.js';
const fp = Math.fround;
const C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
// The float constants, by address (read from the unpacked intro at VA - 0x400000).
const K = {
  c338: C(0x3fb33333), c300: C(0x3f4ccccd), c1d0: C(0x3e4ccccd), c190: C(0x3e99999a),
  c1a0: 0.5, c230: 1.5, c1dc: 1000, c33c: -0.5, c1b8: C(0x3f333333), c340: C(0x3d5a740e),
  c224: 10, c2b0: C(0x3fa66666), c344: 12, c1c8: 3, c1d4: C(0x3ecccccd), c36c: 50,
  c368: C(0x3eaa7efa), c364: C(0x3ebd70a4), twoPi: C(0x40c90fdb), c1e0: 2, c25c: 0.25,
  c220: C(0xbdcccccd), c244: 8, c170: 6, c360: -3, c17c: 5, c1d8: 255, c1f0: 4,
  c20c: C(0x3d8f5c29), c1cc: C(0x3dcccccd), c350: C(0x3fb9999a), c234: C(0x3fd9999a),
  c34c: C(0x3fcccccd), c18c: C(0x3f19999a), c348: C(0x3fb4f4ab), c178: C(0x3f99999a),
  // doubles (fmul/fadd qword): 0x412228 3.0, 0x412310 0.10000000149011612 (a float's
  // value stored as a double), 0x412358 0.6
  d228: 3, d310: C(0x3dcccccd), d358: 0.6,
};

export class Toroid {
  constructor(app) {
    this.app = app; this.r = app.r; this.L = app.L;
    this.m160 = identity(new Float32Array(16));         // 0x407521 -> 0x40b1d7: +0x160 identity
  }
  // Billboard colours, the light and the materials' power carry from frame to frame
  // (render rewrites them only on some branches), so every rendered frame is state.
  get stateful() { return true; }
  init() {                                              // 0x403f79
    const app = this.app;
    this.f1a0 = 1; this.f15c = 0;
    // +0xdc[j] and +0xec[j]: the billboards' start times, j * 1.3 + 12
    this.fdc = []; this.fec = [];
    for (let j = 0; j < 4; j++) { const v = fp(fp(j * K.c2b0) + K.c344); this.fdc[j] = v; this.fec[j] = v; }
    const D = app.detail, N = this.N = 20 * D, M = this.M = 15 * D;   // 20 rings of 15; more in the remaster
    this.mesh = new Mesh(app.dev, N * M, 2 * N * M, 2, 0x112);  // 0x12c, 0x258; shader 3
    if (D > 1) this.mesh.coarse = Int32Array.from({ length: 300 }, (_, i) => Math.floor(i / 15) * D * M + (i % 15) * D);
    this.objs = [];                                     // +0x80, twenty
    for (let k = 0; k < 20; k++) {
      const o = new SceneObject(this.mesh);
      o.prim = 1; o.alpha = 1; o.setBlend(2, 2); o.specular = 0; o.texgen[0] = 1; o.zwrite = 0;
      this.objs.push(o);
    }
    this.cam = new Camera();                            // +0x18
    this.materials();
    this.indices();
    this.makeLight();
    this.f100 = 0; this.f102 = 0; this.f101 = 0;
    this.fd0 = 0; this.fd8 = 0; this.ffc = 0;           // HYPOTHESIS: zero (heap; written only by trigger)
    const s = this.scene;
    this.objIndex = this.objs.map((o) => s.addObject(o));      // +0x108
    this.f158 = s.addLight(this.light);
    this.f104 = s.addCamera(this.cam); s.cam = this.f104;
    // +0x4c: four lists of two; +0x5c: their eight billboards, list by list
    this.lists = []; this.bbs = [];
    for (let li = 0; li < 4; li++) {
      const list = new BillboardList(app, 2);            // 0x40e0b7(2)
      this.lists.push(list);
      list.tex = app.textures.get(li + 0xd);
      for (let k = 0; k < 2; k++) {
        const b = list.items[k];
        b.visible = 0; b.setColor(0);
        b.pos = [0, 0, 0];
        b.h = K.c1b8; b.w = K.c1b8;
        if ((k & 1) === 0) { b.uv[4] = 0; b.uv[5] = K.c1a0; b.uv[6] = 1; b.uv[7] = K.c1a0; }
        else { b.uv[0] = 0; b.uv[1] = K.c1a0; b.uv[2] = 1; b.uv[3] = K.c1a0; }
        b.setColor(0xffffff);
        this.bbs.push(b);
      }
      s.addBillboards(list);
    }
  }
  // 0x403df6: objects 0..14 fade their ambient (0.5 - k * 0.0533) and diffuse; 15..19 plain.
  // All texture 0, colorop 4, alphaop 1, power 10; object 0's diffuse then reset to 1.
  materials() {
    const app = this.app;
    let f = 0;
    for (let k = 0; k < 15; k++) {
      const m = this.objs[k].material, a = fp(K.c1a0 - f);
      m.setAmbient(a, K.c1a0, K.c1a0, K.c1a0);
      m.setSpecular(1, 1, 1, 1);
      m.setDiffuse(a, a, a, a);
      m.setPower(K.c224);
      m.addTexture(app, 0, 4, 1);
      f = fp(f + K.c340);
    }
    this.objs[0].material.setDiffuse(1, 1, 1, 1);
    for (let k = 15; k < 20; k++) {
      const m = this.objs[k].material;
      m.setAmbient(K.c1a0, K.c1a0, K.c1a0, K.c1a0);
      m.setSpecular(1, 1, 1, 1);
      m.setPower(K.c224);
      m.addTexture(app, 0, 4, 1);
    }
  }
  // 0x403c45: 20 rings of 15, each ring closed and the last ring joined to the first.
  indices() {
    const ib = this.mesh.lockIB();
    let t = 0;
    const N = this.N, M = this.M;
    for (let i = 0; i < N; i++) {
      const base = M * i, next = (M * (i + 1)) % (N * M);
      for (let j = 0; j < M; j++) {
        const n = (j + 1) % M, o = 6 * t;
        ib.setUint16(o, n + next, true); ib.setUint16(o + 2, j + base, true); ib.setUint16(o + 4, j + next, true);
        ib.setUint16(o + 6, n + base, true); ib.setUint16(o + 8, j + base, true); ib.setUint16(o + 10, n + next, true);
        t += 2;
      }
    }
    this.mesh.unlockIB();
  }
  // 0x403d03: a directional light (type 3) at +0x14
  makeLight() {
    const l = this.light = new Light(3);
    l.setAttenuation(1, 0);
    l.setRange(K.c1dc);
    l.setDirection(K.c33c, K.c1d0, 1);
    l.setDiffuse(K.c1b8, K.c1b8, K.c1b8, K.c1b8);
    l.setAmbient(K.c190, K.c190, K.c190, K.c190);
    l.setSpecular(1, 1, 1, 1);
    l.setEnable(1);
  }
  // 0x403998: p 0 -> off (+0x1a0 = 0); p 1 -> +0xd8 = t, +0x102 = 1 (the light flash);
  // every p -> +0x100 = 1, +0xd0 = t; p 2 -> +0xfc = t, on, +0x15c = 1 (the five-copy mode)
  trigger(p, t) {
    t = fp(t);
    if (p === 0) this.f1a0 = 0;
    if (p === 1) { this.fd8 = t; this.f102 = 1; }
    this.f100 = 1; this.fd0 = t;
    if (p === 2) { this.ffc = t; this.f1a0 = 1; this.f15c = 1; }
  }
  // fabs then pow, times the sign by fimul (+-1): the product is rounded to single there.
  // HYPOTHESIS: MSVCRT pow at the 24-bit control word is the correctly rounded float of
  // Math.pow (the CRT model of NOTES "libm"; pow has no LIBM line on the oracle yet).
  spow(x, e) {
    const s = x < 0 ? -1 : 1;                           // fcom 0; jp: NaN takes +1
    return fp(this.L.pow(x < 0 ? -x : x, e) * s);
  }
  // 0x4039eb: the 300 positions from the cos/sin tables, then smooth normals
  deform(t) {
    const L = this.L, app = this.app, P = this.mesh.positions();
    const D = app.detail, N = this.N, M = this.M;
    // D > 1 (the remaster): tableTrig between the intro's floored entries (u / 20, v / 15)
    const qi = (i) => Math.trunc((i * 0x400) / 20), q4 = (i) => qi(i) << 2, ri = (j) => Math.trunc((j * 0x400) / 15);
    const A = faddD(fmulD(Math.abs(L.sin(fp(t * K.c338))), K.d228), K.d310);   // [ebp-0x10]
    const B = faddD(fmulD(Math.abs(L.sin(fp(t * K.c300))), K.d228), K.d310);   // [ebp-0x1c]
    let n = 0;
    for (let i = 0; i < N; i++) {                         // u = i * 0x400
      const R = fp(fp(tableTrig(app, q4, i, D)[0] * K.c1d0) + K.c190);
      const [cq, sq] = tableTrig(app, qi, i, D);
      for (let j = 0; j < M; j++, n++) {                    // v = j * 0x400
        const [cr, sr] = tableTrig(app, ri, j, D);
        const S = fp(fp(this.spow(cr, B) * K.c1a0) + K.c230);
        P[3 * n] = fp(this.spow(cq, A) * S);
        P[3 * n + 1] = fp(this.spow(sq, A) * S);
        P[3 * n + 2] = fp(this.spow(sr, B) * R);
      }
    }
    this.mesh.computeNormals(L);
  }
  render(t) {                                           // 0x404227
    const L = this.L, objs = this.objs;
    if (!this.f1a0) return;
    if (this.f102) {
      const d = fp(t - this.fd8), e = fp(d * K.c1c8);
      this.light.setDiffuse(e, e, fp(K.c1d4 + e), 0);
      this.light.setAmbient(1, 0, 0, 0);
      const pw = fp(K.c36c - e);
      for (let k = 0; k < 15; k++) objs[k].material.setPower(pw);
      if (d > K.c368) {
        this.light.setDiffuse(1, 1, 1, 1);
        this.f102 = 0;
        for (let k = 0; k < 15; k++) objs[k].material.setPower(K.c36c);
      }
    }
    // +0x1c eye, +0x34 target, +0x28 up
    this.eye = [0, 0, -8]; this.at = [0, 0, 3]; this.up = [0, 1, 0];
    this.cam.set(this.eye, this.at, this.up);
    this.deform(t);
    const a24 = fp(fp(L.cos(fp(L.sin(fp(t * K.c364)) * K.twoPi)) * K.c1d0) + K.c1e0);
    const a20 = fp(L.sin(fp(L.cos(fp(t * K.c25c)) * K.twoPi)) * K.c220);
    const a1c = fp(fp(L.sin(fp(t * K.c1b8)) * K.c1a0) - K.c1e0);
    // the billboards: i 0 -> times +0xdc, billboards +0x5c[0..3]; i 1 -> +0xec, +0x5c[4..7]
    for (let i = 0; i < 2; i++) {
      const T = i === 0 ? this.fdc : this.fec;
      const f10 = fp(i * K.c224);
      for (let j = 0; j < 4; j++) {
        const b = this.bbs[4 * i + j];
        const x = fp(fp(t - T[j]) - f10);
        if (!(x > 0)) { b.visible = 0; continue; }
        b.visible = 1;
        let px = fp(fp(K.c244 * x) - K.c170);
        if (px > K.c360) px = K.c360;
        b.pos = [px, fp(fp(j * K.c2b0) - K.c1e0), 0];
        const y = fp(x - K.c17c);
        if (y > 0) {
          let c = 0xff - Math.trunc(fp(y * K.c1d8));       // _ftol
          if (c < 0) c = 0;
          b.setColor(((c << 8 | c) << 8 | c) >>> 0);
        }
      }
    }
    objs[0].alpha = 0; objs[0].zwrite = 1;
    if (this.f15c === 0) {
      let w = fp(t - K.c1f0);
      if (w > 0) w = 0;
      if (t > K.c224) { const a = fp(t - K.c224); w = fp(fp(a + a) + w); }
      for (let k = 0; k < 15; k++) {
        const o = objs[k], fk = k;
        const a = fp(t - fp(fk * K.c20c));
        const c14 = fp(L.cos(fp(a * K.c1cc)) * K.twoPi);
        const c18 = L.cos(fmulD(a, K.d358));
        const cc14 = L.cos(c14);
        o.setRotation(fp(c18 * K.c350), fp(cc14 + cc14), a);
        const s18 = L.sin(fp(a * K.c234));
        const c14b = L.cos(fp(a * K.c34c));
        const z = fp(L.cos(fp(a * K.c338)) - fp(fk * K.c1d4));
        o.setPosition(fp(fp(c14b * K.c1c8) + w), fp(s18 * K.c1c8), z);
        o.setScale(K.c1e0, K.c1e0, K.c1e0);
      }
      for (let k = 15; k < 20; k++) objs[k].visible = 0;
    } else {
      for (let k = 0; k < 15; k++) objs[k].visible = 0;
      let v = fp(K.c17c - fp(fp(t - this.ffc) * K.c1c8));
      if (v < 0) v = 0;
      const g18 = fp(t * K.c1cc), g28 = fp(t * K.c18c);
      for (let k = 0; k < 5; k++) {
        const o = objs[15 + k], fk = k;
        o.visible = 1;
        const ry = fp(L.cos(fp(fp(L.cos(g18) * K.twoPi) + fk)) * K.twoPi);
        o.setRotation(K.c348, ry, 0);
        const h = fp(fk + t);
        const s14 = L.sin(h);
        const pz = fp(fp(L.cos(h) * K.c190) + a1c);
        const py = fp(fp(fp(fk * K.c178) + a20) - K.c1e0);
        o.setPosition(fp(fp(fp(s14 * K.c364) + v) + a24), py, pz);
        const h2 = fp(g28 + fk);
        const c2 = L.cos(h2);
        o.setScale(fp(fp(c2 * K.c190) + 1), fp(fp(L.cos(h2) * K.c190) + 1), 1);
      }
    }
    // the scene's parts, without its fog (0x40d7c5 is not called)
    const s = this.scene, r = this.r;
    const c = s.cameras[0];                             // 0x40d82f
    if (c.viewDirty) c.buildView(L);
    if (c.projDirty) c.buildProj(L);
    r.setView(c.view); r.setProj(c.proj);
    s.lights.forEach((l, i) => r.setLight(i, l));       // 0x40d877
    s.renderObjects(L);                                 // 0x40d8aa
    r.setWorld(this.m160);                              // 0x40cac9(+0x160)
    r.setZEnable(0);                                    // 0x40d4f8(0)
    s.renderBillboards();                               // 0x40d8e0
  }
}
