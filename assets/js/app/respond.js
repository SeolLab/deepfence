import { $, $$, h, toast, params, handoffGet, handoffPut, downloadBlob, nowStamp, activity, fmt } from './common.js';

const form = $('#caseForm');
const SKEY = 'df.respond.v1'; // this tab only (sessionStorage)
const KIND = {
  fake: { agency: '얼굴 합성물(딥페이크)이 온라인에 퍼짐', platform: '동의 없이 만든 얼굴 합성물(딥페이크)' },
  leak: { agency: '졸업앨범 사진이 동의 없이 온라인에 퍼짐', platform: '동의 없이 올린 졸업앨범 사진' },
  threat: { agency: '얼굴 합성물로 협박이나 요구를 받음', platform: '협박에 쓰인 얼굴 합성물(딥페이크)' },
};
const ASK = { del: '게시물 삭제 및 유포 차단', inv: '수사 의뢰', care: '상담 및 심리 지원' };
const EVID = { url: '게시물 주소', cap: '화면 캡처', file: '사진이나 영상 파일', cert: '출처 확인서' };
let tab = 'agency';

// ---- restore this tab's draft --------------------------------------------------------
function saveDraft() {
  const d = Object.fromEntries(new FormData(form));
  d.ask = $$('input[name=ask]:checked', form).map((i) => i.value);
  d.checks = $$('#checklist input:checked').map((i) => i.value);
  try { sessionStorage.setItem(SKEY, JSON.stringify(d)); } catch (e) { /* private mode */ }
}
function loadDraft() {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(SKEY)); } catch (e) { d = null; }
  if (!d) return;
  for (const [k, v] of Object.entries(d)) {
    if (k === 'ask') { $$('input[name=ask]', form).forEach((i) => { i.checked = v.includes(i.value); }); continue; }
    if (k === 'checks') { $$('#checklist input').forEach((i) => { i.checked = v.includes(i.value); }); continue; }
    const el = form.elements[k];
    if (!el) continue;
    if (el instanceof RadioNodeList) { [...el].forEach((r) => { r.checked = r.value === v; }); } else el.value = v;
  }
}

// ---- hand-off from monitoring, verification or detection -------------------------------------
async function takeHandoff() {
  const from = params.get('from');
  if (!from) return;
  const d = await handoffGet('report').catch(() => null);
  if (!d || Date.now() - (d.at || d.foundAt || 0) > 3600e3 * 6) return;
  if (d.id) form.pid.value = d.id;
  if (Number.isFinite(d.fake)) form.score.value = d.fake.toFixed(2);
  if (d.sha) form.sha.value = d.sha;
  if (d.where && !form.where.value) form.where.value = d.where;
  if (d.url && !form.url.value) form.url.value = d.url;
  if (d.foundAt && !form.when.value) {
    const t = new Date(d.foundAt), p = (n) => String(n).padStart(2, '0');
    form.when.value = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;
  }
  if (d.id) { form.kind.value = Number.isFinite(d.fake) && d.fake >= 0.7 ? 'fake' : 'leak'; }
  else if (Number.isFinite(d.fake)) form.kind.value = 'fake';
  $('#evid').open = true;
  const label = { monitor: '모니터링', verify: '출처 확인', detect: '딥페이크 탐지' }[from] || '이전 화면';
  const note = $('#fromNote');
  note.hidden = false;
  note.textContent = `${label} 결과${d.name ? `(${d.name})` : ''}를 아래에 채웠어요. 사진 파일은 넘어오지 않아요.`;
  handoffPut('report', null).catch(() => {});
}

// ---- text ---------------------------------------------------------------------------------
function when() {
  if (!form.when.value) return '';
  const t = new Date(form.when.value);
  return Number.isNaN(t.getTime()) ? '' : nowStamp(t);
}
function idDesc(id) {
  const m = /^DF-(\d{7})-(\d{4})-(\d{3})$/.exec(id || '');
  if (!m) return id;
  const b = Number(m[3]);
  return `${id} (학교 코드 ${m[1]}, ${m[2]}학년도, ${b === 0 ? '공통 묶음' : `${b}반 묶음`})`;
}
function agencyText() {
  const k = KIND[form.kind.value] || KIND.fake;
  const asks = $$('input[name=ask]:checked', form).map((i) => ASK[i.value]);
  const ev = $$('#checklist input:checked').map((i) => EVID[i.value]).filter(Boolean);
  const score = form.score.value === '' ? null : Number(form.score.value);
  const res = [];
  if (form.pid.value.trim()) res.push(`- 출처 ID: ${idDesc(form.pid.value.trim())}`);
  if (Number.isFinite(score)) res.push(`- 얼굴 합성 흔적 점수: ${fmt(score, 2)} (0.7 이상은 합성 의심 높음)`);
  if (form.sha.value.trim()) res.push(`- 파일 SHA-256: ${form.sha.value.trim()}`);
  const lines = [
    '딥페이크 피해 신고 메모',
    `작성 일시: ${nowStamp()}`,
    '',
    `상황: ${k.agency}`,
    `피해 대상: ${form.who.value}`,
    `발견한 곳: ${form.where.value.trim() || '(적어 주세요)'}`,
    `게시물 주소: ${form.url.value.trim() || '(적어 주세요)'}`,
    `발견한 때: ${when() || '(적어 주세요)'}`,
  ];
  if (res.length) lines.push('', '확인 결과', ...res);
  lines.push('', `남긴 증거: ${ev.length ? ev.join(', ') : '(체크리스트를 확인해 주세요)'}`);
  lines.push(`요청 사항: ${asks.length ? asks.join(', ') : '(골라 주세요)'}`);
  if (form.note.value.trim()) lines.push(`덧붙임: ${form.note.value.trim()}`);
  if (res.length) lines.push('', '확인 결과는 DeepFence 파일럿 데모로 낸 참고값이며, 판정에는 담당 기관의 확인이 필요함.');
  return lines.join('\n');
}
function platformText() {
  const k = KIND[form.kind.value] || KIND.fake;
  const lines = [
    `이 게시물에는 ${k.platform}이 들어 있습니다. 피해자는 ${form.who.value}입니다.`,
    '게시물을 삭제하고, 같은 파일이 다시 올라오지 않도록 막아 주시기 바랍니다.',
  ];
  if (form.url.value.trim()) lines.push(`게시물 주소: ${form.url.value.trim()}`);
  if (form.pid.value.trim()) lines.push(`이 사진은 학교 졸업앨범에서 나온 사진으로 확인했습니다(출처 ID ${form.pid.value.trim()}).`);
  return lines.join('\n');
}
function render() {
  $('#memo').textContent = tab === 'agency' ? agencyText() : platformText();
  const n = $$('#checklist input:checked').length, all = $$('#checklist input').length;
  $('#checkCount').textContent = n === all ? '증거를 모두 남겼어요. 아래 내용을 정리해 신고하세요.' : `${all}개 중 ${n}개를 했어요.`;
  saveDraft();
}

// ---- events ----------------------------------------------------------------------------------
form.addEventListener('input', render);
form.addEventListener('change', render);
$('#checklist').addEventListener('change', render);
for (const [id, key] of [['#tAgency', 'agency'], ['#tPlatform', 'platform']]) {
  $(id).addEventListener('click', () => {
    tab = key;
    $('#tAgency').setAttribute('aria-selected', String(key === 'agency'));
    $('#tPlatform').setAttribute('aria-selected', String(key === 'platform'));
    render();
  });
}
function logOnce() {
  if (logOnce.done) return;
  logOnce.done = true;
  activity.log('report', `신고 메모를 만들었어요${form.pid.value.trim() ? `: ${form.pid.value.trim()}` : ''}`);
}
$('#copyBtn').addEventListener('click', async () => {
  const text = $('#memo').textContent;
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했어요. 신고 화면에 붙여 넣으세요.');
  } catch (e) {
    const r = document.createRange();
    r.selectNodeContents($('#memo'));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    toast('글을 선택해 두었어요. Ctrl+C로 복사하세요.', 'warn');
  }
  logOnce();
});
$('#saveBtn').addEventListener('click', () => {
  const name = tab === 'agency' ? '신고메모' : '플랫폼신고글';
  downloadBlob(new Blob([$('#memo').textContent.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), `DeepFence_${name}_${Date.now()}.txt`);
  logOnce();
});

loadDraft();
await takeHandoff();
render();
