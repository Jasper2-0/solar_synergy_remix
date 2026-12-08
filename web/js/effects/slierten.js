// slierten ("strands") — vtable 0x412474: init 0x402b2e, uv/ib 0x402cf8, render 0x402619,
// strands 0x40273c, trigger 0x4076eb. Eighty triangular tubes, ten rings each, every ring
// a frame turned by three time-varying rotations and stepped along its own axis; the tube
// tapers (0.06 - 0.006 per ring). On a trigger it is pushed out along x and springs back.
import { Mesh, SceneObject, Light, Camera, identity, matMulInPlace, rotX, rotY, rotZ, rowsTimes, cross3, scale3, add3, fmulD, denseN } from '../engine.js';
const fp = Math.fround;
const C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
const K = {
  third: C(0x3eaaaaab), c248: C(0x3e9eb852), c240: C(0x3f666666), c29c: 2.5, c298: C(0x40133333),
  c28c: C(0x41524c5e), c288: C(0x3fabb0d9), c284: C(0x3f7b396d), c280: C(0x43de2c29), c27c: C(0x440594ac),
  c278: C(0x442b5b02), c274: C(0x3e051eb8), c270: C(0x3df5c28f), c26c: C(0x3de147ae), c268: C(0x3e3851ec),
  c264: C(0x3e75c28f), c260: C(0x3bc49ba6), c2a0: C(0x3ee38e39), twoPi: C(0x40c90fdb), k0: C(0x3d75c28f),
};

export class Slierten {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {
    const app = this.app;
    // 80 strands of 10 rings of 4 (3200, 4320); the remaster's (app.detail D > 1) has D - 1
    // rings between each two along the strand. The cross-section stays the intro's triangle.
    const R = this.rings = denseN(10, app.detail);
    this.mesh = new Mesh(app.dev, 80 * R * 4, 80 * (R - 1) * 6, 2, 0x112);
    if (app.detail > 1) this.mesh.coarse = Int32Array.from({ length: 3200 }, (_, i) => Math.floor(i / 40) * R * 4 + Math.floor((i % 40) / 4) * app.detail * 4 + (i % 4));
    const o = this.obj = new SceneObject(this.mesh);
    o.cull = 3; o.alpha = 1; o.specular = 1; o.texgen[1] = 1; o.visible = 1;
    o.material.addTexture(app, 0, 4, 1); o.material.addTexture(app, 2, 6, 5); o.material.setPower(3);
    const l = new Light(3);
    l.setDirection(fp(0.1), fp(0.2), 1); l.setEnable(1);
    const cam = new Camera();
    cam.set([0, 0, 0], [0, 0, 3], [0, 1, 0]);
    const s = this.scene;
    s.cam = s.addCamera(cam); s.addLight(l); s.addObject(o);
    this.start = 0;                                     // +0x294 (heap; HYPOTHESIS: zero)
    this.buildIndices();
  }
  buildIndices() {                                      // 0x402cf8
    const v = this.mesh.lockVB(), R = this.rings, D = this.app.detail;
    let k = 0;
    for (let s = 0; s < 80; s++) for (let r = 0; r < R; r++) {
      const tv = fp((r / D) * K.c2a0);
      for (let i = 0; i < 4; i++, k++) { v.setFloat32(32 * k + 0x18, fp(i * K.third), true); v.setFloat32(32 * k + 0x1c, tv, true); }
    }
    this.mesh.unlockVB();
    const ib = this.mesh.lockIB();
    let t = 0;
    const put = (A, B, Cc) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, Cc, true); t++; };
    for (let s = 0, base = 0; s < 80; s++, base += 4 * R) for (let r = 0; r < R - 1; r++) {
      const a = base + 4 * r, b = base + 4 * r + 4;
      for (let e = 0; e < 3; e++) { put(b + e, a + e, a + e + 1); put(b + e + 1, b + e, a + e + 1); }
    }
    this.mesh.unlockIB();
  }
  trigger(p, t) { this.start = fp(t); }                 // 0x4076eb
  strands(t) {                                          // 0x40273c
    const L = this.L, app = this.app, P = this.mesh.positions(), D = app.detail, R = this.rings;
    const t34 = fp(t * K.c29c), t20 = fp(t * K.c298), t28 = fmulD(t, 1.9123);
    let vi = 0;
    for (let s = 0; s < 80; s++) {
      const M = identity(new Float32Array(16));
      const fs = fp(s);
      matMulInPlace(M, rotX(new Float32Array(16), fp(fs * K.c28c), L));
      matMulInPlace(M, rotY(new Float32Array(16), fp(fs * K.c288), L));
      matMulInPlace(M, rotZ(new Float32Array(16), fp(fs * K.c284), L));
      let k = K.k0;
      let up = [0, 1, 0], side = [1, 0, 0];
      const up0 = rowsTimes(M, up), side0 = rowsTimes(M, side);
      let pos = [0, 0, 0];
      const a38 = fp(fs * K.c280), a30 = fp(fs * K.c27c), a18 = fp(fs * K.c278);
      const centres = [], radii = [];                   // the remaster's: ring j's centre and k
      for (let j = 0; j < 10; j = fp(j + 1)) {
        if (D > 1) { centres.push(pos); radii.push(k); vi = 4 * (s * R + j * D); }
        const M2 = identity(new Float32Array(16));
        const ax = fp(fp(L.cos(fp(fp(j * K.c274) + t34)) * fp(j * K.c270)) + a38);
        const j26c = fp(j * K.c26c);
        const ay = fp(fp(L.sin(fp(j26c + t20)) * fp(j * K.c268)) + a30);
        const az = fp(a18 - fp(L.cos(fp(fp(j * K.c264) + t28)) * j26c));
        matMulInPlace(M2, rotX(new Float32Array(16), ax, L));
        matMulInPlace(M2, rotY(new Float32Array(16), ay, L));
        matMulInPlace(M2, rotZ(new Float32Array(16), az, L));
        up = rowsTimes(M2, up0); side = rowsTimes(M2, side0);
        let n = cross3(up, side); n = [-n[0], -n[1], -n[2]];            // 0x40e95c, 0x40e8c4
        for (let ii = 0; ii < 0x1000; ii += 0x400) {
          const idx = ((ii / 3) | 0) & 0x3ff;
          const a = fp(k * app.sinT[idx]);
          const v1 = scale3(side, -fp(k * app.cosT[idx]));
          const v2 = scale3(n, a);
          const v3 = add3(pos, v1);
          P.set([fp(v2[0] + v3[0]), fp(v3[1] + v2[1]), fp(v3[2] + v2[2])], 3 * vi++);
        }
        k = fp(k - K.c260);
        const step = scale3(up, 0.25);
        pos = [fp(step[0] + pos[0]), fp(step[1] + pos[1]), fp(step[2] + pos[2])];   // 0x40e908
      }
      if (D > 1) { centres.push(pos); this.between(s, M, centres, radii, up0, side0, a38, a30, a18, t34, t20, t28, P); vi = 4 * R * (s + 1); }
    }
    this.mesh.computeNormals(L);
  }
  // The remaster's rings between the intro's (D > 1): ring j + f's frame from the same three
  // rotations at the fractional j, its radius the intro's k less f steps, its centre on the
  // Catmull-Rom curve through the intro's ring centres (which it passes through exactly). The
  // intro's own rings are written by strands() above, untouched.
  between(s, M, C, Kr, up0, side0, a38, a30, a18, t34, t20, t28, P) {
    const L = this.L, app = this.app, D = app.detail, R = this.rings;
    const cr = (p0, p1, p2, p3, f) => {
      const f2 = f * f, f3 = f2 * f;
      return [0, 1, 2].map((e) => fp(0.5 * (2 * p1[e] + (p2[e] - p0[e]) * f + (2 * p0[e] - 5 * p1[e] + 4 * p2[e] - p3[e]) * f2 + (3 * p1[e] - p0[e] - 3 * p2[e] + p3[e]) * f3)));
    };
    const at = (j) => (j < 0 ? [2 * C[0][0] - C[1][0], 2 * C[0][1] - C[1][1], 2 * C[0][2] - C[1][2]] : C[j]);
    for (let r = 0; r < R; r++) {
      if (r % D === 0) continue;
      const j0 = Math.floor(r / D), f = (r - j0 * D) / D, j = r / D;
      const M2 = identity(new Float32Array(16));
      const ax = fp(fp(L.cos(fp(fp(j * K.c274) + t34)) * fp(j * K.c270)) + a38);
      const j26c = fp(j * K.c26c);
      const ay = fp(fp(L.sin(fp(j26c + t20)) * fp(j * K.c268)) + a30);
      const az = fp(a18 - fp(L.cos(fp(fp(j * K.c264) + t28)) * j26c));
      matMulInPlace(M2, rotX(new Float32Array(16), ax, L));
      matMulInPlace(M2, rotY(new Float32Array(16), ay, L));
      matMulInPlace(M2, rotZ(new Float32Array(16), az, L));
      const up = rowsTimes(M2, up0), side = rowsTimes(M2, side0);
      let n = cross3(up, side); n = [-n[0], -n[1], -n[2]];
      const pos = cr(at(j0 - 1), C[j0], C[j0 + 1], C[j0 + 2], f);
      const k = fp(Kr[j0] - fp(f * K.c260));
      let vi = 4 * (s * R + r);
      for (let ii = 0; ii < 0x1000; ii += 0x400) {
        const idx = ((ii / 3) | 0) & 0x3ff;
        const a = fp(k * app.sinT[idx]);
        const v1 = scale3(side, -fp(k * app.cosT[idx]));
        const v2 = scale3(n, a);
        const v3 = add3(pos, v1);
        P.set([fp(v2[0] + v3[0]), fp(v3[1] + v2[1]), fp(v3[2] + v2[2])], 3 * vi++);
      }
    }
  }
  render(t) {                                           // 0x402619
    const L = this.L;
    const d = fp(t - this.start);
    let k = 0;
    if (d > 0) { k = fp(10 - fp(fp(d * K.third) * 10)); if (k < 0) k = 0; }
    this.strands(t);
    this.obj.setScale(3, 3, 3);
    const a = fp(L.cos(fmulD(t, 0.23)) * K.twoPi);
    const b = L.cos(fp(L.sin(fp(t * K.c248)) * K.twoPi));
    const sa = L.sin(a);
    this.obj.setPosition(fp(fp(b * 1.5) + k), fp(sa + sa), 8);
    this.obj.setRotation(fp(t * K.c240), fp(t * fp(1.2)), fp(t * fp(1.2)));
    this.scene.render(L);
  }
}
