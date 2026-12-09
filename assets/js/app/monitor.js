import { $, $$, h, toast, fileToCanvas, setupDropZone, registry, activity, handoffPut, fmt, csvBlob, downloadBlob, ctx2d, displayCopy, sha256Hex, nowStamp } from './common.js';
import { decodeRGBA } from '../core/provenance.js';
import { readMeta } from '../core/meta.js';

const IMG_RE = /\.(jpe?g|png|webp|bmp|gif)$/i;
const st = { queue: [], busy: false, rows: [], times: [], dir: null, timer: null, seen: new Set(), reveal: false };
let mesoMod = null;
const meso = () => (mesoMod ??= import('../ml/meso.js'));

function enqueue(file, source, url = '') {
  st.queue.push({ file, source, url, at: Date.now() });
  $('#empty').hidden = true;
  $('#feedBox').hidden = false;
  pump();
}

async function pump() {
  if (st.busy) return;
  st.busy = true;
  while (st.queue.length) {
    const job = st.queue.shift();
    try { await inspect(job); } catch (e) { console.error(e); toast(`사진을 검사하지 못했어요: ${job.file.name || '붙여넣은 사진'}`, 'warn'); }
  }
  st.busy = false;
}

async function inspect(job) {
  const t0 = performance.now();
  const name = job.file.name || `붙여넣은 사진 ${nowStamp()}`;
  const [r, meta, sha] = await Promise.all([fileToCanvas(job.file), readMeta(job.file), sha256Hex(job.file)]);
  const c = r.canvas;
  const dec = decodeRGBA(ctx2d(c).getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  const match = dec.ok ? registry.byId(dec.id)[0] || null : null;
  let fake = null, faces = 0;
  if ($('#faceCheck').checked) {
    const M = await meso();
    const res = await M.detectForgery(c, { minConfidence: 0.45 });
    faces = res.length;
    if (res.length) fake = Math.max(...res.map((x) => x.fake));
  }
  const ms = performance.now() - t0;
  st.times.push(ms);
  let level = 'low', title = '특이 사항 없음';
  if (dec.ok && fake !== null && fake >= 0.7) { level = 'high'; title = '보호한 앨범 사진이 합성에 쓰였을 수 있어요'; }
  else if (dec.ok) { level = 'high'; title = '보호한 앨범 사진이 밖에서 발견됐어요'; }
  else if (fake !== null && fake >= 0.7) { level = 'mid'; title = '얼굴 합성 의심'; }
  else if (meta.ai.length) { level = 'mid'; title = 'AI 생성 표시가 있는 사진'; }
  const row = { at: job.at, name, source: job.source, url: job.url, id: dec.ok ? dec.id : '', school: match ? match.school || match.schoolCode : (dec.ok ? `학교 코드 ${String(dec.payload.school).padStart(7, '0')}` : ''), year: dec.ok ? dec.payload.year : '', fake, faces, ai: meta.ai.map((a) => a.label).join(', '), level, title, sha, file: job.file };
  st.rows.unshift(row);
  render(row, displayCopy(c, 160));
  stats();
  activity.log('monitor', `${title}: ${name}${row.id ? ` (${row.id})` : ''}`, { level: level === 'high' ? 'high' : undefined, found: dec.ok });
  if (level === 'high') alertNow(row);
}

function render(row, thumb) {
  const li = h('li', { class: row.level === 'high' ? 'is-alert' : '' });
  const tb = h('div', { class: 'thumb-sm' }, thumb);
  if (st.reveal) thumb.style.filter = 'none';
  const time = new Date(row.at), p = (n) => String(n).padStart(2, '0');
  const pill = row.level === 'high' ? 'bad' : row.level === 'mid' ? 'warn' : 'ok';
  const meta = h('div', { class: 'meta' },
    h('div', {}, h('span', { class: `pill ${pill}` }, row.level === 'high' ? '경고' : row.level === 'mid' ? '주의' : '정상'), ' ', h('strong', {}, row.title)),
    h('div', { class: 'muted' }, `${p(time.getHours())}:${p(time.getMinutes())}:${p(time.getSeconds())}, ${row.source}, ${row.name}`),
    h('div', { class: 'muted' }, [row.id ? `출처 ID ${row.id}${row.school ? ` (${row.school}${row.year ? ` ${row.year}학년도` : ''})` : ''}` : '출처 ID 없음',
      row.fake === null ? (row.faces === 0 && $('#faceCheck').checked ? '얼굴 없음' : '') : `얼굴 합성 점수 ${fmt(row.fake, 2)}`, row.ai ? `AI 표시 ${row.ai}` : ''].filter(Boolean).join(', ')));
  const acts = h('div', { class: 'acts' });
  if (row.id || row.level !== 'low') {
    acts.append(h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: () => handTo('verify.html?from=monitor', 'verify', { file: row.file, name: row.name, at: Date.now() }) }, '확인서'));
    acts.append(h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: () => handTo('respond.html?from=monitor', 'report', reportOf(row)) }, '신고 지원'));
  }
  li.append(tb, meta, acts);
  $('#feed').prepend(li);
}

const reportOf = (row) => ({ at: Date.now(), name: row.name, id: row.id, school: row.school, fake: row.fake ?? undefined, sha: row.sha, foundAt: row.at, url: row.url, where: row.url ? row.source : '', title: row.title });
async function handTo(url, key, payload) {
  await handoffPut(key, payload);
  location.href = url;
}

function stats() {
  $('#sAll').textContent = String(st.rows.length);
  $('#sAllD').textContent = st.dir ? `폴더 ${st.dir.name} 감시 중` : '이번 화면에서 검사한 수';
  $('#sFound').textContent = String(st.rows.filter((r) => r.id).length);
  $('#sFake').textContent = String(st.rows.filter((r) => r.fake !== null && r.fake >= 0.7).length);
  const avg = st.times.reduce((a, b) => a + b, 0) / Math.max(1, st.times.length);
  $('#sTime').textContent = st.times.length ? `${fmt(avg / 1000, 1)}초` : '–';
}

// ---- alerts ---------------------------------------------------------------------------
let audio = null;
function beep() {
  if (!$('#beep').checked) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    for (const [i, f] of [[0, 880], [1, 660]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + i * 0.18); g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.18 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
      o.connect(g).connect(audio.destination); o.start(t + i * 0.18); o.stop(t + i * 0.18 + 0.17);
    }
  } catch (e) { /* sound is optional */ }
}
function alertNow(row) {
  beep();
  const box = $('#alertBox');
  const banner = h('div', { class: 'alert-banner', role: 'alert' });
  banner.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 22 20H2z"/><path d="M12 10v4M12 17v.5"/></svg>';
  banner.append(h('div', {}, h('strong', {}, row.title), h('p', {}, `${row.name}${row.id ? `, 출처 ID ${row.id}` : ''}${row.school ? `, ${row.school}` : ''}`)),
    h('div', { class: 'row-btns' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xs', onclick: () => handTo('respond.html?from=monitor', 'report', reportOf(row)) }, '신고 지원'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: () => banner.remove() }, '닫기')));
  box.replaceChildren(banner);
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    try { new Notification('DeepFence 경고', { body: `${row.title}: ${row.name}`, icon: 'assets/img/favicon.png' }); } catch (e) { /* ignore */ }
  }
}
$('#notifyBtn').addEventListener('click', async () => {
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요.', 'warn'); return; }
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? '다른 탭을 보고 있어도 경고를 알려 드려요.' : '알림이 꺼져 있어요. 브라우저 설정에서 바꿀 수 있어요.', p === 'granted' ? 'info' : 'warn');
});

// ---- sources ------------------------------------------------------------------------------
setupDropZone($('#drop'), (files) => files.forEach((f) => enqueue(f, '직접 넣음')), { multiple: true });
document.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith('image/'));
  if (!items.length) return;
  e.preventDefault();
  items.forEach((i) => { const f = i.getAsFile(); if (f) enqueue(f, '붙여넣기'); });
});
$('#urlForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#urlIn').value.trim();
  if (!/^https?:\/\//i.test(url)) { toast('http나 https로 시작하는 주소를 넣어 주세요.', 'warn'); return; }
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) throw new Error('not image');
    const name = decodeURIComponent(url.split('/').pop().split('?')[0] || 'image') || 'image';
    enqueue(new File([blob], name, { type: blob.type }), new URL(url).hostname, url);
    $('#urlIn').value = '';
  } catch (err) {
    toast('이 주소의 사진을 가져오지 못했어요. 사이트가 외부 가져오기를 막았을 수 있어요. 저장한 뒤 넣어 주세요.', 'warn', 7000);
  }
});

async function scanDir(handle, first) {
  let added = 0;
  const walk = async (dir, depth) => {
    for await (const entry of dir.values()) {
      if (entry.kind === 'directory' && depth < 1) { await walk(entry, depth + 1); continue; }
      if (entry.kind !== 'file' || !IMG_RE.test(entry.name)) continue;
      const f = await entry.getFile();
      const key = `${dir.name}/${f.name}|${f.size}|${f.lastModified}`;
      if (st.seen.has(key)) continue;
      st.seen.add(key);
      if (first && added >= 60) continue;
      enqueue(f, `폴더 ${handle.name}`);
      added++;
    }
  };
  await walk(handle, 0);
  return added;
}
$('#watchBtn').addEventListener('click', async () => {
  if (!('showDirectoryPicker' in window)) { toast('이 브라우저는 폴더 감시를 지원하지 않아요. 크롬이나 엣지에서 열어 주세요.', 'warn', 7000); return; }
  try {
    const dir = await window.showDirectoryPicker({ mode: 'read' });
    st.dir = dir; st.seen.clear();
    const n = await scanDir(dir, true);
    $('#watchState').textContent = `${dir.name} 폴더를 감시하고 있어요. 지금 있던 사진 ${n}장을 먼저 검사해요.`;
    $('#watchState').classList.add('on');
    $('#watchBtn').disabled = true; $('#unwatchBtn').disabled = false;
    clearInterval(st.timer);
    st.timer = setInterval(async () => {
      try { const k = await scanDir(dir, false); if (k) toast(`새 사진 ${k}장이 들어왔어요.`); } catch (e) { console.error(e); }
    }, 2500);
    stats();
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast('폴더를 열지 못했어요.', 'warn');
  }
});
$('#unwatchBtn').addEventListener('click', () => {
  clearInterval(st.timer); st.timer = null; st.dir = null;
  $('#watchState').textContent = '감시하고 있지 않아요.';
  $('#watchState').classList.remove('on');
  $('#watchBtn').disabled = false; $('#unwatchBtn').disabled = true;
  stats();
});

$('#revealAll').addEventListener('click', () => {
  st.reveal = !st.reveal;
  $('#revealAll').setAttribute('aria-pressed', String(st.reveal));
  $('#revealAll').textContent = st.reveal ? '사진 가리기' : '사진 보기';
  $$('#feed .thumb-sm canvas').forEach((c) => { c.style.filter = st.reveal ? 'none' : ''; });
});
$('#csvBtn').addEventListener('click', () => {
  const rows = [['time', 'file', 'source', 'url', 'level', 'result', 'provenance_id', 'school', 'year', 'faces', 'face_score', 'ai_label', 'sha256']];
  for (const r of [...st.rows].reverse()) rows.push([new Date(r.at).toISOString(), r.name, r.source, r.url, r.level, r.title, r.id, r.school, r.year, r.faces, r.fake === null ? '' : r.fake.toFixed(4), r.ai, r.sha]);
  downloadBlob(csvBlob(rows), `deepfence_monitor_${Date.now()}.csv`);
});
$('#clearBtn').addEventListener('click', () => {
  st.rows = []; st.times = [];
  $('#feed').replaceChildren();
  $('#alertBox').replaceChildren();
  $('#feedBox').hidden = true; $('#empty').hidden = false;
  stats();
});
stats();
