import { $, $$, h, toast, fileToCanvas, setupDropZone, canvasToBlob, downloadBlob, toCSV, csvBlob, loadScript, vendor, makeCanvas, ctx2d, stem, nowStamp } from './common.js';

const state = { before: [], after: [], pairs: [], trials: [], idx: 0, answers: [], t0: 0, who: '' };
const keyOf = (name) => stem(name).replace(/_deepfence(_\d+)?$/i, '').toLowerCase();

function rePair() {
  const after = new Map(state.after.map((f) => [keyOf(f.name), f]));
  state.pairs = state.before.filter((f) => after.has(keyOf(f.name))).map((f) => ({ key: keyOf(f.name), before: f, after: after.get(keyOf(f.name)) }));
  $('#beforeCount').textContent = `${state.before.length}장`;
  $('#afterCount').textContent = `${state.after.length}장`;
  const info = $('#pairInfo');
  info.hidden = !(state.before.length || state.after.length);
  info.textContent = `짝이 맞은 사진 ${state.pairs.length}쌍${state.before.length + state.after.length > state.pairs.length * 2 ? ', 짝이 없는 사진은 빼요.' : ''}`;
  $('#zipBtn').disabled = !state.pairs.length;
  $('#startBtn').disabled = !state.pairs.length;
}
setupDropZone($('#dropBefore'), (files) => { state.before = files; rePair(); }, { multiple: true });
setupDropZone($('#dropAfter'), (files) => { state.after = files; rePair(); }, { multiple: true });

// tabs
const tabs = [['#tMake', '#tabMake'], ['#tRun', '#tabRun']];
for (const [t, p] of tabs) {
  $(t).addEventListener('click', () => {
    for (const [t2, p2] of tabs) { $(t2).setAttribute('aria-selected', String(t2 === t)); $(p2).hidden = p2 !== p; }
  });
}

async function prepared(file) {
  const r = await fileToCanvas(file);
  const long = Number($('#long').value);
  const c = r.canvas;
  if (!long || Math.max(c.width, c.height) <= long) return c;
  const f = long / Math.max(c.width, c.height), o = makeCanvas(c.width * f, c.height * f), x = ctx2d(o);
  x.imageSmoothingQuality = 'high';
  x.drawImage(c, 0, 0, o.width, o.height);
  return o;
}
const coin = () => crypto.getRandomValues(new Uint8Array(1))[0] & 1;
function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

$('#zipBtn').addEventListener('click', async () => {
  const btn = $('#zipBtn');
  btn.disabled = true;
  try {
    await loadScript(vendor('jszip.min.js'));
    const zip = new window.JSZip();
    const key = [['pair', 'A', 'B', 'protected_side', 'source_name']], sheet = [['pair', '보호 처리된 쪽 (A/B/모름)', '차이가 보이는 정도 (1~5)', '메모']];
    const order = shuffled(state.pairs);
    for (let i = 0; i < order.length; i++) {
      const p = order[i], no = String(i + 1).padStart(2, '0');
      const [cb, ca] = [await prepared(p.before), await prepared(p.after)];
      const protA = coin() === 1;
      const A = protA ? ca : cb, B = protA ? cb : ca;
      zip.file(`pair${no}_A.jpg`, await canvasToBlob(A, 'image/jpeg', 0.92));
      zip.file(`pair${no}_B.jpg`, await canvasToBlob(B, 'image/jpeg', 0.92));
      key.push([no, protA ? '보호 후' : '보호 전', protA ? '보호 전' : '보호 후', protA ? 'A' : 'B', p.key]);
      sheet.push([no, '', '', '']);
    }
    zip.file('응답지.csv', toCSV(sheet));
    zip.file('답안표.csv', toCSV(key));
    zip.file('안내.txt', `DeepFence 블라인드 비교 설문 세트 (${nowStamp()})\r\n짝마다 A와 B 중 보호 처리된 사진을 고르고, 두 사진의 차이가 보이는 정도를 1(전혀 안 보임)~5(확실히 보임)로 적어 주세요.\r\n답안표.csv는 응답자에게 보내지 마세요.\r\n`);
    downloadBlob(await zip.generateAsync({ type: 'blob' }), `deepfence_survey_${order.length}pairs.zip`);
    toast(`${order.length}쌍짜리 설문 세트를 만들었어요.`);
  } catch (e) {
    console.error(e);
    toast('세트를 만들지 못했어요.', 'error');
  } finally { btn.disabled = false; }
});

// ---- in-page blind test ------------------------------------------------------------
$('#startBtn').addEventListener('click', async () => {
  state.who = $('#who').value.trim() || 'R';
  state.trials = shuffled(state.pairs).map((p) => ({ pair: p, protA: coin() === 1 }));
  state.idx = 0; state.answers = [];
  $('#runIntro').hidden = true; $('#done').hidden = true; $('#trial').hidden = false;
  await showTrial();
});

async function showTrial() {
  const t = state.trials[state.idx];
  $('#trialNo').textContent = `${state.idx + 1} / ${state.trials.length}`;
  $$('input[name=pick], input[name=rate]').forEach((i) => { i.checked = false; });
  $('#nextBtn').disabled = true;
  const [cb, ca] = [await prepared(t.pair.before), await prepared(t.pair.after)];
  const A = t.protA ? ca : cb, B = t.protA ? cb : ca;
  $('#blind').replaceChildren(h('figure', {}, A, h('figcaption', {}, 'A')), h('figure', {}, B, h('figcaption', {}, 'B')));
  state.t0 = performance.now();
}
$('#trial').addEventListener('change', () => {
  $('#nextBtn').disabled = !($('input[name=pick]:checked') && $('input[name=rate]:checked'));
});
$('#nextBtn').addEventListener('click', async () => {
  const t = state.trials[state.idx];
  const pick = $('input[name=pick]:checked').value, rate = Number($('input[name=rate]:checked').value);
  const truth = t.protA ? 'A' : 'B';
  state.answers.push({ trial: state.idx + 1, pair: t.pair.key, truth, pick, correct: pick === truth ? 1 : 0, rate, ms: Math.round(performance.now() - state.t0) });
  state.idx++;
  if (state.idx < state.trials.length) await showTrial();
  else finish();
});

function binomTail(k, n) {
  // P(X >= k), X ~ Binomial(n, 0.5)
  let p = 0, c = 1;
  for (let i = 0; i <= n; i++) { if (i >= k) p += c; c = (c * (n - i)) / (i + 1); }
  return p / 2 ** n;
}
function finish() {
  $('#trial').hidden = true;
  $('#done').hidden = false;
  const n = state.answers.length, k = state.answers.filter((a) => a.correct).length, unsure = state.answers.filter((a) => a.pick === '?').length;
  const meanRate = state.answers.reduce((s, a) => s + a.rate, 0) / n;
  const p = binomTail(k, n);
  $('#doneText').textContent = `${n}쌍 중 ${k}쌍을 맞혔어요(정답률 ${Math.round((k / n) * 100)}%, 모르겠어요 ${unsure}번). 무작위로 골라도 이만큼 맞힐 확률은 ${p < 0.001 ? '0.1% 미만' : `${(p * 100).toFixed(1)}%`}예요. 차이가 보이는 정도는 평균 ${meanRate.toFixed(1)}점(5점 만점)이에요.`;
}
$('#resCsv').addEventListener('click', () => {
  const rows = [['respondent', 'trial', 'pair', 'protected_side', 'answer', 'correct', 'visibility_1to5', 'response_ms']];
  for (const a of state.answers) rows.push([state.who, a.trial, a.pair, a.truth, a.pick, a.correct, a.rate, a.ms]);
  downloadBlob(csvBlob(rows), `deepfence_survey_${state.who}_${Date.now()}.csv`);
});
$('#againBtn').addEventListener('click', () => { $('#done').hidden = true; $('#runIntro').hidden = false; $('#who').value = ''; });
