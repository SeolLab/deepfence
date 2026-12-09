// Tiny latent autoencoders (TAESD family, MIT, github.com/madebyollin/taesd)
// re-implemented with tf.js ops so the encoder is differentiable in the browser.
// Used as a public surrogate for the image encoder of latent diffusion models.

const EXP = new Float32Array(32);
for (let e = 0; e < 32; e++) EXP[e] = Math.pow(2, e - 15);

function halfToFloat(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i], e = (h >> 10) & 0x1f, f = h & 0x3ff;
    const v = e === 0 ? 6.103515625e-5 * (f / 1024) : EXP[e] * (1 + f / 1024);
    out[i] = h & 0x8000 ? -v : v;
  }
  return out;
}

async function loadWeights(tf, prefix) {
  const [man, buf] = await Promise.all([
    fetch(prefix + '.json').then((r) => { if (!r.ok) throw new Error('weights manifest ' + r.status); return r.json(); }),
    fetch(prefix + '.bin').then((r) => { if (!r.ok) throw new Error('weights ' + r.status); return r.arrayBuffer(); }),
  ]);
  const all = halfToFloat(new Uint16Array(buf));
  const map = {};
  for (const t of man.tensors) {
    const n = t.s.reduce((a, b) => a * b, 1);
    map[t.k] = tf.tensor(all.subarray(t.o, t.o + n), t.s, 'float32');
  }
  return map;
}

export class TinyAE {
  constructor(tf, name) { this.tf = tf; this.name = name; this.enc = null; this.dec = null; }

  async loadEncoder(base) { if (!this.enc) this.enc = await loadWeights(this.tf, `${base}/${this.name}_encoder`); return this; }
  async loadDecoder(base) { if (!this.dec) this.dec = await loadWeights(this.tf, `${base}/${this.name}_decoder`); return this; }

  _conv(x, P, i, stride = 1) {
    const tf = this.tf, w = P[`${i}.weight`], b = P[`${i}.bias`];
    const y = stride === 2
      ? tf.conv2d(tf.pad(x, [[0, 0], [1, 1], [1, 1], [0, 0]]), w, 2, 'valid')
      : tf.conv2d(x, w, 1, 'same');
    return b ? tf.add(y, b) : y;
  }

  _block(x, P, i) {
    const tf = this.tf;
    const c = (h, j) => tf.add(tf.conv2d(h, P[`${i}.conv.${j}.weight`], 1, 'same'), P[`${i}.conv.${j}.bias`]);
    return tf.relu(tf.add(c(tf.relu(c(tf.relu(c(x, 0)), 2)), 4), x));
  }

  // x: [n,h,w,3] in 0..1 (h, w multiples of 8) -> latent [n,h/8,w/8,c]
  encode(x) {
    const P = this.enc;
    let h = this._block(this._conv(x, P, 0), P, 1);
    for (const s of [2, 6, 10]) {
      h = this._conv(h, P, s, 2);
      for (let k = 1; k <= 3; k++) h = this._block(h, P, s + k);
    }
    return this._conv(h, P, 14);
  }

  // latent -> image [n,h,w,3] in 0..1
  decode(z) {
    const tf = this.tf, P = this.dec;
    const up = (t) => tf.image.resizeNearestNeighbor(t, [t.shape[1] * 2, t.shape[2] * 2]);
    let h = tf.relu(this._conv(tf.mul(tf.tanh(tf.div(z, 3)), 3), P, 1));
    for (const s of [3, 8, 13]) {
      for (let k = 0; k < 3; k++) h = this._block(h, P, s + k);
      h = this._conv(up(h), P, s + 4);
    }
    h = this._block(h, P, 18);
    return tf.clipByValue(this._conv(h, P, 19), 0, 1);
  }
}
