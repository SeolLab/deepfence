// 출처 ID: an invisible 64-bit mark carried by low-frequency DCT coefficients of the
// luma plane on a fixed 512x512 grid (so it survives resizing), embedded with
// improved spread spectrum (the host image's own contribution is cancelled).
// Layout: 8-bit preamble | 24-bit school code | 6-bit year-2020 | 10-bit batch | CRC-16.
// The key lives in this file, so this is a demonstration, not a secret scheme.

import { lumaOf, resample, addLumaDelta } from './imgcore.js';

export const CAN = 512;
const NB = 64, NBITS = 64, PRE = 0xa7, KEY = 0x44463236;
const UV = [[0, 1], [1, 0], [1, 1], [0, 2], [2, 0], [1, 2], [2, 1]];
const BAND = [0, 0, 0, 1, 1, 1, 1];
const K = UV.length, S = NB * NB * K, PER = S / NBITS;
export const STRENGTH = { low: 2.2, std: 3.2, high: 4.6 };
export const YEAR0 = 2020;

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let TABLE = null;
function table() {
  if (TABLE) return TABLE;
  const rnd = mulberry32(KEY);
  const chip = new Int8Array(S), bit = new Uint8Array(S), perm = new Uint32Array(S);
  for (let i = 0; i < S; i++) { perm[i] = i; chip[i] = rnd() < 0.5 ? -1 : 1; }
  for (let i = S - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  for (let i = 0; i < S; i++) bit[perm[i]] = i % NBITS;
  const al = (n) => (n === 0 ? Math.SQRT1_2 / 2 : 0.5);
  const basis = UV.map(([u, v]) => {
    const b = new Float32Array(64);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      b[y * 8 + x] = al(u) * al(v) * Math.cos(((2 * y + 1) * u * Math.PI) / 16) * Math.cos(((2 * x + 1) * v * Math.PI) / 16);
    }
    return b;
  });
  TABLE = { chip, bit, basis };
  return TABLE;
}

function analyze(Yc) {
  const { basis } = table();
  const X = new Float32Array(S), act = new Float32Array(NB * NB), blk = new Float32Array(64);
  for (let by = 0; by < NB; by++) for (let bx = 0; bx < NB; bx++) {
    let mean = 0;
    for (let y = 0; y < 8; y++) { const r = (by * 8 + y) * CAN + bx * 8; for (let x = 0; x < 8; x++) { const v = Yc[r + x]; blk[y * 8 + x] = v; mean += v; } }
    mean /= 64;
    let va = 0;
    for (let i = 0; i < 64; i++) { const d = blk[i] - mean; va += d * d; }
    const b = by * NB + bx;
    act[b] = Math.sqrt(va / 64);
    for (let k = 0; k < K; k++) { const bs = basis[k]; let acc = 0; for (let i = 0; i < 64; i++) acc += blk[i] * bs[i]; X[b * K + k] = acc; }
  }
  return { X, act };
}

export const TUNE = { lowWeight: 0.3 };

// Per-bit correlation, combining the lower and the higher band (each was set to the same target).
function project(X) {
  const { chip, bit } = table();
  const p = new Float64Array(NBITS * 2), n = new Float64Array(NBITS * 2), out = new Float64Array(NBITS);
  for (let s = 0; s < S; s++) { const q = bit[s] * 2 + BAND[s % K]; p[q] += chip[s] * X[s]; n[q]++; }
  for (let j = 0; j < NBITS; j++) out[j] = TUNE.lowWeight * (p[2 * j] / n[2 * j]) + (1 - TUNE.lowWeight) * (p[2 * j + 1] / n[2 * j + 1]);
  return out;
}

// ---- payload -------------------------------------------------------------

function crc16(bytes) {
  let c = 0xffff;
  for (const b of bytes) { c ^= b << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}

export function packPayload({ school, year, batch }) {
  school = Math.trunc(Number(school)); year = Math.trunc(Number(year)); batch = Math.trunc(Number(batch));
  if (!(school >= 0 && school < 1 << 24)) throw new Error('학교 코드는 0~16777215 범위의 숫자여야 해요.');
  if (!(year >= YEAR0 && year < YEAR0 + 64)) throw new Error(`학년도는 ${YEAR0}~${YEAR0 + 63} 사이여야 해요.`);
  if (!(batch >= 0 && batch < 1024)) throw new Error('묶음 번호는 0~1023 사이여야 해요.');
  const lo = ((year - YEAR0) << 10) | batch;
  const data = [(school >> 16) & 255, (school >> 8) & 255, school & 255, (lo >> 8) & 255, lo & 255];
  const crc = crc16(data);
  const bytes = [PRE, ...data, crc >> 8, crc & 255];
  const bits = new Uint8Array(NBITS);
  for (let i = 0; i < NBITS; i++) bits[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  return bits;
}

function unpack(bits) {
  const bytes = new Array(8).fill(0);
  for (let i = 0; i < NBITS; i++) if (bits[i]) bytes[i >> 3] |= 1 << (7 - (i & 7));
  if (bytes[0] !== PRE) return null;
  const data = bytes.slice(1, 6);
  if (crc16(data) !== ((bytes[6] << 8) | bytes[7])) return null;
  const lo = (data[3] << 8) | data[4];
  return { school: (data[0] << 16) | (data[1] << 8) | data[2], year: YEAR0 + (lo >> 10), batch: lo & 1023 };
}

export const formatId = (p) => `DF-${String(p.school).padStart(7, '0')}-${p.year}-${String(p.batch).padStart(3, '0')}`;

export function parseId(id) {
  const m = /^DF-(\d{1,8})-(\d{4})-(\d{1,4})$/.exec(String(id).trim());
  return m ? { school: +m[1], year: +m[2], batch: +m[3] } : null;
}

// ---- embed / decode on a luma plane ---------------------------------------

export function embedLuma(Y, w, h, bits, strength = STRENGTH.std) {
  const { chip, bit, basis } = table();
  const total = new Float32Array(w * h);
  let cur = Y;
  for (let pass = 0; pass < 2; pass++) {
    const { X, act } = analyze(resample(cur, w, h, CAN, CAN));
    let am = 0;
    for (let b = 0; b < act.length; b++) am += act[b];
    am = am / act.length + 1e-6;
    const m = new Float32Array(act.length);
    for (let b = 0; b < act.length; b++) m[b] = Math.max(0.5, Math.min(2, act[b] / am));
    // Cancel the host separately for the lower and the higher band, so the sign of each
    // bit holds even when blur or downscaling weakens the two bands by different amounts.
    const px = new Float64Array(NBITS * 2), pm = new Float64Array(NBITS * 2), pn = new Float64Array(NBITS * 2), g = new Float64Array(NBITS * 2);
    for (let s = 0; s < S; s++) { const q = bit[s] * 2 + BAND[s % K]; px[q] += chip[s] * X[s]; pm[q] += m[(s / K) | 0]; pn[q]++; }
    for (let q = 0; q < g.length; q++) g[q] = ((bits[q >> 1] ? 1 : -1) * strength - px[q] / pn[q]) / (pm[q] / pn[q]);
    const Dc = new Float32Array(CAN * CAN);
    for (let by = 0; by < NB; by++) for (let bx = 0; bx < NB; bx++) {
      const b = by * NB + bx;
      for (let k = 0; k < K; k++) {
        const s = b * K + k, a = g[bit[s] * 2 + BAND[k]] * m[b] * chip[s], bs = basis[k];
        for (let y = 0; y < 8; y++) { const r = (by * 8 + y) * CAN + bx * 8; for (let x = 0; x < 8; x++) Dc[r + x] += a * bs[y * 8 + x]; }
      }
    }
    const D = resample(Dc, CAN, CAN, w, h);
    for (let i = 0; i < total.length; i++) total[i] += D[i];
    cur = new Float32Array(w * h);
    for (let i = 0; i < cur.length; i++) cur[i] = Y[i] + total[i];
  }
  return total;
}

export function decodeLuma(Y, w, h) {
  const p = project(analyze(resample(Y, w, h, CAN, CAN)).X);
  const bits = new Uint8Array(NBITS);
  let meanAbs = 0;
  for (let j = 0; j < NBITS; j++) { bits[j] = p[j] > 0 ? 1 : 0; meanAbs += Math.abs(p[j]); }
  meanAbs /= NBITS;
  const out = (payload, flips) => {
    let minMargin = Infinity;
    for (let j = 0; j < NBITS; j++) minMargin = Math.min(minMargin, Math.abs(p[j]));
    return { ok: !!payload, payload, flips, meanAbs, minMargin, signal: Math.min(1.5, meanAbs / STRENGTH.std) };
  };
  let payload = unpack(bits);
  if (payload) return out(payload, 0);
  // Chase decoding: flip up to three of the ten least reliable bits.
  const weak = Array.from({ length: NBITS }, (_, j) => j).sort((a, b) => Math.abs(p[a]) - Math.abs(p[b])).slice(0, 10);
  const tryFlip = (idx) => { for (const j of idx) bits[j] ^= 1; const r = unpack(bits); for (const j of idx) bits[j] ^= 1; return r; };
  for (let a = 0; a < 10; a++) { payload = tryFlip([weak[a]]); if (payload) return out(payload, 1); }
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) { payload = tryFlip([weak[a], weak[b]]); if (payload) return out(payload, 2); }
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 10; c++) { payload = tryFlip([weak[a], weak[b], weak[c]]); if (payload) return out(payload, 3); }
  return out(null, 0);
}

// ---- RGBA convenience -----------------------------------------------------

export function embedRGBA(rgba, w, h, payload, strength = STRENGTH.std) {
  const delta = embedLuma(lumaOf(rgba, w * h), w, h, packPayload(payload), strength);
  addLumaDelta(rgba, w * h, delta);
  return formatId(payload);
}

export function decodeRGBA(rgba, w, h) {
  const r = decodeLuma(lumaOf(rgba, w * h), w, h);
  return { ...r, id: r.payload ? formatId(r.payload) : null };
}
