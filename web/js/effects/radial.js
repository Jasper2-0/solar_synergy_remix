// radial — vtable 0x412444: init 0x4023c7, render 0x4024b4, trigger 0x407517. Slierten
// rendered into a 256x256 texture, then six concentric billboards of that texture (sizes
// 1.7 + 0.06 i, grey 0x444444), the intro's radial blur. A trigger flashes the grey from
// 68 down to 0 over a second; after that it stays black until 1000 s have passed.
import { Camera, BillboardList, RenderTarget, identity } from '../engine.js';
const fp = Math.fround;
const F = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];

export class Radial {
  constructor(app) { this.app = app; this.r = app.r; this.L = app.L; }
  init() {                                              // 0x4023c7
    const app = this.app;
    this.source = app.effects.get('slierten');          // 0x4018c3 on app+0x5c, by name (0x414044)
    const rt = this.rt = new RenderTarget(app);         // +0x14
    rt.rt = 1; rt.alpha = 1;
    rt.create(app.dev);
    this.world = identity(new Float32Array(16));        // +0x20
    this.start = F(0xd01502f9);                         // +0x60
    const list = this.list = new BillboardList(app, 6); // +0x1c
    list.tex = rt;
    const cam = new Camera();
    const s = this.scene;
    s.addBillboards(list);
    s.cam = s.addCamera(cam);
  }
  trigger(p, t) { this.start = fp(t); }                 // 0x407517
  render(t) {                                           // 0x4024b4
    const app = this.app, r = this.r, dev = app.dev;
    let color = 0x444444;
    const d = fp(t - this.start);
    if (d < 1) { const c = Math.trunc(fp(68 - fp(d * 68))); color = ((c << 16) | (c << 8) | c) >>> 0; }
    else if (d < 1000) color = 0;
    for (let i = 0; i < 6; i++) {
      const b = this.list.items[i], s = fp(fp(i * F(0x3d75c28f)) + F(0x3fd9999a));
      b.w = s; b.h = s;
      b.setColor(color);
      b.visible = 1;
    }
    const back = dev.GetRenderTarget(), depth = dev.GetDepthStencilSurface();   // [0x4263f8], [0x4263fc]
    const surf = this.rt.tex.GetSurfaceLevel(0);
    dev.SetRenderTarget(surf, depth);
    dev.Clear(0, null, 3, 0, 1, 0);
    if (!this.source) throw new Error('radial: no slierten to render (0x4018c3 found none)');
    app.inTarget = 1;                                   // the remaster's: no show-area projection factor in here
    this.source.render(t);
    app.inTarget = 0;
    r.endScene();                                       // 0x40caa7
    dev.SetRenderTarget(back, depth);
    dev.Clear(0, null, 3, 0, 1, 0);
    if (app.f07c === 0) r.viewportShow();               // 0x40ca29
    r.beginScene();                                     // 0x40ca9a
    r.setZEnable(0);                                    // 0x40d4f8
    r.setWorld(this.world);                             // 0x40cac9
    this.scene.render(this.L);                          // 0x40d7c5
  }
}
