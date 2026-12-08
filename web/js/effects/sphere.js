// sphere — vtable 0x4124c4: [dtor 0x407a62, init 0x403691, render 0x403298, trigger 0x4078c5];
// init's helper 0x4038c9, render's helper (animate) 0x4033cb. Two closed 35x35 unit spheres:
// the first (+0x30) is never drawn and only holds the rest positions; each frame the second's
// (+0x2c) vertices are those positions pushed out of five moving spheres (+0x24 centres,
// +0x20 radii) and then scaled per axis by powers of sines of the other coordinates. The
// object (specular, sphere-mapped stage 0) tumbles in front of a camera at z = -6 and
// shakes for 0.4 s after each trigger. Every float op below is the intro's, in its order,
// each rounded to single (24-bit control word).
//
// CRT calls beyond sin/cos/sqrt: 0x410c6a pow and 0x410c70 fabs (IAT 0x4120cc / 0x4120d0).
// HYPOTHESIS: pow returns the single-precision rounding of the true value, as the oracle
// settled for sin/cos/tan/sqrt (NOTES "libm"); pow is not yet checked against LIBM lines.
import { SceneObject, Light, Camera, BillboardList, identity, sphereMesh, fmulD, faddD } from '../engine.js';
const fp = Math.fround;
const F = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];

export class Sphere {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {                                             // 0x403691
    const app = this.app, L = this.L, s = this.scene;
    this.f88 = F(0xd8635fa9);                          // the last trigger's time: long ago
    this.f3c = identity(new Float32Array(16));
    this.meshA = sphereMesh(app.dev, 35, 35, 1, 1, L, app.detail);   // +0x30
    this.meshB = sphereMesh(app.dev, 35, 35, 1, 1, L, app.detail);   // +0x2c
    const o = this.obj = new SceneObject(this.meshB);    // +0x38
    o.texgen[0] = 1; o.specular = 1;
    const m = o.material;
    m.setSpecular(1, 1, 1, 1); m.setPower(20); m.addTexture(app, 0, 4, 1);
    s.addObject(o);
    this.radii = new Float32Array(5);                  // +0x20 (0x14 bytes)
    this.centres = Array.from({ length: 5 }, () => [0, 0, 0]);   // +0x24 (0x3c bytes)
    // +0x28: 0x4c9 billboards with texture 11, w = h = 0.3, visible; never added to the scene
    const bl = this.bill = new BillboardList(app, 0x4c9);
    bl.tex = app.textures.get(0xb);
    const w = fp(0.3);
    for (const b of bl.items) { b.w = w; b.h = w; b.visible = 1; }
    const cam = this.cam = new Camera();
    this.eye = [0, 0, fp(-6)];                         // +0x7c
    cam.setEye(this.eye);
    this.camIndex = s.cam = s.addCamera(cam);          // +0x18 and scene +0x3b0
    const l = this.light = new Light(3);
    l.setDirection(fp(0.3), fp(0.4), 1); l.setSpecular(1, 1, 1, 1); l.setEnable(1);
    s.addLight(l);
    this.setup();
  }
  // 0x4038c9: the five spheres' initial centres and radii (render's animate overwrites both
  // before they are read, so these never reach the device)
  setup() {
    const L = this.L;
    for (let i = 0; i < 5; i++) {
      const s = L.sin(fp(i * fp(11.534000396728516)));
      const ii = i * i;
      const x = fp(L.cos(fp(ii * fp(43.43239974975586))) * fp(0.4));
      const y = fp(s * fp(0.3));
      const z = fp(L.cos(fmulD(i, 54.1145)) * fp(0.2));
      this.centres[i] = [x, y, z];
      const a = Math.abs(L.sin(fp(ii * fp(54.34239959716797))));       // 0x410c70 fabs
      this.radii[i] = faddD(fmulD(a, 0.20000000298023224), 0.10000000149011612);
    }
  }
  trigger(p, t) { this.f88 = fp(t); }                  // 0x4078c5: +0x88 = the time; p unused
  render(t) {                                          // 0x403298
    const L = this.L;
    this.animate(t);
    let a = 0, b = 0, c = 0;                           // [ebp-0xc] [ebp-8] [ebp-4]
    if (fp(t - this.f88) < fp(0.4)) {
      const q = fp(t * 56);
      a = fp(L.cos(q) * fp(0.08));
      b = fp(L.sin(q) * fp(0.08));
      c = fp(L.cos(fp(t * 55)) * fp(0.08));
    }
    const m = fp(t * fp(1.2));
    const s1 = L.sin(m);
    const c1 = L.cos(fp(t * fp(0.2)));
    const z = fp(fp(L.sin(fp(t * fp(0.4))) + c) + 1);
    const y = fp(fp(s1 * fp(1.9)) + b);
    const x = fp(fp(c1 * fp(1.7)) + a);
    this.obj.setPosition(x, y, z);
    this.obj.setRotation(fp(t * 1.5), fp(t * fp(0.7)), m);
    this.scene.render(L);
  }
  // 0x4033cb: move the five spheres, push the rest positions out of them, then shape.
  animate(t) {
    const L = this.L, pow = (x, y) => fp(L.pow(x, y));   // 0x410c6a (HYPOTHESIS above)
    const t26 = fp(t * fp(2.5999999046325684));
    for (let i = 0; i < 5; i++) {
      const fi = i;
      const u = fp(fp(fp(L.cos(fi) * t) * fp(2.5)) + fp(fi * fp(0.4300000071525574)));
      const cs = L.sin(fp(L.cos(fi) * t));
      const x = fp(L.cos(fp(t26 + fi)) * fp(0.5));
      const y = fp(cs * fp(0.4));
      const z = fp(L.cos(u) * fp(0.5));
      this.centres[i] = [x, y, z];
      this.radii[i] = fp(fp(L.cos(fp(fi + t)) * fp(0.5)) + fp(1.5));
    }
    const src = this.meshA.positions(), dst = this.meshB.positions();
    const k1 = fp(t * fp(1.100000023841858)), k2 = fp(t * fp(1.2999999523162842)), k3 = fp(t * fp(0.800000011920929));
    for (let v = 0; v < this.meshB.nv; v++) {
      let px = src[3 * v], py = src[3 * v + 1], pz = src[3 * v + 2];
      for (let j = 0; j < 5; j++) {
        const r = this.radii[j], [cx, cy, cz] = this.centres[j];
        const dx = fp(px - cx), dy = fp(py - cy), dz = fp(pz - cz);
        const len = L.sqrt(fp(fp(fp(dz * dz) + fp(dy * dy)) + fp(dx * dx)));
        if (len < r) {                                 // fcom; test ah,5; jp skips when not (len < r)
          const q = fp(r / len);                       // fdivr: r / len
          px = fp(cx + fp(dx * q)); py = fp(cy + fp(q * dy)); pz = fp(cz + fp(q * dz));
        }
      }
      px = fp(faddD(fmulD(pow(L.sin(fp(py + k1)), 2), 0.800000011920929), 1) * px);
      py = fp(faddD(fmulD(pow(L.cos(fp(pz + k2)), 6), 0.4000000059604645), 1) * py);
      pz = fp(faddD(fmulD(pow(L.sin(fp(px + k3)), 4), 0.6000000238418579), 1) * pz);
      dst[3 * v] = px; dst[3 * v + 1] = py; dst[3 * v + 2] = pz;
    }
    this.meshB.computeNormals(L);                      // 0x40b6ee
  }
}
