// One-photo pipeline shared by the studio and the batch page:
// find faces -> add protection per face -> hide the 출처 ID -> measure what changed.

import * as E from '../ml/engine.js';
import { embedRGBA, decodeRGBA, formatId } from '../core/provenance.js';
import { psnr, ssim } from '../core/imgcore.js';
import { phashCanvas } from '../core/phash.js';
import { cloneCanvas, ctx2d, QUICK } from './common.js';

export const STRENGTHS = { low: { label: '약하게', eps: 4 }, std: { label: '표준', eps: 6 }, high: { label: '강하게', eps: 10 } };
export const QUALITIES = { fast: { label: '빠르게', steps: 10, grid: 192 }, std: { label: '표준', steps: 20, grid: 256 }, fine: { label: '꼼꼼하게', steps: 36, grid: 256 } };
export const MODEL_KEYS = Object.keys(E.TARGETS);

function regionPsnr(a, b, R) {
  const x = Math.max(0, R.x), y = Math.max(0, R.y), w = Math.min(R.size, a.width - x), hh = Math.min(R.size, a.height - y);
  const da = ctx2d(a).getImageData(x, y, w, hh).data, db = ctx2d(b).getImageData(x, y, w, hh).data;
  return { psnr: psnr(da, db, w * hh), ssim: ssim(da, db, w, hh) };
}

/**
 * opts: { strength, quality, target, identity, eot, hybrid, faces: 'all'|'largest',
 *         embedId, payload:{school,year,batch}, evalModels: [...], aiView: bool }
 * hooks: { stage(text), step(done, total, label), cancelled() }
 */
export async function protectPhoto(src, opts, hooks = {}) {
  const t0 = performance.now();
  const stage = hooks.stage || (() => {});
  let q = QUICK || window.__DF_QUICK ? { steps: 2, grid: 128 } : { ...(QUALITIES[opts.quality] || QUALITIES.std) };
  // Phones and low-memory devices: a smaller working grid keeps GPU memory in check.
  if ((navigator.deviceMemory && navigator.deviceMemory <= 4) || matchMedia('(max-width: 600px)').matches) q = { ...q, grid: Math.min(q.grid, 192) };
  const eps = (STRENGTHS[opts.strength] || STRENGTHS.std).eps;

  stage('모델을 불러오는 중이에요. 처음 한 번은 시간이 걸려요.');
  await E.initFace();
  let faces = opts.detected;
  if (!faces) { stage('얼굴을 찾는 중이에요.'); faces = await E.detectFaces(src); }
  if (opts.faces === 'largest' && faces.length > 1) faces = faces.slice(0, 1);

  const out = cloneCanvas(src), octx = ctx2d(out);
  const jobs = faces.length
    ? faces.map((f) => ({ face: f, R: E.faceRegion(f, src.width, src.height) }))
    : [{ face: null, R: E.centerRegion(src.width, src.height) }];
  const useLatent = opts.target && opts.target !== 'none' ? opts.target : null;
  if (!faces.length && !useLatent) throw new Error('얼굴이 없는 사진은 생성 모델 대상 보호만 할 수 있어요. 대상 모델을 골라 주세요.');

  const total = jobs.length * q.steps;
  let done = 0;
  const perRegion = [];
  const tProtect = performance.now();
  for (let i = 0; i < jobs.length; i++) {
    const { face, R } = jobs[i];
    stage(jobs.length > 1 ? `얼굴 ${i + 1}/${jobs.length}에 보호를 넣는 중이에요.` : face ? '얼굴에 보호를 넣는 중이에요.' : '사진 가운데 영역에 보호를 넣는 중이에요.');
    const r = await E.protectRegion(out, octx, R, face, {
      eps, steps: q.steps, grid: q.grid, identity: opts.identity !== false, latent: useLatent,
      eot: opts.eot !== false, hybrid: opts.hybrid !== false, isCancelled: hooks.cancelled,
    }, () => { done++; if (hooks.step) hooks.step(done, total, performance.now() - tProtect); });
    perRegion.push(r);
  }

  let id = null;
  if (opts.embedId) {
    stage('출처 ID를 넣는 중이에요.');
    const img = octx.getImageData(0, 0, out.width, out.height);
    id = embedRGBA(img.data, out.width, out.height, opts.payload);
    octx.putImageData(img, 0, 0);
  }
  const elapsed = performance.now() - t0;

  // ---- measurements
  stage('효과를 재는 중이에요.');
  const metrics = { faces: faces.length, regions: jobs.map((j) => j.R), elapsed, backend: E.backendName(), eps, steps: q.steps, grid: q.grid,
    rms: perRegion.reduce((a, r) => a + r.rms, 0) / perRegion.length, linf: Math.max(...perRegion.map((r) => r.linf)) };
  const all = psnr(ctx2d(src).getImageData(0, 0, src.width, src.height).data, octx.getImageData(0, 0, out.width, out.height).data, src.width * src.height);
  metrics.psnrAll = all;
  const main = jobs[0].R;
  Object.assign(metrics, regionPsnr(src, out, main));
  if (faces.length) {
    const shifts = await E.identityShift(faces, out);
    metrics.identity = shifts.map((s) => (s.found ? s.dist : null));
  }
  // Reference: random noise with the same energy (RMS) on the same area, so the numbers have a floor to compare with.
  const noisy = cloneCanvas(src), nctx = ctx2d(noisy);
  jobs.forEach(({ R }, i) => {
    const amp = Math.max(0.5, (perRegion[i]?.rms || eps / 2) * Math.sqrt(3));
    const img = nctx.getImageData(R.x, R.y, R.size, R.size), d = img.data;
    for (let p = 0; p < d.length; p += 4) for (let k = 0; k < 3; k++) d[p + k] = d[p + k] + (Math.random() * 2 - 1) * amp;
    nctx.putImageData(img, R.x, R.y);
  });
  if (opts.embedId) {
    const img = nctx.getImageData(0, 0, noisy.width, noisy.height);
    embedRGBA(img.data, noisy.width, noisy.height, opts.payload);
    nctx.putImageData(img, 0, 0);
  }
  metrics.latent = {};
  metrics.latentNoise = {};
  for (const m of opts.evalModels || []) {
    metrics.latent[m] = await E.latentShift(src, out, main, main, m, q.grid);
    metrics.latentNoise[m] = await E.latentShift(src, noisy, main, main, m, q.grid);
  }
  if (faces.length && opts.identityNoise !== false) {
    const [n0] = await E.identityShift([faces[0]], noisy);
    metrics.identityNoise = n0.found ? n0.dist : null;
  }
  if (opts.embedId) {
    const d = decodeRGBA(octx.getImageData(0, 0, out.width, out.height).data, out.width, out.height);
    metrics.idRead = d.ok && d.id === id;
    metrics.idSignal = d.signal;
  }
  metrics.phash = phashCanvas(out);
  let views = null;
  if (opts.aiView && useLatent) {
    stage('생성 모델이 읽은 모습을 만드는 중이에요.');
    views = { before: await E.aiView(src, main, useLatent, q.grid), after: await E.aiView(out, main, useLatent, q.grid), model: useLatent };
  }
  stage('');
  return { out, faces, id, payload: opts.payload, metrics, views, perRegion };
}

export const modelLabel = (k) => E.TARGETS[k] || k;
export { formatId };
