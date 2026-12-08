// sequencer.js — Synergy Remix's show: the event script and the four tracks (app+0x64).
//
// The script (0x425660, parsed by 0x40e521): u8 n; n x {u8 len, name}; n x {type, order,
// row, track, p4, p5}. Events fire on the music's position, order << 16 | row of the
// block PLAYING (0x40f1f6 order, 0x40f213 row; both 0 until the music plays), in script
// order, every event whose key is <= the position (0x40e5ff). Types: 1 trigger, 2 bind,
// 3 off, 4 quit, 5 restart the track's timer, 6 load and play the music, 8 stop the music
// and restart the show timer (7: nothing).
//
// Time is QueryPerformanceCounter: a timer (0x40e7a7) keeps its start count, the counter
// frequency as a double, and its last time as a float, (count - start) / frequency rounded
// once to single (0x40e7bb: fild qword, fdiv qword, at the 24-bit control word). Counts are
// BigInt here.
const fp = Math.fround;
const F = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];

export function parseScript(b) {                       // 0x40e521
  const n = b[0], events = [];
  let p = 1;
  for (let i = 0; i < n; i++) { const l = b[p]; events.push({ name: String.fromCharCode(...b.subarray(p + 1, p + 1 + l)) }); p += 1 + l; }
  for (const e of events) { [e.type, e.order, e.row, e.track, e.p4, e.p5] = b.subarray(p, p + 6); p += 6; }
  return events;
}
export const scriptSize = (b, o = 0) => { const n = b[o]; let p = o + 1; for (let i = 0; i < n; i++) p += 1 + b[p]; return p + 6 * n - o; };

// (count / freq) rounded once to single precision. count: BigInt >= 0, freq: an integer.
export function qpcSeconds(count, freq) {
  const q = Number(count) / freq, f = fp(q);
  // A double-rounding tie: q fell exactly on the midpoint between f and its neighbour. Decide
  // it on the exact quotient (count * 2^k against M * freq, where the midpoint is M / 2^k).
  const lo = f <= q ? f : fp(f - Math.abs(f) * 2 ** -24), hi = f >= q ? f : fp(f + Math.abs(f) * 2 ** -24);
  if (lo === hi || q !== (lo + hi) / 2) return f;
  let M = q, k = 0;
  while (!Number.isInteger(M)) { M *= 2; k++; }
  const c = count * (1n << BigInt(k)), m = BigInt(M) * BigInt(freq);
  if (c > m) return hi;
  if (c < m) return lo;
  return f;                                           // exactly the midpoint: fround's tie-to-even
}

export class Timer {
  constructor(freq) { this.active = 0; this.start = 0n; this.freq = freq; this.time = 0; }   // 0x40e7a7
  begin(qpc) { this.start = qpc; this.active = 1; }                   // 0x40e7e7
  restart(qpc) { this.start = qpc; }                                  // 0x40e7f9
  update(qpc) { if (this.active) this.time = qpcSeconds(qpc - this.start, this.freq); }   // 0x40e7bb
}

// A track (0x14 bytes): +0 active, +4 effect, +8 p4, +0xc p5 (the clear flags), +0x10 timer.
export class Track {
  // 0x40acf3 (constructed by the vector helper 0x40e46e calls): effect 0, a new timer begun
  // now. active, p4 and p5 are not written (heap; HYPOTHESIS: zero — read only after a bind)
  constructor(freq, qpc) { this.active = 0; this.effect = null; this.name = null; this.p4 = 0; this.p5 = 0; this.timer = new Timer(freq); this.timer.begin(qpc); }
  bind(name, effect, p4, p5) { this.name = name; this.effect = effect; if (effect) effect.f0c = p4; this.p4 = p4; this.p5 = p5; }   // 0x40ad4a
}

export class Sequencer {
  // app: { findEffect(name), renderTrack(effect, t, clearFlags), r }; music: { playing,
  // order(), row(), load(name), play(), stop() }; freq: the counter's frequency (QPF);
  // qpc: the count when the tracks are made.
  constructor(app, events, music, freq, qpc) {
    this.app = app; this.events = events; this.music = music;
    this.tracks = Array.from({ length: 4 }, () => new Track(freq, qpc));
    this.main = new Timer(freq);                       // +0x458
    this.next = 0;                                     // +0x4d0
    this.cur = 0; this.prev = 0;                       // +0x45c, +0x460
    this.end = F(0x51ba43b7);                          // +0x4d8 (1e11 s)
    this.quit = false;
  }
  start(qpc) { this.main.begin(qpc); }                 // 0x40e5f4
  restartTracks(qpc) { for (const t of this.tracks) t.timer.restart(qpc); }   // 0x40e719
  // 0x40e5ff: every due event, in order. The position is read once, before the loop.
  dispatch(qpc) {
    const m = this.music;
    const key = m.playing ? ((m.order() << 16) | m.row()) : 0;
    while (this.next !== this.events.length) {
      const e = this.events[this.next];
      if (((e.order << 16) | e.row) > key) break;
      this.next++;
      const tr = this.tracks[e.track];
      this.onEvent?.(this.next - 1, e);
      switch (e.type) {
        case 1:                                        // 0x40ad65: the track timer's last time
          if (!tr.effect) throw new Error(`sequencer: trigger on track ${e.track}, which has no effect`);
          this.onTrigger?.(e, tr.timer.time);
          tr.effect.trigger(e.p5, tr.timer.time);
          break;
        case 2: tr.bind(e.name, this.app.findEffect(e.name), e.p4, e.p5); tr.active = 1; break;
        case 3: tr.active = 0; break;
        case 4: this.quit = true; break;               // PostQuitMessage
        case 5: tr.timer.restart(qpc); break;
        case 6: m.load(e.name); m.play(); break;
        case 8: m.stop(); this.main.restart(qpc); break;
        default: break;
      }
    }
  }
  // 0x40e731: one frame of the show, between BeginScene and EndScene
  frame(qpc) {
    const r = this.app.r;
    r.beginScene();
    this.main.update(qpc);
    this.prev = this.cur; this.cur = this.main.time;
    this.dispatch(qpc);
    if (!(this.cur <= this.end) && !Number.isNaN(this.cur)) { this.quit = true; return; }
    for (const tr of this.tracks) this.renderTrack(tr, qpc);
    r.endScene();
  }
  // 0x40ad80
  renderTrack(tr, qpc) {
    if (!tr.effect || !tr.active) return;
    tr.timer.update(qpc);
    this.onTrack?.(tr);
    this.app.renderTrack(tr.effect, tr.timer.time, tr.p5);
  }
}
