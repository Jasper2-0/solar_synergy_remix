// xm-worklet.js — the intro's own player (xmplayer.js, the transcription music-vs-oracle
// holds bit for bit) mixing live on the Web Audio rendering thread, as zilog's and the
// other XM productions run theirs. Nothing is mixed in advance of the click.
//
// The intro's player mixes 884-sample ring blocks (0x40ec40). This mixes whole blocks, the
// same Player.fill() calls in the same order (the precision switch at block 100 is the
// player's own block count), keeps AHEAD of them queued and plays them out in render quanta.
// It only makes sound: the show's clock reads the song position from the page's own
// timing-only twin (main.js, Player.fill(true)), as zilog keeps one, so the picture never
// waits on this thread.
//
// The REMASTER plays the song through the repo's FT2 replayer instead (shared/sunflower
// xm.js, vendored, as zilog runs it: processorOptions.player 'ft2'): FastTracker II's
// rendition of the same module, not the intro's mixer. The original keeps 'intro'.
//
// Messages in: { type: 'play' } starts output at the next render quantum (silence until
// then); { type: 'stop' } silences it.
import { loadXM, Player, BLOCK_SAMPLES } from './xmplayer.js';
import { XmPlayer } from './shared/xm.js';

const AHEAD = 16;                       // blocks queued ahead of the one playing (~320 ms)

class SynergyXmProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const bytes = options.processorOptions?.moduleBytes;
    if (!bytes) throw new Error('synergy-xm-player: no module bytes');
    this.playing = !!options.processorOptions.playing;   // true: gate music-worklet (OfflineAudioContext)
    this.port.onmessage = ({ data }) => {
      if (data?.type === 'play') this.playing = true;
      else if (data?.type === 'stop') this.playing = false;
    };
    if (options.processorOptions.player === 'ft2') { this.ft2 = new XmPlayer(new Uint8Array(bytes), sampleRate); return; }
    this.player = new Player(loadXM(new Uint8Array(bytes)));
    this.queue = []; this.at = 0;       // queued blocks; the sample within queue[0]
    this.mixed = 0;
    this.top(AHEAD);
  }

  // mix up to `n` blocks onto the queue, at most AHEAD deep
  top(n) {
    for (let k = 0; k < n && this.queue.length < AHEAD; k++) { this.queue.push(this.player.fill()); this.mixed++; }
  }

  process(_inputs, outputs) {
    const L = outputs[0]?.[0], R = outputs[0]?.[1];
    if (!L || !R) return true;
    if (!this.playing) { L.fill(0); R.fill(0); return true; }
    if (this.ft2) { this.ft2.render(L, R, L.length); return true; }
    for (let i = 0; i < L.length; i++) {
      const b = this.queue[0];
      L[i] = b[2 * this.at] / 32768; R[i] = b[2 * this.at + 1] / 32768;
      if (++this.at === BLOCK_SAMPLES) { this.queue.shift(); this.at = 0; if (!this.queue.length) this.top(1); }
    }
    this.top(1);                        // one block per quantum keeps 7x ahead of playback
    return true;
  }
}

registerProcessor('synergy-xm-player', SynergyXmProcessor);
