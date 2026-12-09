// Image transformations used by the robustness lab. Each takes a canvas and returns
// { canvas, scale, dx, dy }: a point (x, y) of the input lands near (x*scale+dx, y*scale+dy).

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const same = (canvas) => ({ canvas, scale: 1, dx: 0, dy: 0 });

export function cloneCanvas(src) {
  const c = mk(src.width, src.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

export async function jpegRoundTrip(src, quality) {
  const blob = await new Promise((res) => src.toBlob(res, 'image/jpeg', quality / 100));
  const bmp = await createImageBitmap(blob);
  const c = mk(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

export function resizeTo(src, w, h) {
  const c = mk(Math.max(8, Math.round(w)), Math.max(8, Math.round(h))), ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function fitLong(src, long) {
  const f = Math.min(1, long / Math.max(src.width, src.height));
  return { canvas: f < 1 ? resizeTo(src, src.width * f, src.height * f) : cloneCanvas(src), f };
}

function mapPixels(src, fn) {
  const c = cloneCanvas(src), ctx = c.getContext('2d'), img = ctx.getImageData(0, 0, c.width, c.height);
  fn(img.data, c.width, c.height);
  ctx.putImageData(img, 0, 0);
  return c;
}

function gaussBlur(src, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 2.5)), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp((-i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  return mapPixels(src, (d, w, h) => {
    const tmp = new Float32Array(d.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += d[(y * w + Math.max(0, Math.min(w - 1, x + i))) * 4 + c] * k[i + r];
      tmp[(y * w + x) * 4 + c] = a / sum;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += tmp[(Math.max(0, Math.min(h - 1, y + i)) * w + x) * 4 + c] * k[i + r];
      d[(y * w + x) * 4 + c] = a / sum;
    }
  });
}

function addNoise(src, sigma, seed = 7) {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return mapPixels(src, (d) => {
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) {
      const g = Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
      d[i + c] = d[i + c] + g * sigma;
    }
  });
}

const gain = (src, f) => mapPixels(src, (d) => { for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * f; });

function cropEdges(src, frac) {
  const dx = Math.round(src.width * frac), dy = Math.round(src.height * frac);
  const c = mk(src.width - 2 * dx, src.height - 2 * dy);
  c.getContext('2d').drawImage(src, -dx, -dy);
  return { canvas: c, scale: 1, dx: -dx, dy: -dy };
}

// A rough stand-in for photographing a printed page: slight tilt and shrink on a dark
// surround, soft focus, sensor noise, lower contrast, then JPEG.
async function rephoto(src) {
  const c = mk(src.width, src.height), ctx = c.getContext('2d'), sc = 0.9;
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((2 * Math.PI) / 180);
  ctx.scale(sc, sc);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  const out = await jpegRoundTrip(addNoise(gain(gaussBlur(c, 1.1), 0.93), 4), 78);
  return { canvas: out, scale: sc, dx: (c.width * (1 - sc)) / 2, dy: (c.height * (1 - sc)) / 2 };
}

export const TRANSFORMS = [
  { id: 'none', label: '변환 없음', run: async (c) => same(cloneCanvas(c)) },
  { id: 'jpeg90', label: 'JPEG 품질 90', run: async (c) => same(await jpegRoundTrip(c, 90)) },
  { id: 'jpeg75', label: 'JPEG 품질 75', run: async (c) => same(await jpegRoundTrip(c, 75)) },
  { id: 'jpeg50', label: 'JPEG 품질 50', run: async (c) => same(await jpegRoundTrip(c, 50)) },
  { id: 'jpeg30', label: 'JPEG 품질 30', run: async (c) => same(await jpegRoundTrip(c, 30)) },
  { id: 'resize75', label: '크기 75%', run: async (c) => ({ canvas: resizeTo(c, c.width * 0.75, c.height * 0.75), scale: 0.75, dx: 0, dy: 0 }) },
  { id: 'resize50', label: '크기 50%', run: async (c) => ({ canvas: resizeTo(c, c.width * 0.5, c.height * 0.5), scale: 0.5, dx: 0, dy: 0 }) },
  { id: 'messenger', label: '메신저 전송 (긴 변 1440px, JPEG 80)', run: async (c) => { const r = fitLong(c, 1440); return { canvas: await jpegRoundTrip(r.canvas, 80), scale: r.f, dx: 0, dy: 0 }; } },
  { id: 'capture', label: '화면 캡처 (긴 변 1080px)', run: async (c) => { const r = fitLong(c, 1080); return { canvas: r.canvas, scale: r.f, dx: 0, dy: 0 }; } },
  { id: 'blur', label: '흐림 (σ 1px)', run: async (c) => same(gaussBlur(c, 1)) },
  { id: 'noise', label: '노이즈 (σ 6)', run: async (c) => same(addNoise(c, 6)) },
  { id: 'bright', label: '밝기 +20%', run: async (c) => same(gain(c, 1.2)) },
  { id: 'crop', label: '가장자리 5% 자르기', run: async (c) => cropEdges(c, 0.05) },
  { id: 'rephoto', label: '인쇄 후 재촬영 흉내', run: rephoto },
];

export const mapRegion = (R, t) => ({ x: R.x * t.scale + t.dx, y: R.y * t.scale + t.dy, size: R.size * t.scale });
