// Pure image helpers (no DOM) shared by the browser app and the Node tests.

export function lumaOf(rgba, n) {
  const y = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) y[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return y;
}

function taps(sn, dn) {
  const scale = sn / dn, sup = Math.max(1, scale);
  const start = new Int32Array(dn), count = new Int32Array(dn), off = new Int32Array(dn), w = [];
  for (let i = 0; i < dn; i++) {
    const c = (i + 0.5) * scale - 0.5;
    const a = Math.max(0, Math.ceil(c - sup)), b = Math.min(sn - 1, Math.floor(c + sup));
    const base = w.length;
    let sum = 0;
    for (let j = a; j <= b; j++) { const t = Math.max(0, 1 - Math.abs(j - c) / sup); w.push(t); sum += t; }
    if (sum <= 0) { w.length = base; w.push(1); sum = 1; start[i] = Math.min(sn - 1, Math.max(0, Math.round(c))); count[i] = 1; }
    else { start[i] = a; count[i] = b - a + 1; }
    for (let k = base; k < w.length; k++) w[k] /= sum;
    off[i] = base;
  }
  return { start, count, off, w: Float32Array.from(w) };
}

// Separable triangle-filter resampling of one float plane (antialiased when shrinking).
export function resample(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return Float32Array.from(src);
  const cx = taps(sw, dw), cy = taps(sh, dh);
  const tmp = new Float32Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw, o = y * dw;
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      const s = row + cx.start[x], n = cx.count[x], wo = cx.off[x];
      for (let k = 0; k < n; k++) acc += src[s + k] * cx.w[wo + k];
      tmp[o + x] = acc;
    }
  }
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const s = cy.start[y], n = cy.count[y], wo = cy.off[y], o = y * dw;
    for (let k = 0; k < n; k++) {
      const wt = cy.w[wo + k], row = (s + k) * dw;
      for (let x = 0; x < dw; x++) out[o + x] += tmp[row + x] * wt;
    }
  }
  return out;
}

// Add one float delta plane to R, G and B (changes luma only), in place.
export function addLumaDelta(rgba, n, delta) {
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const d = delta[i];
    rgba[p] = Math.max(0, Math.min(255, Math.round(rgba[p] + d)));
    rgba[p + 1] = Math.max(0, Math.min(255, Math.round(rgba[p + 1] + d)));
    rgba[p + 2] = Math.max(0, Math.min(255, Math.round(rgba[p + 2] + d)));
  }
}

export function psnr(a, b, n) {
  let se = 0, cnt = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    for (let c = 0; c < 3; c++) { const d = a[p + c] - b[p + c]; se += d * d; }
    cnt += 3;
  }
  const mse = se / cnt;
  return mse === 0 ? Infinity : 10 * Math.log10(65025 / mse);
}

// Mean SSIM on luma over non-overlapping 8x8 windows.
export function ssim(a, b, w, h) {
  const ya = lumaOf(a, w * h), yb = lumaOf(b, w * h);
  const C1 = 6.5025, C2 = 58.5225;
  let sum = 0, cnt = 0;
  for (let by = 0; by + 8 <= h; by += 8) {
    for (let bx = 0; bx + 8 <= w; bx += 8) {
      let ma = 0, mb = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (by + y) * w + bx + x; ma += ya[i]; mb += yb[i]; }
      ma /= 64; mb /= 64;
      let va = 0, vb = 0, cov = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const i = (by + y) * w + bx + x, da = ya[i] - ma, db = yb[i] - mb;
        va += da * da; vb += db * db; cov += da * db;
      }
      va /= 63; vb /= 63; cov /= 63;
      sum += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      cnt++;
    }
  }
  return cnt ? sum / cnt : 1;
}
