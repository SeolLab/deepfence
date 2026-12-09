import {
  $, $$, h, toast, fileToCanvas, setupDropZone, fmt, fmtBytes, progress, csvBlob, downloadBlob, handoffPut,
  activity, tooltip, esc, makeCanvas, ctx2d, displayCopy, stem,
} from './common.js';
import { readMeta } from '../core/meta.js';
import { decodeRGBA } from '../core/provenance.js';

let mesoMod = null;
const meso = () => (mesoMod ??= import('../ml/meso.js'));
const ICON = {
  high: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 22 20H2z"/><path d="M12 10v4M12 17v.5"/></svg>',
  mid: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16v.5"/></svg>',
  low: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
};
const chip = (v) => { const c = h('span', { class: `chip ${v.level}` }); c.innerHTML = `${ICON[v.level]}${esc(v.label)}`; return c; };

// ---- tabs --------------------------------------------------------------------------
const TABS = [['#tPhoto', '#pPhoto'], ['#tVideo', '#pVideo'], ['#tLive', '#pLive']];
for (const [t, p] of TABS) {
  $(t).addEventListener('click', () => {
    for (const [t2, p2] of TABS) { $(t2).setAttribute('aria-selected', String(t2 === t)); $(p2).hidden = p2 !== p; }
    if (p !== '#pLive') stopLive();
  });
}

// ---- photo ---------------------------------------------------------------------------
const photo = { file: null, canvas: null, faces: [] };
function gauge(label, v, verdictOf) {
  const lv = verdictOf(v).level;
  return h('div', { class: `gauge ${lv}` }, h('div', { class: 'row' }, h('span', {}, label), h('b', {}, fmt(v, 2))),
    h('span', { class: 'bar' }, h('span', { style: { width: `${Math.round(v * 100)}%` } })));
}

async function checkPhoto(file) {
  const info = $('#photoInfo');
  info.hidden = false;
  info.textContent = '사진을 살펴보는 중이에요. 처음에는 모델을 받느라 조금 걸려요.';
  try {
    const [r, meta, M] = await Promise.all([fileToCanvas(file), readMeta(file), meso()]);
    const c = r.canvas;
    const dec = decodeRGBA(ctx2d(c).getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    const faces = await M.detectForgery(c, { minConfidence: 0.45 });
    Object.assign(photo, { file, canvas: c, faces, id: dec.ok ? dec.id : '' });
    info.textContent = `${file.name}, ${r.origW} × ${r.origH}px, ${fmtBytes(file.size)}`;
    const max = faces.length ? Math.max(...faces.map((f) => f.fake)) : null;
    const v = max === null ? null : M.verdict(max);
    const lines = [];
    if (!faces.length) lines.push('얼굴을 찾지 못했어요. 얼굴이 작거나 가려져 있으면 검사할 수 없어요.');
    else lines.push(`얼굴 ${faces.length}개를 검사했어요. 가장 높은 점수: ${fmt(max, 2)}`);
    if (dec.ok) lines.push(`이 사진에는 DeepFence 출처 ID(${dec.id})가 있어요. 보호 처리한 앨범 사진에서 나온 사진이에요.`);
    if (meta.ai.length) lines.push(`파일에 AI 생성 표시가 있어요(${meta.ai.map((a) => a.label).join(', ')}).`);
    $('#photoVerdict').replaceChildren(...(v ? [chip(v)] : []), h('p', { class: 'verdict-text' }, lines.join(' ')));
    $('#faceCards').replaceChildren(...faces.map((f, i) => {
      const crop = h('div', { class: 'crop is-blurred' }, f.crop);
      return h('div', { class: 'face-card' }, crop, h('div', { class: 'row-btns' }, h('strong', {}, `얼굴 ${i + 1}`), chip(M.verdict(f.fake))),
        gauge('얼굴 교체 흔적', f.swap, M.verdict), gauge('표정 조작 흔적', f.reenact, M.verdict));
    }));
    const dl = $('#photoSignals');
    dl.replaceChildren();
    const add = (k, ...v) => dl.append(h('dt', {}, k), h('dd', {}, ...v));
    add('출처 ID', dec.ok ? h('span', { class: 'ok' }, `${dec.id} (신호 ${Math.round(Math.min(1, dec.signal) * 100)}%)`) : '없어요');
    add('AI 생성 표시', meta.ai.length ? h('span', { class: 'warn' }, meta.ai.map((a) => a.label).join(', ')) : '파일에 표시가 없어요', h('span', { class: 'sub' }, '표시가 없다고 해서 AI로 만들지 않았다는 뜻은 아니에요.'));
    add('C2PA 자격 증명', meta.c2pa ? '있어요' : '없어요');
    $('#revealBtn').setAttribute('aria-pressed', 'false');
    $('#revealBtn').textContent = '얼굴 보기';
    $('#photoEmpty').hidden = true;
    $('#photoRes').hidden = false;
    activity.log('detect', `사진 검사: ${file.name}, 얼굴 ${faces.length}개${max === null ? '' : `, 최고 ${fmt(max, 2)}`}`, { level: max !== null && max >= 0.7 ? 'high' : undefined });
  } catch (e) {
    console.error(e);
    info.textContent = '';
    toast(e.message?.length < 100 ? e.message : '사진을 검사하지 못했어요.', 'error');
  }
}
setupDropZone($('#dropPhoto'), (f) => checkPhoto(f[0]));
$('#revealBtn').addEventListener('click', () => {
  const on = $('#revealBtn').getAttribute('aria-pressed') !== 'true';
  $('#revealBtn').setAttribute('aria-pressed', String(on));
  $('#revealBtn').textContent = on ? '얼굴 가리기' : '얼굴 보기';
  $$('#faceCards .crop').forEach((c) => c.classList.toggle('is-blurred', !on));
});
$('#toRespondBtn').addEventListener('click', async () => {
  if (!photo.file) { location.href = 'respond.html'; return; }
  const max = photo.faces.length ? Math.max(...photo.faces.map((f) => f.fake)) : undefined;
  const { sha256Hex } = await import('./common.js');
  await handoffPut('report', { at: Date.now(), name: photo.file.name, id: photo.id || '', fake: max, sha: await sha256Hex(photo.file) });
  location.href = 'respond.html?from=detect';
});
$('#toVerifyBtn').addEventListener('click', async () => {
  if (!photo.file) return;
  await handoffPut('verify', { file: photo.file, name: photo.file.name, at: Date.now() });
  location.href = 'verify.html?from=detect';
});

// ---- video ------------------------------------------------------------------------------
const vprog = progress($('#videoProg'));
const video = $('#videoEl');
const vs = { file: null, url: null, rows: [], cancelled: false, running: false };

function takeVideo(file) {
  if (vs.url) URL.revokeObjectURL(vs.url);
  vs.file = file; vs.url = URL.createObjectURL(file); vs.rows = [];
  video.src = vs.url;
  video.hidden = false;
  video.classList.toggle('is-blurred', $('#videoReveal').getAttribute('aria-pressed') !== 'true');
  $('#videoBar').hidden = false;
  $('#videoEmpty').hidden = true;
  $('#videoRes').hidden = true;
  const info = $('#videoInfo');
  info.hidden = false;
  info.textContent = '영상을 여는 중이에요.';
  video.onloadedmetadata = () => {
    info.textContent = `${file.name}, ${video.videoWidth} × ${video.videoHeight}px, ${fmt(video.duration, 1)}초, ${fmtBytes(file.size)}`;
    $('#videoRun').disabled = false;
  };
  video.onerror = () => { info.textContent = '이 영상 형식은 브라우저에서 열 수 없어요. MP4(H.264)나 WebM으로 바꿔 주세요.'; $('#videoRun').disabled = true; };
}
{
  const zone = $('#dropVideo'), input = zone.querySelector('input');
  const pick = (list) => { const f = [...list].find((x) => x.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(x.name)); if (f) takeVideo(f); else toast('영상 파일을 골라 주세요.', 'warn'); };
  input.addEventListener('change', () => { if (input.files.length) pick(input.files); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('is-over'); pick(e.dataTransfer.files); });
}

function seek(t) {
  return new Promise((res) => {
    let done = false;
    const fin = () => { if (!done) { done = true; video.removeEventListener('seeked', fin); res(); } };
    video.addEventListener('seeked', fin);
    setTimeout(fin, 4000);
    video.currentTime = t;
  });
}

$('#videoRun').addEventListener('click', async () => {
  if (vs.running || !vs.file) return;
  const step = Number($('input[name=step]:checked').value), maxN = Number($('#maxFrames').value);
  const times = [];
  for (let t = 0; t < video.duration && times.length < maxN; t += step) times.push(Math.min(t, Math.max(0, video.duration - 0.05)));
  vs.rows = []; vs.cancelled = false; vs.running = true;
  $('#videoRun').disabled = true; $('#videoStop').hidden = false;
  video.pause();
  try {
    vprog.set(0, '모델을 준비하는 중이에요.');
    const M = await meso();
    const long = Math.min(960, Math.max(video.videoWidth, video.videoHeight));
    const f = long / Math.max(video.videoWidth, video.videoHeight);
    const frame = makeCanvas(video.videoWidth * f, video.videoHeight * f), fx = ctx2d(frame);
    const t0 = performance.now();
    for (let i = 0; i < times.length && !vs.cancelled; i++) {
      await seek(times[i]);
      fx.drawImage(video, 0, 0, frame.width, frame.height);
      const faces = await M.detectForgery(frame, { minConfidence: 0.45 });
      const best = faces.reduce((a, b) => (!a || b.fake > a.fake ? b : a), null);
      vs.rows.push({ t: times[i], faces: faces.length, swap: best ? best.swap : null, reenact: best ? best.reenact : null, fake: best ? best.fake : null, crop: best ? displayCopy(best.crop, 160) : null });
      const left = ((performance.now() - t0) / (i + 1)) * (times.length - i - 1);
      vprog.set((i + 1) / times.length, `${i + 1}/${times.length} 장면 검사 중이에요. 남은 시간 약 ${Math.max(1, Math.round(left / 1000))}초`);
      if (i % 3 === 2 || i === times.length - 1) renderVideo(M);
    }
    vprog.hide();
    renderVideo(M);
    const scored = vs.rows.filter((r) => r.fake !== null);
    const max = scored.length ? Math.max(...scored.map((r) => r.fake)) : null;
    activity.log('detect', `영상 검사: ${vs.file.name}, 장면 ${vs.rows.length}개${max === null ? '' : `, 최고 ${fmt(max, 2)}`}`, { level: vs.level === 'high' ? 'high' : undefined });
    if (vs.cancelled) toast('검사를 멈췄어요. 지금까지 결과를 보여 드려요.', 'warn');
  } catch (e) {
    console.error(e);
    vprog.hide();
    toast('영상을 검사하지 못했어요.', 'error');
  } finally {
    vs.running = false;
    $('#videoRun').disabled = false; $('#videoStop').hidden = true;
  }
});
$('#videoStop').addEventListener('click', () => { vs.cancelled = true; });

function renderVideo(M) {
  $('#videoRes').hidden = false;
  const rows = vs.rows, scored = rows.filter((r) => r.fake !== null);
  const step = Number($('input[name=step]:checked').value);
  if (scored.length) {
    const mean = scored.reduce((s2, r) => s2 + r.fake, 0) / scored.length;
    const top = scored.reduce((a, b) => (b.fake > a.fake ? b : a));
    const sus = scored.filter((r) => r.fake >= 0.7).length;
    // Video verdict: many suspicious scenes -> high; any suspicious scene or a high average -> check.
    const level = sus / scored.length >= 0.2 ? 'high' : (top.fake >= 0.7 || mean >= 0.4) ? 'mid' : 'low';
    const v = M.verdict(level === 'high' ? 0.9 : level === 'mid' ? 0.5 : 0);
    const text = `${rows.length}개 장면 중 ${scored.length}개에서 얼굴을 찾았어요(평균 점수 ${fmt(mean, 2)}). 0.7 이상인 장면이 ${sus}개(약 ${fmt(sus * step, 1)}초)이고, 가장 높은 점수는 ${fmt(top.t, 1)}초 장면(${fmt(top.fake, 2)})이에요.`;
    $('#videoSummary').replaceChildren(chip(v), ' ', text);
    vs.level = level;
  } else {
    $('#videoSummary').textContent = `${rows.length}개 장면에서 얼굴을 찾지 못했어요. 얼굴이 크게 나오는 영상으로 다시 해 보세요.`;
    vs.level = null;
  }
  drawTimeline();
  const best = [...scored].sort((a, b) => b.fake - a.fake).slice(0, 6);
  const reveal = $('#videoReveal').getAttribute('aria-pressed') === 'true';
  $('#topFrames').replaceChildren(...best.map((r) => {
    const c = r.crop;
    c.style.filter = reveal ? '' : 'blur(10px)';
    return h('figure', { title: '이 장면으로 이동', onclick: () => { video.pause(); video.currentTime = r.t; video.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, c, h('figcaption', {}, `${fmt(r.t, 1)}초, 점수 ${fmt(r.fake, 2)}`));
  }));
}
$('#videoReveal').addEventListener('click', () => {
  const on = $('#videoReveal').getAttribute('aria-pressed') !== 'true';
  $('#videoReveal').setAttribute('aria-pressed', String(on));
  $('#videoReveal').textContent = on ? '영상과 얼굴 가리기' : '영상과 얼굴 보기';
  $$('#topFrames canvas').forEach((c) => { c.style.filter = on ? '' : 'blur(10px)'; });
  video.classList.toggle('is-blurred', !on);
});

let vtip = null;
function drawTimeline() {
  const fig = $('#videoFig');
  const W = fig.clientWidth, H = fig.clientHeight, padL = 30, padB = 22, padT = 8, padR = 8;
  const dur = Math.max(1, video.duration || 1);
  const x = (t) => padL + (W - padL - padR) * (t / dur), y = (v) => padT + (H - padT - padB) * (1 - v);
  let svg = '';
  for (const g of [0, 0.4, 0.7, 1]) {
    svg += `<line x1="${padL}" x2="${W - padR}" y1="${y(g)}" y2="${y(g)}" stroke="${g === 0.7 ? '#E5806F' : '#2F4639'}" stroke-width="1" ${g === 0.7 ? 'stroke-dasharray="4 4"' : ''}/>`;
    svg += `<text x="${padL - 6}" y="${y(g) + 4}" text-anchor="end">${g}</text>`;
  }
  const ticks = 6;
  for (let i = 0; i <= ticks; i++) { const t = (dur / ticks) * i; svg += `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${fmt(t, 0)}초</text>`; }
  let d = '', pen = false;
  for (const r of vs.rows) {
    if (r.fake === null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(r.t).toFixed(1)},${y(r.fake).toFixed(1)} `;
    pen = true;
  }
  svg += `<path d="${d}" fill="none" stroke="#338ced" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  for (const r of vs.rows) {
    if (r.fake === null) continue;
    const hot = r.fake >= 0.7;
    svg += `<circle cx="${x(r.t)}" cy="${y(r.fake)}" r="${hot ? 4.5 : 3}" fill="${hot ? '#dc3c3d' : '#338ced'}" stroke="#1A2C22" stroke-width="2"/>`;
  }
  svg += `<text x="${W - padR}" y="${y(0.7) - 5}" text-anchor="end">의심 기준 0.7</text>`;
  svg += `<line class="cross" x1="0" x2="0" y1="${padT}" y2="${H - padB}" stroke="#A3B9AA" stroke-width="1" visibility="hidden"/>`;
  fig.querySelector('svg')?.remove();
  fig.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="장면별 합성 흔적 점수 그래프">${svg}</svg>`);
  if (!vtip) {
    vtip = tooltip(fig);
    fig.addEventListener('pointermove', (e) => {
      const r = fig.getBoundingClientRect(), px = e.clientX - r.left;
      const t = ((px - padL) / (fig.clientWidth - padL - padR)) * Math.max(1, video.duration || 1);
      let best = null;
      for (const row of vs.rows) if (!best || Math.abs(row.t - t) < Math.abs(best.t - t)) best = row;
      const cross = fig.querySelector('.cross');
      if (!best) { vtip.hide(); return; }
      const cx = padL + (fig.clientWidth - padL - padR) * (best.t / Math.max(1, video.duration || 1));
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
      vtip.show(`<div>${fmt(best.t, 1)}초</div><div>${best.fake === null ? '얼굴 없음' : `점수 <b>${fmt(best.fake, 2)}</b>`}</div><div>얼굴 ${best.faces}개</div>`, px, e.clientY - r.top);
    });
    fig.addEventListener('pointerleave', () => { vtip.hide(); fig.querySelector('.cross')?.setAttribute('visibility', 'hidden'); });
    new ResizeObserver(() => { if (vs.rows.length) drawTimeline(); }).observe(fig);
  }
}
$('#videoCsv').addEventListener('click', () => {
  const rows = [['time_s', 'faces', 'face_swap_score', 'reenactment_score', 'score']];
  for (const r of vs.rows) rows.push([r.t.toFixed(2), r.faces, r.swap === null ? '' : r.swap.toFixed(4), r.reenact === null ? '' : r.reenact.toFixed(4), r.fake === null ? '' : r.fake.toFixed(4)]);
  downloadBlob(csvBlob(rows), `deepfence_video_${stem(vs.file?.name || 'video')}.csv`);
});

// ---- live camera ----------------------------------------------------------------------------
const lv = { stream: null, running: false, busy: false, tracks: [], frames: 0, t0: 0, max: 0, started: 0 };
const liveVideo = $('#liveVideo'), liveCanvas = $('#liveCanvas');
async function startLive() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('이 브라우저에서는 카메라를 쓸 수 없어요.', 'warn'); return; }
  try {
    lv.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    toast(isSecureContext ? '카메라를 열지 못했어요. 브라우저의 카메라 권한을 확인해 주세요.' : '카메라는 https 주소에서만 쓸 수 있어요.', 'warn');
    return;
  }
  liveVideo.srcObject = lv.stream;
  await liveVideo.play().catch(() => {});
  $('#liveStart').disabled = true; $('#liveStop').disabled = false;
  Object.assign(lv, { running: true, tracks: [], frames: 0, t0: performance.now(), max: 0, started: Date.now() });
  setMirror();
  await meso();
  loop();
}
function stopLive() {
  if (!lv.running && !lv.stream) return;
  lv.running = false;
  if (lv.stream) lv.stream.getTracks().forEach((t) => t.stop());
  lv.stream = null;
  liveCanvas.getContext('2d').clearRect(0, 0, liveCanvas.width, liveCanvas.height);
  $('#liveStart').disabled = false; $('#liveStop').disabled = true;
  if (lv.started) {
    activity.log('detect', `카메라 검사 ${Math.round((Date.now() - lv.started) / 1000)}초, 최고 ${fmt(lv.max, 2)}`, { level: lv.max >= 0.7 ? 'high' : undefined });
    lv.started = 0;
  }
}
function setMirror() { liveVideo.style.transform = $('#liveMirror').checked ? 'scaleX(-1)' : ''; }
$('#liveMirror').addEventListener('change', setMirror);
$('#liveStart').addEventListener('click', startLive);
$('#liveStop').addEventListener('click', stopLive);
window.addEventListener('pagehide', stopLive);

const work = makeCanvas(640, 480), wx = ctx2d(work);
async function loop() {
  if (!lv.running) return;
  if (!liveVideo.videoWidth) { requestAnimationFrame(loop); return; }
  const M = await meso();
  const vw = liveVideo.videoWidth, vh = liveVideo.videoHeight, f = Math.min(1, 640 / Math.max(vw, vh));
  if (work.width !== Math.round(vw * f)) { work.width = Math.round(vw * f); work.height = Math.round(vh * f); }
  wx.drawImage(liveVideo, 0, 0, work.width, work.height);
  let faces = [];
  try { faces = await M.detectForgery(work, { tiny: true, inputSize: 320, minConfidence: 0.5 }); } catch (e) { console.error(e); }
  // smooth each face's score over time by matching to the nearest track
  const now = performance.now();
  const next = faces.map((fc) => {
    const cx = fc.box.x + fc.box.w / 2, cy = fc.box.y + fc.box.h / 2;
    let tr = null, bd = Infinity;
    for (const t of lv.tracks) { const d = Math.hypot(t.cx - cx, t.cy - cy); if (d < bd) { bd = d; tr = t; } }
    const ema = tr && bd < fc.box.w ? tr.score * 0.7 + fc.fake * 0.3 : fc.fake;
    return { cx, cy, score: ema, box: fc.box };
  });
  lv.tracks = next;
  for (const t of next) lv.max = Math.max(lv.max, t.score);
  lv.frames++;
  // draw overlay in video pixels; mirror boxes (not text) when the video is mirrored
  if (liveCanvas.width !== vw) { liveCanvas.width = vw; liveCanvas.height = vh; }
  const g = liveCanvas.getContext('2d'), mirror = $('#liveMirror').checked;
  g.clearRect(0, 0, vw, vh);
  g.lineWidth = Math.max(2, vw / 320);
  g.font = `600 ${Math.max(14, Math.round(vw / 40))}px "DF Sans", sans-serif`;
  for (const t of next) {
    const b = { x: t.box.x / f, y: t.box.y / f, w: t.box.w / f, h: t.box.h / f };
    const x0 = mirror ? vw - b.x - b.w : b.x;
    const v = M.verdict(t.score);
    const col = v.level === 'high' ? '#E5806F' : v.level === 'mid' ? '#E2B55A' : '#78C060';
    g.strokeStyle = col;
    g.strokeRect(x0, b.y, b.w, b.h);
    const label = `${v.label} ${t.score.toFixed(2)}`;
    const tw = g.measureText(label).width + 12, th = Math.max(20, Math.round(vw / 30));
    g.fillStyle = col;
    g.fillRect(x0, Math.max(0, b.y - th), tw, th);
    g.fillStyle = '#0F1E17';
    g.fillText(label, x0 + 6, Math.max(0, b.y - th) + th * 0.72);
  }
  const fps = lv.frames / ((now - lv.t0) / 1000);
  const avg = next.length ? next.reduce((s, t) => s + t.score, 0) / next.length : null;
  $('#liveStats').replaceChildren(h('dt', {}, '얼굴'), h('dd', {}, `${next.length}개`), h('dt', {}, '평균 점수'), h('dd', {}, avg === null ? '–' : fmt(avg, 2)), h('dt', {}, '검사 속도'), h('dd', {}, `초당 ${fmt(fps, 1)}회`));
  $('#liveHud').replaceChildren(h('span', {}, `초당 ${fmt(fps, 1)}회`), h('span', {}, `얼굴 ${next.length}개`));
  requestAnimationFrame(loop);
}
