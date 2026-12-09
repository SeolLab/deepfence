// Shared browser helpers for every page.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const params = new URLSearchParams(location.search);
export const QUICK = params.has('quick'); // fast settings for automated checks

export function fmt(n, digits = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return n.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export const pct = (v, digits = 0) => (Number.isFinite(v) ? `${fmt(v * 100, digits)}%` : '–');
export function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${fmt(b / 1024, 0)} KB`;
  return `${fmt(b / 1048576, 1)} MB`;
}
export function fmtTime(ms) {
  if (!Number.isFinite(ms)) return '–';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}
export const nowStamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const stem = (name) => String(name || 'image').replace(/\.[^.]+$/, '');

// ---- toasts ----------------------------------------------------------------
let toastHost = null;
export function toast(message, kind = 'info', ms = 4200) {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  toastHost.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, ms);
}

// ---- images ----------------------------------------------------------------
export const MAX_PIXELS = 16_000_000;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/bmp,image/gif';

export function makeCanvas(w, h2) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h2));
  return c;
}
export const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });

export async function fileToCanvas(file, maxPixels = MAX_PIXELS) {
  let src, w, hgt;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    w = src.width; hgt = src.height;
  } catch (e) {
    const url = URL.createObjectURL(file);
    try {
      src = new Image();
      src.src = url;
      await src.decode();
      w = src.naturalWidth; hgt = src.naturalHeight;
    } catch (e2) {
      throw new Error('이 파일은 이미지로 열 수 없어요. JPG, PNG, WebP 파일을 써 주세요.');
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  const f = Math.min(1, Math.sqrt(maxPixels / (w * hgt)));
  const c = makeCanvas(w * f, hgt * f), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return { canvas: c, name: file.name || 'image', scaled: f < 1, origW: w, origH: hgt, type: file.type, size: file.size };
}

export function cloneCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('이미지를 만들지 못했어요.'))), type, quality));
}

export function downloadBlob(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

export async function sha256Hex(data) {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Fit a canvas into a smaller display copy.
export function displayCopy(src, maxLong = 1600) {
  const f = Math.min(1, maxLong / Math.max(src.width, src.height));
  if (f === 1) return cloneCanvas(src);
  const c = makeCanvas(src.width * f, src.height * f), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// ---- drop zones -------------------------------------------------------------
export function setupDropZone(zone, onFiles, { multiple = false } = {}) {
  const input = zone.querySelector('input[type=file]');
  const pick = (list) => {
    const files = [...list].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name));
    if (!files.length) { toast('이미지 파일을 골라 주세요.', 'warn'); return; }
    onFiles(multiple ? files : [files[0]]);
  };
  if (input) input.addEventListener('change', () => { if (input.files.length) pick(input.files); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('is-over'); if (e.dataTransfer.files.length) pick(e.dataTransfer.files); });
}

// ---- storage ------------------------------------------------------------------
const REG_KEY = 'df.registry.v1', PREF_KEY = 'df.prefs.v1';
function readJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch (e) { return fallback; }
}
function writeJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { toast('브라우저 저장 공간에 쓰지 못했어요. 발급 대장을 내보내 두세요.', 'warn'); return false; }
}

export const registry = {
  all: () => readJSON(REG_KEY, []),
  add(rec) {
    const list = registry.all();
    const no = list.reduce((m, r) => Math.max(m, r.no || 0), 0) + 1;
    const full = { no, created: new Date().toISOString(), ...rec };
    list.push(full);
    writeJSON(REG_KEY, list);
    return full;
  },
  remove(no) { writeJSON(REG_KEY, registry.all().filter((r) => r.no !== no)); },
  clear() { writeJSON(REG_KEY, []); },
  byId: (id) => registry.all().filter((r) => r.id === id),
  merge(records) {
    const list = registry.all();
    const key = (r) => `${r.id}|${r.sha256}|${r.file}`;
    const seen = new Set(list.map(key));
    let next = list.reduce((m, r) => Math.max(m, r.no || 0), 0) + 1, added = 0;
    for (const r of records) {
      if (!r || typeof r.id !== 'string' || seen.has(key(r))) continue;
      list.push({ ...r, no: next++ });
      seen.add(key(r)); added++;
    }
    writeJSON(REG_KEY, list);
    return added;
  },
};

export const prefs = {
  get: () => ({ school: '', schoolCode: '', year: new Date().getFullYear(), batch: 1, ...readJSON(PREF_KEY, {}) }),
  set: (p) => writeJSON(PREF_KEY, { ...prefs.get(), ...p }),
};

// ---- hand-off between pages (IndexedDB) ----------------------------------------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('deepfence', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('handoff');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function handoffPut(key, value) {
  const db = await idb();
  await new Promise((res, rej) => { const tx = db.transaction('handoff', 'readwrite'); tx.objectStore('handoff').put(value, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
}
export async function handoffGet(key) {
  const db = await idb();
  const v = await new Promise((res, rej) => { const tx = db.transaction('handoff', 'readonly'); const q = tx.objectStore('handoff').get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  db.close();
  return v;
}

// ---- misc ----------------------------------------------------------------------
const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) {
    loaded[src] = new Promise((res, rej) => {
      const s = h('script', { src });
      s.onload = res;
      s.onerror = () => rej(new Error(`${src}를 불러오지 못했어요.`));
      document.head.append(s);
    });
  }
  return loaded[src];
}
export const vendor = (file) => new URL(`../../vendor/${file}`, import.meta.url).href;

export function toCSV(rows) {
  const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
export const csvBlob = (rows) => new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' });

export function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) { button.dataset.label = button.textContent; button.textContent = label || button.textContent; button.disabled = true; }
  else { button.textContent = button.dataset.label || button.textContent; button.disabled = false; }
}

export function progress(el) {
  const bar = el.querySelector('.progress-bar > span'), text = el.querySelector('.progress-text');
  return {
    show() { el.hidden = false; },
    hide() { el.hidden = true; },
    set(frac, label) {
      el.hidden = false;
      if (bar) bar.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
      if (text && label !== undefined) text.textContent = label;
      el.querySelector('.progress-bar')?.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    },
  };
}

// The 출처 ID form block shared by the studio and the batch page.
export function readIdForm(root) {
  const v = (n) => root.querySelector(`[name=${n}]`)?.value?.trim() ?? '';
  return { school: v('school'), schoolCode: v('schoolCode'), year: Number(v('year')), batch: Number(v('batch')) };
}
export function fillIdForm(root) {
  const p = prefs.get();
  for (const [k, val] of Object.entries(p)) { const el = root.querySelector(`[name=${k}]`); if (el && val !== undefined && val !== '') el.value = val; }
}
export function validateIdForm(f) {
  if (!/^\d{1,8}$/.test(String(f.schoolCode)) || Number(f.schoolCode) > 16777215) return '학교 코드는 숫자 7자리로 넣어 주세요. (예: 7010057)';
  if (!(f.year >= 2020 && f.year <= 2083)) return '학년도는 2020~2083 사이로 넣어 주세요.';
  if (!(f.batch >= 0 && f.batch <= 1023)) return '묶음 번호는 0~1023 사이로 넣어 주세요.';
  return null;
}

// ---- activity log (what this browser did; feeds the console home) ---------------
const ACT_KEY = 'df.activity.v1';
export const activity = {
  all: () => readJSON(ACT_KEY, []),
  log(type, summary, extra = {}) {
    const list = activity.all();
    list.push({ t: Date.now(), type, summary, ...extra });
    while (list.length > 800) list.shift();
    writeJSON(ACT_KEY, list);
  },
  clear() { writeJSON(ACT_KEY, []); },
};

// Mobile navigation toggle (marketing menu or console sidebar).
export function setupNav() {
  const btn = $('.nav-toggle');
  const target = btn && document.getElementById(btn.getAttribute('aria-controls'));
  if (!btn || !target) return;
  const set = (open) => { btn.setAttribute('aria-expanded', String(open)); target.classList.toggle('is-open', open); };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  target.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
}
setupNav();

// Small chart tooltip that follows the pointer inside a .fig box.
export function tooltip(fig) {
  const tip = h('div', { class: 'viz-tip', hidden: true, role: 'status' });
  fig.append(tip);
  return {
    show(html, x, y) {
      tip.innerHTML = html;
      tip.hidden = false;
      const r = fig.getBoundingClientRect(), w = tip.offsetWidth, hh = tip.offsetHeight;
      tip.style.left = `${Math.max(0, Math.min(r.width - w, x + 12))}px`;
      tip.style.top = `${Math.max(0, y - hh - 10)}px`;
    },
    hide() { tip.hidden = true; },
  };
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
