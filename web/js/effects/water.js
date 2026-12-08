// water — vtable 0x4124e4: init 0x405e54, render 0x405b4b, animate 0x405cd7, trigger
// 0x40100b (a bare ret 8). A 30x30 plane (4.5 x 4.5) whose depth is the product of two
// radial cosine ripples around centres that drift with t, drawn three times: once through
// the scene, twice more scaled up (1 + a, then 1 + 2a) and turned a little further.
// Registered twice (show.js REGISTRY): each init builds new resources into the fresh scene
// it is given, replacing the previous init's, as the intro's does.
import { SceneObject, Light, Camera, planeMesh, fmulD, denseN } from '../engine.js';
const fp = Math.fround;
const C = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
const K = {
  c1: C(0x3f800000), c08: C(0x3f4ccccd), c005: C(0x3d4ccccd), c07: C(0x3f333333), c015: C(0x3e19999a),
  c01: C(0x3dcccccd), c135: C(0x3faccccd), c15: C(0x41700000), c1155: C(0x3f93d70a), c09: C(0x3f666666),
  c04: C(0x3ecccccd), c45: C(0x40900000), c03: C(0x3e99999a),
  d1123: 1.123, d1053: 1.053,                                     // [0x4123f8], [0x4123e8] (qword)
  d04: 0.4000000059604645, d03: 0.30000001192092896,              // [0x4122d8], [0x4123e0] (qword)
};

export class Water {
  constructor(app) { this.app = app; this.r = app.r; this.L = app.L; }
  init() {                                              // 0x405e54
    const app = this.app;
    this.mesh = planeMesh(app.dev, 30, 30, K.c45, K.c45, app.detail);         // +0x14
    const o = this.obj = new SceneObject(this.mesh);              // +0x18
    o.visible = 1; o.setPosition(0, 0, 0);
    o.texgen[0] = 1; o.alpha = 1; o.setBlend(2, 2);
    o.specular = 0; o.visible = 1; o.zenable = 0; o.zwrite = 0;
    const m = o.material;
    m.setDiffuse(K.c04, K.c04, K.c04, K.c04); m.setSpecular(0, 0, 0, 0);
    m.addTexture(app, 1, 4, 1);
    const l = this.light = new Light(3);
    l.setDirection(0, 0, 1); l.setAmbient(0, 0, 0, 0); l.setDiffuse(K.c03, K.c03, K.c03, K.c03); l.setEnable(1);
    const s = this.scene;
    s.addLight(l);
    this.eye = [0, 0, -3]; this.at = [0, 0, 0]; this.up = [0, 1, 0];   // +0x28, +0x34, +0x40
    const cam = new Camera();
    cam.set(this.eye, this.at, this.up);
    s.addCamera(cam);                                   // the index is not kept; +0x3b0 is not written
    s.addLight(l);                                      // the same light a second time (index 1)
    this.objIndex = s.addObject(o);                     // +0x20
  }
  trigger() {}                                          // 0x40100b
  // 0x405cd7: z only (x, y stay the plane's)
  animate(t) {
    const L = this.L;
    const A = fp(L.cos(fp(t * K.c135)) * K.c15);                  // [ebp-0x14]
    const B = fp(L.cos(fmulD(t, K.d1123)) * K.c15);               // [ebp-0xc]
    L.sin(fp(t * K.c1155));                                       // computed and discarded (fstp st(0))
    const Cc = fp(L.cos(fmulD(t, K.d1053)) * K.c15);              // [ebp-0x8]
    const t28 = fp(t * K.c09);                                    // [ebp-0x28]
    const t24 = fp(t * K.c07);                                    // [ebp-0x24]
    const P = this.mesh.positions(), D = this.app.detail, n = denseN(30, D);   // D > 1: the remaster's
    for (let i = 0, v = 0; i < n; i++) {
      const fi = i / D;
      const u = fp(fp(B + fi) - K.c15), uu = fp(u * u);          // [ebp-0x18]
      const w = fp(fp(fi + Cc) - K.c15), ww = fp(w * w);         // [ebp-0x20]
      for (let j = 0; j < n; j++, v++) {
        const fj = j / D;
        const p = fp(fp(A + fj) - K.c15), q = fp(fp(fj + Cc) - K.c15);
        const r1 = fmulD(L.sqrt(fp(fp(p * p) + uu)), K.d04);
        const c2 = L.cos(fp(fmulD(L.sqrt(fp(fp(q * q) + ww)), K.d03) + t24));
        P[3 * v + 2] = fp(fp(L.cos(fp(r1 + t28)) * c2) * K.c04);
      }
    }
    this.mesh.computeNormals(L);
  }
  render(t) {                                           // 0x405b4b
    const L = this.L, o = this.obj, m = o.material;
    this.animate(t);
    const a = fp(fp(L.cos(t) + K.c1) * K.c01);                    // [ebp-0x4]
    m.setAmbient(K.c08, K.c08, K.c08, K.c08);
    this.app.r.setZWrite(0);
    o.setScale(1, 1, 1); o.setRotation(0, 0, K.c005);
    this.scene.render(L);
    let s = fp(a + K.c1);
    m.setAmbient(K.c07, K.c07, K.c07, K.c07);
    o.setScale(s, s, 1); o.setRotation(0, 0, K.c01);
    this.scene.drawObjectAt(this.objIndex, L);
    s = fp(a + s);
    m.setAmbient(K.c07, K.c07, K.c07, K.c07);
    o.setScale(s, s, 1); o.setRotation(0, 0, K.c015);
    this.scene.drawObjectAt(this.objIndex, L);
  }
}
