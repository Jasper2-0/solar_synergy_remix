// punch — vtable 0x412210: init 0x401f42, render 0x4022d8, deform 0x4021ad. A 20x20
// plane (texture 10, additive, z off) with a ball pushed through it: every vertex of the
// rest plane within 5 of the centre (0, 0, sin(1.5 t) + 3) is moved onto that sphere. The
// light fades: for t < 2 diffuse t/2 and ambient 0.3 t; after, 1 - 2(t-2) and 0.6 - (t-2),
// and nothing is drawn once either reaches 0.
import { SceneObject, Light, Camera, planeMesh, faddD } from '../engine.js';
const fp = Math.fround;

export class Punch {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {
    const app = this.app;
    this.shown = planeMesh(app.dev, 20, 20, 5, 5, app.detail);     // +0x18: drawn
    this.rest = planeMesh(app.dev, 20, 20, 5, 5, app.detail);      // +0x14: the rest positions
    const o = this.obj = new SceneObject(this.shown);
    o.prim = 1; o.alpha = 1; o.setBlend(2, 2); o.cull = 3; o.zenable = 0;
    const m = o.material;
    m.setAmbient(fp(0.7), fp(0.7), fp(0.7), fp(0.7)); m.setDiffuse(1, 1, 1, 1); m.setSpecular(1, 1, 1, 1); m.setPower(10);
    m.addTexture(app, 10, 4, 1);
    const l = this.light = new Light(3);
    l.setDirection(fp(-0.1), fp(0.2), 1); l.setDiffuse(1, 1, 1, 1); l.setAmbient(0.6, 0.6, 0.6, 0.6); l.setEnable(1);
    const cam = new Camera();
    cam.set([0, 0, -8], [0, 0, 3], [0, 1, 0]);
    const s = this.scene;
    s.addLight(l); s.addObject(o); s.cam = s.addCamera(cam);
  }
  trigger() {}                                          // 0x40100b: nothing
  deform(t) {                                           // 0x4021ad
    const L = this.L, P = this.rest.positions(), Q = this.shown.positions();
    const C = [0, 0, faddD(L.sin(fp(t * fp(1.5))), 3)];
    for (let i = 0; i < this.rest.nv; i++) {
      const v = [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
      const dx = fp(v[0] - C[0]), dy = fp(v[1] - C[1]), dz = fp(v[2] - C[2]);
      const len = L.sqrt(fp(fp(fp(dz * dz) + fp(dy * dy)) + fp(dx * dx)));
      if (len < 5) {
        const k = fp(5 / len);
        v[0] = fp(fp(dx * k) + C[0]); v[1] = fp(fp(k * dy) + C[1]); v[2] = fp(fp(k * dz) + C[2]);
      }
      Q.set(v, 3 * i);
    }
  }
  render(t) {                                           // 0x4022d8
    let v1, v2;
    if (t < 2) { v1 = fp(t * 0.5); v2 = fp(t * fp(0.3)); }
    else {
      const d = fp(t - 2);
      v1 = fp(1 - fp(d * 2));
      v2 = fp(fp(0.6) - d);
      if (v1 < 0) v1 = 0;
      if (v2 < 0) v2 = 0;
    }
    if (!(v1 > 0) || !(v2 > 0)) return;
    this.light.setDiffuse(v1, v1, v1, v1);
    this.light.setAmbient(v2, v2, v2, v2);
    this.deform(t);
    this.scene.render(this.L);
  }
}
