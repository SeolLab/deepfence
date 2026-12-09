// Error level analysis: re-save as JPEG and show where the photo reacts differently.
// Areas pasted or edited after the last save often stand out. It is a visual hint only.

export async function elaCanvas(src, { quality = 0.9, gain = 14, maxLong = 1200 } = {}) {
  const f = Math.min(1, maxLong / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * f)), hgt = Math.max(1, Math.round(src.height * f));
  const a = document.createElement('canvas');
  a.width = w; a.height = hgt;
  const ax = a.getContext('2d', { willReadFrequently: true });
  ax.drawImage(src, 0, 0, w, hgt);
  const blob = await new Promise((r) => a.toBlob(r, 'image/jpeg', quality));
  const bmp = await createImageBitmap(blob);
  const b = document.createElement('canvas');
  b.width = w; b.height = hgt;
  const bx = b.getContext('2d', { willReadFrequently: true });
  bx.drawImage(bmp, 0, 0);
  bmp.close?.();
  const da = ax.getImageData(0, 0, w, hgt), db = bx.getImageData(0, 0, w, hgt).data, p = da.data;
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) {
    const e = Math.max(Math.abs(p[i] - db[i]), Math.abs(p[i + 1] - db[i + 1]), Math.abs(p[i + 2] - db[i + 2]));
    sum += e;
    const t = Math.min(1, (e * gain) / 255);
    // pine -> leaf -> mist
    const r = t < 0.5 ? 15 + (120 - 15) * (t / 0.5) : 120 + (224 - 120) * ((t - 0.5) / 0.5);
    const g = t < 0.5 ? 30 + (192 - 30) * (t / 0.5) : 192 + (240 - 192) * ((t - 0.5) / 0.5);
    const bl = t < 0.5 ? 23 + (96 - 23) * (t / 0.5) : 96 + (216 - 96) * ((t - 0.5) / 0.5);
    p[i] = r; p[i + 1] = g; p[i + 2] = bl; p[i + 3] = 255;
  }
  ax.putImageData(da, 0, 0);
  return { canvas: a, meanError: sum / (w * hgt) };
}
