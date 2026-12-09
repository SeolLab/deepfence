import { $, $$, h, toast, fileToCanvas, setupDropZone, registry, handoffGet, handoffPut, fmt, pct, fmtBytes, sha256Hex, params, ctx2d, displayCopy, nowStamp, activity, makeCanvas, progress } from './common.js';
import { decodeRGBA } from '../core/provenance.js';
import { phashCanvas, hamming } from '../core/phash.js';
import { readMeta } from '../core/meta.js';
import { elaCanvas } from '../core/ela.js';
import { renderCertificate, saveCertificatePDF, saveCertificatePNG, certNumber } from './cert.js';

const state = { info: null, canvas: null, cert: null, ela: null, faces: null, forgery: undefined, file: null };

// Opened from a certificate QR code.
const qr = { id: params.get('id'), sha: params.get('sha'), no: params.get('no') };
if (qr.sha) {
  const note = $('#qrNote');
  note.hidden = false;
  note.append(
    h('strong', {}, `확인서 ${qr.no || ''}로 열었어요. `),
    qr.id ? `확인서에 적힌 출처 ID는 ${qr.id}예요. ` : '확인서에는 출처 ID가 없어요. ',
    '같은 사진을 올리면 확인서를 만든 파일과 같은지 바로 비교해요.',
  );
}

const recsCount = () => registry.all().length;
const yes = (t) => h('span', { class: 'ok' }, t);
const no = (t) => h('span', { class: 'warn' }, t);

async function check(file, nameOverride) {
  const name = nameOverride || file.name || 'image';
  try {
    $('#fileInfo').hidden = false;
    $('#fileInfo').textContent = '사진을 살펴보는 중이에요.';
    const [r, meta, sha] = await Promise.all([fileToCanvas(file), readMeta(file), sha256Hex(file)]);
    const c = r.canvas;
    const t0 = performance.now();
    const dec = decodeRGBA(ctx2d(c).getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    const ph = phashCanvas(c);
    const recs = registry.all();
    const match = dec.ok ? recs.filter((x) => x.id === dec.id) : [];
    const exact = recs.find((x) => x.sha256 === sha) || null;
    let nearest = null;
    for (const rec of recs) {
      const d = hamming(ph, rec.phash);
      if (!nearest || d < nearest.dist) nearest = { record: rec, dist: d };
    }
    const ms = performance.now() - t0;
    state.canvas = c;
    state.ela = null;
    state.cert = null;
    state.info = {
      name, file: { name, size: file.size, sizeText: fmtBytes(file.size), w: r.origW, h: r.origH, format: meta.format },
      sha256: sha, decode: dec, match: match[0] || exact || null, matches: match, exact, nearest, meta, phash: ph, ms,
    };
    state.file = file;
    state.faces = null;
    state.forgery = undefined;
    $('#fileInfo').textContent = `${name}, ${r.origW} × ${r.origH}px, ${fmtBytes(file.size)}`;
    render();
    activity.log('verify', `출처 확인: ${name}${dec.ok ? ` (${dec.id})` : ', 출처 ID 없음'}`, { found: dec.ok });
    analyzeFaces();
  } catch (e) {
    console.error(e);
    $('#fileInfo').textContent = '';
    toast(e.message || '사진을 확인하지 못했어요.', 'error');
  }
}

function summary(info, withId = true) {
  const d = info.decode, m = info.match;
  const parts = [];
  const lead = withId ? `이 사진에서 출처 ID(${d.id})를 찾았어요. ` : '';
  if (d.ok && m) parts.push(`${lead}발급 대장 기록으로 보면 ${m.school || `학교 코드 ${m.schoolCode}`} ${m.year}학년도 앨범 사진에서 나온 것으로 보여요.`);
  else if (d.ok) parts.push(`${lead}학교 코드 ${String(d.payload.school).padStart(7, '0')}, ${d.payload.year}학년도, 묶음 ${d.payload.batch} 앨범 사진에서 나온 것으로 보여요. 이 기기의 발급 대장에는 기록이 없어요.`);
  else if (info.nearest && info.nearest.dist <= 10) parts.push(`출처 ID는 읽지 못했지만, 발급 대장의 ${info.nearest.record.file}와 사진 지문이 가까워요.`);
  else parts.push(`${withId ? '출처 ID를 읽지 못했어요. ' : ''}DeepFence로 처리하지 않았거나, 많이 잘리거나 변형된 사진일 수 있어요.`);
  if (info.meta.ai.length) parts.push(`파일에 AI 생성 표시가 있어요(${info.meta.ai.map((a) => a.label).join(', ')}).`);
  if (state.forgery && state.forgery.score >= 0.7) parts.push(`얼굴 합성 흔적 점수(${fmt(state.forgery.score, 2)})가 높아요.`);
  return parts.join(' ');
}

function render() {
  const info = state.info, d = info.decode;
  $('#empty').hidden = true;
  $('#certBox').hidden = true;
  const v = $('#verdict');
  v.replaceChildren(
    h('p', { class: 'hint' }, d.ok ? '찾은 출처 ID' : '출처 ID'),
    h('p', { class: `big-id ${d.ok ? '' : 'warn'}` }, d.ok ? d.id : '읽지 못했어요'),
    h('p', { class: 'verdict-text' }, summary(info, false)),
  );
  const dl = $('#detail');
  dl.replaceChildren();
  const add = (dt, ...dd) => dl.append(h('dt', {}, dt), h('dd', {}, ...dd));
  if (d.ok) {
    add('담긴 정보', `학교 코드 ${String(d.payload.school).padStart(7, '0')}, ${d.payload.year}학년도, 묶음 ${d.payload.batch}`);
  }
  add('신호 세기', h('div', { class: 'meter' }, h('span', {}, d.ok ? '판독 성공' : '판독 실패'),
    h('span', { class: 'bar' }, h('span', { style: { width: `${Math.min(1, d.signal) * 100}%` } })), h('b', {}, pct(Math.min(1, d.signal)))),
  h('span', { class: 'sub' }, d.ok ? `오류 보정 ${d.flips}비트. 압축이나 크기 변경을 거치면 신호가 약해져요.` : '출처 ID가 없는 사진도 0~30% 정도로 나와요.'));
  if (info.matches.length) add('발급 대장', yes(`같은 출처 ID 기록 ${info.matches.length}건이 있어요.`),
    h('span', { class: 'sub' }, info.matches.slice(0, 3).map((m) => `${m.no}번 ${m.school || m.schoolCode} ${m.file}`).join(', ')));
  else add('발급 대장', d.ok ? no('이 기기의 발급 대장에는 같은 출처 ID가 없어요.') : h('span', { class: 'sub' }, '대조할 출처 ID가 없어요.'));
  if (info.exact) add('파일 비교', yes(`발급 대장 ${info.exact.no}번 파일과 완전히 같아요.`));
  if (info.nearest && info.nearest.dist <= 16) add('사진 지문', `${info.nearest.record.file}와 64비트 중 ${info.nearest.dist}비트 달라요.`,
    h('span', { class: 'sub' }, info.nearest.dist <= 10 ? '10비트 이하라 같은 사진일 가능성이 높아요.' : '비슷하지만 같은 사진인지는 확실하지 않아요.'));
  else if (recsCount()) add('사진 지문', '발급 대장에 비슷한 사진이 없어요.');
  if (qr.sha) add('확인서 파일', info.sha256.startsWith(qr.sha) ? yes('확인서를 만든 파일과 같아요.') : no('확인서를 만든 파일과 달라요. 다시 저장되었거나 다른 사진이에요.'));
  dl.append(h('dt', {}, '얼굴 합성 흔적'), h('dd', { id: 'forgeryDD' }, h('span', { class: 'sub' }, '얼굴을 검사하는 중이에요.')));
  const m = info.meta;
  add('AI 생성 표시', m.ai.length ? h('span', { class: 'warn' }, m.ai.map((a) => `${a.label}: ${a.detail}`).join(' ')) : '파일에 표시가 없어요.',
    h('span', { class: 'sub' }, '표시가 없다고 해서 AI로 만들지 않았다는 뜻은 아니에요.'));
  add('C2PA 자격 증명', m.c2pa ? yes('있어요. 출처 기록을 담은 파일이에요.') : '없어요.');
  const sw = m.fields.Software || m.fields.CreatorTool;
  const cam = [m.fields.Make, m.fields.Model].filter(Boolean).join(' ');
  add('파일 정보', `${info.file.format}${cam ? `, 촬영 기기 ${cam}` : ''}${sw ? `, 편집 프로그램 ${sw}` : ''}`, h('span', { class: 'sub' }, `SHA-256 ${info.sha256.slice(0, 16)}…`));

  const frame = $('#peekFrame');
  frame.replaceChildren(displayCopy(state.canvas, 900));
  frame.classList.add('is-blurred');
  $('#peekBtn').setAttribute('aria-pressed', 'false');
  $('#peekBtn').textContent = '사진 보기';
  $('#elaBtn').setAttribute('aria-pressed', 'false');
  $('#elaNote').hidden = true;
  $('#results').hidden = false;
  resetMatch();
}

$('#peekBtn').addEventListener('click', () => {
  const frame = $('#peekFrame');
  const showing = frame.classList.toggle('is-blurred') === false;
  $('#peekBtn').setAttribute('aria-pressed', String(showing));
  $('#peekBtn').textContent = showing ? '사진 가리기' : '사진 보기';
});
$('#elaBtn').addEventListener('click', async () => {
  const btn = $('#elaBtn'), frame = $('#peekFrame');
  const on = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(on));
  if (on) {
    if (!state.ela) state.ela = (await elaCanvas(state.canvas)).canvas;
    frame.replaceChildren(state.ela);
    frame.classList.remove('is-blurred');
    $('#peekBtn').textContent = '사진 가리기';
    $('#peekBtn').setAttribute('aria-pressed', 'true');
  } else {
    frame.replaceChildren(displayCopy(state.canvas, 900));
  }
  $('#elaNote').hidden = !on;
});

$('#certBtn').addEventListener('click', async () => {
  const info = state.info;
  if (!info) return;
  const btn = $('#certBtn');
  btn.disabled = true;
  try {
    const no = certNumber();
    const m = info.match;
    const certInfo = {
      no, issued: nowStamp(), file: info.file, sha256: info.sha256, decode: info.decode,
      match: m ? { ...m, createdText: m.created ? nowStamp(new Date(m.created)) : '' } : null,
      nearest: info.nearest && info.nearest.dist <= 16 ? info.nearest : null, meta: { ai: info.meta.ai, c2pa: info.meta.c2pa, software: info.meta.fields.Software || info.meta.fields.CreatorTool || '' },
      summary: summary(info), forgery: state.forgery,
    };
    const c = await renderCertificate(certInfo);
    state.cert = { canvas: c, no };
    $('#certSlot').replaceChildren(c);
    $('#certBox').hidden = false;
    $('#certBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`출처 확인서 ${no}를 만들었어요.`);
  } catch (e) {
    console.error(e);
    toast('확인서를 만들지 못했어요.', 'error');
  } finally { btn.disabled = false; }
});
$('#certPdf').addEventListener('click', async () => { if (state.cert) await saveCertificatePDF(state.cert.canvas, state.cert.no).catch((e) => toast(e.message, 'error')); });
$('#certPng').addEventListener('click', async () => { if (state.cert) await saveCertificatePNG(state.cert.canvas, state.cert.no); });

setupDropZone($('#drop'), (files) => check(files[0]));

const FROM = { studio: '사진 한 장 보호에서 만든 사진', detect: '딥페이크 탐지에서 본 사진', monitor: '모니터링에서 찾은 사진' };
if (FROM[params.get('from')]) {
  handoffGet('verify').then((v) => {
    if (v && v.file) { toast(`${FROM[params.get('from')]}을 불러왔어요.`); check(v.file, v.name); handoffPut('verify', null).catch(() => {}); }
  }).catch(() => {});
}

// ---- face check (MesoNet) ------------------------------------------------------------------
let faceToken = 0;
async function analyzeFaces() {
  const my = ++faceToken;
  const cell = () => $('#forgeryDD');
  try {
    const [E, M] = await Promise.all([import('../ml/engine.js'), import('../ml/meso.js')]);
    const faces = await E.detectFaces(state.canvas, 0.45);
    if (my !== faceToken) return;
    const scored = faces.length ? await M.detectForgery(state.canvas, { faces }) : [];
    if (my !== faceToken) return;
    state.faces = scored;
    if (!scored.length) {
      state.forgery = null;
      cell()?.replaceChildren('얼굴을 찾지 못했어요.', h('span', { class: 'sub' }, '얼굴이 작거나 가려진 사진은 검사할 수 없어요.'));
    } else {
      const max = Math.max(...scored.map((f) => f.fake)), v = M.verdict(max);
      state.forgery = { score: max, label: v.label, level: v.level, n: scored.length };
      const cls = v.level === 'high' ? 'warn' : v.level === 'mid' ? 'warn' : 'ok';
      cell()?.replaceChildren(h('span', { class: cls }, `${fmt(max, 2)}, ${v.label}`),
        h('span', { class: 'sub' }, `얼굴 ${scored.length}개 중 가장 높은 점수예요. 공개 탐지 모델(MesoNet)의 참고값이에요.`));
      if (max >= 0.7) $('#verdict .verdict-text').textContent = summary(state.info, false);
    }
    setupMatch();
  } catch (e) {
    console.error(e);
    if (my !== faceToken) return;
    cell()?.replaceChildren('얼굴 검사를 하지 못했어요.');
    $('#fmWait').hidden = true;
    $('#fmInfo').hidden = false;
    $('#fmInfo').textContent = '얼굴 검사를 하지 못해 대조할 수 없어요. 새로고침한 뒤 다시 해 주세요.';
  }
}

// ---- find the album original by face (제보 사본 대조) --------------------------------------
const fmProg = progress($('#fmProg'));
const fm = { album: [], names: new Set(), running: false, stop: false };
function resetMatch() {
  $('#fmResults').replaceChildren();
  $('#fmInfo').hidden = true;
  $('#fmPick').hidden = true;
  $('#fmWait').hidden = false;
}
function setupMatch() {
  $('#fmWait').hidden = true;
  if (!state.faces || !state.faces.length) {
    $('#fmInfo').hidden = false;
    $('#fmInfo').textContent = '이 사진에서 얼굴을 찾지 못해 대조할 수 없어요.';
    return;
  }
  $('#fmPick').hidden = false;
  if (fm.album.length) showMatches();
}
function thumbOf(src, box, size = 112) {
  const s = Math.max(box.w, box.h) * 1.5, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const c = makeCanvas(size, size);
  c.getContext('2d').drawImage(src, cx - s / 2, cy - s / 2, s, s, 0, 0, size, size);
  return c;
}
async function indexAlbum(list) {
  const files = list.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name));
  if (!files.length) { toast('이미지 파일이 없어요.', 'warn'); return; }
  const take = files.slice(0, 400);
  if (files.length > 400) toast('처음 400장만 대조해요.', 'warn');
  fm.running = true; fm.stop = false;
  $('#fmStop').hidden = false;
  $$('#fmPick label').forEach((l) => l.classList.add('is-disabled'));
  const E = await import('../ml/engine.js');
  let n = 0;
  const t0 = performance.now();
  for (let i = 0; i < take.length && !fm.stop; i++) {
    const f = take[i], key = `${f.webkitRelativePath || f.name}|${f.size}`;
    if (fm.names.has(key)) continue;
    fm.names.add(key);
    try {
      const r = await fileToCanvas(f, 2_000_000);
      const faces = await E.detectFaces(r.canvas, 0.5);
      for (const fc of faces) if (fc.descriptor) fm.album.push({ name: f.webkitRelativePath || f.name, d: fc.descriptor, thumb: thumbOf(r.canvas, fc.box) });
      n++;
    } catch (e) { console.warn(f.name, e); }
    const left = ((performance.now() - t0) / (i + 1)) * (take.length - i - 1);
    fmProg.set((i + 1) / take.length, `${i + 1}/${take.length}장에서 얼굴을 찾는 중이에요. 남은 시간 약 ${Math.max(1, Math.round(left / 1000))}초`);
  }
  fmProg.hide();
  fm.running = false;
  $('#fmStop').hidden = true;
  $$('#fmPick label').forEach((l) => l.classList.remove('is-disabled'));
  showMatches();
  const found = $$('#fmResults .match.high, #fmResults .match.mid').length;
  activity.log('trace', `얼굴 대조: 앨범 사진 ${fm.names.size}장, 후보 ${found}건`, { found: found > 0 });
}
function showMatches() {
  const faces = state.faces || [];
  $('#fmInfo').hidden = false;
  $('#fmInfo').textContent = `앨범 사진에서 얼굴 ${fm.album.length}개를 찾아 대조했어요. 얼굴 정보는 저장하지 않아요.`;
  const reveal = $('#fmReveal').getAttribute('aria-pressed') === 'true';
  const rows = faces.map((q, i) => {
    const best = fm.album.map((a) => ({ a, d: dist(q.descriptor, a.d) })).filter((x) => x.d < 0.6).sort((x, y) => x.d - y.d).slice(0, 3);
    const qc = h('div', { class: `crop${reveal ? '' : ' is-blurred'}` }, displayCopy(q.crop, 112));
    const list = best.length
      ? h('ul', { class: 'match-list' }, ...best.map(({ a, d }) => {
        const level = d < 0.45 ? 'high' : 'mid';
        const tc = a.thumb.cloneNode ? copyCanvas(a.thumb) : a.thumb;
        return h('li', { class: `match ${level}` }, h('div', { class: `crop${reveal ? '' : ' is-blurred'}` }, tc),
          h('div', {}, h('strong', {}, a.name), h('span', {}, `거리 ${fmt(d, 2)}, ${level === 'high' ? '같은 사람일 가능성이 높아요' : '같은 사람일 수 있어요'}`)));
      }))
      : h('p', { class: 'hint' }, '앨범 사진에서 같은 사람을 찾지 못했어요.');
    return h('div', { class: 'match-row' }, h('div', { class: 'match-q' }, qc, h('span', {}, `이 사진의 얼굴 ${i + 1}`)), list);
  });
  $('#fmResults').replaceChildren(...rows);
}
function copyCanvas(c) { const k = makeCanvas(c.width, c.height); k.getContext('2d').drawImage(c, 0, 0); return k; }
function dist(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
$('#albumDir').addEventListener('change', (e) => { if (!fm.running) indexAlbum([...e.target.files]); e.target.value = ''; });
$('#albumFiles').addEventListener('change', (e) => { if (!fm.running) indexAlbum([...e.target.files]); e.target.value = ''; });
$('#fmStop').addEventListener('click', () => { fm.stop = true; });
$('#fmReveal').addEventListener('click', () => {
  const on = $('#fmReveal').getAttribute('aria-pressed') !== 'true';
  $('#fmReveal').setAttribute('aria-pressed', String(on));
  $('#fmReveal').textContent = on ? '얼굴 가리기' : '얼굴 보기';
  $$('#fmResults .crop').forEach((c) => c.classList.toggle('is-blurred', !on));
});

// ---- hand over to the report helper ----------------------------------------------------------
$('#reportBtn').addEventListener('click', async () => {
  const info = state.info;
  if (!info) return;
  await handoffPut('report', { at: Date.now(), name: info.name, id: info.decode.ok ? info.decode.id : '', fake: state.forgery ? state.forgery.score : undefined, sha: info.sha256 });
  location.href = 'respond.html?from=verify';
});
