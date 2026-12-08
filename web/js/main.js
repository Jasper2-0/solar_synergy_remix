// main.js — the page: Synergy remix running on the port, in a browser.
//
// The show is the intro's own: App (show.js) generates the textures from coat's scripts
// and builds the sixteen effects, the Sequencer (sequencer.js) runs the intro's event
// script, every frame goes through the engine into web/js/d3d.js over MiniD3D8. The
// intro's two clocks are one here: its QueryPerformanceCounter is the AudioContext's time
// since the first frame, and the music position it reads (order and row of the block
// that is playing, as waveOut's played position) is the same clock's sample count less
// the output latency (read once, at start).
//
// ?inspect=1 installs the inspector adapter (tools/inspect/ADAPTER.md) instead of the
// title card: render() replays the show from frame 0 on the recorder's stepped clock
// (frame f at 16667·f µs, music samples floor(16667·f · 0.0441): exact on all 7,510
// recorded frames), so a sample is a pure function of its time, as the contract demands.
import { D3DDevice } from './d3d.js';
import { App } from './show.js';
import { EFFECTS } from './effects/index.js';
import { Sequencer, parseScript } from './sequencer.js';
import { BLOCK_SAMPLES, loadXM, Player } from './xmplayer.js';
import { XmPlayer } from './shared/xm.js';

const Q = new URLSearchParams(location.search);
const INSPECT = Q.has('inspect');
// THE REMASTER IS THE LIVE DEFAULT (owner's decision 2026-12-07); `?original` (or
// `?quality=original`, the spelling the tools key on) is the intro as it was. A measured
// page (?inspect) is the original unless it asks for the remaster (`&remaster=1`), so no
// gate, sweep or baseline changes meaning. The remaster changes only what App's and the
// device's options reach (show.js): the gates run their defaults, the intro's.
//   wide       the show's 16:9 band is the whole display: no letterbox bars
//   ?render=   native (default): the band at the display's device pixels, the device's
//              render scale = width / 800; a number s: 800s x 450s (s = 1 is the wide-crop
//              gate's: the original frame, cropped, byte for byte)
//   rtSize     radial's render target (credits): native, as wide as the largest of its
//              billboards on screen; at ?render=s, 256 s
const AUTHENTIC = Q.has('original') || Q.get('quality') === 'original';
const REMASTER = !AUTHENTIC && (!INSPECT || Q.get('remaster') === '1');
const RENDER = REMASTER ? (Q.get('render') ?? 'native') : null;
//   ?texscale= 4 (default): the textures generated at 1024x1024 by texgen-hd.js (the same
//              scripts at 4x the resolution; the text from work/baked's glyph bake); 2; 1
//              is the intro's generator, 256x256 (wide-crop compares at 1)
const TEXSCALE = REMASTER ? Number(Q.get('texscale') ?? 4) : 1;
if (![1, 2, 4].includes(TEXSCALE)) throw new Error(`?texscale=${Q.get('texscale')} (1, 2 or 4)`);
//   ?mips=0    the intro's sampling (level 0 only); default: trilinear mips, 8x anisotropy
const MIPS = REMASTER && Q.get('mips') !== '0';
//   ?detail=   3 (default; owner, 2026-12-07): every mesh has 2 vertices between each two of
//              the intro's, which it passes through exactly (engine.js denseN; gate
//              dense-geometry); 4 the finest; 1 the intro's
const DETAIL = REMASTER ? Number(Q.get('detail') ?? 3) : 1;
//   ?aa=0      the intro's aliased edges; default: a multisampled canvas, and radial's
//              render target drawn with 2x multisampling (MiniD3D8 opts.samples; owner,
//              2026-12-07: 2x is enough). The canvas's own antialias has no sample count.
const AA = REMASTER && Q.get('aa') !== '0';
//   ?logo=0    the end logo as generated (1024, the intro's framing); default: the baked one,
//              script #9 at 8x on a canvas twice the intro's, framed to fit (bake-logo.mjs)
const LOGO = REMASTER && TEXSCALE > 1 && Q.get('logo') !== '0';
// ?music=intro: the remaster with the intro's own player. By default the remaster (live)
// plays the song through the repo's FT2 replayer, shared/xm.js (owner, 2026-12-08); the
// original and every measured page keep the intro's player, which music-vs-oracle holds.
const MUSIC = REMASTER && !INSPECT && Q.get('music') !== 'intro' ? 'ft2' : 'intro';
const LOGO_META = new URL('../../work/baked/logo-hd.json', import.meta.url);
// decoded and prepared (texprep.js: mips, RGBA) in a texture worker: the main thread uploads
async function bakedLogo() {
  const meta = await (await fetch(LOGO_META)).json();
  const levels = await new Promise((resolve, reject) => {
    const w = new Worker(new URL('./texgen-worker.js', import.meta.url), { type: 'module' });
    w.onerror = (e) => reject(new Error(`logo worker: ${e.message}`));
    w.onmessage = ({ data }) => { w.terminate(); resolve(data.levels); };
    w.postMessage({ id: 0, logo: new URL(meta.file, LOGO_META).href, prepare: { mips: REMASTER && MIPS } });
  });
  return { levels, billboard: meta.fit.billboard };
}
let logo = null;
if (![1, 2, 3, 4].includes(DETAIL)) throw new Error(`?detail=${Q.get('detail')} (1 to 4)`);
document.documentElement.dataset.version = REMASTER ? 'remaster' : 'original';
document.documentElement.dataset.music = MUSIC;
const QPC_BASE = 1000000n, QPF = 1e6;
const FRAME_US = 16667, RATE = 44100, BLOCKS = 6400;
const DATA = new URL('../../work/extracted/intro-data.json', import.meta.url);
const TEXGEN = new URL('../../work/verify/oracle-texgen.json', import.meta.url);
const GLYPHS_HD = new URL('../../work/baked/glyphs-1024.json', import.meta.url);
const html = document.documentElement, $ = (id) => document.getElementById(id);
if (INSPECT || navigator.webdriver) html.classList.add('headless');
if (INSPECT) $('launch')?.remove();
// the poster (index.html) is presentation: a harness page renders on a bare canvas
if (INSPECT) $('poster')?.remove();

// the display, sized before anything is fetched (nothing reads the canvas earlier)
const canvas = $('screen');
// The remaster's aspect: the window's, held between 16:10 and 16:9, both of which fill the
// screen (App showH: the show area 800 x 450..500 in the intro's pixels). A narrower window
// (4:3, 5:4: the original's screens) gets bars above and below the 16:10 picture; a wider
// one (21:9) bars at the sides of the 16:9 picture. ?aspect=16:9|16:10|<w/h> fixes it (a
// numeric ?render= is 16:9 unless ?aspect says otherwise: the gates' fixed frames).
//   ?aspect=   default: the window's, clamped to [16:10, 16:9]
const ASPECT = Q.get('aspect');
function showHeight() {
  let a;
  if (ASPECT) { const [x, y] = ASPECT.split(':').map(Number); a = y ? x / y : x; if (!(a > 0)) throw new Error(`?aspect=${ASPECT}`); }
  else a = RENDER === 'native' ? innerWidth / innerHeight : 16 / 9;
  a = Math.min(16 / 9, Math.max(16 / 10, a));
  return Math.min(500, Math.max(450, Math.round(800 / a)));
}
// the canvas's device-pixel size, and the device's render scale (logical 800-wide units)
function displaySize() {
  if (!REMASTER) return { w: 800, h: 600, scale: 1, showH: 450 };
  const showH = showHeight(), ar = 800 / showH;
  html.style.setProperty('--ar', String(ar));
  if (RENDER !== 'native') { const s = Number(RENDER); if (!(s > 0)) throw new Error(`?render=${RENDER}`); return { w: Math.round(800 * s), h: Math.round(showH * s), scale: s, showH }; }
  const dpr = window.devicePixelRatio || 1, cssW = Math.min(innerWidth, innerHeight * ar);
  const w = Math.max(16, Math.min(4096, Math.round(cssW * dpr)));
  return { w, h: Math.round((w * showH) / 800), scale: w / 800, showH };
}
// radial draws its target onto six billboards of half-size 1.7 + 0.06 i (the largest 2.0)
// at distance 3 (the default camera) through the intro's projection, x scale 1/tan(30 deg):
// the largest spans 2.0 * 2 / 3 / tan(30 deg) / 2 = 1.155 of the band's width. Native: a texel per
// device pixel across it.
function rtSize(d, gl) {
  if (!REMASTER) return 256;
  const want = RENDER === 'native' ? Math.ceil(d.w * 2.0 / 3 / Math.tan(Math.PI / 6)) : Math.round(256 * d.scale);
  return Math.min(want, gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
}
let dev = null, display = null;
function fitCanvas() {
  const d = displaySize();
  if (display && d.w === display.w && d.h === display.h && d.showH === display.showH) return false;
  canvas.width = d.w; canvas.height = d.h; display = d;
  return true;
}
if (REMASTER) { html.classList.add('wide'); fitCanvas(); }

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const gunzip = async (url) => new Uint8Array(await new Response((await fetch(url)).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const status = (s, error = false) => { const e = $('status'); if (e) { e.textContent = s; e.classList.toggle('error', error); } };
window.addEventListener('error', (e) => status(`error: ${e.message}`, true));
window.addEventListener('unhandledrejection', (e) => status(`error: ${e.reason?.message ?? e.reason}`, true));

// ---- the intro's data: scripts, show, XM (extract-web-data.mjs) and the glyph bitmaps the
// text textures are generated from (the texgen oracle's: rendered by the recorder's GDI)
const data = await (await fetch(DATA)).json();
const scripts = data.scripts.map(b64), show = b64(data.show), xm = b64(data.xm);
const tg = await (await fetch(TEXGEN)).json();
const all = await gunzip(new URL(tg.glyphs.file, TEXGEN));
const glyphs = Array.from({ length: tg.glyphs.count }, (_, i) => all.slice(i * 65536, (i + 1) * 65536));
const events = parseScript(show);

// ---- the remaster's textures: texgen-hd.js in workers, one script per job, the heaviest
// first; the text masks from the glyph bake (4x) or the recorded ones upsampled (2x)
// opts.prepare: the live page's; each texture comes back as the levels the device uploads
// (texprep.js), not as pixels, so its swap only uploads (hd.prepared)
async function hdTextures(S, { prepare = false } = {}) {
  const W = 256 * S;
  let masks;
  if (S === 4) {
    const man = await (await fetch(GLYPHS_HD)).json();
    const all = await gunzip(new URL(man.file, GLYPHS_HD));
    masks = Array.from({ length: man.count }, (_, i) => all.slice(i * W * W, (i + 1) * W * W));
  } else {
    masks = glyphs.map((m) => { const o = new Uint8Array(W * W); for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) o[y * W + x] = m[(y / S | 0) * 256 + (x / S | 0)]; return o; });
  }
  // jobs: the loading text (one font record), then the scripts, each with its own masks
  const fontRecords = (sc) => { let n = 0; for (let k = 0; k < sc[1]; k++) if (sc[2 + 9 * k] === 0x10) n++; return n; };
  const jobs = [{ id: 0, script: Uint8Array.of(0, 1, 0x10, 0, 0, 5, 5, 6, 0x50, 2, 0), cost: 0 }];
  let gi = 1;
  scripts.forEach((sc, i) => { jobs.push({ id: i + 1, script: sc, from: gi, cost: sc[1] }); gi += fontRecords(sc); });
  jobs[0].from = 0;
  const order = [...jobs].sort((a, b) => b.cost - a.cost);
  const images = new Array(jobs.length);
  const n = Math.max(1, Math.min(order.length, (navigator.hardwareConcurrency || 4) - 1, 6));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./texgen-worker.js', import.meta.url), { type: 'module' });
    w.onerror = (e) => reject(new Error(`texture worker: ${e.message}`));
    const feed = () => {
      if (next >= order.length) { w.terminate(); resolve(); return; }
      const j = order[next++];
      w.postMessage({ id: j.id, S, script: j.script, glyphs: masks.slice(j.from, j.from + fontRecords(j.script)), ...(prepare ? { prepare: { mips: REMASTER && MIPS } } : {}) });
    };
    w.onmessage = ({ data }) => { images[data.id] = data.levels ?? data.image; done++; if (INSPECT) status(`generating textures… ${done}/${jobs.length}`); feed(); };
    feed();
  })));
  return prepare ? { size: W, prepared: images } : { size: W, images };
}
let hd = null;

// ---- the song position of every block: the player's timing-only twin, Player.fill(true),
// the same ticks without mixing (gate music-worklet: equal to the mixed positions on all
// 6,400 blocks), about 30 ms. The live page and the inspector's stepped clock both read it;
// the sound itself is the AudioWorklet's (xm-worklet.js), live only.
function songPositions(player = 'intro') {
  const info = { order: new Uint16Array(BLOCKS), row: new Uint16Array(BLOCKS) };
  if (player === 'ft2') {
    // the FT2 replayer's own timing (its rows fall 1 to 3 blocks before the intro's, drifting
    // over the song): XmPlayer.skip() advances ticks exactly as render() does, without
    // mixing. The same convention as the intro's: block b's entry is the position once b is
    // mixed.
    const twin = new XmPlayer(xm, RATE);
    for (let b = 0; b < BLOCKS; b++) { twin.skip(BLOCK_SAMPLES); info.order[b] = twin.position; info.row[b] = twin.row; }
    return info;
  }
  const twin = new Player(loadXM(xm));
  for (let b = 0; b < BLOCKS; b++) { twin.fill(true); info.order[b] = twin.blockInfo.order; info.row[b] = twin.blockInfo.row; }
  return info;
}


// a fresh device and a fresh App, loaded and initialised: the state the intro's WinMain has
// when its main loop starts
function boot() {
  dev?.release();
  dev = new D3DDevice(canvas, { preserveDrawingBuffer: INSPECT, ...(REMASTER && MIPS ? { mips: true, anisotropy: 8 } : {}), ...(AA ? { antialias: true, rtSamples: 2 } : {}) });
  dev.mini.setRenderScale(display?.scale ?? 1);
  const app = new App(dev, { fullscreen: true, wide: REMASTER, rtSize: rtSize(display ?? displaySize(), dev.mini.gl), detail: DETAIL, showH: (display ?? displaySize()).showH });
  app.load(scripts, glyphs, hd);
  if (logo) app.upgradeLogo(logo);
  app.initEffects(EFFECTS);
  return app;
}
// the music object the sequencer drives: samples() is the clock's sample count, lag the
// samples between a block's being started and its being heard (the output latency)
function makeMusic(samples, info, lag = 0) {
  return {
    playing: false, startSamples: 0,
    block() { return Math.max(0, Math.min(BLOCKS - 1, Math.floor((samples() - this.startSamples - lag) / BLOCK_SAMPLES))); },
    order() { return info.order[this.block()]; },
    row() { return info.row[this.block()]; },
    load() {}, play() { this.startSamples = samples(); this.playing = true; this.onPlay?.(); },
    stop() { this.playing = false; this.onStop?.(); },
  };
}

if (INSPECT) installInspector();
else live();

// ------------------------------------------------------------------------- live
async function live() {
  status('generating textures…');
  await new Promise((r) => setTimeout(r, 0));
  // the remaster's textures do not hold up the start (owner, 2026-12-07): the show boots on
  // the intro's 256x256 set, generated here at once, and the 1024 set, generated in workers
  // meanwhile, replaces it between frames when it is ready (html[data-textures])
  const app = boot();
  html.dataset.textures = '256';
  let upgrade = null;
  if (TEXSCALE > 1) hdTextures(TEXSCALE, { prepare: true }).then((x) => { upgrade = x; }, (e) => status(`error: ${e.message}`, true));
  let lateLogo = null;
  if (LOGO) bakedLogo().then((x) => { lateLogo = x; }, (e) => status(`error: ${e.message}`, true));
  const applyUpgrade = () => {
    if (upgrade) { app.upgradeTextures(upgrade); html.dataset.textures = String(upgrade.size); upgrade = null; }
    if (lateLogo) { app.upgradeLogo(lateLogo); html.dataset.logo = 'baked'; lateLogo = null; }
  };
  // fullscreen, from the card's button or f, at any time (may be refused in an iframe; the
  // resize handler follows either way)
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  };
  $('fullscreen')?.addEventListener('click', toggleFullscreen);
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
  });
  // the music: the intro's player in an AudioWorklet (xm-worklet.js), mixing as it plays,
  // as the other XM productions run theirs. The song position of every block comes from a
  // timing-only twin here, Player.fill(true): the same ticks without mixing, all 6,400
  // blocks in about 30 ms (gate music-worklet holds it equal to the mixed positions), so the
  // picture's clock never waits on the audio thread.
  const info = songPositions(MUSIC);
  const actx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
  if (!actx.audioWorklet || typeof AudioWorkletNode !== 'function') throw new Error('this browser cannot host the music AudioWorklet');
  await actx.audioWorklet.addModule(new URL('./xm-worklet.js', import.meta.url));
  const node = new AudioWorkletNode(actx, 'synergy-xm-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { moduleBytes: xm, player: MUSIC } });
  node.onprocessorerror = () => status('error: the music worklet stopped', true);
  node.connect(actx.destination);
  status('');
  const start = $('start');
  if (start) { start.disabled = false; start.textContent = 'start'; }
  await new Promise((r) => {
    const go = () => { removeEventListener('keydown', key); r(); };
    const key = (e) => { if (e.key === 'Enter') go(); };
    start?.addEventListener('click', go, { once: true }); addEventListener('keydown', key);
    if (!start) r();
  });
  start?.blur();
  await actx.resume();
  document.body.classList.add('playing');
  const now = () => actx.currentTime, t0 = now();
  const lag = Math.round((actx.outputLatency || actx.baseLatency || 0) * RATE);
  const music = makeMusic(() => Math.floor((now() - t0) * RATE), info, lag);
  music.onPlay = () => node.port.postMessage({ type: 'play' });
  music.onStop = () => node.port.postMessage({ type: 'stop' });
  const qpc = () => QPC_BASE + BigInt(Math.max(0, Math.round((now() - t0) * QPF)));
  const seq = new Sequencer(app, events, music, QPF, QPC_BASE);
  seq.start(QPC_BASE); seq.restartTracks(QPC_BASE);
  // a resized window: a new back buffer between frames (radial's target keeps its size)
  let resized = false;
  if (REMASTER && RENDER === 'native') addEventListener('resize', () => { resized = true; });
  // ---- the debug overlay (` toggles, ?debug starts it shown). js: the main thread's time
  // in this callback (the show's CPU work and the GL calls' encoding; the GPU's work is not
  // in it), so js near the frame interval is CPU-bound and a slow interval with a small js
  // is the GPU or the compositor. The draw counter wraps the device only while shown.
  const dbg = { on: false, el: $('stats'), last: 0, n: 0, js: 0, jsMax: 0, gap: 0, gapMax: 0, draws: 0, t0: performance.now(), orig: null };
  const DRAWS = ['drawElements', 'drawArrays'];       // at the GL level: every path
  const setDebug = (on) => {
    dbg.on = on; document.body.classList.toggle('debug', on);
    if (on && !dbg.orig) {
      dbg.orig = {};
      const gl = dev.mini.gl;
      for (const k of DRAWS) { const f = gl[k]; dbg.orig[k] = f; gl[k] = function (...a) { dbg.draws++; return f.apply(this, a); }; }
    } else if (!on && dbg.orig) { const gl = dev.mini.gl; for (const k of DRAWS) delete gl[k]; dbg.orig = null; }
    dbg.n = dbg.js = dbg.jsMax = dbg.gap = dbg.gapMax = dbg.draws = 0; dbg.t0 = performance.now();
  };
  addEventListener('keydown', (e) => { if (e.code === 'Backquote' || e.key === '`') { e.preventDefault(); setDebug(!dbg.on); } });
  if (Q.has('debug')) setDebug(true);
  const debugFrame = (a, b) => {
    if (dbg.last) { const g = a - dbg.last; dbg.gap += g; if (g > dbg.gapMax) dbg.gapMax = g; }
    dbg.last = a; dbg.n++; dbg.js += b - a; if (b - a > dbg.jsMax) dbg.jsMax = b - a;
    if (b - dbg.t0 < 500) return;
    const n = dbg.n, fps = (1000 * n) / (b - dbg.t0), js = dbg.js / n, gap = dbg.gap / Math.max(1, n - 1);
    const tracks = seq.tracks.filter((t) => t.effect && t.active).map((t) => t.name).join('+') || '-';
    dbg.el.textContent =
      `${fps.toFixed(1)} fps   frame ${gap.toFixed(1)} ms (worst ${dbg.gapMax.toFixed(1)})\n`
      + `js ${js.toFixed(2)} ms/frame (worst ${dbg.jsMax.toFixed(2)})   draws ${Math.round(dbg.draws / n)}/frame\n`
      + `${canvas.width}x${canvas.height}  scale ${(display?.scale ?? 1).toFixed(2)}  ${REMASTER ? 'remaster' : 'original'}  aa ${AA ? 'on, target 2x' : 'off'}  detail ${REMASTER ? DETAIL : 1}  tex ${html.dataset.textures ?? 256}  logo ${html.dataset.logo ?? 'generated'}\n`
      + `music ${MUSIC === 'ft2' ? 'FT2 (shared xm.js)' : "the intro's player"}  order ${music.order()} row ${music.row()}   ${tracks}\n`
      + (js > 0.75 * gap ? 'likely CPU-bound (js fills the frame)' : fps < 55 ? 'likely GPU/compositor-bound (js is small)' : 'keeping up');
    dbg.n = dbg.js = dbg.jsMax = dbg.gap = dbg.gapMax = dbg.draws = 0; dbg.t0 = b;
  };
  const frame = () => {
    const tA = dbg.on ? performance.now() : 0;
    applyUpgrade();
    if (resized) {
      resized = false;
      if (fitCanvas()) { dev.mini.setRenderScale(display.scale); dev.mini.SetRenderTarget(null); app.setShowHeight(display.showH); }
    }
    seq.frame(qpc());
    if (seq.quit) {
      music.stop(); document.body.classList.replace('playing', 'ended');
      // the card comes back with "replay", which reloads: a fresh boot is the one path known
      // to start the show from the intro's initial state
      if (start) { start.textContent = 'replay'; start.addEventListener('click', () => location.reload(), { once: true }); }
      return;
    }
    app.r.present();
    if (dbg.on) debugFrame(tA, performance.now());
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------- inspector
// The recorder's stepped clock: frame f at 16667·f µs. The schedule is the sequencer run
// on it without drawing: a part is a stretch of frames with one set of active tracks.
function installInspector() {
  const S = FRAME_US / 1e6;
  let info = null, cur = null;
  const fresh = () => {
    const app = boot();
    const st = { app, frame: -1 };
    st.music = makeMusic(() => Math.floor((st.frame * FRAME_US * 441) / 10000), info);
    st.seq = new Sequencer(app, events, st.music, QPF, QPC_BASE);
    st.seq.start(QPC_BASE); st.seq.restartTracks(QPC_BASE);
    return st;
  };
  const step = (st, draw = true) => {
    st.frame++;
    st.seq.frame(QPC_BASE + BigInt(st.frame * FRAME_US));
    if (draw) st.app.r.present();
  };
  const active = (seq) => seq.tracks.filter((t) => t.effect && t.active).map((t) => t.name);
  let parts = null;
  const schedule = () => parts;
  async function prepare() {
    if (TEXSCALE > 1) hd = await hdTextures(TEXSCALE);
    if (LOGO) logo = await bakedLogo();
    info = songPositions();
    // the schedule: the show run once on the stepped clock, its active sets per frame
    const st = fresh(), rows = [];
    let last = null;
    while (!st.seq.quit) {
      if (st.frame > 20000) throw new Error('inspector: the show never quit (20,000 frames)');
      step(st);
      const key = active(st.seq).join('+') || '-';
      if (key !== last) { rows.push({ key, f0: st.frame }); last = key; }
    }
    const end = st.frame;
    parts = rows.map((r, i) => {
      const f1 = rows[i + 1]?.f0 ?? end;
      return { name: `${String(i).padStart(2, '0')} ${r.key}`, phase: 0, start: r.f0 * S, dur: (f1 - r.f0) * S, captureStart: r.f0 * S };
    }).filter((p) => p.dur > 0);
    cur = null;
  }
  async function render({ part, local }) {
    const p = parts.find((x) => x.name === part);
    if (!p) throw new Error(`render: no part ${part}`);
    const target = Math.round((p.start + local) / S);
    if (!cur || target < cur.frame) cur = fresh();
    while (cur.frame < target && !cur.seq.quit) step(cur);
    return { frame: cur.frame, showSeconds: cur.frame * S, tracks: active(cur.seq), glError: dev.mini.gl.getError() };
  }
  const state = () => (cur ? { frame: cur.frame, showSeconds: cur.frame * S, tracks: active(cur.seq), block: cur.music.block() } : null);
  // the intro draws its show into the letterboxed band (fullscreen, app+0x7c == 0: the
  // second viewport at y = (600 - 450) / 2, 0x40ca29); the bars are never drawn into
  const frameRect = () => (REMASTER ? { x: 0, y: 0, w: canvas.width, h: canvas.height } : { x: 0, y: 75, w: 800, h: 450 });
  // installed only once the schedule exists: the tools call schedule() as soon as they
  // see window.__demo (tools/inspect/demo.mjs)
  prepare().then(() => {
    window.__demo = { id: 'synergy-remix', schedule, render, state, frameRect, features: {} };
    window.__demoReady = true;
  });
}
