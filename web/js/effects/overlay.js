// overlay — vtable 0x4124f4: init 0x401be5, render 0x401adf. Two columns of seven
// billboards (texture 0x11) at x = -2.9 and 2.9 that scroll by the show time, drawn through
// the scene's billboard pass only (no scene render: identity view, world, z off).
import { Camera, BillboardList, identity } from '../engine.js';
const fp = Math.fround;

export class Overlay {
  constructor(app) { this.app = app; this.r = app.r; }
  init() {
    const app = this.app;
    const list = this.list = new BillboardList(app, 14);
    list.tex = app.textures.get(0x11);
    for (const b of list.items) { b.w = fp(0.5); b.h = fp(0.5); b.visible = 1; }
    this.cam = new Camera();
    this.scene.addBillboards(list);
    this.scene.cam = this.scene.addCamera(this.cam);
    this.world = identity(new Float32Array(16));       // +0x7c
  }
  trigger() {}                                          // 0x40100b: nothing
  render(t) {                                           // 0x401adf
    const A = fp(t * fp(1.2)), k = fp(0.001);
    const row = (i) => (Math.trunc(fp(fp(i + A) * 1000)) >>> 0) % 7000;
    for (let i = 0; i < 7; i++) this.list.items[i].pos = [fp(-2.9), fp(3.5 - fp(row(i) * k)), 0];
    for (let j = 0; j < 7; j++) this.list.items[7 + j].pos = [fp(2.9), fp(fp(row(j) * k) - 3.5), 0];
    this.r.setWorld(this.world);
    this.r.setZEnable(0);
    this.scene.renderBillboards();
  }
}
