import { $, h, toast, registry, csvBlob, downloadBlob, fmt, nowStamp } from './common.js';

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const all = registry.all();
  const list = all.filter((r) => !q || [r.id, r.school, r.schoolCode, r.file].some((v) => String(v || '').toLowerCase().includes(q))).reverse();
  const tb = $('#regTable tbody');
  tb.replaceChildren(...list.map((r) => h('tr', {},
    h('td', { class: 'r' }, String(r.no)),
    h('td', {}, h('strong', {}, r.id)),
    h('td', {}, r.school || h('span', { class: 'muted' }, r.schoolCode)),
    h('td', {}, r.file, h('div', { class: 'muted' }, `${r.w} × ${r.h}px, 지문 ${r.phash}`)),
    h('td', { class: 'r' }, String(r.faces ?? '–')),
    h('td', { class: 'r' }, r.psnr ? `${fmt(r.psnr, 1)}dB` : '–'),
    h('td', {}, r.source || '–'),
    h('td', {}, r.created ? nowStamp(new Date(r.created)) : '–'),
    h('td', {}, h('button', { type: 'button', class: 'btn btn-ghost btn-xs', 'data-no': r.no, 'aria-label': `${r.no}번 기록 지우기` }, '지우기')),
  )));
  $('#count').textContent = all.length ? `기록 ${all.length}건${q ? `, 찾은 기록 ${list.length}건` : ''}` : '';
  $('#empty').hidden = all.length > 0;
  $('#tableWrap').hidden = all.length === 0;
}

$('#q').addEventListener('input', render);
$('#regTable').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-no]');
  if (!b) return;
  const no = Number(b.dataset.no);
  if (!confirm(`${no}번 기록을 지울까요? 되돌릴 수 없어요.`)) return;
  registry.remove(no);
  render();
});
$('#csvBtn').addEventListener('click', () => {
  const rows = [['no', 'id', 'school', 'school_code', 'year', 'batch', 'file', 'width', 'height', 'faces', 'psnr_db', 'sha256', 'phash', 'source', 'created']];
  for (const r of registry.all()) rows.push([r.no, r.id, r.school, r.schoolCode, r.year, r.batch, r.file, r.w, r.h, r.faces, r.psnr, r.sha256, r.phash, r.source, r.created]);
  downloadBlob(csvBlob(rows), `deepfence_registry_${Date.now()}.csv`);
});
$('#jsonBtn').addEventListener('click', () => {
  downloadBlob(new Blob([JSON.stringify({ app: 'DeepFence', version: 1, exported: new Date().toISOString(), records: registry.all() }, null, 2)], { type: 'application/json' }), `deepfence_registry_${Date.now()}.json`);
});
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const recs = Array.isArray(data) ? data : data.records;
    if (!Array.isArray(recs)) throw new Error('형식');
    const added = registry.merge(recs);
    toast(`기록 ${added}건을 불러왔어요.`);
    render();
  } catch (err) {
    toast('DeepFence 발급 대장 JSON 파일이 아니에요.', 'error');
  }
});
$('#clearBtn').addEventListener('click', () => {
  if (!registry.all().length) return;
  if (!confirm('발급 대장의 기록을 모두 지울까요? 되돌릴 수 없어요. 먼저 JSON으로 백업해 두세요.')) return;
  registry.clear();
  render();
  toast('기록을 모두 지웠어요.');
});
render();
