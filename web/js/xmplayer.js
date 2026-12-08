// xmplayer.js — Synergy Remix's music player, transcribed from the intro.
//
// The intro links a stripped MiniFMOD-style XM player: only the effects its song uses
// are compiled in (row: A, C, F, key-off; tick: arpeggio, A; volume column), with an
// FPU mixer that ramps volume over 128 samples and ping-pongs voices to fade a retriggered
// note out. Every function below names the intro routine it transcribes (UPX-unpacked
// image, base 0x400000). Structure offsets are kept in the comments so the code can be
// read against the disassembly.
//
// Arithmetic follows the x87: R() is the precision-control rounding of every stack
// result (24-bit when the thread's control word says so, as Direct3D leaves it), stores
// to float memory are Math.fround, _ftol (0x410c4c) truncates, fistp rounds to nearest
// even. This file has no Web Audio in it: fill() produces the intro's ring blocks.

const F = (bits) => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, bits); return b.getFloat32(0); };
const C_INV255 = F(0x3b808081);      // 0x4125c0
const C_INV256 = F(0x3b800000);      // 0x4125c4
const C_INV2_31 = F(0x30000000);     // 0x4125c8
const C_255 = 255, C_256 = 256;      // 0x4125b8, 0x4125bc
const C_VOL = F(0x31ff0000);         // 0x4125f0
const C_AVIB = F(0x3cc90fd8);        // 0x4125d8
const C_INV768 = F(0x3aaaaaab);      // 0x4125e8
const C_4608 = 4608;                 // 0x4125ec
const C_BPM = F(0x3ecccccd);         // 0x4121d4 (0.4)
const C_MS = F(0x3a83126f);          // 0x4121ec (0.001)
const RATE = 44100;                  // pushed at 0x40c644
const NVOICES = 64;

let R = Math.fround;                 // the x87 precision control in force (see Player.fill)
// Quirks of the intro's player that a natural port would not have. Each is true in the
// port; the music gate switches one off at a time to prove it would notice.
export const quirks = { speedQuotient: true, fracDropsLowBit: true, forwardLoopGuard: true };
export function setPrecision(bits) { R = bits === 24 ? Math.fround : (x) => x; }
// Which precision mixes block n. Play (0x40efbe) pre-fills the whole ring on the MAIN
// thread, after CreateDevice left its control word at 24-bit (0x007f); every block after
// is mixed by the music thread (0x40edb8), which runs at a new thread's 53-bit (0x027f).
// Measured per block by the recorder; held by the music gate.
export const PREFILL_BLOCKS = 100;
export const precisionForBlock = (n) => (n < PREFILL_BLOCKS ? 24 : 53);
const ftol = (x) => Math.trunc(x) | 0;
const fistp = (x) => { const f = Math.floor(x), d = x - f; return (d > 0.5 || (d === 0.5 && (f & 1))) ? f + 1 : f; };

// ---- the module, 0x4105b0 (loader) --------------------------------------------------
function reader(bytes) {
  let p = 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    get pos() { return p; }, seek(o) { p = o; }, skip(n) { p += n; },
    u8() { return bytes[p++] ?? 0; }, u16() { const v = p + 2 <= bytes.length ? dv.getUint16(p, true) : 0; p += 2; return v; },
    u32() { const v = p + 4 <= bytes.length ? dv.getUint32(p, true) : 0; p += 4; return v; },
    bytes(n) { const o = new Uint8Array(n); o.set(bytes.subarray(p, Math.min(p + n, bytes.length))); p += n; return o; },
  };
}
const EMPTY_SAMPLE = () => ({ buf: null, length: 0, loopStart: 0, loopLen: 0, volume: 0, finetune: 0, pan: 0, bits: 0, loopMode: 0, relNote: 0 });

export function loadXM(bytes) {
  const r = reader(bytes);
  const id = String.fromCharCode(...bytes.subarray(0, 17));
  if (id !== 'Extended Module: ') throw new Error('not an XM');
  r.seek(0x3c);
  const headerSize = r.u32();
  const m = {
    songLength: r.u16(), restart: r.u16(), numChannels: r.u16(),          // +0x10 +0x12 +0x14
    globalVolInit: 0x40,                                                  // +0x128
  };
  const numPatternsHdr = r.u16();
  m.numInsts = r.u16(); m.flags = r.u16(); m.defaultSpeed = r.u16(); m.defaultBpm = r.u16(); // +0x20..+0x26
  m.orders = r.bytes(256);                                                // +0x28
  r.seek(headerSize + 0x3c);
  // +0x18: one past the highest pattern the order list uses (all 256 entries are scanned
  // up to songLength)
  let used = 0;
  for (let i = 0; i < m.songLength; i++) if (m.orders[i] >= used) used = m.orders[i] + 1;
  const numPatterns = Math.max(used, numPatternsHdr);
  m.patterns = [];
  for (let k = 0; k < numPatternsHdr; k++) {
    r.u32(); r.u8();                                                      // header length, packing type: not used
    const rows = r.u16(), packed = r.u16();
    const data = new Uint8Array(m.numChannels * rows * 5);
    if (packed > 0) {
      for (let i = 0, q = 0; i < m.numChannels * rows; i++, q += 5) {
        const b = r.u8();
        if (b & 0x80) {
          if (b & 1) data[q] = r.u8();
          if (b & 2) data[q + 1] = r.u8();
          if (b & 4) data[q + 2] = r.u8();
          if (b & 8) data[q + 3] = r.u8();
          if (b & 0x10) data[q + 4] = r.u8();
        } else {
          if (b) data[q] = b;
          data.set(r.bytes(4), q + 1);
        }
        if (data[q] === 0x61) data[q] = 0xff;                             // key off
        if (data[q + 1] > 0x80) data[q + 1] = 0;
      }
    }
    m.patterns.push({ rows, data });
  }
  for (let k = numPatternsHdr; k < numPatterns; k++) m.patterns.push({ rows: 64, data: new Uint8Array(m.numChannels * 64 * 5) });
  m.insts = [];
  for (let k = 0; k < m.numInsts; k++) {
    const start = r.pos, size = r.u32();
    r.skip(0x17);
    const ns = r.u16();
    if (ns > 16) throw new Error('instrument with more than 16 samples');
    const inst = { numSamples: ns, samples: [], keymap: new Uint8Array(96), volEnv: new Uint16Array(24), panEnv: new Uint16Array(24),
      numVolPts: 0, numPanPts: 0, volSustain: 0, volLoopStart: 0, volLoopEnd: 0, panSustain: 0, panLoopStart: 0, panLoopEnd: 0,
      volType: 0, panType: 0, vibType: 0, vibSweep: 0, vibDepth: 0, vibRate: 0, fadeout: 0 };
    if (ns > 0) {
      r.u32();
      inst.keymap = r.bytes(96);                                          // +0x44
      const ve = r.bytes(48), pe = r.bytes(48);                           // +0xa4, +0xf4
      inst.volEnv = new Uint16Array(ve.buffer.slice(0)); inst.panEnv = new Uint16Array(pe.buffer.slice(0));
      const q = r.bytes(16);                                              // +0x144..+0x153
      [inst.numVolPts, inst.numPanPts, inst.volSustain, inst.volLoopStart, inst.volLoopEnd, inst.panSustain,
        inst.panLoopStart, inst.panLoopEnd, inst.volType, inst.panType, inst.vibType, inst.vibSweep, inst.vibDepth, inst.vibRate] = q;
      inst.fadeout = ((q[14] | (q[15] << 8)) << 1) & 0xffff;              // shl word [+0x152]
      if (inst.numVolPts < 2) inst.volType = 0;
      if (inst.numPanPts < 2) inst.panType = 0;
      r.seek(start + size);
      for (let s = 0; s < ns; s++) {
        const smp = EMPTY_SAMPLE();
        smp.length = r.u32(); smp.loopStart = r.u32(); smp.loopLen = r.u32();
        smp.volume = r.u8(); smp.finetune = (r.u8() << 24) >> 24;
        smp.loopMode = 1; smp.bits = 8;
        const type = r.u8();
        if (type & 1) smp.loopMode = 2;
        if (type & 2) smp.loopMode = 4;
        if (type & 0x10) smp.bits = 16;
        if (smp.loopMode & 1) { smp.loopStart = 0; smp.loopLen = smp.length; }
        if (smp.bits === 16) { smp.length >>>= 1; smp.loopStart >>>= 1; smp.loopLen >>>= 1; }
        if (smp.loopLen === 0) { smp.loopStart = 0; smp.loopLen = smp.length; smp.loopMode = 1; }
        smp.pan = r.u8();
        smp.relNote = r.u8();
        r.skip(0x17);
        inst.samples.push(smp);
      }
    } else r.seek(start + size);
    for (let s = 0; s < ns; s++) {
      const smp = inst.samples[s];
      if (!smp.length) continue;
      const bytesLen = (smp.bits * smp.length) >>> 3;
      const raw = r.bytes(bytesLen);
      const buf = new Int16Array(smp.length + 8);                         // calloc(2*len + 16)
      if (smp.bits === 8) for (let i = 0; i < smp.length; i++) buf[i] = raw[i] << 8;
      else for (let i = 0; i < smp.length; i++) buf[i] = raw[2 * i] | (raw[2 * i + 1] << 8);
      smp.bits = 16;
      let acc = 0;                                                        // delta decoding, 0x410b65
      for (let i = 0; i < smp.length; i++) { acc = (acc + (buf[i] & 0xffff)) & 0xffff; buf[i] = acc; }
      // the interpolation guard sample, 0x410b77: a bidi loop repeats its last sample; a
      // forward loop writes its FIRST sample after its end (over real data when the loop
      // ends early)
      if (smp.loopMode === 4) buf[smp.loopStart + smp.loopLen] = buf[smp.loopStart + smp.loopLen - 1];
      else if (smp.loopMode === 2 && quirks.forwardLoopGuard) buf[smp.loopStart + smp.loopLen] = buf[smp.loopStart];
      smp.buf = buf;
    }
    m.insts.push(inst);
  }
  m.end = r.pos;
  return m;
}

// ---- the player state ---------------------------------------------------------------
function newVoice(i) {
  return { index: i, vol: 0, freq: 0, pan2: 0, vol2: 0, pan: 0, offset: 0, sample: null, lvol: 0, rvol: 0,
    pos: 0, frac: 0, speedLo: 0, speedHi: 1, dir: 0, lastL: 0, lastR: 0, rampL: 0, rampR: 0, rampDL: 0, rampDR: 0, rampCount: 0 };
}
function newChannel() {
  return { note: 0, flags: 0, voice: null, sample: null, period: 0, volume: 0, pan: 0, volDelta: 0, freqDelta: 0,
    envVolTick: 0, envVolPos: 0, envVolFrac: 0, envVol: 0, envVolDelta: 0, envVolStop: 0,
    envPanTick: 0, envPanPos: 0, envPanFrac: 0, envPan: 0, envPanDelta: 0, envPanStop: 0,
    fadeout: 0, avPos: 0, avSweep: 0, keyoff: 0, inst: 0, realNote: 0, target: 0, lastFx: 0, volSlide: 0,
    portaTarget: 0, portaSpeed: 0, vibPos: 0, vibSpeed: 0, vibDepth: 0, tremPos: 0, c92: 0, waveCtrl: 0 };
}
const EMPTY_INST = { numSamples: 0, samples: [], keymap: new Uint8Array(96), volEnv: new Uint16Array(24), panEnv: new Uint16Array(24),
  numVolPts: 0, numPanPts: 0, volSustain: 0, volLoopStart: 0, volLoopEnd: 0, panSustain: 0, panLoopStart: 0, panLoopEnd: 0,
  volType: 0, panType: 0, vibType: 0, vibSweep: 0, vibDepth: 0, vibRate: 0, fadeout: 0 };

export const BLOCK_SAMPLES = (((RATE * 5 * 4 / 1000) | 0) + 3) & ~3;   // 0x40eb81: 884
export const RING_BLOCKS = ((1000 / 20) | 0) * 2;                      // 0x40ebbb: 100

export class Player {
  constructor(module) {
    this.m = module;
    this.emptySample = EMPTY_SAMPLE();
    // 0x40eaee (init): voices zeroed, index i, +0x34 = 1
    this.voices = Array.from({ length: NVOICES }, (_, i) => newVoice(i));
    this.blocksMixed = 0;
    this.precisionOverride = null;                                   // tests only: force one precision
    setPrecision(24);                                                // init and play run on the main thread
    this.invRate = Math.fround(R(1 / RATE));                         // 0x42e400
    this.rampLen = ((RATE << 7) / 44100) | 0;                        // 0x427474: 128
    this.rampInv = Math.fround(1 / this.rampLen);                    // 0x427478
    this.play();
  }
  // 0x40efbe
  play() {
    const m = this.m;
    m.globalVol = m.globalVolInit;                                    // +0x12c
    m.nextOrder = -1; m.nextRow = -1;                                 // +0x150 +0x14c
    m.speed = m.defaultSpeed;                                         // +0x138
    m.row = 0; m.order = 0; m.left = 0; m.tick = 0; m.patDelay = 0; m.time = 0;
    this.setBPM(m.defaultBpm);
    this.ch = Array.from({ length: m.numChannels }, (_, k) => { const c = newChannel(); c.voice = this.voices[k]; return c; });
    this.block = 0;
  }
  // 0x40ee60
  setBPM(bpm) {
    const m = this.m;
    m.bpm = bpm;
    m.samplesPerTick = ftol(R(R(R(1000 / R(bpm * C_BPM)) * RATE) * C_MS));
  }

  // 0x4104fc: one tick
  tick() {
    const m = this.m;
    if (m.tick === 0) {
      if (m.nextOrder >= 0) m.order = m.nextOrder;
      if (m.nextRow >= 0) m.row = m.nextRow;
      this.updateRow();
      if (m.nextRow === -1) {
        m.nextRow = m.row + 1;
        if (m.nextRow >= m.patterns[m.orders[m.order]].rows) {
          m.nextOrder = m.order + 1;
          if (m.nextOrder >= m.songLength) m.nextOrder = m.restart;
          m.nextRow = 0;
        }
      }
    } else this.updateTick();
    m.tick++;
    if (m.tick >= m.speed + m.patDelay) { m.patDelay = 0; m.tick = 0; }
  }
  // 0x40ff6f: the row
  updateRow() {
    const m = this.m;
    m.nextOrder = -1; m.nextRow = -1;
    const pat = m.patterns[m.orders[m.order]];
    let q = m.row * m.numChannels * 5;
    for (let k = 0; k < m.numChannels; k++, q += 5) {
      const c = this.ch[k], d = pat.data;
      const note = d[q], instB = d[q + 1], vol = d[q + 2], fx = d[q + 3], param = d[q + 4];
      const porta = fx === 3 || fx === 5;
      if (instB && !porta) c.inst = instB - 1;
      if (note && note !== 0xff && !porta) c.note = note - 1;
      let inst, sample;
      if (c.inst >= m.numInsts) { this.emptySample.buf = null; inst = EMPTY_INST; sample = this.emptySample; }
      else {
        inst = m.insts[c.inst];
        const kk = inst.keymap[c.note];
        sample = kk >= 16 ? this.emptySample : (inst.samples[kk] ?? this.emptySample);   // unused slots hold the empty sample
        if (!porta) c.sample = sample;
      }
      if (c.lastFx === 7 && fx !== 7) c.volume = (c.volume + c.volDelta) | 0;   // tremolo's leftover
      c.volDelta = 0; c.flags = 0; c.lastFx = fx;
      if (note && note !== 0xff) {
        c.realNote = (sample.relNote + note - 1) & 0xff;
        if (m.flags & 1) c.target = (-(c.realNote << 6) - ((sample.finetune - (sample.finetune >> 31)) >> 1) + 0x1e00) | 0;
        if (!porta) c.period = c.target;
        c.flags = 8;
      }
      c.freqDelta = 0;
      c.flags |= 3;
      if (instB) this.resetInstrument(c, sample);                   // 0x40fef1
      if (vol) this.volumeColumn(c, vol);                            // 0x40fbe5
      if (note === 0xff || fx === 0x14) c.keyoff = 1;
      this.envelopes(c, inst, true);
      switch (fx) {
        case 0x0a: if (param) c.volSlide = param; break;
        case 0x0c: c.flags |= 2; c.volume = param; break;
        case 0x0f: if (param < 0x20) m.speed = param; else this.setBPM(param); break;
        default: break;
      }
      this.autoVibrato(c, inst);                                     // 0x40fa02
      this.updateVoice(c, sample);                                   // 0x40fcdb
    }
  }
  // the envelope and fade-out part shared by 0x40ff6f and 0x41026d
  envelopes(c, inst, onRow) {
    if (inst.volType & 1) {
      if (!c.envVolStop) this.envelope(c, 'Vol', inst.volType, inst.numVolPts, inst.volEnv, inst.volLoopEnd, inst.volLoopStart, inst.volSustain, 2);
    } else if (onRow && c.keyoff) c.envVol = 0;                     // only the row does this (0x410168)
    if ((inst.panType & 1) && !c.envPanStop) this.envelope(c, 'Pan', inst.panType, inst.numPanPts, inst.panEnv, inst.panLoopEnd, inst.panLoopStart, inst.panSustain, 4);
    if (c.keyoff) { c.fadeout = (c.fadeout - inst.fadeout) | 0; if (c.fadeout < 0) c.fadeout = 0; c.flags |= 2; }
  }
  // 0x41026d: the ticks after the first
  updateTick() {
    const m = this.m;
    const pat = m.patterns[m.orders[m.order]];
    let q = m.row * m.numChannels * 5;
    for (let k = 0; k < m.numChannels; k++, q += 5) {
      const c = this.ch[k], d = pat.data;
      let inst, sample;
      if (c.inst >= m.numInsts) { this.emptySample.buf = null; inst = EMPTY_INST; sample = this.emptySample; }
      else {
        inst = m.insts[c.inst];
        const kk = inst.keymap[c.note];
        sample = kk < 16 && inst.samples[kk] ? inst.samples[kk] : this.emptySample;
      }
      const vol = d[q + 2], fx = d[q + 3], param = d[q + 4];
      c.volDelta = 0; c.freqDelta = 0; c.flags = 0;
      this.envelopes(c, inst, false);
      const lo = vol & 0xf;
      switch (vol >> 4) {
        case 0x6: c.volume = (c.volume - lo) | 0; if (c.volume < 0) c.volume = 0; c.flags |= 2; break;
        case 0x7: c.volume = (c.volume + lo) | 0; if (c.volume > 0x40) c.volume = 0x40; c.flags |= 2; break;
        case 0xd: c.pan = (c.pan - lo) | 0; c.flags |= 4; break;
        case 0xe: c.pan = (c.pan + lo) | 0; c.flags |= 4; break;
        default: break;
      }
      if (fx !== 0) {
        if (fx === 0x0a) {
          const hi = c.volSlide >> 4, l = c.volSlide & 0xf;
          if (hi) { c.volume += hi; if (c.volume > 0x40) c.volume = 0x40; }
          else if (l) { c.volume -= l; if (c.volume < 0) c.volume = 0; }
          c.flags |= 2;
        }
      } else if (param > 0) {                                          // arpeggio
        const rem = m.tick % 3;
        if (rem === 1) { if (m.flags & 1) c.freqDelta = (param >> 4) << 6; }
        else if (rem === 2) { if (m.flags & 1) c.freqDelta = (param & 0xf) << 6; }
        c.flags |= 1;
      }
      this.autoVibrato(c, inst);
      this.updateVoice(c, sample);
    }
  }
  // 0x40fef1
  resetInstrument(c, sample) {
    c.volume = sample.volume; c.pan = sample.pan;
    c.envVol = 0x40; c.envVolPos = 0; c.envVolTick = 0; c.envVolDelta = 0;
    c.envPan = 0x20; c.envPanPos = 0; c.envPanTick = 0; c.envPanDelta = 0;
    c.keyoff = 0; c.fadeout = 0x10000; c.envVolStop = 0; c.envPanStop = 0; c.avSweep = 0; c.avPos = 0;
    if ((c.waveCtrl & 0xf) < 4) c.vibPos = 0;
    if ((c.waveCtrl & 0xf0) < 0x40) c.tremPos = 0;
    c.flags |= 6; c.c92 = 0;
  }
  // 0x40fbe5: the volume column on the row
  volumeColumn(c, v) {
    if (v >= 0x10 && v <= 0x50) { c.flags |= 2; c.volume = v - 0x10; return; }
    const lo = v & 0xf;
    switch ((v >> 4) - 6) {
      case 0: case 2: c.volume -= lo; if (c.volume < 0) c.volume = 0; c.flags |= 2; break;   // 0x40fc22
      case 1: case 3: c.volume += lo; if (c.volume > 0x40) c.volume = 0x40; c.flags |= 2; break; // 0x40fc33
      case 4: c.vibSpeed = lo; break;
      case 5: c.vibDepth = lo; break;
      case 6: c.pan = lo << 4; c.flags |= 4; break;
      case 7: c.pan -= lo; c.flags |= 4; break;
      case 8: c.pan += lo; c.flags |= 4; break;
      case 9: if (lo) c.portaSpeed = (lo << 4) & 0xff; c.portaTarget = c.target; c.flags &= ~8; break;
      default: break;
    }
  }
  // 0x40faf3: one envelope step. which = 'Vol' | 'Pan'
  envelope(c, which, type, numPts, pts, loopEnd, loopStart, sustain, flag) {
    const P = 'env' + which;
    let pos = c[P + 'Pos'];
    if (pos < numPts) {
      if (c[P + 'Tick'] === pts[2 * pos]) {
        if ((type & 4) && pos === loopEnd) { c[P + 'Pos'] = loopStart; c[P + 'Tick'] = pts[2 * loopStart]; }
        pos = c[P + 'Pos'];
        const x0 = pts[2 * pos], y0 = pts[2 * pos + 1], x1 = pts[2 * pos + 2] ?? 0, y1 = pts[2 * pos + 3] ?? 0;
        if (pos === numPts - 1) { c[P] = y0; c[P + 'Stop'] = 1; c.flags |= flag; return; }
        if ((type & 2) && pos === sustain && !c.keyoff) { c[P] = y0; c.flags |= flag; return; }
        const dx = x1 - x0;
        c[P + 'Delta'] = dx ? (((y1 << 16) - (y0 << 16)) / dx) | 0 : 0;
        c[P + 'Frac'] = y0 << 16;
        c[P + 'Pos'] = pos + 1;
      } else c[P + 'Frac'] = (c[P + 'Frac'] + c[P + 'Delta']) | 0;
    }
    c[P] = c[P + 'Frac'] >> 16;
    c[P + 'Tick']++;
    c.flags |= flag;
  }
  // 0x40fa02
  autoVibrato(c, inst) {
    let d;
    switch (inst.vibType) {
      case 0: d = ftol(R(Math.sin(R(c.avPos * C_AVIB)) * 64)); break;
      case 1: d = c.avPos >= 0x80 ? -0x40 : 0x40; break;
      case 2: d = (0x80 - ((c.avPos + 0x80) % 0x100)) >> 1; break;
      case 3: d = (0x80 - ((0x180 - c.avPos) % 0x100)) >> 1; break;
      default: throw new Error('auto-vibrato type > 3 (0x40fa90 reads a pointer)');
    }
    let e = Math.imul(inst.vibDepth, d);
    if (inst.vibSweep) e = (Math.imul(c.avSweep, e) / inst.vibSweep) | 0;
    c.freqDelta = (c.freqDelta + (e >> 6)) | 0;
    c.avSweep++;
    if (c.avSweep > inst.vibSweep) c.avSweep = inst.vibSweep;
    c.avPos += inst.vibRate;
    if (c.avPos > 0xff) c.avPos -= 0x100;
    c.flags |= 1;
  }
  // 0x40fcdb
  updateVoice(c, sample) {
    let v = c.voice;
    if (((c.period + c.freqDelta) | 0) === 0) c.flags &= ~1;
    if (c.flags & 8) {
      if (v.sample) {
        const j = v.index < 32 ? v.index + 32 : v.index - 32;
        const nv = this.voices[j];
        Object.assign(nv, v); nv.index = j;
        v.vol2 = 0; v.vol = 0; v.lvol = 0; v.rvol = 0;
        v = nv; c.voice = nv;
      }
      v.sample = sample;
      if ((v.offset >>> 0) >= ((sample.loopStart + sample.loopLen) >>> 0)) v.offset = 0;
      v.frac = 0; v.pos = v.offset; v.dir = 1; v.offset = 0; v.rampL = 0; v.rampR = 0; v.rampCount = 0;
    }
    if (c.flags & 2) {
      const vol = ftol(R(R(R(R((c.volDelta + c.volume) * c.envVol) * c.fadeout) * this.m.globalVol) * C_VOL));
      v.vol2 = vol; v.vol = vol;
      v.lvol = (Math.imul(v.pan, vol) / 255) | 0;
      v.rvol = (Math.imul(255 - v.pan, vol) / 255) | 0;
    }
    if (c.flags & 4) {
      const a = Math.abs(c.pan - 128), t = ((128 - a) / 32) | 0;
      let p = (Math.imul(t, c.envPan - 32) + c.pan) | 0;
      if (p < 0) p = 0;
      if (p > 255) p = 255;
      v.pan = p; v.pan2 = p;
      v.lvol = (Math.imul(v.vol2, p) / 255) | 0;
      v.rvol = (Math.imul(255 - p, v.vol2) / 255) | 0;
    }
    if (c.flags & 1) {
      let f;
      if (this.m.flags & 1) f = ftol(R(Math.pow(2, R(R(R(C_4608 - c.period) + c.freqDelta) * C_INV768)) * 8363));
      else f = (0xda7600 / ((c.period + c.freqDelta) | 0)) | 0;
      v.freq = f;
      if (f < 100) f = 100;
      // two `div`s (0x40fecb): the second divides edx:eax = remainder:QUOTIENT, so the
      // quotient leaks into the fraction's low bits
      const qh = Math.floor(f / RATE), rem = f - qh * RATE;
      v.speedHi = qh;
      v.speedLo = Math.floor((rem * 4294967296 + (quirks.speedQuotient ? qh : 0)) / RATE) >>> 0;
    }
    if (c.flags & 0x20) { v.frac = 0; v.pos = 0; v.offset = 0; }
  }

  // 0x40ec40: mix one ring block. Returns Int16Array(2 * BLOCK_SAMPLES), interleaved L R.
  // silent (not the intro's: the page's timing-only twin, main.js, as zilog keeps one): the
  // same ticks, sample counts and clock, no mixing; returns null. The song position after
  // each block (blockInfo) is the mixed one's: gate music-worklet holds all 6,400 blocks.
  fill(silent = false) {
    setPrecision(this.precisionOverride ?? precisionForBlock(this.blocksMixed));
    this.blocksMixed++;
    const m = this.m, n = BLOCK_SAMPLES;
    const mix = silent ? null : new Float32Array(2 * n);
    let done = 0, left = m.left;
    while (done < n) {
      if (left === 0) { this.tick(); left = m.samplesPerTick; }
      let len = left;
      if (done + len > n) len = n - done;
      if (!silent) this.mix(mix, done, len);
      done += len; left -= len;
      m.time += ftol(R(R(len * this.invRate) * 1000));
    }
    m.left = left;
    if (silent) { this.blockInfo = { order: m.order, row: m.row, time: m.time }; this.block = (this.block + 1) % RING_BLOCKS; return null; }
    const out = new Int16Array(2 * n);
    for (let i = 0; i < 2 * n; i++) {                                 // 0x40f9a9
      let s = fistp(mix[i]);
      out[i] = s < -32768 ? -32768 : s > 32767 ? 32767 : s;
    }
    this.blockInfo = { order: m.order, row: m.row, time: m.time };
    this.block = (this.block + 1) % RING_BLOCKS;
    return out;
  }

  // 0x40f348: the mixer. mix[] holds floats, two per sample, from sample index `at`.
  mix(mix, at, len) {
    const g = new DataView(new ArrayBuffer(8));                       // 0x427460, 0x427464: float or int
    for (let vi = 0; vi < NVOICES; vi++) {
      const v = this.voices[vi];
      let edi = at;                                                    // 0x427438, in samples
      const end = at + len;                                            // 0x427434
      if (!v.sample) continue;
      let remaining = len;
      for (;;) {                                                       // 0x40f3c8
        const s = v.sample, buf = s.buf;
        let endFlag = 0;
        // samples until the loop end (or start, backwards), 0x40f3db
        let hi, lo;
        if (v.dir === 1) { lo = (-v.frac) >>> 0; hi = ((s.loopStart + s.loopLen - v.pos) - (v.frac ? 1 : 0)) >>> 0; }
        else { lo = v.frac >>> 0; hi = (v.pos - s.loopStart) >>> 0; }
        if (hi < 0x1000000) {
          const num = hi * 16777216 + (lo >>> 8);                      // shrd/shr by 8: < 2^48
          const den = (((v.speedHi << 24) | ((v.speedLo >>> 8) & 0xffffff)) >>> 0);
          let q = Math.floor(num / den); let r = num - q * den;
          if (r < 0) { q--; r += den; } else if (r >= den) { q++; r -= den; }
          if (q >= 4294967296) throw new Error('mixer divide overflow (#DE in the intro)');
          if (r) q++;
          if (q <= remaining) { remaining = q; endFlag = 1; }
        }
        // the volume ramp, 0x40f445
        const saved = remaining;
        let rampCount = 0, dL = 0, dR = 0;
        if (v.rampCount !== 0 && v.lvol === v.lastL && v.rvol === v.lastR) {
          rampCount = v.rampCount; dL = v.rampDL; dR = v.rampDR;
        } else {
          v.lastL = v.lvol;
          let t = (v.lvol - (v.rampL >>> 8)) | 0;
          if (t !== 0) { dL = Math.fround(R(R(t * C_INV255) * this.rampInv)); v.rampDL = dL; rampCount = this.rampLen; }
          v.lastR = v.rvol;
          t = (v.rvol - (v.rampR >>> 8)) | 0;
          if (t !== 0) { dR = Math.fround(R(R(t * C_INV255) * this.rampInv)); v.rampDR = dR; rampCount = this.rampLen; }
        }
        if (rampCount > 0) { v.rampCount = rampCount; if (remaining > rampCount) remaining = rampCount; }
        const volR = Math.fround(R(v.rvol * C_INV255)), volL = Math.fround(R(v.lvol * C_INV255));
        g.setFloat32(4, Math.fround(R(R(v.rampR * C_INV256) * C_INV255)), true);
        g.setFloat32(0, Math.fround(R(R(v.rampL * C_INV256) * C_INV255)), true);
        let spLo = v.speedLo >>> 0, spHi = v.speedHi | 0;
        let frac = v.frac >>> 0, pos = v.pos | 0;
        if (v.dir !== 1) { const l = ((~spLo) >>> 0) + 1; spHi = ((~spHi) + (l > 0xffffffff ? 1 : 0)) | 0; spLo = l >>> 0; }
        const S = (i) => (buf ? (buf[i] | 0) : 0);
        const drop = quirks.fracDropsLowBit;                           // shr ebp ... add ebp,ebp: bit 0 lost
        let count = remaining;
        if (rampCount === 0) {
          for (let k = count >>> 1; k > 0; k--) {                         // 0x40f611, two samples a turn
            for (let u = 0; u < 2; u++) {
              const f31 = frac >>> 1;
              const s0 = S(pos), s1 = S(pos + 1);
              const t = drop ? (f31 << 1) >>> 0 : frac;
              const nf = t + spLo; frac = nf >>> 0; pos = (pos + spHi + (nf > 0xffffffff ? 1 : 0)) | 0;
              const fr = R(f31 * C_INV2_31);
              const ip = R(s0 + R(R(s1 - s0) * fr));
              const o = 2 * edi;
              mix[o] = Math.fround(R(ip * volL) + mix[o]);
              mix[o + 1] = Math.fround(R(ip * volR) + mix[o + 1]);
              edi++;
            }
          }
          count &= 1;
        }
        if (count) {                                                    // 0x40f742: the ramped loop
          let vL = g.getFloat32(0, true), vR = g.getFloat32(4, true);
          const rdL = rampCount === 0 ? 0 : dL, rdR = rampCount === 0 ? 0 : dR;
          for (let k = count; k > 0; k--) {
            const f31 = frac >>> 1;
            const s0 = S(pos), s1 = S(pos + 1);
            const t = drop ? (f31 << 1) >>> 0 : frac;
            const nf = t + spLo; frac = nf >>> 0; pos = (pos + spHi + (nf > 0xffffffff ? 1 : 0)) | 0;
            const fr = R(f31 * C_INV2_31);
            const ip = R(s0 + R(R(s1 - s0) * fr));
            const o = 2 * edi;
            const iL = R(ip * vL); vL = R(vL + rdL);
            const iR = R(ip * vR); vR = R(vR + rdR);
            mix[o] = Math.fround(iL + mix[o]);
            mix[o + 1] = Math.fround(iR + mix[o + 1]);
            edi++;
          }
          g.setInt32(0, fistp(R(R(vL * C_255) * C_256)), true);
          g.setInt32(4, fistp(R(R(vR * C_255) * C_256)), true);
        }
        if (rampCount !== 0) {                                          // 0x40f80b
          v.rampL = g.getInt32(0, true); v.rampR = g.getInt32(4, true);
          rampCount -= remaining;
          v.rampCount = rampCount;
          if (rampCount === 0) {
            v.rampDL = 0; v.rampDR = 0; v.rampL = v.lvol << 8; v.rampR = v.rvol << 8;
            if (saved !== remaining) {                                  // the ramp cut this run short
              v.pos = pos; v.frac = frac;
              remaining = end - edi;
              if (remaining !== 0) continue;          // else on to the end-of-sample test, as 0x40f897 falls through
            }
          }
        }
        if (endFlag) {                                                  // 0x40f8aa
          if (s.loopMode & 2) {
            do pos = (pos - s.loopLen) | 0; while ((pos >>> 0) >= ((s.loopStart + s.loopLen) >>> 0));
            v.pos = pos; v.frac = frac;
            remaining = end - edi;
            if (remaining === 0) break;
            continue;
          } else if (s.loopMode & 4) {
            let goEnd = v.dir === 1;
            for (;;) {
              if (!goEnd) {                                             // 0x40f8fe: bounce off the loop start
                const l1 = 0xffffffff - frac; pos = ((s.loopStart - 1) - pos) | 0; frac = l1 >>> 0;
                const l2 = frac + 0; frac = l2 >>> 0; pos = (pos + s.loopStart) | 0;
                v.dir = 1;
                if (pos >= ((s.loopStart + s.loopLen) | 0)) { goEnd = true; continue; }
                break;
              }
              {                                                         // 0x40f92e: bounce off the loop end
                const e = (s.loopStart + s.loopLen) | 0;
                const borrow = frac !== 0 ? 1 : 0;
                let nfrac = (0 - frac) >>> 0; let npos = (e - pos - borrow) | 0;
                const l2 = nfrac + 0xffffffff; nfrac = l2 >>> 0; npos = (npos + (e - 1) + (l2 > 0xffffffff ? 1 : 0)) | 0;
                pos = npos; frac = nfrac;
                v.dir = 2;
                if (pos < s.loopStart) { goEnd = false; continue; }
                break;
              }
            }
            v.pos = pos; v.frac = frac;
            remaining = end - edi;
            if (remaining === 0) break;
            continue;
          } else {
            pos = 0; frac = 0; v.sample = null;
          }
        }
        v.frac = frac; v.pos = pos;                                     // 0x40f984
        break;
      }
    }
  }
}
