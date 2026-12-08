// twister — vtable 0x4124a4: init 0x4057a5, grid 0x405604, animate 0x405439, render
// 0x405a86, trigger 0x40780e. Two 30x30 tubes (+0x54 inner, +0x4c outer at 1.5x the
// cross-section) laid along x from -12.5 in steps of 5/6; each ring's centre sways in y/z
// and its radius breathes. On a trigger the light flashes: (1 - (t - start) / 2) for the
// diffuse, specular and ambient, set after the frame's draw.
import { Mesh, SceneObject, Light, Camera, denseN, denseSum, tableTrig } from '../engine.js';
const fp = Math.fround;
const C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
const K = {
  c10: C(0x41200000), c06: C(0x3f19999a), c01: C(0x3dcccccd), c05: C(0x3f000000),
  c15: C(0x3fc00000), c025: C(0x3e800000), c035: C(0x3eb33333), c23: C(0x40133333),
  c11: C(0x3f8ccccd), c003: C(0x3cf5c28f), c12: C(0x3f99999a), c03: C(0x3e99999a),
  c32: C(0x404ccccd), c02: C(0x3e4ccccd), c31: C(0x40466666), dz: C(0x3f555555),
  du: C(0x3e567750), z0: C(0xc1480000), start: C(0x4cbebc20),
};

export class Twister {
  constructor(app) { this.app = app; this.L = app.L; }
  // The light's colours are set after the scene's draw, so a frame shows the light the
  // previous frame's time left.
  get stateful() { return true; }
  init() {                                              // 0x4057a5
    const app = this.app;
    const n = this.n = denseN(30, app.detail);                    // 30 rings of 30; more in the remaster
    this.inner = new Mesh(app.dev, n * n, 2 * (n - 1) * (n - 1), 2, 0x112);   // +0x54 (shader 3)
    const a = this.objA = new SceneObject(this.inner);            // +0x58
    a.texgen[1] = 1; a.prim = 1; a.alpha = 0; a.setBlend(2, 2);
    a.visible = 1; a.specular = 1; a.setPosition(0, 0, K.c10);
    a.material.addTexture(app, 4, 4, 1); a.material.addTexture(app, 2, 4, 1); a.material.setPower(K.c10);
    this.outer = new Mesh(app.dev, n * n, 2 * (n - 1) * (n - 1), 2, 0x112);   // +0x4c
    const b = this.objB = new SceneObject(this.outer);            // +0x50
    b.alpha = 1; b.setBlend(2, 2); b.setPosition(0, 0, K.c10);
    b.material.setDiffuse(K.c06, K.c06, K.c06, K.c06); b.material.setAmbient(K.c01, K.c01, K.c01, K.c01);
    b.material.addTexture(app, 4, 4, 1);
    const l = this.light = new Light(3);                          // +0x5c
    l.setDirection(K.c01, K.c01, 1); l.setEnable(1);
    const cam = new Camera();
    this.eye = [0, 0, 0]; this.at = [0, 0, 1]; this.up = [0, 1, 0];   // +0x2c, +0x20, +0x14
    cam.set(this.eye, this.at, this.up);
    const s = this.scene;
    this.camIndex = s.addCamera(cam);                             // +0x44
    this.idxA = s.addObject(a);                                   // +0x3c
    this.idxB = s.addObject(b);                                   // +0x40
    this.lightIndex = s.addLight(l);                              // +0x38
    s.cam = this.camIndex;
    this.start = K.start;                                         // +0x48 = 1e8
    this.grid();
  }
  // 0x405604: indices for 29x29 quads into the inner mesh, copied (memcpy 0x276c bytes)
  // into the outer's; u = column * 0.2094, v = row * 0.1 into both VBs; then animate(0).
  grid() {
    const ib = this.inner.lockIB(), n = this.n, D = this.app.detail;
    let t = 0;
    const put = (A, B, Cc) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, Cc, true); t++; };
    for (let cur = 0; cur < (n - 1) * n; cur += n) {
      const nxt = cur + n;
      for (let j = 0; j < n - 1; j++) { put(cur + j, cur + j + 1, nxt + j + 1); put(nxt + j + 1, nxt + j, cur + j); }
    }
    const ib2 = this.outer.lockIB();
    for (let i = 0; i < 6 * this.inner.ntri; i++) ib2.setUint8(i, ib.getUint8(i));   // 0x276c
    this.inner.unlockIB();
    this.outer.unlockIB();
    for (const mesh of [this.inner, this.outer]) {
      const v = mesh.lockVB();
      for (let r = 0, k = 0; r < n; r++) {
        const tv = fp((r / D) * K.c01);
        for (let c = 0; c < n; c++, k++) { v.setFloat32(32 * k + 0x18, fp((c / D) * K.du), true); v.setFloat32(32 * k + 0x1c, tv, true); }
      }
      mesh.unlockVB();
      if (D > 1) mesh.coarse = Int32Array.from({ length: 900 }, (_, i) => Math.floor(i / 30) * D * n + (i % 30) * D);
    }
    this.animate(0);
  }
  // 0x405439
  animate(t) {
    const L = this.L, app = this.app;
    const P1 = this.inner.positions(), P2 = this.outer.positions();
    const A = fp(fp(L.sin(fp(t * K.c15)) * K.c025) + K.c035);    // [ebp-0x28]
    const c30 = fp(L.cos(fp(t * K.c23)) * K.c11);                 // [ebp-0x30]
    const t2c = fp(t * K.c003);                                   // [ebp-0x2c]
    const t20 = fp(t * K.c11);                                    // [ebp-0x20]
    const t24 = fp(t * K.c12);                                    // [ebp-0x24]
    // D > 1 (the remaster): rings at i / D; z is the intro's running sum plus the step's
    // fraction; around the ring, tableTrig between the intro's floored table entries
    const n = this.n, D = this.app.detail, Z = [];
    for (let i = 0, z = K.z0; i < 30; i++) { Z.push(z); z = fp(z + K.dz); }
    const idx = (j) => Math.floor((j * 0x400) / 29);
    let v = 0;
    for (let ii = 0; ii < n; ii++) {
      const fi = ii / D, z = denseSum(Z, K.dz, ii, D);           // [ebp-0x4] from -12.5
      const cx = fp(L.cos(fp(fp(fi * K.c03) + t20)) * K.c32);     // [ebp-0x1c]
      const sy = fp(L.sin(fp(fp(fi * K.c02) + t24)) * K.c31);     // [ebp-0x18]
      const s = L.sin(fp(fp(fi * A) + t2c));
      const R = fp(fp(s * c30) + K.c15);
      for (let j = 0; j < n; j++, v++) {                         // k = j * 0x400; table index (k / 29) & 0x3ff
        const [ct, st] = tableTrig(app, idx, j, D);
        const X = -fp(R * ct), Y = -fp(R * st);
        P1[3 * v] = z; P1[3 * v + 1] = fp(X + sy); P1[3 * v + 2] = fp(cx + Y);
        P2[3 * v] = z; P2[3 * v + 1] = fp(fp(X * K.c15) + sy); P2[3 * v + 2] = fp(fp(Y * K.c15) + cx);
      }
    }
    this.inner.computeNormals(L);
    this.outer.computeNormals(L);
  }
  trigger(p, t) { this.start = fp(t); }                 // 0x40780e: +0x48 = the second argument
  render(t) {                                           // 0x405a86
    const L = this.L, s = this.scene;
    s.cameras[s.cam].setRoll(t, L);
    this.animate(t);
    s.render(L);
    const d = fp(fp(t - this.start) * K.c05);
    if (d > 0) {                                        // test ah,0x41; jne: skip when d <= 0 or unordered
      const v = fp(1 - d), l = this.light;
      l.setDiffuse(v, v, v, v); l.setSpecular(v, v, v, v); l.setAmbient(v, v, v, v);
    }
  }
}
