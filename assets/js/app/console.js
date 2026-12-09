import { $, h, registry, activity, tooltip, esc, progress, fmt, fmtTime, toast, makeCanvas, ctx2d } from './common.js';

const DAY = 86400000;
const SERIES = [
  { key: 'protect', label: '보호 처리', color: '#338ced' },
  { key: 'verify', label: '출처 확인', color: '#e76624' },
  { key: 'detect', label: '탐지 검사', color: '#00a888' },
];
const TYPE_OF = { protect: 'protect', verify: 'verify', detect: 'detect', monitor: 'detect' };
const ACT_LABEL = { protect: '보호', verify: '확인', detect: '탐지', monitor: '감시', report: '대응', alert: '경고', trace: '추적', album: '앨범', lab: '시험' };

function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }

function tiles() {
  const reg = registry.all(), act = activity.all();
  const schools = new Set(reg.map((r) => r.schoolCode)).size;
  const ver = act.filter((a) => a.type === 'verify');
  const det = act.filter((a) => a.type === 'detect' || a.type === 'monitor');
  const alerts = act.filter((a) => a.level === 'high');
  $('#tProtect').textContent = reg.length.toLocaleString('ko-KR');
  $('#tProtectD').textContent = `등록 학교 ${schools}곳`;
  $('#tVerify').textContent = ver.length.toLocaleString('ko-KR');
  $('#tVerifyD').textContent = `출처 ID 찾음 ${ver.filter((a) => a.found).length}건`;
  $('#tDetect').textContent = det.length.toLocaleString('ko-KR');
  $('#tAlert').textContent = alerts.length.toLocaleString('ko-KR');
  $('#tAlertTile').classList.toggle('alert', alerts.length > 0);
}

function dailyCounts() {
  const today = startOfDay(Date.now());
  const days = Array.from({ length: 14 }, (_, i) => ({ t: today - (13 - i) * DAY, protect: 0, verify: 0, detect: 0 }));
  const idx = (t) => Math.round((startOfDay(t) - days[0].t) / DAY);
  for (const r of registry.all()) { const i = idx(Date.parse(r.created)); if (i >= 0 && i < 14) days[i].protect++; }
  for (const a of activity.all()) {
    const k = TYPE_OF[a.type];
    if (!k || k === 'protect') continue;
    const i = idx(a.t);
    if (i >= 0 && i < 14) days[i][k]++;
  }
  return days;
}

function drawChart() {
  const fig = $('#fig');
  const days = dailyCounts();
  $('#legend').replaceChildren(...SERIES.map((s) => h('span', {}, h('i', { style: { background: s.color } }), s.label)));
  const draw = () => {
    const W = fig.clientWidth, H = fig.clientHeight, padL = 28, padB = 22, padT = 8;
    const max = Math.max(4, ...days.map((d) => d.protect + d.verify + d.detect));
    const nice = Math.ceil(max / 4) * 4;
    const bw = (W - padL) / days.length, barW = Math.max(6, Math.min(26, bw * 0.56));
    const y = (v) => padT + (H - padT - padB) * (1 - v / nice);
    let svg = '';
    for (let g = 0; g <= 4; g++) {
      const v = (nice / 4) * g, yy = y(v);
      svg += `<line x1="${padL}" x2="${W}" y1="${yy}" y2="${yy}" stroke="#2F4639" stroke-width="1"/>`;
      svg += `<text x="${padL - 6}" y="${yy + 4}" text-anchor="end">${v}</text>`;
    }
    days.forEach((d, i) => {
      const cx = padL + bw * i + bw / 2;
      let acc = 0;
      const segs = SERIES.filter((s) => d[s.key] > 0);
      segs.forEach((s, j) => {
        const top = j === segs.length - 1;
        const yBot = y(acc), y1 = y(acc + d[s.key]) + (top ? 0 : 2);
        const x0 = cx - barW / 2, x1 = cx + barW / 2, hgt = Math.max(1, yBot - y1);
        if (top) {
          const r = Math.min(4, hgt, barW / 2);
          svg += `<path d="M${x0},${yBot} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x1 - r} Q${x1},${y1} ${x1},${y1 + r} V${yBot} Z" fill="${s.color}"/>`;
        } else {
          svg += `<rect x="${x0}" y="${y1}" width="${barW}" height="${hgt}" fill="${s.color}"/>`;
        }
        acc += d[s.key];
      });
      if (i % 2 === 1 || days.length < 8) {
        const dt = new Date(d.t);
        svg += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${dt.getMonth() + 1}/${dt.getDate()}</text>`;
      }
      svg += `<rect class="hit" data-i="${i}" x="${cx - bw / 2}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>`;
    });
    svg += `<line x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#4B6555" stroke-width="1"/>`;
    fig.querySelector('svg')?.remove();
    fig.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 14일 작업 수 막대그래프">${svg}</svg>`);
  };
  draw();
  new ResizeObserver(draw).observe(fig);
  const tip = tooltip(fig);
  fig.addEventListener('pointermove', (e) => {
    const t = e.target.closest('.hit');
    if (!t) { tip.hide(); return; }
    const d = days[+t.dataset.i], dt = new Date(d.t), r = fig.getBoundingClientRect();
    tip.show(`<div>${dt.getMonth() + 1}월 ${dt.getDate()}일</div>${SERIES.map((s) => `<div><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${s.color};margin-right:6px"></i>${s.label} <b>${d[s.key]}</b></div>`).join('')}`, e.clientX - r.left, e.clientY - r.top);
  });
  fig.addEventListener('pointerleave', () => tip.hide());
  // table view
  const tb = $('#chartTable');
  tb.replaceChildren(h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', {}, '날짜'), ...SERIES.map((s) => h('th', { class: 'r' }, s.label)))),
    h('tbody', {}, ...days.map((d) => { const dt = new Date(d.t); return h('tr', {}, h('td', {}, `${dt.getMonth() + 1}/${dt.getDate()}`), ...SERIES.map((s) => h('td', { class: 'r' }, String(d[s.key])))); }))));
  $('#tableBtn').addEventListener('click', () => {
    const open = tb.hidden;
    tb.hidden = !open;
    $('#tableBtn').setAttribute('aria-expanded', String(open));
    $('#tableBtn').textContent = open ? '표 닫기' : '표로 보기';
  });
}

function recent() {
  const list = activity.all().slice(-12).reverse();
  const reg = registry.all().slice(-6).map((r) => ({ t: Date.parse(r.created), type: 'protect', summary: `${r.school || r.schoolCode} ${r.file} 보호 처리 (${r.id})` }));
  const all = [...list, ...reg].sort((a, b) => b.t - a.t).slice(0, 12);
  $('#actEmpty').hidden = all.length > 0;
  $('#actlist').replaceChildren(...all.map((a) => {
    const d = new Date(a.t), p = (n) => String(n).padStart(2, '0');
    return h('li', {}, h('time', { datetime: d.toISOString() }, `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`),
      h('span', {}, h('span', { class: `pill ${a.level === 'high' ? 'bad' : a.type === 'protect' ? 'ok' : ''}` }, ACT_LABEL[a.type] || a.type), ' ', a.summary));
  }));
}
let clearArmed = 0;
$('#clearAct').addEventListener('click', () => {
  const btn = $('#clearAct');
  if (Date.now() - clearArmed > 4000) {
    clearArmed = Date.now();
    btn.textContent = '한 번 더 누르면 지워져요';
    setTimeout(() => { btn.textContent = '기록 지우기'; }, 4000);
    return;
  }
  activity.clear();
  location.reload();
});

// ---- device check --------------------------------------------------------------
function device() {
  const dl = $('#devInfo');
  const add = (k, v, ok) => dl.append(h('dt', {}, k), h('dd', {}, ok === undefined ? '' : h('span', { class: `status-dot ${ok ? 'ok' : 'warn'}` }), v));
  let gl = null, renderer = '';
  try {
    const c = document.createElement('canvas');
    gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    renderer = gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : '';
  } catch (e) { gl = null; }
  const soft = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
  add('그래픽 가속', gl ? (soft ? `소프트웨어로 돌아가요 (${renderer}). 처리가 매우 느려요.` : `켜져 있어요 (${renderer || 'WebGL'})`) : '쓸 수 없어요. 처리가 매우 느려요.', !!gl && !soft);
  add('메모리, 코어', `${navigator.deviceMemory ? `${navigator.deviceMemory}GB 이상` : '알 수 없음'}, ${navigator.hardwareConcurrency || '?'}코어`);
  add('폴더 실시간 감시', 'showDirectoryPicker' in window ? '쓸 수 있어요' : '이 브라우저는 지원하지 않아요 (크롬, 엣지 권장)', 'showDirectoryPicker' in window);
  add('카메라', navigator.mediaDevices?.getUserMedia ? (isSecureContext ? '쓸 수 있어요 (권한을 물어봐요)' : 'https 주소에서만 써요') : '쓸 수 없어요', !!navigator.mediaDevices?.getUserMedia && isSecureContext);
}

const prog = progress($('#devProg'));
$('#preloadBtn').addEventListener('click', async () => {
  const btn = $('#preloadBtn');
  btn.disabled = true;
  try {
    const E = await import('../ml/engine.js');
    const M = await import('../ml/meso.js');
    const jobs = [
      ['얼굴 모델', () => E.initFace()],
      ['SD 1.5 계열 인코더', () => E.getAE('taesd', true)],
      ['SDXL 계열 인코더', () => E.getAE('taesdxl', true)],
      ['FLUX.1 계열 인코더', () => E.getAE('taef1', true)],
      ['딥페이크 탐지 모델', () => M.preloadMeso()],
    ];
    for (let i = 0; i < jobs.length; i++) {
      prog.set(i / jobs.length, `모델을 받는 중이에요: ${jobs[i][0]} (${i + 1}/${jobs.length})`);
      await jobs[i][1]();
    }
    prog.set(1, '모든 모델을 받았어요. 다음부터는 바로 시작해요.');
    toast('모델을 모두 받았어요.');
  } catch (e) {
    console.error(e);
    toast('모델을 받지 못했어요. 인터넷 연결을 확인해 주세요.', 'error');
  } finally { btn.disabled = false; }
});

$('#speedBtn').addEventListener('click', async () => {
  const btn = $('#speedBtn');
  btn.disabled = true;
  $('#speedOut').textContent = '';
  try {
    prog.set(0, '모델을 준비하는 중이에요.');
    const E = await import('../ml/engine.js');
    await E.getAE('taesd');
    // A synthetic 512px picture with soft blobs, so no real photo is needed.
    const c = makeCanvas(512, 512), x = ctx2d(c);
    for (let i = 0; i < 40; i++) {
      x.fillStyle = `hsl(${(i * 47) % 360} 45% ${35 + (i % 5) * 9}%)`;
      x.beginPath(); x.arc((i * 97) % 512, (i * 61) % 512, 30 + (i % 7) * 12, 0, Math.PI * 2); x.fill();
    }
    const R = E.centerRegion(512, 512), stamps = [];
    prog.set(0.1, '짧게 계산해 보는 중이에요.');
    const t0 = performance.now();
    await E.protectRegion(c, x, R, null, { eps: 6, steps: 4, grid: 256, identity: false, latent: 'taesd', eot: true, hybrid: true }, (d, n) => {
      stamps.push(performance.now());
      prog.set(0.1 + 0.9 * (d / n), `${d}/${n}단계`);
    });
    const per = stamps.length > 2 ? (stamps[stamps.length - 1] - stamps[1]) / (stamps.length - 2) : (performance.now() - t0) / 4;
    const std = per * 20 * 1.3 + 2000, fast = per * 10 * (192 / 256) ** 2 * 1.3 + 2000;
    prog.hide();
    $('#speedOut').textContent = `한 단계에 ${fmt(per / 1000, 1)}초가 걸렸어요. 얼굴 한 개 기준으로 표준 설정은 약 ${fmtTime(std)}, 빠르게 설정은 약 ${fmtTime(fast)} 걸릴 것으로 보여요.`;
  } catch (e) {
    console.error(e);
    prog.hide();
    toast('속도를 재지 못했어요.', 'error');
  } finally { btn.disabled = false; }
});

tiles();
drawChart();
recent();
device();
