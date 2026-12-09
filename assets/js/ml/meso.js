// Face-forgery detector: MesoNet (Afchar et al., WIFS 2018, Apache-2.0, github.com/DariusAf/MesoNet)
// re-implemented with tf.js ops. Four public weight sets: Meso4 and MesoInception4, each trained on
// face swap ("DF") and on facial reenactment ("F2F"). Keras output: 1 = real, 0 = forged.

import { tf, initFace, detectFaces } from './engine.js';

const BASE = new URL('../../models/meso/', import.meta.url).href;
const EPS = 1e-3;
export const MESO_MODELS = ['meso4_df', 'mesoinc_df', 'meso4_f2f', 'mesoinc_f2f'];

const nets = {};
async function loadNet(name) {
  if (nets[name]) return nets[name];
  nets[name] = (async () => {
    const [man, buf] = await Promise.all([
      fetch(`${BASE}${name}.json`).then((r) => { if (!r.ok) throw new Error('탐지 모델 정보를 받지 못했어요.'); return r.json(); }),
      fetch(`${BASE}${name}.bin`).then((r) => { if (!r.ok) throw new Error('탐지 모델을 받지 못했어요.'); return r.arrayBuffer(); }),
    ]);
    const all = new Float32Array(buf), W = {};
    for (const t of man.tensors) {
      const n = t.s.reduce((a, b) => a * b, 1);
      W[t.k] = all.subarray(t.o, t.o + n);
      W[t.k + ':shape'] = t.s;
    }
    const T = (k) => tf.tensor(W[k], W[k + ':shape']);
    const P = { conv: [], bn: [], dense: [] };
    for (let i = 0; W[`conv${i}.kernel`]; i++) P.conv.push({ k: T(`conv${i}.kernel`), b: T(`conv${i}.bias`) });
    for (let i = 0; W[`bn${i}.gamma`]; i++) {
      const g = W[`bn${i}.gamma`], be = W[`bn${i}.beta`], m = W[`bn${i}.moving_mean`], v = W[`bn${i}.moving_variance`];
      const sc = new Float32Array(g.length), sh = new Float32Array(g.length);
      for (let c = 0; c < g.length; c++) { sc[c] = g[c] / Math.sqrt(v[c] + EPS); sh[c] = be[c] - m[c] * sc[c]; }
      P.bn.push({ sc: tf.tensor1d(sc), sh: tf.tensor1d(sh) });
    }
    for (let i = 0; W[`dense${i}.kernel`]; i++) P.dense.push({ k: T(`dense${i}.kernel`), b: T(`dense${i}.bias`) });
    P.inception = name.startsWith('mesoinc');
    return P;
  })();
  nets[name].catch(() => { delete nets[name]; });
  return nets[name];
}
export const preloadMeso = () => Promise.all(MESO_MODELS.map(loadNet));

const conv = (x, c, dil = 1, relu = true) => {
  const y = tf.add(tf.conv2d(x, c.k, 1, 'same', 'NHWC', dil), c.b);
  return relu ? tf.relu(y) : y;
};
const bn = (x, p) => tf.add(tf.mul(x, p.sc), p.sh);
const pool = (x, s) => tf.maxPool(x, s, s, 'same');

function forward(P, x) {
  let h;
  if (P.inception) {
    const inc = (x0, c) => tf.concat([
      conv(x0, c[0]),
      conv(conv(x0, c[1]), c[2]),
      conv(conv(x0, c[3]), c[4], 2),
      conv(conv(x0, c[5]), c[6], 3),
    ], 3);
    h = pool(bn(inc(x, P.conv.slice(0, 7)), P.bn[0]), 2);
    h = pool(bn(inc(h, P.conv.slice(7, 14)), P.bn[1]), 2);
    h = pool(bn(conv(h, P.conv[14]), P.bn[2]), 2);
    h = pool(bn(conv(h, P.conv[15]), P.bn[3]), 4);
  } else {
    h = x;
    [2, 2, 2, 4].forEach((s, i) => { h = pool(bn(conv(h, P.conv[i]), P.bn[i]), s); });
  }
  h = tf.reshape(h, [h.shape[0], -1]);
  h = tf.leakyRelu(tf.add(tf.matMul(h, P.dense[0].k), P.dense[0].b), 0.1);
  return tf.sigmoid(tf.add(tf.matMul(h, P.dense[1].k), P.dense[1].b));
}

// crops: array of 256x256 canvases -> per crop { swap, reenact, fake, raw:{model: realProb} }
export async function scoreCrops(crops) {
  if (!crops.length) return [];
  const Ps = await Promise.all(MESO_MODELS.map(loadNet));
  const outs = tf.tidy(() => {
    const x = tf.stack(crops.map((c) => tf.browser.fromPixels(c))).toFloat().div(255);
    return Ps.map((P) => forward(P, x));
  });
  const vals = await Promise.all(outs.map((t) => t.data()));
  tf.dispose(outs);
  return crops.map((_, i) => {
    const raw = Object.fromEntries(MESO_MODELS.map((m, j) => [m, vals[j][i]]));
    const swap = 1 - (raw.meso4_df + raw.mesoinc_df) / 2;
    const reenact = 1 - (raw.meso4_f2f + raw.mesoinc_f2f) / 2;
    return { swap, reenact, fake: Math.max(swap, reenact), raw };
  });
}

// MesoNet's own alignment: centre on the nose, size from eye and mouth distances, eyes level.
export function alignedCrop(src, landmarks, size = 256) {
  const pts = landmarks.positions || landmarks;
  const mean = (a, b) => { let x = 0, y = 0; for (let i = a; i <= b; i++) { x += pts[i].x; y += pts[i].y; } const n = b - a + 1; return { x: x / n, y: y / n }; };
  const E1 = mean(36, 41), E2 = mean(42, 47);
  const E = { x: (E1.x + E2.x) / 2, y: (E1.y + E2.y) / 2 };
  const nb = mean(27, 30), nt = mean(31, 35);
  const C = { x: (nb.x + nt.x) / 2, y: (nb.y + nt.y) / 2 };
  const B = mean(48, 67);
  const l1 = Math.hypot(E1.x - E2.x, E1.y - E2.y), l2 = Math.hypot(B.x - E.x, B.y - E.y);
  const l = Math.max(l1, l2) * 2.2 * 1.3;
  const a = Math.atan2(B.x - E.x, B.y - E.y);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000';
  x.fillRect(0, 0, size, size);
  x.imageSmoothingQuality = 'high';
  x.translate(size / 2, size / 2);
  x.rotate(a);
  x.scale(size / l, size / l);
  x.translate(-C.x, -C.y);
  x.drawImage(src, 0, 0);
  return c;
}

// Full pipeline on one canvas (photo or video frame).
export async function detectForgery(canvas, { faces = null, minConfidence = 0.5, tiny = false, inputSize = 320 } = {}) {
  await initFace();
  const found = faces || await detectFaces(canvas, minConfidence, { descriptors: false, tiny, inputSize });
  const crops = found.map((f) => alignedCrop(canvas, f.landmarks));
  const scores = await scoreCrops(crops);
  return found.map((f, i) => ({ ...f, crop: crops[i], ...scores[i] }));
}

export function verdict(p) {
  if (p >= 0.7) return { level: 'high', label: '합성 의심 높음' };
  if (p >= 0.4) return { level: 'mid', label: '확인 필요' };
  return { level: 'low', label: '합성 흔적 적음' };
}
