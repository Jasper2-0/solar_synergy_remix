// credits — vtable 0x412464: init 0x40144d, render 0x4015fe, trigger 0x4015a5. Two
// billboards. Trigger 0 fades in the title (texture 0xa, 2x2, the lower half of the image
// until trigger 2 fades it out again); each trigger 1 shows the next credit (texture
// 0x13 + n/2, top or bottom half by n's parity) at one of eight fixed spots, growing for
// half a second and fading out over the next half.
import { Camera, BillboardList, identity } from '../engine.js';
const fp = Math.fround;
const F = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];

export class Credits {
  constructor(app) { this.app = app; this.r = app.r; this.L = app.L; }
  init() {                                              // 0x40144d
    const app = this.app, L = this.L;
    const list = this.list = new BillboardList(app, 2);
    const [b0, b1] = list.items;
    b0.uv[4] = 0; b0.uv[5] = 0.5; b0.uv[6] = 1; b0.uv[7] = 0.5;
    b1.uv = [0, 0.5, 1, 0.5, 0, 1, 1, 1];
    this.n = -1;                                        // +0x18
    this.titleStart = F(0x551184e7);                    // +0x20
    this.titleEnd = F(0xd51184e7);                      // +0xc4
    this.creditStart = 0;                               // +0x1c (heap; HYPOTHESIS: zero, read only once n >= 0)
    this.spots = [];                                    // +0x64: eight positions
    for (let i = 0; i < 8; i++) {
      const fi = fp(i);
      const s = L.sin(fp(fi * 4352));
      const c = fp(L.cos(fp(fi * F(0x4555f083))) * fp(0.7));
      this.spots.push([fp(s * fp(0.6)), c, 0]);
    }
    this.world = identity(new Float32Array(16));        // +0x24
    const s = this.scene;
    s.cam = s.addCamera(new Camera());
    s.addBillboards(list);
  }
  trigger(p, t) {                                       // 0x4015a5
    if (p === 0) { this.titleStart = fp(t); this.list.items[0].uv = [0, 0, 1, 0, 0, 1, 1, 1]; }
    else if (p === 1) { this.n++; this.creditStart = fp(t); }
    else this.titleEnd = fp(t);
  }
  render(t) {                                           // 0x4015fe
    const app = this.app, list = this.list, [b0] = list.items;
    list.tex = app.textures.get((this.n >> 1) + 0x13);
    list.items[0].visible = 0; list.items[1].visible = 0;
    const d = fp(t - this.titleStart);
    if (d > 0) {
      list.tex = app.textures.get(0xa);
      b0.pos = [0, 0, 0]; b0.w = 2; b0.h = 2; b0.visible = 1;
      const ext = list.tex.extent;                      // the remaster's baked logo (show.js upgradeLogo)
      if (ext) { b0.w = fp(ext.w); b0.h = fp(ext.h); }
      let v = fp(d * 0.5);
      if (v > 1) v = 1;
      const e = fp(t - this.titleEnd);
      if (e < 1000) { v = fp(1 - e); if (v < 0) v = 0; }
      b0.setColor(this.grey(fp(v * 255)));
    } else {
      const e = fp(t - this.creditStart);
      if (e > 0 && e < 2) {
        const b = list.items[this.n & 1];
        const off = (this.n & 1) ? 0 : fp(0.2);
        let v;
        if (e < 0.5) {
          v = fp(e + e);
          b.w = fp(fp(fp(e * fp(0.4)) + off) + fp(0.2));
          b.h = fp(fp(fp(e * fp(0.2)) + off) + fp(0.1));
        } else if (e < 1) v = 1;
        else { v = fp(1 - fp(fp(e - 1) * 3)); if (v < 0) v = 0; }
        b.setColor(this.grey(fp(v * 190)));
        // +0x64 + 12n: n = -1 reads +0x58..+0x60, the last row's x, y, z of the identity at
        // +0x24, i.e. (0, 0, 1); n > 7 runs past the table (not modelled: the show's credit
        // triggers are counted against it below)
        if (this.n > 7) throw new Error(`credits: spot ${this.n} lies past +0x64's eight (not modelled)`);
        b.pos = this.n < 0 ? [this.world[13], this.world[14], this.world[15]] : this.spots[this.n].slice();
        b.visible = 1;
      }
    }
    this.r.setWorld(this.world);                        // 0x40cac9
    this.scene.render(this.L);                          // 0x40d7c5
  }
  grey(f) { const c = Math.trunc(f); return ((c << 16) | (c << 8) | c) >>> 0; }   // _ftol, then c * 0x010101
}
