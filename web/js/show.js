// show.js — Synergy Remix's application: the load phase, the effect registry, and one
// track's frame. Device-agnostic: it drives whatever implements engine.js's DEVICE_METHODS.
//
// Addresses: WinMain 0x40af41 (display config 800x600, show area 800x450), the texture
// driver 0x40a486, the registry 0x4070b1/0x407377, the track render 0x40ad80.
import * as E from './engine.js';
import { generateAll, spotTexture, SCRIPT_TEXTURE_IDS, LOADING_TEXTURE_ID, SPOT_TEXTURE_ID } from './texgen.js';

// 0x407377..0x4074ee: registration order, which is init order. Water is registered (and
// initialised) twice: the same object, so its second init's resources replace the first's.
export const REGISTRY = [
  ['wave', 0x412414], ['water', 0x4124e4], ['toroid', 0x412370], ['overlay', 0x4124f4],
  ['overlayb', 0x412504], ['slierten', 0x412474], ['tunnel', 0x412484], ['wobble', 0x412494],
  ['twister', 0x4124a4], ['space', 0x4124b4], ['sphere', 0x4124c4], ['beam', 0x4124d4],
  ['water', 0x4124e4], ['punch', 0x412210], ['credits', 0x412464], ['flash', 0x412454],
  ['radial', 0x412444],
];

export class App {
  // fullscreen: the intro's app+0x7c == 0 path (letterboxed show area, second viewport).
  // The remaster's two options (main.js opts in; every gate runs the defaults, the intro's):
  //   wide:   the display is the 800x450 show area itself, so the letterbox is zero and the
  //           band fills the screen (the show's own geometry, projection and sprites are
  //           unchanged: the same frame, cropped to its band; gate wide-crop);
  //   rtSize: the side of render targets (radial's), 256 in the intro;
  //   showH:  with wide, the show area's height in the intro's pixels, 450 (16:9) to 500
  //           (16:10): the area grows above and below the band, the projection's vertical
  //           scale shrinks by 450 / showH, so the band's 450 rows are drawn as at 16:9 and
  //           the extra rows show more of the same scene (setShowHeight; gate wide-stream).
  constructor(dev, { fullscreen = true, wide = false, rtSize = 256, detail = 1, showH = 450 } = {}) {
    this.dev = dev;
    // 0x40af41's display config {800, 600, ?, 16, 800, 450} into +0x80 +0x84 +0x98 +0x9c +0x90 +0x94;
    // GetClientRect then rewrites +0x80/+0x84 with the window's client area (the mode's
    // 800x600 when fullscreen).
    this.f080 = 800; this.f084 = wide ? 450 : 600; this.f09c = 16; this.f090 = 800; this.f094 = 450;
    this.projY = 1;                              // the remaster's vertical projection factor (setShowHeight)
    if (wide && showH !== 450) this.setShowHeight(showH);
    this.rtSize = rtSize;
    this.detail = detail;                        // the remaster's mesh density (engine.js denseN); 1 the intro's
    this.f07c = fullscreen ? 0 : 1;
    this.L = E.CRT;
    // 0x40df2a (from WinMain, 0x40dca6): 1024-entry tables, angle (i * 2pi) / 1024; +0xa4
    // cos, +0xa8 sin, stored as floats
    this.cosT = new Float32Array(1024); this.sinT = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const a = fp(fp(i * fp(6.2831854820251465)) * 0.0009765625);
      this.cosT[i] = this.L.cos(a); this.sinT[i] = this.L.sin(a);
    }
  }
  // The load phase, as 0x40a486 and 0x406dca run it: the renderer, the loading text, the
  // loading screen, every script record with a loading frame after it, the sixteen script
  // textures, the spot texture.
  // The remaster passes `hd`: { size, images } (texgen-hd.js's [loading, script 0..15], each
  // size x size BGRA), made before load; then no loading frames are drawn (there is nothing
  // left to wait for) and the textures go up at that size. The spot stays 32x32.
  load(scripts, glyphs, hd = null) {
    const dev = this.dev;
    this.r = new E.Renderer(this, dev);
    this.textures = new E.TextureList(this);
    if (hd) {
      const W = hd.size;
      this.textures.add(dev, E.dwords(hd.images[0]), W, W, 0, LOADING_TEXTURE_ID);
      new E.LoadingScreen(this, dev);
      hd.images.slice(1).forEach((img, i) => this.textures.add(dev, E.dwords(img), W, W, 0, SCRIPT_TEXTURE_IDS[i]));
      this.textures.add(dev, E.dwords(spotTexture()), 32, 32, 0, SPOT_TEXTURE_ID);
      return;
    }
    let loading = null;
    const n = scripts.length;
    const images = generateAll(scripts, glyphs, (si, k) => {
      loading.progress = E.loadingProgress(n, si, k, scripts[si][1]);
      loading.frame(this.r);
    }, (img) => {
      this.textures.add(dev, E.dwords(img), 256, 256, 0, LOADING_TEXTURE_ID);
      loading = new E.LoadingScreen(this, dev);
    });
    images.slice(1).forEach((img, i) => this.textures.add(dev, E.dwords(img), 256, 256, 0, SCRIPT_TEXTURE_IDS[i]));
    this.textures.add(dev, E.dwords(spotTexture()), 32, 32, 0, SPOT_TEXTURE_ID);
  }
  // The remaster's late textures: swap the generated ones for hd's (same ids, same Texture
  // objects) between frames. Not the intro's: it generated once, at load.
  upgradeTextures(hd) {
    const ids = [LOADING_TEXTURE_ID, ...SCRIPT_TEXTURE_IDS];
    // hd.prepared: the live page's, levels made in the workers (texprep.js); else raw pixels
    if (hd.prepared) hd.prepared.forEach((levels, i) => { const t = this.textures.get(ids[i]); if (!t.final) t.replacePrepared(this.dev, levels); });
    else hd.images.forEach((img, i) => { const t = this.textures.get(ids[i]); if (!t.final) t.replace(this.dev, E.dwords(img), hd.size, hd.size); });
  }
  // The remaster's end logo (work/tools/bake-logo.mjs): texture 0xa, the title, as the baked
  // image; credits.js draws it on logo.billboard instead of the intro's 2 x 2.
  upgradeLogo(logo) { this.textures.get(0xa).replaceImage(this.dev, logo.levels, logo.billboard); }
  // The remaster's show area height (wide only), between frames: the viewports, the sprites'
  // area and the projection factor. 450 is the 16:9 band, exactly the R1 state.
  setShowHeight(h) {
    if (this.f084 === 600) throw new Error('setShowHeight: the intro\'s 4:3 display has a fixed band');
    this.f084 = h; this.f094 = h;
    this.projY = h === 450 ? 1 : 450 / h;
    const r = this.r;
    if (r) { r.vpFull.Height = h; r.vpShow.Height = h; r.vpShow.Y = 0; r.f0bc = 0; r.f0c4 = h; }
  }
  // 0x4070b1: construct and register. impl maps a name to an effect class; an effect the
  // port does not have yet is skipped (its init segment is simply absent).
  initEffects(impl) {
    this.effects = new Map();
    const seen = new Map();
    for (const [name, vtbl] of REGISTRY) {
      const occ = seen.get(vtbl) ?? 0; seen.set(vtbl, occ + 1);
      this.dev.beginSegment?.(vtbl, occ);
      if (!impl[name]) continue;
      let fx = this.effects.get(name);
      if (!fx) { fx = new impl[name](this); this.effects.set(name, fx); }
      fx.scene = new E.Scene(this.r);            // 0x401854: a new scene on every registration
      fx.init();
    }
    // WinMain 0x40de7a, after the registry (and 0x406d9d, 0x410fdf, no device calls): the
    // full viewport. The recorder files it under the last init's segment (radial's).
    this.r.viewportFull();
  }
  // 0x4018c3 on app+0x5c: the first registered effect of that name (null if the port has
  // none, as the intro's lookup returns 0 for an unknown name)
  findEffect(name) { return this.effects.get(name) ?? null; }
  // 0x40ad80: one active track. clearFlags = the track's p5.
  renderTrack(fx, t, clearFlags) {
    this.r.viewportFull();
    if (clearFlags) this.r.clear(clearFlags & 0xff, 0);
    if (this.f07c === 0) this.r.viewportShow();
    fx.render(fp(t));
  }
}
const fp = Math.fround;
