import { $, $$, h, toast, fileToCanvas, setupDropZone, handoffGet, params, fmt, pct, progress, csvBlob, downloadBlob, ctx2d, displayCopy, stem, activity } from './common.js';
import { TRANSFORMS, mapRegion } from './transforms.js';
import { decodeRGBA } from '../core/provenance.js';

const form = $('#form');
const prog = progress($('#progress'));
const state = { before: null, after: null, rows: [], models: [] };
const DEFAULT_ON = new Set(['none', 'jpeg90', 'jpeg75', 'jpeg50', 'resize50', 'messenger', 'capture', 'blur', 'noise', 'crop', 'rephoto']);
const MODEL_NAMES = { taesd: 'SD 1.5', taesdxl: 'SDXL', taef1: 'FLUX.1' };

const box = $('#transforms');
for (const t of TRANSFORMS) {
  box.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 't', value: t.id, checked: DEFAULT_ON.has(t.id) }), t.label));
}
$('#allOn').addEventListener('click', () => $$('input[name=t]').forEach((i) => { i.checked = true; }));
$('#allOff').addEventListener('click', () => $$('input[name=t]').forEach((i) => { i.checked = false; }));

function refresh() {
  $('#runBtn').disabled = !(state.before && state.after);
  const pv = $('#pairPreview');
  pv.replaceChildren();
  for (const [k, label] of [['before', '보호 전'], ['after', '보호 후']]) {
    if (state[k]) pv.append(h('figure', { class: 'thumb' }, displayCopy(state[k].canvas, 640), h('figcaption', {}, `${label}: ${state[k].name}, ${state[k].canvas.width} × ${state[k].canvas.height}px`)));
  }
  pv.hidden = !pv.children.length;
  $('#empty').hidden = !pv.hidden;
}
async function take(which, file, name) {
  try {
    const r = await fileToCanvas(file);
    state[which] = { canvas: r.canvas, name: name || r.name };
    if (which === 'after') {
      const d = decodeRGBA(ctx2d(r.canvas).getImageData(0, 0, r.canvas.width, r.canvas.height).data, r.canvas.width, r.canvas.height);
      state.expectId = d.ok ? d.id : null;
      if (!d.ok) toast('보호 후 사진에서 출처 ID가 읽히지 않아요. 출처 ID 판독 결과는 참고만 해 주세요.', 'warn', 6000);
    }
    $(which === 'before' ? '#beforeName' : '#afterName').textContent = state[which].name;
    refresh();
  } catch (e) { toast(e.message, 'error'); }
}
setupDropZone($('#dropBefore'), (f) => take('before', f[0]));
setupDropZone($('#dropAfter'), (f) => take('after', f[0]));

if (params.get('from') === 'studio') {
  handoffGet('pair').then(async (p) => {
    if (!p) return;
    await take('before', p.before, `${p.name}.png`);
    await take('after', p.after, `${p.name}_deepfence.png`);
    toast('사진 한 장 보호에서 만든 두 사진을 불러왔어요.');
  }).catch(() => {});
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const A = state.before?.canvas, B = state.after?.canvas;
  if (!A || !B) return;
  if (A.width !== B.width || A.height !== B.height) { toast('두 사진의 크기가 달라요. 같은 사진의 보호 전과 보호 후를 넣어 주세요.', 'warn', 7000); return; }
  const picked = TRANSFORMS.filter((t) => $(`input[name=t][value=${t.id}]`).checked);
  if (!picked.length) { toast('변환 조건을 하나 이상 골라 주세요.', 'warn'); return; }
  const mId = form.mId.checked, mFace = form.mFace.checked, mLatent = form.mLatent.checked;
  const models = mLatent ? (form.latentModel.value === 'all' ? ['taesd', 'taesdxl', 'taef1'] : [form.latentModel.value]) : [];
  state.models = models;
  $('#runBtn').disabled = true;
  $('#results').hidden = true;
  state.rows = [];
  try {
    let E = null, refFaces = [], R = null;
    if (mFace || mLatent) {
      prog.set(0, '모델을 불러오는 중이에요.');
      E = await import('../ml/engine.js');
      await E.initFace();
      prog.set(0, '보호 전 사진에서 얼굴을 찾는 중이에요.');
      refFaces = await E.detectFaces(A);
      R = refFaces.length ? E.faceRegion(refFaces[0], A.width, A.height) : E.centerRegion(A.width, A.height);
      if (mFace && !refFaces.length) toast('보호 전 사진에서 얼굴을 찾지 못해 얼굴 인식 거리는 건너뛰어요.', 'warn', 6000);
    }
    state.floor = null;
    if (models.length) {
      // Strength of the change in the protected area (99th percentile of |after - before|),
      // and what random noise of that strength does, as a floor for the encoder numbers.
      prog.set(0, '비교 기준을 재는 중이에요.');
      const x0 = Math.round(R.x), y0 = Math.round(R.y), sz = Math.round(R.size);
      const da = ctx2d(A).getImageData(x0, y0, sz, sz).data, db = ctx2d(B).getImageData(x0, y0, sz, sz).data;
      const hist = new Uint32Array(256);
      for (let k = 0; k < da.length; k += 4) for (let c = 0; c < 3; c++) hist[Math.abs(da[k + c] - db[k + c])]++;
      let acc = 0, eps = 1;
      const total = (da.length / 4) * 3;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.99) { eps = Math.max(1, v); break; } }
      const noisy = document.createElement('canvas');
      noisy.width = A.width; noisy.height = A.height;
      const nx = ctx2d(noisy);
      nx.drawImage(A, 0, 0);
      const img = nx.getImageData(x0, y0, sz, sz);
      for (let k = 0; k < img.data.length; k += 4) for (let c = 0; c < 3; c++) img.data[k + c] += (Math.random() * 2 - 1) * eps;
      nx.putImageData(img, x0, y0);
      state.floor = { eps, latent: {} };
      for (const m of models) state.floor.latent[m] = await E.latentShift(A, noisy, R, R, m);
    }
    for (let i = 0; i < picked.length; i++) {
      const t = picked[i];
      prog.set(i / picked.length, `${t.label} 조건을 시험하는 중이에요. (${i + 1}/${picked.length})`);
      const a = await t.run(A), b = await t.run(B);
      const row = { id: t.id, label: t.label, thumb: displayCopy(b.canvas, 120) };
      if (mId) {
        const d = decodeRGBA(ctx2d(b.canvas).getImageData(0, 0, b.canvas.width, b.canvas.height).data, b.canvas.width, b.canvas.height);
        row.idOk = d.ok && (!state.expectId || d.id === state.expectId);
        row.idText = d.ok ? d.id : '';
        row.signal = d.signal;
      }
      if (mFace && refFaces.length) {
        const [p] = await E.identityShift([refFaces[0]], b.canvas, b.scale, b.dx, b.dy);
        const [q] = await E.identityShift([refFaces[0]], a.canvas, a.scale, a.dx, a.dy);
        row.face = p.found ? p.dist : null;
        row.faceBase = q.found ? q.dist : null;
      }
      row.latent = {};
      for (const m of models) row.latent[m] = await E.latentShift(a.canvas, b.canvas, mapRegion(R, a), mapRegion(R, b), m);
      state.rows.push(row);
    }
    prog.hide();
    renderTable(mId, mFace && refFaces.length > 0, models);
    if (mId) activity.log('lab', `강건성 시험 ${state.rows.length}개 조건: 출처 ID ${state.rows.filter((r) => r.idOk).length}개 조건에서 읽힘`);
    else activity.log('lab', `강건성 시험 ${state.rows.length}개 조건`);
  } catch (err) {
    console.error(err);
    prog.hide();
    toast('시험 중 문제가 생겼어요. 새로고침한 뒤 다시 해 주세요.', 'error');
  } finally {
    $('#runBtn').disabled = false;
  }
});

function renderTable(mId, mFace, models) {
  const head = ['변환', '미리 보기'];
  if (mId) head.push('출처 ID');
  if (mFace) head.push('얼굴 인식 거리');
  for (const m of models) head.push(`${MODEL_NAMES[m]} 변화`);
  $('#labTable thead').replaceChildren(h('tr', {}, head.map((x, i) => h('th', { class: i > 1 ? 'r' : '' }, x))));
  const tb = $('#labTable tbody');
  tb.replaceChildren();
  for (const r of state.rows) {
    const tds = [h('td', {}, r.label), h('td', {}, r.thumb)];
    if (mId) tds.push(h('td', { class: 'r' }, h('span', { class: `pill ${r.idOk ? 'ok' : 'bad'}` }, r.idOk ? '읽힘' : '안 읽힘'), h('div', { class: 'muted' }, `신호 ${pct(Math.min(1, r.signal))}`)));
    if (mFace) {
      tds.push(h('td', { class: 'r' }, r.face === null ? (r.faceBase === null ? h('span', { class: 'muted' }, '얼굴 못 찾음') : h('span', { class: 'pill ok' }, '검출 안 됨')) :
        h('span', {}, h('span', { class: `pill ${r.face >= 0.6 ? 'ok' : 'warn'}` }, fmt(r.face, 2)), h('div', { class: 'muted' }, `(변환만 ${r.faceBase === null ? '–' : fmt(r.faceBase, 2)})`))));
    }
    for (const m of models) tds.push(h('td', { class: 'r' }, pct(r.latent[m])));
    tb.append(h('tr', {}, tds));
  }
  const n = state.rows.length;
  const parts = [];
  if (mId) parts.push(`출처 ID는 ${n}개 조건 중 ${state.rows.filter((r) => r.idOk).length}개에서 읽혔어요.`);
  if (mFace) parts.push(`얼굴 인식 거리는 ${state.rows.filter((r) => (r.face === null && r.faceBase !== null) || (r.face !== null && r.face >= 0.6)).length}개 조건에서 기준선 0.6을 넘었어요.`);
  if (models.length) {
    const avg = (m) => state.rows.reduce((s, r) => s + r.latent[m], 0) / n;
    parts.push(`생성 모델이 읽은 결과는 평균 ${models.map((m) => `${MODEL_NAMES[m]} ${pct(avg(m))}`).join(', ')} 달라졌어요.`);
    if (state.floor) parts.push(`같은 세기(±${state.floor.eps})의 무작위 노이즈만 넣으면 ${models.map((m) => `${MODEL_NAMES[m]} ${pct(state.floor.latent[m])}`).join(', ')}예요.`);
  }
  $('#labSummary').textContent = parts.join(' ');
  $('#results').hidden = false;
  $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('#csvBtn').addEventListener('click', () => {
  const models = state.models;
  const rows = [['transform', 'label', 'id_read', 'id', 'id_signal', 'face_dist_protected', 'face_dist_transform_only', ...models.map((m) => `latent_shift_${m}`)]];
  for (const r of state.rows) {
    rows.push([r.id, r.label, r.idOk === undefined ? '' : r.idOk ? 1 : 0, r.idText || '', r.signal === undefined ? '' : r.signal.toFixed(3),
      r.face === undefined || r.face === null ? '' : r.face.toFixed(3), r.faceBase === undefined || r.faceBase === null ? '' : r.faceBase.toFixed(3),
      ...models.map((m) => r.latent[m].toFixed(4))]);
  }
  if (state.floor) rows.push(['random_noise_floor', `uniform ±${state.floor.eps}`, '', '', '', '', '', ...models.map((m) => state.floor.latent[m].toFixed(4))]);
  downloadBlob(csvBlob(rows), `deepfence_lab_${stem(state.after?.name || 'result')}.csv`);
});
