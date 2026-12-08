// overlayb — vtable 0x412504: init 0x401dc3, render 0x401cae. Thirty-two grey (0x444444)
// billboards of texture 0x11 on the line y = -2.2: sixteen small ones (0.2) drifting left,
// sixteen smaller ones (0.07) drifting right, both wrapping every 8 units.
import { Camera, BillboardList, identity } from '../engine.js';
const fp = Math.fround;

export class OverlayB {
  constructor(app) { this.app = app; this.r = app.r; }
  init() {
    const app = this.app;
    const list = this.list = new BillboardList(app, 32);
    list.tex = app.textures.get(0x11);
    list.items.forEach((b, i) => {
      b.setColor(0x444444);
      b.w = b.h = i < 16 ? fp(0.2) : fp(0.07);
      b.visible = 1;
    });
    this.cam = new Camera();
    this.scene.addBillboards(list);
    this.scene.cam = this.scene.addCamera(this.cam);
    this.world = identity(new Float32Array(16));       // +0x7c
  }
  trigger() {}                                          // 0x40100b: nothing
  render(t) {                                           // 0x401cae
    const A = fp(t * fp(1.2)), y = fp(-2.2), k = fp(0.001);
    const wrap = (x) => (Math.trunc(x) >>> 0) % 8000;
    for (let i = 0; i < 16; i++) this.list.items[i].pos = [fp(4 - fp(wrap(fp(fp(fp(i * 0.5) + A) * 1000)) * k)), y, 0];
    for (let j = 0; j < 16; j++) this.list.items[16 + j].pos = [fp(fp(wrap(fp(fp(fp(j * 0.5) + A) * 1000)) * k) - 4), y, 0];
    this.r.setWorld(this.world);
    this.r.setZEnable(0);
    this.scene.renderBillboards();
  }
}
