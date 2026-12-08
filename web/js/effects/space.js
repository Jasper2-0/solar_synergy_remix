// space — vtable 0x4124b4: init 0x402dfb, render 0x4030fc, light fade 0x4031fc, trigger
// 0x407852. Two spheres (radius 5, seen from inside, normals flipped), one textured and
// opaque, one scaled, additive, without z; a camera at the centre that rolls and drifts.
import { SceneObject, Light, Camera, Fog, sphereMesh } from '../engine.js';
const fp = Math.fround;
const F = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];

export class Space {
  constructor(app) { this.app = app; this.L = app.L; }
  init() {
    const app = this.app, L = this.L;
    const mesh = this.mesh = sphereMesh(app.dev, 20, 20, 5, 0, L, app.detail);
    mesh.flipNormals();
    const o0 = this.o0 = new SceneObject(mesh), o1 = this.o1 = new SceneObject(mesh);
    o0.alpha = 0; o0.cull = 2; o0.setBlend(2, 2); o0.zwrite = 0;
    this.f58 = 0;
    o1.cull = 2; o1.alpha = 1; o1.setBlend(2, 2); o1.zenable = 0;
    o1.setScale(fp(1.2), fp(1.1), fp(1.3));
    o0.material.setAmbient(0.1, 0.1, 0.1, 0.1); o0.material.setDiffuse(0.3, 0.3, 0.3, 0.3);
    o1.material.setAmbient(0.1, 0.1, 0.1, 0.1); o1.material.setDiffuse(0.4, 0.4, 0.4, 0.4);
    o0.material.addTexture(app, 0, 4, 1); o1.material.addTexture(app, 2, 4, 1);
    this.eye = [0, 0, 0]; this.at = [0, 0, 3];
    const cam = this.cam = new Camera();
    cam.place(this.eye, this.at, 0, L); cam.setFov(fp(2.2)); cam.setAspect(1);
    // the fog block: +0x8 colour is not initialised here (heap); the first trigger sets it
    this.fog = new Fog(3, 0, 0, 0, 6, 1, 0);
    const l = this.light = new Light(3);
    l.setDirection(0.1, 0.2, 1); l.setEnable(1);
    const s = this.scene;
    s.addObject(o0); s.addObject(o1); s.cam = s.addCamera(cam); s.addLight(l); s.fog = this.fog;
    this.f3c = F(0x501502f9); this.f40 = this.f3c;
  }
  // 0x407852: p 0 -> fog colour 0 and +0x58 set; p 1 -> fog colour 0x01101132; other p: nothing
  trigger(p) {
    if (p === 0) { this.fog.color = 0; this.f58 = 1; }
    else if (p === 1) this.fog.color = 0x01101132;
  }
  // 0x4031fc: the light's ambient and diffuse fade in over the first second (t < 1)
  lightFade(t) {
    const k = t < 1 ? t : 1;
    this.light.setAmbient(k, k, k, k); this.light.setDiffuse(k, k, k, k);
  }
  render(t) {                                          // 0x4030fc
    const L = this.L;
    this.lightFade(t);
    this.o0.setRotation(0, t, 0);
    const a = fp(t * fp(0.6));
    this.o1.setRotation(0, a, fp(t * 0.5));
    this.cam.setRoll(a, L);
    const s = L.sin(a);
    const c = L.cos(fp(t * fp(1.2)));
    const k = fp(L.sin(fp(t * fp(0.3))) * fp(0.4));
    this.eye = [fp(c * fp(0.3)), fp(s * fp(0.3)), k];
    this.cam.setEye(this.eye);
    this.scene.render(L);
  }
}
