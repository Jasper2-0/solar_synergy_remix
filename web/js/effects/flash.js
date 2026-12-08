// flash — vtable 0x412454: init 0x401900, render 0x401960, trigger 0x4019e0.
// A white full-show sprite drawn additively whose grey level falls from the trigger's
// intensity to 0 over half a second.
import { Sprite } from '../engine.js';
const fp = Math.fround;

export class Flash {
  constructor(app) { this.app = app; this.r = app.r; }
  // 0x401900: the sprite over the white texture [0x426cac]; +0x18 start = -9999999.0
  // (bits 0xcb18967f), so nothing shows before the first trigger.
  init() { this.sprite = new Sprite(this.app.white, 0, 0, 1, 1); this.start = fp(-9999999); this.level = 0; }
  // 0x4019e0(p, t): start at t; p != 0 -> level 0xff, else 0x96.
  trigger(p, t) { this.start = fp(t); this.level = p !== 0 ? 0xff : 0x96; }
  // 0x401960
  render(t) {
    const d = fp(t - this.start);
    if (d < 0.5) {                                   // fcom 0.5; test ah,5; jp: unordered or >= 0.5 is off
      const k = Math.trunc(fp(fp(this.level * d) * 2));
      const u = (this.level - k) >>> 0;
      this.sprite.color = ((((u * 0x100) | u) << 8) | u) >>> 0;
    } else this.sprite.color = 0;
    this.r.setFog(0);
    this.r.setZEnable(0);
    this.r.drawSprite(this.sprite);
    this.r.setZEnable(1);
  }
}
