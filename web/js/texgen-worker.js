// texgen-worker.js — the remaster's textures off the main thread: one job is one script of
// texgen-hd.js at scale S (the scripts are independent: every operator that draws from the
// PRNG sets its seed first, and the generator is reset before each script, 0x40a8e8).
// A job: { id, S, script (bytes), glyphs (the W x W masks its font records use, in order) }.
// Posts { id, image } (W x W BGRA, transferred).
// With `prepare` ({ mips }) it posts { id, levels } instead: the texture as the device will
// upload it (texprep.js), so the main thread's swap only uploads. A `logo` job ({ id, logo:
// url, prepare }) decodes the baked end logo and prepares it the same way, 8-bit (no 565).
import { HDGenerator } from './texgen-hd.js';
import { prepare } from './texprep.js';

const post = (id, levels) => postMessage({ id, levels }, levels.map((l) => l.rgba.buffer));
onmessage = async ({ data: { id, S, script, glyphs, logo, prepare: prep } }) => {
  if (logo) {
    const bmp = await createImageBitmap(await (await fetch(logo)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height), cx = c.getContext('2d');
    cx.drawImage(bmp, 0, 0);
    const px = cx.getImageData(0, 0, bmp.width, bmp.height).data, argb = new Uint32Array(bmp.width * bmp.height);
    for (let i = 0; i < argb.length; i++) argb[i] = (0xff000000 | (px[4 * i] << 16) | (px[4 * i + 1] << 8) | px[4 * i + 2]) >>> 0;
    post(id, prepare(argb, bmp.width, bmp.height, { quantize: false, mips: prep.mips }));
    return;
  }
  const g = new HDGenerator(S);
  g.glyphs = glyphs; g.reset();
  for (let k = 0; k < script[1]; k++) g.exec(script.subarray(2 + 9 * k, 11 + 9 * k));
  const image = new Uint8Array(g.bytes[0]);
  if (prep) { const W = 256 * S; post(id, prepare(new Uint32Array(image.buffer), W, W, { quantize: true, mips: prep.mips })); return; }
  postMessage({ id, image }, [image.buffer]);
};
