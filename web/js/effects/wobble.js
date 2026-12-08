// wobble — vtable 0x412494: init 0x406609, render 0x4068b9, animate 0x406a04, grid
// 0x40690a, trigger 0x4077c3. A 20x50 vertex tube whose cross-section radii breathe,
// flown through by a camera that sways on three slow rotations. Every float op below is
// the intro's, in its order, each rounded to single (the main thread's x87 runs at the
// 24-bit control word).
import { Mesh, SceneObject, Light, Camera, Fog, identity, matMulInPlace, rotX, rotY, rotZ, rowsTimes, denseN } from '../engine.js';
const fp = Math.fround;

export class Wobble {
  constructor(app) { this.app = app; this.r = app.r; this.L = app.L; }
  // The VB carries the last frame's positions and normals into this frame's first unlock
  // (animate rewrites only v before it), so every rendered frame is part of the state.
  get stateful() { return true; }
  init() {
    const app = this.app, L = this.L;
    // 50 rings of 20 (1000, 1862); more in the remaster (engine.js denseN)
    const nr = this.n = denseN(50, app.detail), nc = this.m = denseN(20, app.detail);
    this.mesh = new Mesh(app.dev, nr * nc, 2 * (nr - 1) * (nc - 1), 2, 0x112);   // shader 3
    if (app.detail > 1) this.mesh.coarse = Int32Array.from({ length: 1000 }, (_, i) => Math.floor(i / 20) * app.detail * nc + (i % 20) * app.detail);
    const o = this.obj = new SceneObject(this.mesh);
    o.texgen[1] = 1; o.cull = 1; o.alpha = 1; o.setBlend(2, 2); o.specular = 1; o.visible = 1; o.zenable = 0;
    const m = o.material;
    m.setAmbient(0.4, 0.4, 0.4, 0.4); m.setPower(10);
    m.addTexture(app, 3, 4, 1); m.addTexture(app, 1, 6, 1);
    const l = this.light = new Light(1);
    l.Range = new Float32Array(new Uint32Array([0x51ba43b7]).buffer)[0];
    l.setAmbient(0.3, 0.3, 0.3, 0.3); l.setDiffuse(1, 1, 1, 1); l.setPosition(0, 0, 1);
    l.setDirection(0.4, 0.5, 1); l.setAttenuation(1, 0); l.setEnable(1);
    this.up = [0, 1, 0]; this.eye = [0, 0, 0]; this.at = [0, 0, 1];
    const cam = this.cam = new Camera();
    cam.set(this.eye, this.at, this.up);
    const fog = new Fog(3, 0, 0, 0, 30, 1, 1);
    this.start = new Float32Array(new Uint32Array([0x501502f9]).buffer)[0];   // +0x4c
    const s = this.scene;
    s.addLight(l); s.cam = s.addCamera(cam); s.addObject(o); s.fog = fog;
    this.grid();
  }
  // 0x40690a: texture u per column, v per row; two triangles per quad.
  grid() {
    const mesh = this.mesh, v = mesh.lockVB(), n = this.n, m = this.m, D = this.app.detail;
    let k = 0;
    for (let j = 0; j < n; j++) {
      const tv = fp((j / D) * fp(0.1));
      for (let xi = 0; xi < m; xi++) {                     // x = 0 .. 19 as a float
        const x = xi / D;
        v.setFloat32(32 * k + 0x18, fp(x * fp(0.10526315867900848)), true);
        v.setFloat32(32 * k + 0x1c, tv, true);
        k++;
      }
    }
    mesh.unlockVB();
    const ib = mesh.lockIB();
    let t = 0;
    const put = (a, b, c) => { ib.setUint16(6 * t, a, true); ib.setUint16(6 * t + 2, b, true); ib.setUint16(6 * t + 4, c, true); t++; };
    for (let j = 0; j < n - 1; j++) {
      const r0 = j * m, r1 = j * m + m;
      for (let c = 0; c < m - 1; c++) { put(c + r0, c + r1, c + r0 + 1); put(c + r0 + 1, c + r1, c + r1 + 1); }
    }
    mesh.unlockIB();
  }
  trigger(p, t) { this.start = fp(t); }                // 0x4077c3: +0x4c, read by nothing here
  render(t) {                                          // 0x4068b9
    this.animate(t);
    this.cam.setFov(fp(fp(this.L.sin(t) * 0.5) + 1));
    this.scene.render(this.L);
  }
  animate(t) {                                         // 0x406a04
    const L = this.L, C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
    const c01 = fp(0.1), c005 = fp(0.05), c3 = 3, c06 = fp(0.6), c23 = fp(2.3);
    const M = identity(new Float32Array(16));
    const A = rotX(new Float32Array(16), fp(L.cos(fp(t * fp(0.234))) * c01), L);
    const B = rotY(new Float32Array(16), fp(L.sin(fp(t * fp(0.1534))) * c005), L);
    const Cm = rotZ(new Float32Array(16), fp(L.sin(fp(t * c01)) * fp(-0.06)), L);
    matMulInPlace(M, A); matMulInPlace(M, B); matMulInPlace(M, Cm);
    const d = rowsTimes(M, [0, 0, C(0x3a83126f)]);
    const pos = this.mesh.positions();
    const t2 = fp(t + t);
    const a = fp(fp(L.cos(t2) * c005) + c01);
    const b = fp(fp(L.sin(t) * c005) + c01);
    const p = fp(t * 4);
    const c1 = L.cos(fp(p + a));
    const q = fp(t * 6);
    const s1 = L.sin(fp(q + b));
    this.eye = [fp(c1 * c3), fp(s1 * c3), 0];
    this.cam.setEye(this.eye);
    this.eye = [fp(d[0] + this.eye[0]), fp(d[1] + this.eye[1]), fp(d[2] + this.eye[2])];   // 0x40e908
    this.cam.setAt(this.eye);
    this.cam.setRoll(t, L);
    const r = fp(t * fp(3.6));
    // D > 1 (the remaster): rings at j / D, columns at i / D. R1 and R2 are running sums
    // around the ring: the intro's sums at its 20 columns, the fraction of the step between.
    const n = this.n, m = this.m, D = this.app.detail, S1 = new Float32Array(20), S2 = new Float32Array(20);
    let k = 0;
    for (let jj = 0; jj < n; jj++) {
      const j = jj / D;
      const u = fp(j * fp(0.8));
      let R1 = fp(L.cos(fp(fp(u * c01) + p)) + c23);
      let R2 = fp(L.sin(fp(fp(u * fp(0.2)) + r)) + c23);
      const ax = fp(fp(a * u) + p), by = fp(fp(b * u) + q);
      let X, Y;
      for (let i = 0; i < 20; i++) {
        X = fp(L.cos(ax) * c3); Y = fp(L.sin(by) * c3);     // per column, as the intro calls them
        const w = fp(fp(i * fp(6.2831854820251465)) * fp(0.05263157933950424));
        const w5 = fp(w * 5);
        R1 = fp(fp(L.sin(w5) * c06) + R1);
        R2 = fp(fp(L.sin(w5) * c06) + R2);
        S1[i] = R1; S2[i] = R2;
      }
      for (let ii = 0; ii < m; ii++) {
        const i = ii / D, i0 = Math.floor(i), f = i - i0;
        const w = fp(fp(i * fp(6.2831854820251465)) * fp(0.05263157933950424));
        const R1i = f === 0 ? S1[i0] : fp(S1[i0] + fp(f * fp(S1[i0 + 1] - S1[i0])));
        const R2i = f === 0 ? S2[i0] : fp(S2[i0] + fp(f * fp(S2[i0 + 1] - S2[i0])));
        pos[3 * k] = fp(fp(L.cos(w) * R1i) + X);
        pos[3 * k + 1] = fp(fp(L.sin(w) * R2i) + Y);
        pos[3 * k + 2] = u;
        k++;
      }
    }
    const v = this.mesh.lockVB();
    k = 0;
    for (let jj = 0; jj < n; jj++) {
      const tv = fp(fp((jj / D) * c01) + q);
      for (let i = 0; i < m; i++, k++) v.setFloat32(32 * k + 0x1c, tv, true);
    }
    this.mesh.unlockVB();
    this.mesh.computeNormals(L);
  }
}
