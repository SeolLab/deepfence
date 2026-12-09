import {
  $, $$, h, toast, fileToCanvas, canvasToBlob, downloadBlob, sha256Hex, setupDropZone, registry, prefs,
  handoffPut, activity, fmt, pct, fmtTime, progress, readIdForm, fillIdForm, validateIdForm, stem, makeCanvas, ctx2d,
} from './common.js';
import { CompareViewer } from './viewer.js';
import { formatId } from '../core/provenance.js';

let enginePromise = null;
const loadEngine = () => (enginePromise ??= Promise.all([import('../ml/engine.js'), import('./protect.js')]).then(([E, P]) => ({ E, P })));

const form = $('#form');
const viewer = new CompareViewer($('#viewer'));
const prog = progress($('#progress'));
const state = { src: null, name: '', faces: null, detecting: null, result: null, cancelled: false, running: false, registered: false };

// ---- 출처 ID form --------------------------------------------------------------
fillIdForm(form);
if (!form.year.value) form.year.value = new Date().getFullYear();
if (!form.batch.value) form.batch.value = 1;
function updatePreview() {
  const f = readIdForm(form);
  const err = validateIdForm(f);
  $('#idPreview').textContent = err ? '학교 코드와 학년도를 넣어 주세요' : formatId({ school: Number(f.schoolCode), year: f.year, batch: f.batch });
}
form.addEventListener('input', (e) => { if (['schoolCode', 'year', 'batch'].includes(e.target.name)) { e.target.removeAttribute('aria-invalid'); updatePreview(); } });
form.embedId.addEventListener('change', () => { $$('#idFields input').forEach((i) => { i.disabled = !form.embedId.checked; }); });
updatePreview();

// ---- photo input ------------------------------------------------------------------
async function usePhoto(file, note) {
  try {
    const r = await fileToCanvas(file);
    state.src = r.canvas; state.name = stem(r.name); state.result = null; state.faces = null; state.registered = false;
    $('#empty').hidden = true;
    $('#results').hidden = true;
    $('#viewTools').hidden = true;
    viewer.show(r.canvas);
    viewer.setMode('before');
    $('#runBtn').disabled = false;
    const info = $('#fileInfo');
    info.hidden = false;
    info.textContent = `${r.canvas.width} × ${r.canvas.height}px${r.scaled ? ' (큰 사진이라 1600만 화소로 줄였어요)' : ''}. 얼굴을 찾는 중이에요.`;
    if (note) toast(note);
    const canvas = r.canvas;
    state.detecting = (async () => {
      const { E } = await loadEngine();
      await E.initFace();
      const faces = await E.detectFaces(canvas);
      if (state.src !== canvas) return null;
      state.faces = faces;
      viewer.setBoxes(faces, canvas.width);
      info.textContent = `${canvas.width} × ${canvas.height}px. ${faces.length ? `얼굴 ${faces.length}개를 찾았어요.` : '얼굴을 찾지 못했어요. 사진 가운데에 생성 모델 대상 보호만 넣어요.'}`;
      if (E.backendName() !== 'webgl') toast('이 기기에서는 그래픽 가속을 쓸 수 없어서 처리가 느릴 수 있어요.', 'warn', 7000);
      return faces;
    })().catch((e) => {
      console.error(e);
      info.textContent = `${canvas.width} × ${canvas.height}px. 얼굴 찾기 모델을 불러오지 못했어요.`;
      toast('모델을 불러오지 못했어요. 새로고침한 뒤 다시 해 주세요.', 'error', 7000);
      return null;
    });
  } catch (e) {
    toast(e.message || '사진을 열지 못했어요.', 'error');
  }
}
setupDropZone($('#drop'), (files) => usePhoto(files[0]));
$('#sampleBtn').addEventListener('click', async () => {
  const res = await fetch('assets/img/sample-coffee.jpg');
  const blob = await res.blob();
  usePhoto(new File([blob], 'sample-coffee.jpg', { type: 'image/jpeg' }), '사람이 없는 예시 사진이에요. 얼굴 보호 없이 생성 모델 대상 보호만 시험해요.');
});

// ---- camera -------------------------------------------------------------------------
const dlg = $('#camDialog'), video = $('#camVideo');
let stream = null;
const stopCam = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
$('#camBtn').addEventListener('click', async () => {
  if (!navigator.mediaDevices?.getUserMedia) { toast('이 브라우저에서는 카메라를 쓸 수 없어요.', 'warn'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
  } catch (e) {
    toast('카메라를 열지 못했어요. 브라우저의 카메라 권한을 확인해 주세요.', 'warn');
    return;
  }
  video.srcObject = stream;
  dlg.showModal();
  await video.play().catch(() => {});
});
$('#camClose').addEventListener('click', () => dlg.close());
dlg.addEventListener('close', stopCam);
$('#camShot').addEventListener('click', async () => {
  if (!video.videoWidth) return;
  const c = makeCanvas(video.videoWidth, video.videoHeight);
  ctx2d(c).drawImage(video, 0, 0);
  dlg.close();
  const blob = await canvasToBlob(c, 'image/png');
  usePhoto(new File([blob], 'camera.png', { type: 'image/png' }));
});

// ---- view modes -------------------------------------------------------------------------
$('#viewTools').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  $$('#viewTools button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  viewer.setMode(b.dataset.mode);
});

// ---- run ------------------------------------------------------------------------------------
function lockForm(lock) {
  $$('input, select, button', form).forEach((el) => { if (el.id !== 'cancelBtn') el.disabled = lock; });
  if (!lock) form.embedId.dispatchEvent(new Event('change'));
  $('#cancelBtn').hidden = !lock;
  $('#cancelBtn').disabled = false;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.src || state.running) return;
  const idf = readIdForm(form);
  if (form.embedId.checked) {
    const err = validateIdForm(idf);
    if (err) {
      toast(err, 'warn');
      const bad = !/^\d{1,8}$/.test(idf.schoolCode) ? 'schoolCode' : !(idf.year >= 2020 && idf.year <= 2083) ? 'year' : 'batch';
      form[bad].setAttribute('aria-invalid', 'true');
      form[bad].focus();
      return;
    }
    prefs.set(idf);
  }
  const target = form.target.value;
  if (target === 'none' && !form.identity.checked) { toast('막을 대상을 하나 이상 골라 주세요.', 'warn'); return; }

  state.running = true; state.cancelled = false; state.registered = false;
  lockForm(true);
  $('#results').hidden = true;
  prog.set(0, '준비하는 중이에요.');
  const t0 = performance.now();
  try {
    const { P } = await loadEngine();
    const detected = state.detecting ? await state.detecting : null;
    const opts = {
      strength: form.strength.value, quality: form.quality.value, target,
      identity: form.identity.checked, eot: form.eot.checked, hybrid: form.hybrid.checked, faces: form.faces.value,
      embedId: form.embedId.checked, payload: { school: Number(idf.schoolCode), year: idf.year, batch: idf.batch },
      evalModels: P.MODEL_KEYS, aiView: target !== 'none', detected: detected || undefined,
    };
    let stageText = '';
    const res = await P.protectPhoto(state.src, opts, {
      stage: (t) => { stageText = t; prog.set(0, t); },
      step: (done, total, ms) => {
        const left = (ms / done) * (total - done);
        prog.set(done / total, `${stageText} ${done}/${total}단계${done > 1 ? `, 남은 시간 약 ${fmtTime(left)}` : ''}`);
      },
      cancelled: () => state.cancelled,
    });
    res.school = idf.school;
    res.schoolCode = idf.schoolCode;
    state.result = res;
    prog.hide();
    showResult(res);
    toast(`보호 처리를 마쳤어요. ${fmtTime(performance.now() - t0)} 걸렸어요.`);
    activity.log('protect', `사진 한 장 보호: 얼굴 ${res.faces.length}개, ${fmtTime(performance.now() - t0)}`);
  } catch (err) {
    prog.hide();
    if (err && err.message === 'CANCELLED') toast('처리를 멈췄어요.', 'warn');
    else { console.error(err); toast(err?.message?.length < 120 ? err.message : '처리 중 문제가 생겼어요. 사진 크기를 줄이거나 새로고침해 주세요.', 'error', 8000); }
  } finally {
    state.running = false;
    lockForm(false);
  }
});
$('#cancelBtn').addEventListener('click', () => { state.cancelled = true; $('#cancelBtn').disabled = true; prog.set(0, '멈추는 중이에요.'); });

// ---- results ------------------------------------------------------------------------------
function meter(label, value, max, text, mark) {
  const bar = h('span', { class: 'bar' }, h('span', { style: { width: `${Math.min(1, Math.max(0, value / max)) * 100}%` } }));
  if (Number.isFinite(mark)) bar.append(h('i', { style: { left: `${Math.min(1, mark / max) * 100}%` }, title: '기준' }));
  return h('div', { class: 'meter' }, h('span', {}, label), bar, h('b', {}, text));
}

function showResult(res) {
  const { metrics: m } = res;
  viewer.show(state.src, res.out);
  viewer.setMode('compare');
  viewer.setBoxes(res.faces, state.src.width);
  $$('#viewTools button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.mode === 'compare')));
  $('#viewTools').hidden = false;

  const dl = $('#metrics');
  dl.replaceChildren();
  const add = (dt, ...dd) => dl.append(h('dt', {}, dt), h('dd', {}, ...dd));
  add('화질', h('span', { class: 'big' }, `PSNR ${fmt(m.psnr, 1)}dB`),
    h('span', { class: 'sub' }, `보호 영역 기준이에요. SSIM ${fmt(m.ssim, 3)}, 사진 전체 PSNR ${fmt(m.psnrAll, 1)}dB.`),
    h('span', { class: 'sub' }, '높을수록 원본과 가까워요. 사람 눈에 띄는지는 설문 세트로 확인해 보세요.'));
  if (res.faces.length) {
    const box = h('div');
    (m.identity || []).forEach((d, i) => {
      box.append(meter(`얼굴 ${i + 1}`, d ?? 1.2, 1.2, d === null ? '검출 안 됨' : fmt(d, 2), 0.6));
    });
    const passed = (m.identity || []).filter((d) => d === null || d >= 0.6).length;
    const lost = (m.identity || []).filter((d) => d === null).length;
    add('얼굴 인식 거리', box, h('span', { class: 'sub' }, `기준선(0.6)을 넘으면 얼굴 인식 모델이 다른 사람으로 봐요. ${m.identity.length}개 중 ${passed}개가 넘었어요.${lost ? ` ${lost}개는 얼굴 검출 모델이 얼굴을 찾지도 못했어요.` : ''}`),
      Number.isFinite(m.identityNoise) ? h('span', { class: 'sub' }, `같은 세기의 무작위 노이즈만 넣었을 때: ${fmt(m.identityNoise, 2)}`) : null);
  } else {
    add('얼굴 인식 거리', h('span', { class: 'sub' }, '찾은 얼굴이 없어서 재지 않았어요.'));
  }
  const lat = h('div');
  const big = [], same = [];
  for (const [k, v] of Object.entries(m.latent)) {
    const base = m.latentNoise?.[k];
    lat.append(meter(modelName(k), v, 1, pct(v), base));
    if (base > 0) (v / base >= 1.15 ? big : same).push(v / base >= 1.15 ? `${modelName(k)}은 ${fmt(v / base, 1)}배` : modelName(k));
  }
  const cmp = [big.length ? `같은 세기의 무작위 노이즈보다 ${big.join(', ')} 크게 흔들었어요.` : '', same.length ? `${same.join(', ')}은 무작위 노이즈와 비슷해요.` : ''].filter(Boolean).join(' ');
  add('생성 모델이 읽은 결과', lat, h('span', { class: 'sub' }, '생성 모델 인코더가 읽은 사진 표현(잠재 표현)이 보호 전과 얼마나 달라졌는지예요. 흰 눈금은 같은 세기의 무작위 노이즈와 출처 ID만 넣었을 때예요.'),
    cmp ? h('span', { class: 'sub' }, cmp) : null);
  if (res.id) {
    add('출처 ID', h('span', { class: 'big' }, res.id), h('span', { class: 'sub' },
      m.idRead ? h('span', { class: 'ok' }, `다시 읽기 성공, 신호 세기 ${pct(m.idSignal)}`) : h('span', { class: 'bad' }, '다시 읽기 실패. 강도를 바꿔 다시 해 보세요.')));
  } else add('출처 ID', h('span', { class: 'sub' }, '넣지 않았어요.'));
  add('처리', h('span', {}, `${res.faces.length ? `얼굴 ${res.faces.length}개` : '사진 가운데 영역'}, ${m.steps}단계, ${fmtTime(m.elapsed)}`),
    h('span', { class: 'sub' }, `처리 장치: ${m.backend === 'webgl' ? '그래픽 가속(WebGL)' : m.backend}. 바뀐 정도(픽셀값 0~255 기준): 평균 ${fmt(m.rms, 1)}, 최대 ${fmt(m.linf, 0)}`));

  const av = $('#aiView');
  av.replaceChildren();
  if (res.views) {
    const name = modelName(res.views.model);
    av.append(
      h('figure', {}, res.views.before, h('figcaption', {}, `보호 전, ${name}이 읽은 모습`)),
      h('figure', {}, res.views.after, h('figcaption', {}, `보호 후, ${name}이 읽은 모습`)),
      h('p', { class: 'note' }, '생성 모델은 사진을 이렇게 줄여 읽은 뒤 편집해요. 보호 후 모습이 원래와 다를수록 편집 결과도 어긋나기 쉬워요.'),
    );
    av.hidden = false;
  } else av.hidden = true;

  $('#registerBtn').disabled = !res.id;
  $('#registerBtn').textContent = '발급 대장에 등록';
  $('#results').hidden = false;
  $('#results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

const MODEL_NAMES = { taesd: 'SD 1.5 계열', taesdxl: 'SDXL 계열', taef1: 'FLUX.1 계열' };
const modelName = (k) => MODEL_NAMES[k] || k;

const outName = (ext) => `${state.name}_deepfence.${ext}`;
$('#savePng').addEventListener('click', async () => {
  if (!state.result) return;
  downloadBlob(await canvasToBlob(state.result.out, 'image/png'), outName('png'));
});
$('#saveJpg').addEventListener('click', async () => {
  if (!state.result) return;
  downloadBlob(await canvasToBlob(state.result.out, 'image/jpeg', 0.95), outName('jpg'));
});
$('#registerBtn').addEventListener('click', async () => {
  const r = state.result;
  if (!r || !r.id || state.registered) return;
  const btn = $('#registerBtn');
  btn.disabled = true;
  const blob = await canvasToBlob(r.out, 'image/png');
  const rec = registry.add({
    id: r.id, school: r.school || '', schoolCode: String(r.schoolCode).padStart(7, '0'), year: r.payload.year, batch: r.payload.batch,
    file: outName('png'), sha256: await sha256Hex(blob), phash: r.metrics.phash, w: r.out.width, h: r.out.height,
    faces: r.faces.length, psnr: +r.metrics.psnr.toFixed(2), idDist: r.metrics.identity ? r.metrics.identity.map((d) => (d === null ? null : +d.toFixed(3))) : [],
    latent: Object.fromEntries(Object.entries(r.metrics.latent).map(([k, v]) => [k, +v.toFixed(3)])), source: '사진 한 장 보호',
  });
  state.registered = true;
  btn.textContent = `대장 ${rec.no}번으로 등록됨`;
  toast(`발급 대장 ${rec.no}번으로 등록했어요. PNG로 저장한 파일과 지문이 같아요.`);
});
async function handTo(page, key, payload) {
  await handoffPut(key, payload);
  location.href = `${page}?from=studio`;
}
$('#toLab').addEventListener('click', async () => {
  if (!state.result) return;
  const [before, after] = await Promise.all([canvasToBlob(state.src, 'image/png'), canvasToBlob(state.result.out, 'image/png')]);
  handTo('lab.html', 'pair', { before, after, name: state.name, id: state.result.id, at: Date.now() });
});
$('#toVerify').addEventListener('click', async () => {
  if (!state.result) return;
  const file = await canvasToBlob(state.result.out, 'image/png');
  handTo('verify.html', 'verify', { file, name: outName('png'), at: Date.now() });
});
