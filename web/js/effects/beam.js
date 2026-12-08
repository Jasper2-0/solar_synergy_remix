// beam — vtable 0x4124d4: init 0x40118f, uv 0x4013b4, render 0x40102b, animate 0x401104.
// A long flared tube (texture 2, additive, z write off) seen from its axis, its uv scrolled
// by the time step, drawn three times at three wandering positions.
import { SceneObject, Light, Camera, tubeMesh, fmulD, denseN } from '../engine.js';
const fp = Math.fround;

export class Beam {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {
    const app = this.app, L = this.L;
    const mesh = this.mesh = tubeMesh(app.dev, 50, 40, 25, fp(0.02), 25, L, app.detail);
    const o = this.obj = new SceneObject(mesh);
    o.setBlend(2, 2); o.alpha = 1; o.cull = 1; o.setRotation(fp(1.5707963705062866), 0, 0); o.zwrite = 0;
    o.material.addTexture(app, 2, 4, 1);
    o.material.setAmbient(0.3, 0.3, 0.3, 0.3); o.material.setDiffuse(0, 0, 0, 0);
    this.scene.addObject(o);
    const l = new Light(3);
    l.setDirection(0, 1, 0); l.setAmbient(0.5, 0.5, 0.5, 0.5); l.setDiffuse(0, 0, 0, 0); l.setEnable(1);
    this.scene.addLight(l);
    const cam = new Camera();
    cam.set([0, 0, 0], [0, 0, 1], [0, 1, 0]);
    this.scene.addCamera(cam);
    this.uv();
    this.last = 0;   // +0x28: never initialised by init; the effect's heap block (HYPOTHESIS: zero)
  }
  uv() {                                                // 0x4013b4
    const L = this.L, v = this.mesh.lockVB(), D = this.app.detail;   // D > 1: the remaster's dense tube
    for (let row = 0, k = 0; row < denseN(50, D); row++) {
      for (let i = 0; i < denseN(40, D); i++, k++) {
        const ang = fp((i / D) * fp(0.15707963705062866));
        v.setFloat32(32 * k + 0x18, fp(fp(L.cos(ang) + 1) * 0.5), true);
        v.setFloat32(32 * k + 0x1c, fp(fp(L.sin(ang) + 1) * 0.5), true);
      }
    }
    this.mesh.unlockVB();
  }
  trigger() {}                                          // 0x40100b: nothing
  get stateful() { return true; }
  animate(t) {                                          // 0x401104
    const L = this.L;
    const d = fp(this.last - t);
    const s = L.sin(fmulD(t, 1.3));
    this.obj.setPosition(fp(s * 5), fp(L.cos(fp(t + t)) * 5), 5);
    this.mesh.scrollUV(fp(d * fp(0.6)), fp(d * fp(0.3)));
    this.last = t;
  }
  render(t) {                                           // 0x40102b
    const L = this.L;
    this.animate(t);
    this.scene.render(L);
    const t2 = fp(t + 3553);
    const c = L.cos(fmulD(t2, 1.11));
    this.obj.setPosition(fp(c * 6), fp(L.sin(fp(t2 * fp(1.2))) * 7), 5);
    this.scene.renderObjects(L);
    const s2 = L.sin(fmulD(t2, 0.999));
    this.obj.setPosition(fp(s2 * 5), fp(L.sin(fp(t2 * fp(0.88))) * -6), 5);
    this.scene.renderObjects(L);
  }
}
