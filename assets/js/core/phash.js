// 64-bit perceptual hash (DCT of a 32x32 grey image). Survives resizing and light
// compression, so a re-saved copy of a registered photo still lands close to it.

function dct1(v, out, n) {
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += v[i] * Math.cos(((2 * i + 1) * k * Math.PI) / (2 * n));
    out[k] = s;
  }
}

// grey: Float32Array(32*32)
export function phashFromGrey(grey) {
  const n = 32, tmp = new Float32Array(n * n), row = new Float32Array(n), out = new Float32Array(n);
  for (let y = 0; y < n; y++) { dct1(grey.subarray(y * n, y * n + n), out, n); tmp.set(out, y * n); }
  const coef = new Float32Array(64);
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < n; y++) row[y] = tmp[y * n + x];
    dct1(row, out, n);
    for (let y = 0; y < 8; y++) coef[y * 8 + x] = out[y];
  }
  const vals = Array.from(coef.slice(1)).sort((a, b) => a - b);
  const med = vals[Math.floor(vals.length / 2)];
  let hi = 0, lo = 0;
  for (let i = 0; i < 64; i++) {
    const bit = coef[i] > med ? 1 : 0;
    if (i < 32) hi = (hi << 1) | bit; else lo = (lo << 1) | bit;
  }
  return (hi >>> 0).toString(16).padStart(8, '0') + (lo >>> 0).toString(16).padStart(8, '0');
}

export function phashCanvas(canvas) {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data, g = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return phashFromGrey(g);
}

const pop = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
export function hamming(a, b) {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  return pop(parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) + pop(parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16));
}
