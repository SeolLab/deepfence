import {
  $, $$, h, toast, fileToCanvas, canvasToBlob, downloadBlob, sha256Hex, registry, fmt, fmtBytes, fmtTime,
  progress, validateIdForm, stem, csvBlob, toCSV, loadScript, vendor, nowStamp, activity,
} from './common.js';
import { formatId } from '../core/provenance.js';

const KEY = 'df.albums.v1';
const IMG_RE = /\.(jpe?g|png|webp|bmp)$/i;
const PRICE = 1000; // 앨범 1권당 사용료(계획)
const prog = progress($('#progress'));
const st = { pid: null, queues: {}, outputs: {}, running: false, cancelled: false };
const queue = () => (st.queues[st.pid] ??= []);
const outputs = () => (st.outputs[st.pid] ??= new Map());

// ---- projects (kept in this browser; photo files stay in memory only) -----------------
const store = {
  all() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } },
  save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch (e) { toast('브라우저 저장 공간이 가득 찼어요. 처리 기록 CSV를 받아 두세요.', 'warn'); return false; }
  },
  get(pid) { return store.all().find((p) => p.pid === pid) || null; },
  put(p) { const list = store.all(); const i = list.findIndex((x) => x.pid === p.pid); if (i >= 0) list[i] = p; else list.push(p); store.save(list); },
  remove(pid) { store.save(store.all().filter((p) => p.pid !== pid)); },
};
const cur = () => (st.pid ? store.get(st.pid) : null);
const clsName = (c) => (c === 0 ? '공통' : `${c}반`);

function renderProjects() {
  const list = store.all().sort((a, b) => b.created.localeCompare(a.created));
  $('#projList').replaceChildren(...list.map((p) => h('li', {},
    h('button', { type: 'button', class: 'proj', 'aria-current': p.pid === st.pid ? 'true' : 'false', disabled: st.running && p.pid !== st.pid, onclick: () => select(p.pid) },
      h('strong', {}, p.school), h('span', {}, `${p.year}학년도, 사진 ${p.files.length}장${p.copies ? `, ${p.copies}권` : ''}`)))));
  if (!list.length) $('#newProj').open = true;
}

function select(pid) {
  if (st.running) return;
  st.pid = pid;
  localStorage.setItem('df.albums.current', pid || '');
  renderProjects();
  renderProject();
  drawQueue();
}

function dday(due) {
  if (!due) return '';
  const d = Math.round((new Date(`${due}T00:00:00`) - new Date(new Date().toDateString())) / 86400000);
  return d > 0 ? ` (D-${d})` : d === 0 ? ' (오늘)' : ` (${-d}일 지남)`;
}

function renderProject() {
  const p = cur();
  $('#projBox').hidden = !p;
  $('#photoPanel').classList.toggle('is-off', !p);
  $$('#photoPanel input, #photoPanel button').forEach((el) => { el.disabled = !p || st.running; });
  $('#empty').hidden = !!p;
  if (!p) { refresh(); return; }
  $('#projName').textContent = `${p.school} ${p.year}학년도 졸업앨범`;
  const classes = [...new Set(p.files.map((f) => f.cls))].sort((a, b) => a - b);
  const idOf = (c) => formatId({ school: Number(p.schoolCode), year: p.year, batch: c });
  const dl = $('#projSummary');
  dl.replaceChildren();
  const add = (k, ...v) => dl.append(h('dt', {}, k), h('dd', {}, ...v));
  add('학교 코드', p.schoolCode);
  add('출처 ID', classes.length ? (classes.length === 1 ? idOf(classes[0]) : `${idOf(classes[0])} ~ ${String(classes.at(-1)).padStart(3, '0')}`) : `${idOf(1)}처럼 반마다 하나씩`, h('span', { class: 'sub' }, '반 번호가 묶음 번호로 들어가요.'));
  add('처리한 사진', `${p.files.length}장${classes.length ? `, ${classes.map((c) => `${clsName(c)} ${p.files.filter((f) => f.cls === c).length}`).join(', ')}` : ''}`);
  if (p.copies) add('예상 사용료', `${(p.copies * PRICE).toLocaleString('ko-KR')}원`, h('span', { class: 'sub' }, `계획 단가: 앨범 1권당 ${PRICE.toLocaleString('ko-KR')}원 × ${p.copies}권`));
  if (p.due) add('납품 예정일', `${p.due}${dday(p.due)}`);
  refresh();
}

// ---- new project ----------------------------------------------------------------------
const pf = $('#projForm');
pf.year.value = new Date().getFullYear();
pf.addEventListener('submit', (e) => {
  e.preventDefault();
  const school = pf.school.value.trim(), schoolCode = pf.schoolCode.value.trim(), year = Number(pf.year.value);
  if (!school) { toast('학교 이름을 넣어 주세요.', 'warn'); pf.school.focus(); return; }
  const err = validateIdForm({ schoolCode, year, batch: 1 });
  if (err) { toast(err, 'warn'); pf.schoolCode.focus(); return; }
  if (store.all().some((p) => p.schoolCode === schoolCode.padStart(7, '0') && p.year === year)) { toast('같은 학교 코드와 학년도의 프로젝트가 이미 있어요.', 'warn'); return; }
  const p = {
    pid: `p${Date.now().toString(36)}`, school, schoolCode: schoolCode.padStart(7, '0'), year,
    copies: Number(pf.copies.value) || 0, due: pf.due.value || '', created: new Date().toISOString(), files: [],
  };
  store.put(p);
  pf.reset(); pf.year.value = new Date().getFullYear();
  $('#newProj').open = false;
  activity.log('album', `앨범 프로젝트를 만들었어요: ${school} ${year}학년도`);
  select(p.pid);
  toast('프로젝트를 만들었어요. 반별 사진을 넣어 주세요.');
});
let delArmed = 0;
$('#delProj').addEventListener('click', () => {
  const p = cur(), btn = $('#delProj');
  if (!p || st.running) return;
  if (Date.now() - delArmed > 4000) {
    delArmed = Date.now();
    btn.textContent = '한 번 더 누르면 지워져요';
    setTimeout(() => { btn.textContent = '프로젝트 지우기'; }, 4000);
    toast('처리 기록이 사라져요. 발급 대장 기록은 남아요.', 'warn');
    return;
  }
  delArmed = 0;
  btn.textContent = '프로젝트 지우기';
  store.remove(p.pid);
  delete st.queues[p.pid]; delete st.outputs[p.pid];
  $('#qTable tbody').replaceChildren();
  select(store.all()[0]?.pid || null);
});

// ---- files -------------------------------------------------------------------------
function classOf(path) {
  const dirs = String(path || '').split('/').filter(Boolean).slice(0, -1).reverse();
  for (const d of dirs) { const m = d.match(/(\d{1,4})\s*반/); if (m && +m[1] <= 1023) return +m[1]; }
  for (const d of dirs) { const m = d.match(/^(?:class|cls|반)?[\s_-]*(\d{1,4})$/i); if (m && +m[1] <= 1023) return +m[1]; }
  return null;
}
async function readEntry(entry, out) {
  if (entry.isFile) {
    await new Promise((res) => entry.file((f) => { out.push({ file: f, path: entry.fullPath }); res(); }, res));
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const list = await new Promise((res) => reader.readEntries(res, () => res([])));
      if (!list.length) break;
      for (const e of list) await readEntry(e, out);
    }
  }
}
function addFiles(list) {
  if (!cur()) { toast('먼저 프로젝트를 만들거나 골라 주세요.', 'warn'); return; }
  const def = Math.max(0, Math.min(1023, Number($('#defaultClass').value) || 0));
  let added = 0;
  const q = queue();
  for (const { file: f, path } of list) {
    if (!(f.type.startsWith('image/') || IMG_RE.test(f.name))) continue;
    if (q.some((it) => it.file.name === f.name && it.file.size === f.size && it.path === path)) continue;
    const c = classOf(path) ?? def;
    const item = { file: f, path, cls: c, status: 'wait' };
    item.row = h('tr', {}, h('td', {}, f.name), h('td', { class: 'r' }, clsName(c)), h('td', { class: 'r' }, '–'), h('td', { class: 'r' }, '–'), h('td', { class: 'r' }, '–'), h('td', {}, '–'), h('td', { class: 'r' }, '–'), h('td', {}, h('span', { class: 'pill' }, '대기')));
    q.push(item);
    added++;
  }
  if (!added && list.length) toast('새로 넣을 이미지 파일이 없어요.', 'warn');
  else if (added) {
    const by = {};
    for (const it of q.slice(-added)) by[it.cls] = (by[it.cls] || 0) + 1;
    toast(`${added}장을 넣었어요. ${Object.entries(by).map(([c, n]) => `${clsName(+c)} ${n}장`).join(', ')}`);
  }
  drawQueue();
  refresh();
}
function drawQueue() { $('#qTable tbody').replaceChildren(...queue().map((it) => it.row)); }
function refresh() {
  const q = st.pid ? queue() : [], p = cur();
  const wait = q.filter((it) => it.status === 'wait');
  const size = q.reduce((s, it) => s + it.file.size, 0);
  $('#queueInfo').hidden = !q.length;
  $('#queueInfo').textContent = `${q.length}장, ${fmtBytes(size)}, 처리 대기 ${wait.length}장`;
  $('#clearQueue').hidden = !q.length || st.running;
  $('#qWrap').hidden = !q.length;
  $('#runBtn').disabled = !wait.length || st.running;
  const haveOut = st.pid && outputs().size > 0;
  $('#zipBtn').disabled = !haveOut || st.running;
  $('#certBtn').disabled = !p || !p.files.length || st.running;
  $('#csvBtn').disabled = !p || !p.files.length || st.running;
}
const drop = $('#drop');
$('#files').addEventListener('change', (e) => { addFiles([...e.target.files].map((f) => ({ file: f, path: f.name }))); e.target.value = ''; });
$('#folderIn').addEventListener('change', (e) => { addFiles([...e.target.files].map((f) => ({ file: f, path: f.webkitRelativePath || f.name }))); e.target.value = ''; });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
drop.addEventListener('drop', async (e) => {
  e.preventDefault();
  drop.classList.remove('is-over');
  const items = [...(e.dataTransfer.items || [])];
  const out = [];
  if (items.length && items[0].webkitGetAsEntry) {
    for (const en of items.map((i) => i.webkitGetAsEntry()).filter(Boolean)) await readEntry(en, out);
  } else out.push(...[...e.dataTransfer.files].map((f) => ({ file: f, path: f.name })));
  addFiles(out);
});
$('#clearQueue').addEventListener('click', () => { if (st.running) return; delete st.queues[st.pid]; drawQueue(); refresh(); });

function setRow(it, cells, status, kind = '') {
  const tds = it.row.children;
  cells.forEach((v, i) => { if (v !== undefined) tds[i + 2].textContent = v; });
  tds[7].replaceChildren(h('span', { class: `pill ${kind}` }, status));
}

// ---- protect -------------------------------------------------------------------------
const opt = () => ({
  strength: $('input[name=strength]:checked').value, quality: $('input[name=quality]:checked').value,
  target: $('#target').value, identity: $('#identity').checked, faces: $('#faces').value, format: $('input[name=format]:checked').value,
});
$('#runBtn').addEventListener('click', async () => {
  const p = cur();
  if (!p || st.running) return;
  const o = opt();
  if (o.target === 'none' && !o.identity) { toast('막을 대상을 하나 이상 골라 주세요.', 'warn'); return; }
  st.running = true; st.cancelled = false;
  $$('.controls input, .controls select, .controls button:not(#cancelBtn)').forEach((el) => { el.disabled = true; });
  $('#cancelBtn').hidden = false; $('#cancelBtn').disabled = false;
  renderProjects(); refresh();
  const P = await import('./protect.js');
  const list = queue().filter((it) => it.status === 'wait');
  const used = new Set(outputs().keys());
  const t0 = performance.now();
  let done = 0;
  for (let i = 0; i < list.length && !st.cancelled; i++) {
    const it = list[i];
    setRow(it, [], '처리 중');
    const ti = performance.now();
    try {
      const r = await fileToCanvas(it.file);
      const payload = { school: Number(p.schoolCode), year: p.year, batch: it.cls };
      const res = await P.protectPhoto(r.canvas, {
        strength: o.strength, quality: o.quality, target: o.target, identity: o.identity, faces: o.faces,
        embedId: true, payload, evalModels: [], aiView: false, identityNoise: false,
      }, {
        stage: (t) => { if (t) prog.set(i / list.length, `${i + 1}/${list.length} ${it.file.name}: ${t}`); },
        step: (d, n) => {
          const left = ((performance.now() - t0) / Math.max(0.001, i + d / n)) * (list.length - i - d / n);
          prog.set((i + d / n) / list.length, `${i + 1}/${list.length} ${it.file.name}: 보호를 넣는 중이에요. 남은 시간 약 ${fmtTime(left)}`);
        },
        cancelled: () => st.cancelled,
      });
      const ext = o.format;
      let name = `${clsName(it.cls)}/${stem(it.file.name)}_deepfence.${ext}`;
      for (let k = 2; used.has(name); k++) name = `${clsName(it.cls)}/${stem(it.file.name)}_deepfence_${k}.${ext}`;
      used.add(name);
      const blob = await canvasToBlob(res.out, ext === 'png' ? 'image/png' : 'image/jpeg', 0.95);
      const ms = performance.now() - ti;
      const dist = (res.metrics.identity || []).filter((d) => d !== null);
      const sha = await sha256Hex(blob);
      outputs().set(name, blob);
      const rec = {
        file: it.file.name, out: name, cls: it.cls, id: res.id, faces: res.faces.length, psnr: +res.metrics.psnr.toFixed(2),
        dmin: dist.length ? +Math.min(...dist).toFixed(3) : null, idRead: !!res.metrics.idRead, sha256: sha, phash: res.metrics.phash,
        w: res.out.width, h: res.out.height, ms: Math.round(ms), at: new Date().toISOString(), strength: o.strength, target: o.target, identity: o.identity,
      };
      const fresh = cur();
      fresh.files = fresh.files.filter((f) => f.out !== name);
      fresh.files.push(rec);
      store.put(fresh);
      registry.add({
        id: res.id, school: p.school, schoolCode: p.schoolCode, year: p.year, batch: it.cls, file: name.split('/').pop(),
        sha256: sha, phash: res.metrics.phash, w: rec.w, h: rec.h, faces: rec.faces, psnr: rec.psnr,
        idDist: (res.metrics.identity || []).map((d) => (d === null ? null : +d.toFixed(3))), latent: {}, source: '앨범 작업실',
      });
      it.status = 'done';
      done++;
      setRow(it, [String(rec.faces), `${fmt(rec.psnr, 1)}dB`, rec.dmin === null ? '–' : fmt(rec.dmin, 2), rec.idRead ? res.id : '안 읽힘', fmtTime(ms)], '완료', rec.idRead ? 'ok' : 'warn');
    } catch (err) {
      if (err && err.message === 'CANCELLED') { setRow(it, [], '멈춤', 'warn'); break; }
      console.error(err);
      it.status = 'fail';
      setRow(it, [], err?.message?.length < 60 ? err.message : '실패', 'bad');
    }
  }
  prog.hide();
  st.running = false;
  $$('.controls input, .controls select, .controls button').forEach((el) => { el.disabled = false; });
  $('#cancelBtn').hidden = true;
  if (done) activity.log('protect', `앨범 작업실: ${p.school} ${p.year}학년도 사진 ${done}장 보호`, { n: done });
  toast(st.cancelled ? `멈췄어요. ${done}장을 처리했어요.` : `${done}장을 처리했어요. ${fmtTime(performance.now() - t0)} 걸렸어요. 납품 패키지를 받아 두세요.`, st.cancelled ? 'warn' : 'info', 6000);
  renderProjects();
  renderProject();
});
$('#cancelBtn').addEventListener('click', () => { st.cancelled = true; $('#cancelBtn').disabled = true; });
// Warn before leaving only while processing or when protected photos were made but not downloaded yet.
st.saved = {};
window.addEventListener('beforeunload', (e) => {
  const unsaved = Object.entries(st.outputs).some(([pid, m]) => m.size > (st.saved[pid] || 0));
  if (st.running || unsaved) { e.preventDefault(); e.returnValue = ''; }
});

// ---- delivery --------------------------------------------------------------------------
function logRows(p) {
  const rows = [['class', 'file', 'output', 'provenance_id', 'id_read', 'faces', 'psnr_db', 'face_dist_min', 'width', 'height', 'sha256', 'phash', 'seconds', 'strength', 'target', 'face_swap_guard', 'processed_at']];
  for (const f of [...p.files].sort((a, b) => a.cls - b.cls || a.out.localeCompare(b.out))) {
    rows.push([f.cls, f.file, f.out, f.id, f.idRead ? 1 : 0, f.faces, f.psnr, f.dmin ?? '', f.w, f.h, f.sha256, f.phash, (f.ms / 1000).toFixed(1), f.strength, f.target, f.identity ? 1 : 0, f.at]);
  }
  return rows;
}
const baseName = (p) => `DeepFence_${p.school}_${p.year}`.replace(/[\\/:*?"<>|\s]+/g, '_');
async function certBlob(p) {
  const C = await import('./cert.js');
  const pages = await C.renderDeliveryCertificate(p);
  return { blob: await C.pagesToPdfBlob(pages, `보호 처리 확인서 ${p.school} ${p.year}`), no: pages.no };
}
$('#certBtn').addEventListener('click', async () => {
  const p = cur();
  if (!p) return;
  const btn = $('#certBtn');
  btn.disabled = true;
  try { const { blob } = await certBlob(p); downloadBlob(blob, `${baseName(p)}_보호처리확인서.pdf`); } catch (e) { console.error(e); toast('확인서를 만들지 못했어요.', 'error'); } finally { btn.disabled = false; }
});
$('#csvBtn').addEventListener('click', () => { const p = cur(); if (p) downloadBlob(csvBlob(logRows(p)), `${baseName(p)}_처리기록.csv`); });
$('#zipBtn').addEventListener('click', async () => {
  const p = cur();
  if (!p) return;
  const btn = $('#zipBtn');
  btn.disabled = true;
  btn.textContent = '패키지를 만드는 중이에요';
  try {
    await loadScript(vendor('jszip.min.js'));
    const zip = new window.JSZip(), root = zip.folder(baseName(p));
    for (const [name, blob] of outputs()) root.file(`사진/${name}`, blob);
    const { blob: pdf, no } = await certBlob(p);
    root.file('보호처리확인서.pdf', pdf);
    root.file('처리기록.csv', toCSV(logRows(p)));
    const missing = p.files.length - outputs().size;
    root.file('안내.txt', [
      `DeepFence 보호 처리 납품 패키지`,
      `학교: ${p.school} (학교 코드 ${p.schoolCode}), ${p.year}학년도`,
      `만든 때: ${nowStamp()}, 확인서 번호: ${no}`,
      `사진 폴더는 반별로 나뉘어 있어요. 사진마다 보호 처리와 출처 ID(반 번호 = 묶음 번호)가 들어 있어요.`,
      `인쇄용 파일은 이 사진을 그대로 쓰세요. 다시 저장하거나 크기를 줄이면 출처 ID가 약해질 수 있어요.`,
      missing > 0 ? `이번 패키지에 없는 사진 ${missing}장은 이전에 처리한 기록만 있어요. 해당 사진은 다시 처리해 주세요.` : '',
    ].filter(Boolean).join('\r\n'));
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `${baseName(p)}_납품.zip`);
    st.saved[p.pid] = outputs().size;
    activity.log('album', `납품 패키지를 받았어요: ${p.school} ${p.year}학년도 사진 ${outputs().size}장`);
  } catch (e) {
    console.error(e);
    toast('압축 파일을 만들지 못했어요.', 'error');
  } finally { btn.disabled = false; btn.textContent = '납품 패키지 받기'; refresh(); }
});

// ---- start -------------------------------------------------------------------------------
renderProjects();
const last = localStorage.getItem('df.albums.current');
select(store.get(last) ? last : store.all()[0]?.pid || null);
