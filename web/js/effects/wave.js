// wave — vtable 0x412414: init 0x406235, grid 0x406091, animate 0x406165, render 0x4064af,
// trigger 0x405047 (nothing). A 20x20 sheet whose depth ripples (5 sin + 9 cos + 10),
// spinning about z, drawn once through the scene and three more times scaled
// i (1.1, 1.1, 1.5) at z = 10 - i.
import { Mesh, SceneObject, Light, Camera, denseN } from '../engine.js';
const fp = Math.fround;

export class Wave {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {
    const app = this.app;
    const n = this.n = denseN(20, app.detail);          // 20; more in the remaster (engine.js denseN)
    this.mesh = new Mesh(app.dev, n * n, 2 * (n - 1) * (n - 1), 2, 0x112);
    const o = this.obj = new SceneObject(this.mesh);
    o.prim = 1; o.texgen[1] = 1; o.texgen[0] = 0; o.cull = 3; o.specular = 0; o.alpha = 1; o.setBlend(2, 2); o.zwrite = 0;
    const m = o.material;
    m.setAmbient(fp(0.7), fp(0.7), fp(0.7), fp(0.7)); m.setDiffuse(0.6, 0.6, 0.6, 0.6); m.setSpecular(1, 1, 1, 1); m.setPower(10);
    m.addTexture(app, 2, 4, 1); m.addTexture(app, 0, 4, 1);
    const l = new Light(3);
    l.setDirection(fp(-0.1), fp(0.2), 1); l.setDiffuse(0.6, 0.6, 0.6, 0.6); l.setAmbient(0.1, 0.1, 0.1, 0.1); l.setEnable(1);
    const cam = new Camera();
    cam.set([0, 0, -8], [0, 0, 3], [0, 1, 0]);
    const s = this.scene;
    s.addLight(l); this.objIndex = s.addObject(o); s.cam = s.addCamera(cam);
    this.grid();
  }
  grid() {                                              // 0x406091
    const v = this.mesh.lockVB(), n = this.n, D = this.app.detail;
    for (let r = 0, k = 0; r < n; r++) {
      const tv = fp((r / D) * 0.25);
      for (let c = 0; c < n; c++, k++) { v.setFloat32(32 * k + 0x18, fp((c / D) * 0.25), true); v.setFloat32(32 * k + 0x1c, tv, true); }
    }
    this.mesh.unlockVB();
    const ib = this.mesh.lockIB();
    let t = 0;
    const put = (A, B, C) => { ib.setUint16(6 * t, A, true); ib.setUint16(6 * t + 2, B, true); ib.setUint16(6 * t + 4, C, true); t++; };
    for (let row = 0; row < (n - 1) * n; row += n) {
      const nxt = row + n;
      for (let c = 0; c < n - 1; c++) { put(row + c, row + c + 1, nxt + c); put(row + c + 1, nxt + c + 1, nxt + c); }
    }
    this.mesh.unlockIB();
    if (D > 1) this.mesh.coarse = Int32Array.from({ length: 400 }, (_, i) => Math.floor(i / 20) * D * n + (i % 20) * D);
    this.animate(0);
  }
  animate(t) {                                          // 0x406165
    const L = this.L, T = fp(t * 5), P = this.mesh.positions(), n = this.n, D = this.app.detail;
    for (let ri = 0, k = 0; ri < n; ri++) {
      const r = ri / D;
      const y = fp(30 - fp(3 * r)), A = fp(fp(r * fp(0.8)) + T);
      for (let ci = 0; ci < n; ci++, k++) {
        const c = ci / D;
        const cc = L.cos(fp(fp(c * fp(0.6)) + T));
        const z = fp(fp(fp(L.sin(A) * 5) + fp(cc * 9)) + 10);
        P.set([fp(fp(3 * c) - 30), y, z], 3 * k);
      }
    }
    this.mesh.computeNormals(L);
  }
  trigger() {}
  render(t) {                                           // 0x4064af
    const L = this.L, o = this.obj;
    this.animate(t);
    o.setRotation(0, 0, -t); o.setPosition(0, 0, 10); o.setScale(1, 1, 1);
    this.scene.render(L);
    for (let i = 0; i < 3; i++) {
      const fi = fp(i), s = fp(fp(1.1) * fi);
      o.setScale(s, s, fp(fi * 1.5));
      o.setPosition(0, 0, fp(10 - fi));
      this.scene.drawObjectAt(this.objIndex, L);
    }
  }
}
