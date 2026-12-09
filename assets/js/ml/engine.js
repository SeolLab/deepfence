// DeepFence demo engine: face detection, identity embedding, latent encoders and the
// protective perturbation. Everything runs in the browser (tf.js); no image leaves the page.
//
// The perturbation is a lightweight, gradient-based demo. It borrows two ideas from the
// IT-RAP research (github.com/sweetburble/IT-RAP): a hybrid spatial + frequency (DCT)
// perturbation, and robustness to image transformations (here via expectation over
// transformations). IT-RAP's reinforcement-learning agent is not part of this demo.

import * as faceapi from '../../vendor/face-api.esm.js';
import { TinyAE } from './tae.js';

export const tf = faceapi.tf;
const MODELS = new URL('../../models/', import.meta.url).href;

export const TARGETS = {
  taesd: 'Stable Diffusion 1.5 계열',
  taesdxl: 'SDXL 계열',
  taef1: 'FLUX.1 계열',
};
export const MATCH_DIST = 0.6; // face-api: descriptors closer than this count as the same person

export const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

let faceReady = null;
export function initFace() {
  if (!faceReady) {
    faceReady = (async () => {
      await tf.ready();
      try { tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 0); } catch (e) { /* non-webgl backend */ }
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS + 'face'),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS + 'face'),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS + 'face'),
      ]);
      return tf.getBackend();
    })();
    faceReady.catch(() => { faceReady = null; });
  }
  return faceReady;
}

const aes = {};
export async function getAE(name, withDecoder = false) {
  await tf.ready();
  if (!aes[name]) aes[name] = new TinyAE(tf, name);
  await aes[name].loadEncoder(MODELS + 'tae');
  if (withDecoder) await aes[name].loadDecoder(MODELS + 'tae');
  return aes[name];
}

// ---- faces ------------------------------------------------------------------

// opts.tiny: faster detector for live video; opts.descriptors === false skips the identity embedding.
let tinyReady = null;
export async function detectFaces(canvas, minConfidence = 0.5, opts = {}) {
  await initFace();
  let detector;
  if (opts.tiny) {
    tinyReady ??= faceapi.nets.tinyFaceDetector.loadFromUri(MODELS + 'face');
    await tinyReady;
    detector = new faceapi.TinyFaceDetectorOptions({ inputSize: opts.inputSize || 320, scoreThreshold: minConfidence });
  } else {
    detector = new faceapi.SsdMobilenetv1Options({ minConfidence, maxResults: 30 });
  }
  const withLm = faceapi.detectAllFaces(canvas, detector).withFaceLandmarks();
  const res = opts.descriptors === false ? await withLm : await withLm.withFaceDescriptors();
  return res
    .map((d) => {
      const a = d.landmarks.align(null, { useDlibAlignment: true });
      const b = d.detection.box;
      return {
        score: d.detection.score,
        box: { x: b.x, y: b.y, w: b.width, h: b.height },
        aligned: { x: a.x, y: a.y, size: Math.max(a.width, a.height) },
        landmarks: d.landmarks.positions.map((p) => ({ x: p.x, y: p.y })),
        descriptor: d.descriptor || null,
      };
    })
    .sort((p, q) => q.box.w * q.box.h - p.box.w * p.box.h);
}

export function faceRegion(face, W, H, expand = 1.9) {
  const cx = face.aligned.x + face.aligned.size / 2, cy = face.aligned.y + face.aligned.size / 2;
  const size = Math.max(16, Math.round(Math.min(face.aligned.size * expand, W, H)));
  const x = Math.max(0, Math.min(W - size, Math.round(cx - size / 2)));
  const y = Math.max(0, Math.min(H - size, Math.round(cy - size / 2)));
  return { x, y, size };
}

export function descriptorDistance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

// For each reference face, find the same face in another canvas and return the descriptor distance.
export async function identityShift(refFaces, canvas, scale = 1, dx = 0, dy = 0) {
  const found = await detectFaces(canvas, 0.3);
  return refFaces.map((r) => {
    const cx = (r.box.x + r.box.w / 2) * scale + dx, cy = (r.box.y + r.box.h / 2) * scale + dy;
    let best = null, bd = Infinity;
    for (const f of found) {
      const d = Math.hypot(f.box.x + f.box.w / 2 - cx, f.box.y + f.box.h / 2 - cy);
      if (d < bd) { bd = d; best = f; }
    }
    if (!best || bd > r.box.w * scale * 0.6) return { found: false, dist: null };
    return { found: true, dist: descriptorDistance(r.descriptor, best.descriptor) };
  });
}

// The face-api recognition net, rebuilt from its loaded weights so gradients can flow to the pixels.
function embedNet(x255) {
  const P = faceapi.nets.faceRecognitionNet.params;
  const scale = (x, p) => tf.add(tf.mul(x, p.weights), p.biases);
  const conv = (x, p, s, relu, pad = 'same') => { const o = scale(tf.add(tf.conv2d(x, p.conv.filters, s, pad), p.conv.bias), p.scale); return relu ? tf.relu(o) : o; };
  const res = (x, p) => tf.relu(tf.add(conv(conv(x, p.conv1, 1, true), p.conv2, 1, false), x));
  const resDown = (x, p) => {
    let out = conv(conv(x, p.conv1, 2, true, 'valid'), p.conv2, 1, false);
    let pooled = tf.avgPool(x, 2, 2, 'valid');
    if (pooled.shape[1] !== out.shape[1] || pooled.shape[2] !== out.shape[2]) out = tf.pad(out, [[0, 0], [0, 1], [0, 1], [0, 0]]);
    if (pooled.shape[3] !== out.shape[3]) pooled = tf.concat([pooled, tf.zerosLike(pooled)], 3);
    return tf.relu(tf.add(pooled, out));
  };
  let o = tf.div(tf.sub(x255, tf.tensor1d([122.782, 117.001, 104.298])), 255);
  o = tf.maxPool(conv(o, P.conv32_down, 2, true, 'valid'), 3, 2, 'valid');
  o = res(res(res(o, P.conv32_1), P.conv32_2), P.conv32_3);
  o = res(res(res(resDown(o, P.conv64_down), P.conv64_1), P.conv64_2), P.conv64_3);
  o = res(res(resDown(o, P.conv128_down), P.conv128_1), P.conv128_2);
  o = resDown(res(res(resDown(o, P.conv256_down), P.conv256_1), P.conv256_2), P.conv256_down_out);
  return tf.matMul(tf.mean(o, [1, 2]), P.fc);
}

// ---- fixed kernels ------------------------------------------------------------

const LOWFREQ = [[0, 0], [0, 1], [1, 0], [0, 2], [1, 1], [2, 0], [0, 3], [1, 2], [2, 1], [3, 0]];
const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99];
let KER = null;
function kernels() {
  if (KER) return KER;
  const al = (n) => (n === 0 ? Math.SQRT1_2 / 2 : 0.5);
  const B = [];
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
    const b = new Float32Array(64);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) b[y * 8 + x] = al(u) * al(v) * Math.cos(((2 * y + 1) * u * Math.PI) / 16) * Math.cos(((2 * x + 1) * v * Math.PI) / 16);
    B.push(b);
  }
  const an = new Float32Array(64 * 3 * 64), sy = new Float32Array(64 * 3 * 192), lf = new Float32Array(64 * 3 * 3 * LOWFREQ.length);
  for (let p = 0; p < 64; p++) for (let c = 0; c < 3; c++) {
    for (let k = 0; k < 64; k++) { an[(p * 3 + c) * 64 + k] = B[k][p]; sy[(p * 3 + c) * 192 + c * 64 + k] = B[k][p]; }
    LOWFREQ.forEach(([u, v], j) => { lf[(p * 3 + c) * 3 * LOWFREQ.length + c * LOWFREQ.length + j] = B[u * 8 + v][p]; });
  }
  const m1 = [[0.299, 0.587, 0.114], [-0.168736, -0.331264, 0.5], [0.5, -0.418688, -0.081312]];
  const m2 = [[1, 0, 1.402], [1, -0.344136, -0.714136], [1, 1.772, 0]];
  const mat = (m) => { const f = new Float32Array(9); for (let i = 0; i < 3; i++) for (let o = 0; o < 3; o++) f[i * 3 + o] = m[o][i]; return tf.tensor4d(f, [1, 1, 3, 3]); };
  KER = {
    analysis: tf.tensor4d(an, [8, 8, 3, 64]),
    synthesis: tf.tensor4d(sy, [8, 8, 3, 192]),
    lowfreq: tf.tensor4d(lf, [8, 8, 3, 3 * LOWFREQ.length]),
    toYcc: mat(m1), toRgb: mat(m2),
    roundSTE: tf.customGrad((x) => ({ value: tf.round(x), gradFunc: (dy) => dy })),
  };
  return KER;
}

function quantTable(quality) {
  const s = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const q = new Float32Array(192);
  for (let k = 0; k < 64; k++) {
    q[k] = Math.max(1, Math.min(255, Math.floor((QL[k] * s + 50) / 100)));
    const c = Math.max(1, Math.min(255, Math.floor(((QC[k] ?? 99) * s + 50) / 100)));
    q[64 + k] = c; q[128 + k] = c;
  }
  return tf.tensor1d(q);
}

// Differentiable stand-ins for what a photo goes through after it leaves the studio.
const T = {
  identity: (x) => x,
  jpeg: (quality) => (x) => {
    const k = kernels(), q = quantTable(quality);
    const coef = tf.depthwiseConv2d(tf.conv2d(x, k.toYcc, 1, 'same'), k.analysis, 8, 'valid');
    const rec = tf.conv2dTranspose(tf.mul(k.roundSTE(tf.div(coef, q)), q), k.synthesis, x.shape, 8, 'valid');
    return tf.conv2d(rec, k.toRgb, 1, 'same');
  },
  blur: (sigma) => (x) => {
    const g = [-2, -1, 0, 1, 2].map((i) => Math.exp((-i * i) / (2 * sigma * sigma)));
    const n = g.reduce((a, b) => a + b, 0), f = new Float32Array(75);
    for (let y = 0; y < 5; y++) for (let xx = 0; xx < 5; xx++) for (let c = 0; c < 3; c++) f[(y * 5 + xx) * 3 + c] = (g[y] * g[xx]) / (n * n);
    return tf.depthwiseConv2d(x, tf.tensor4d(f, [5, 5, 3, 1]), 1, 'same');
  },
  shrink: (r) => (x) => {
    const g = x.shape[1], s = Math.max(16, Math.round(g * r));
    return tf.image.resizeBilinear(tf.image.resizeBilinear(x, [s, s]), [g, g]);
  },
  noise: (sigma) => (x) => tf.add(x, tf.randomNormal(x.shape, 0, sigma)),
};
const EOT_CYCLE = [T.identity, T.jpeg(75), T.blur(0.9), T.shrink(0.6), T.jpeg(50), T.noise(4), T.shrink(0.8), T.jpeg(88)];

// ---- protection ---------------------------------------------------------------

export const PRESETS = {
  strength: { low: 4, std: 6, high: 10 },
  quality: { fast: { steps: 10, grid: 192 }, std: { steps: 20, grid: 256 }, fine: { steps: 36, grid: 256 } },
};

function regionCanvas(src, R, G) {
  const c = makeCanvas(G, G), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, R.x, R.y, R.size, R.size, 0, 0, G, G);
  return c;
}

function softMask(G) {
  const edge = Math.max(4, Math.round(G * 0.08)), m = new Float32Array(G * G);
  const w = (i) => { const t = Math.min(1, Math.min(i, G - 1 - i) / edge); return t * t * (3 - 2 * t); };
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) m[y * G + x] = w(y) * w(x);
  return tf.tensor4d(m, [1, G, G, 1]);
}

// Square region used when a photo has no detectable face: the largest centred square.
export function centerRegion(W, H) {
  const size = Math.min(W, H);
  return { x: Math.round((W - size) / 2), y: Math.round((H - size) / 2), size };
}

// Compute the protective perturbation for one square region R and add it into outCtx.
// face (optional) enables the identity term. opt: { eps, steps, grid, identity, latent, eot, hybrid, isCancelled }
export async function protectRegion(src, outCtx, R, face, opt, onStep) {
  const G = opt.grid, s = G / R.size, eps = opt.eps;
  const useId = !!(opt.identity && face);
  let ix = 0, iy = 0, isz = G;
  if (useId) {
    ix = Math.max(2, Math.min(G - 34, Math.round((face.aligned.x - R.x) * s)));
    iy = Math.max(2, Math.min(G - 34, Math.round((face.aligned.y - R.y) * s)));
    isz = Math.max(32, Math.min(Math.round(face.aligned.size * s), G - 2 - ix, G - 2 - iy));
  }
  const ae = opt.latent ? await getAE(opt.latent) : null;
  if (!useId && !ae) throw new Error('보호할 대상 모델을 하나 이상 골라 주세요.');
  const k = kernels(), NF = 3 * LOWFREQ.length;

  const x0 = tf.tidy(() => tf.browser.fromPixels(regionCanvas(src, R, G)).toFloat().expandDims(0));
  // Per-pixel budget: less change on smooth areas such as skin, more on texture such as hair,
  // where the eye notices it less. The feathered edge keeps the region border invisible.
  const mask = tf.tidy(() => {
    const edge = softMask(G);
    if (opt.perceptual === false) return tf.mul(edge, eps);
    const g = tf.mean(x0, 3, true);
    const mu = tf.avgPool(g, 5, 1, 'same');
    const sd = tf.sqrt(tf.relu(tf.sub(tf.avgPool(tf.square(g), 5, 1, 'same'), tf.square(mu))).add(1e-6));
    const rel = tf.div(sd, tf.mean(sd).add(1e-6));
    const m = tf.avgPool(tf.clipByValue(tf.add(0.25, tf.mul(rel, 0.75)), 0.3, 1.3), 3, 1, 'same');
    return tf.mul(tf.mul(edge, m), eps);
  });
  const crop = (x, jx = 0, jy = 0) => tf.image.resizeBilinear(tf.slice(x, [0, iy + jy, ix + jx, 0], [-1, isz, isz, 3]), [150, 150]);
  const e0 = useId ? tf.tidy(() => embedNet(crop(x0))) : null;
  const initS = tf.tidy(() => tf.mul(tf.randomUniform([1, G, G, 3], -0.25, 0.25), mask)), initF = tf.zeros([1, G / 8, G / 8, NF]);
  const vS = tf.variable(initS), vF = tf.variable(initF);
  initS.dispose(); initF.dispose(); // the variables keep their own reference to the data
  const hybrid = opt.hybrid !== false;
  const vars = hybrid ? [vS, vF] : [vS];
  const clipT = (x, b) => tf.minimum(tf.maximum(x, tf.neg(b)), b);
  const deltaOf = () => clipT(hybrid ? tf.add(vS, tf.conv2dTranspose(vF, k.lowfreq, [1, G, G, 3], 8, 'valid')) : vS, mask);
  let mS = tf.zeros(vS.shape), mF = tf.zeros(vF.shape);
  const trace = [];

  try {
    for (let step = 0; step < opt.steps; step++) {
      if (opt.isCancelled && opt.isCancelled()) throw new Error('CANCELLED');
      const tfm = opt.eot === false ? T.identity : EOT_CYCLE[step % EOT_CYCLE.length];
      const jit = () => (opt.eot === false || !useId ? 0 : Math.round((Math.random() * 2 - 1) * 2));
      const jx = jit(), jy = jit();
      const z0 = ae ? tf.tidy(() => ae.encode(tf.div(tf.clipByValue(tfm(x0), 0, 255), 255))) : null;
      const z0rms = ae ? tf.tidy(() => tf.sqrt(tf.mean(tf.square(z0))).add(1e-6)) : null;
      const { value, grads } = tf.variableGrads(() => {
        const x = tf.clipByValue(tfm(tf.clipByValue(tf.add(x0, deltaOf()), 0, 255)), 0, 255);
        let loss = tf.scalar(0);
        if (e0) {
          const d = tf.sqrt(tf.sum(tf.square(tf.sub(embedNet(crop(x, jx, jy)), e0))).add(1e-8));
          loss = tf.sub(loss, tf.div(tf.minimum(d, 1.4), MATCH_DIST));
        }
        if (ae) {
          const r = tf.div(tf.sqrt(tf.mean(tf.square(tf.sub(ae.encode(tf.div(x, 255)), z0))).add(1e-10)), z0rms);
          loss = tf.sub(loss, tf.minimum(r, 3));
        }
        return loss;
      }, vars);
      const upd = (v, m, g, alpha, lim) => tf.tidy(() => {
        const nm = tf.add(tf.mul(m, 0.75), tf.div(g, tf.mean(tf.abs(g)).add(1e-12)));
        const next = tf.sub(v, tf.mul(tf.sign(nm), alpha));
        v.assign(typeof lim === 'number' ? tf.clipByValue(next, -lim, lim) : clipT(next, lim));
        return nm;
      });
      const nS = upd(vS, mS, grads[vS.name], eps / 5, mask); mS.dispose(); mS = nS;
      if (hybrid) { const nF = upd(vF, mF, grads[vF.name], eps / 2.5, eps * 4); mF.dispose(); mF = nF; }
      const v = (await value.data())[0];
      trace.push(-v);
      tf.dispose([value, z0, z0rms].filter(Boolean));
      tf.dispose(Object.values(grads));
      if (onStep) onStep(step + 1, opt.steps, -v);
      await tf.nextFrame();
    }
    const full = tf.tidy(() => tf.image.resizeBilinear(deltaOf(), [R.size, R.size], false, true).squeeze());
    const d = await full.data();
    full.dispose();
    const img = outCtx.getImageData(R.x, R.y, R.size, R.size), px = img.data;
    let se = 0, linf = 0;
    for (let i = 0, p = 0; i < R.size * R.size; i++, p += 4) {
      for (let c = 0; c < 3; c++) {
        const dv = d[i * 3 + c];
        px[p + c] = Math.max(0, Math.min(255, Math.round(px[p + c] + dv)));
        se += dv * dv; if (Math.abs(dv) > linf) linf = Math.abs(dv);
      }
    }
    outCtx.putImageData(img, R.x, R.y);
    return { region: R, rms: Math.sqrt(se / (R.size * R.size * 3)), linf, trace };
  } finally {
    tf.dispose([x0, mask, e0, vS, vF, mS, mF].filter(Boolean));
  }
}

// ---- measurements ---------------------------------------------------------------

// Relative latent distance between the same region of two images, as one surrogate encoder sees it.
export async function latentShift(a, b, Ra, Rb, name, G = 256) {
  const ae = await getAE(name);
  const out = tf.tidy(() => {
    const xa = tf.browser.fromPixels(regionCanvas(a, Ra, G)).toFloat().div(255).expandDims(0);
    const xb = tf.browser.fromPixels(regionCanvas(b, Rb, G)).toFloat().div(255).expandDims(0);
    const za = ae.encode(xa), zb = ae.encode(xb);
    return tf.div(tf.sqrt(tf.mean(tf.square(tf.sub(zb, za)))), tf.sqrt(tf.mean(tf.square(za))).add(1e-6));
  });
  const v = (await out.data())[0];
  out.dispose();
  return v;
}

// "What the generator reads": the region after an encode -> decode round trip.
export async function aiView(canvas, R, name, G = 256) {
  const ae = await getAE(name, true);
  const t = tf.tidy(() => ae.decode(ae.encode(tf.browser.fromPixels(regionCanvas(canvas, R, G)).toFloat().div(255).expandDims(0))).squeeze());
  const c = makeCanvas(G, G);
  await tf.browser.toPixels(t, c);
  t.dispose();
  return c;
}

export const backendName = () => tf.getBackend();
export const memoryInfo = () => tf.memory();
