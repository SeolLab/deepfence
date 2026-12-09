// 출처 확인서: drawn on an A4 canvas (150 dpi), saved as PNG or as a one-page PDF.
// The checked photo itself is never printed on the certificate.
import { loadScript, vendor, makeCanvas, canvasToBlob, downloadBlob, nowStamp } from './common.js';

const W = 1240, H = 1754, M = 96;
const C = { pine: '#0F1E17', leaf: '#78C060', mist: '#E0F0D8', ink: '#17261D', ink2: '#4A5A50', rule: '#CBD5C8', paper2: '#E9EEE6', fern: '#3D7A33', amber: '#9A6A12' };
const SERIF = '"Hahmlet", serif', SANS = '"DF Sans", system-ui, sans-serif';

function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

async function ensureFonts(strings) {
  const text = strings.join(' ');
  await Promise.all([
    document.fonts.load(`700 40px ${SERIF}`, text),
    document.fonts.load(`500 40px ${SERIF}`, text),
    document.fonts.load(`400 24px ${SANS}`, text),
    document.fonts.load(`650 24px ${SANS}`, text),
  ]).catch(() => {});
}

function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of para) {
      const t = line + ch;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = ch; } else line = t;
    }
    out.push(line);
  }
  return out;
}

async function drawHeader(x, band = 170) {
  x.fillStyle = C.pine; x.fillRect(0, 0, W, band);
  const k = band / 170;
  try {
    const mark = await loadImg(new URL('../../img/mark.png', import.meta.url).href);
    const word = await loadImg(new URL('../../img/wordmark.png', import.meta.url).href);
    const mh = 80 * k, wh = 34 * k;
    x.drawImage(mark, M, (band - mh) / 2, mh * mark.width / mark.height, mh);
    x.drawImage(word, M + mh * mark.width / mark.height + 24 * k, (band - wh) / 2, wh * word.width / word.height, wh);
  } catch (e) { /* logo is decoration */ }
  x.fillStyle = C.mist; x.font = `500 22px ${SANS}`; x.textAlign = 'right';
  x.fillText('파일럿 시험용', W - M, band / 2 - 5);
  x.fillStyle = '#9FB5A6'; x.font = `400 20px ${SANS}`;
  x.fillText('법적 효력이 없어요', W - M, band / 2 + 27);
  x.textAlign = 'left';
}

export function certNumber(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const r = crypto.getRandomValues(new Uint16Array(1))[0].toString(16).toUpperCase().padStart(4, '0');
  return `DFV-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${r}`;
}

export function verifyUrl(info) {
  const base = new URL('verify.html', location.href);
  base.search = '';
  if (info.id) base.searchParams.set('id', info.id);
  base.searchParams.set('sha', info.sha256.slice(0, 16));
  base.searchParams.set('no', info.no);
  return base.href;
}

/**
 * info: { no, issued, file:{name,size,w,h,format}, sha256, decode:{ok,id,payload,signal,flips},
 *         match: record|null, nearest:{record,dist}|null, meta:{ai:[],c2pa,edited,software}, summary }
 */
export async function renderCertificate(info) {
  await loadScript(vendor('qrcode.js'));
  const lines = [info.summary, info.file.name, info.match?.school || '', '출처 확인서 파일럿 시험용 법적 효력이 없어요 확인서 번호 발급 일시 확인 대상 파일 판독 결과 발급 대장 대조 사진 지문 대조 메타데이터 판정 요약 학교 코드 학년도 묶음 번호 신호 세기 오류 보정 해상도 크기 형식 사진은 확인서에 넣지 않았어요 QR을 찍으면 확인 화면이 열려요 같은 사진을 올리면 확인서와 같은 파일인지 바로 비교해요 DeepFence 출처 ID 읽힘 읽지 못함 없음 있음 AI 생성 표시 C2PA 편집 프로그램 얼굴 합성 흔적 공개 탐지 모델 참고값 얼굴을 찾지 못했어요 합성 의심 높음 확인 필요 합성 흔적 적음'];
  await ensureFonts(lines);
  const c = makeCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, W, H);

  await drawHeader(x);

  let y = 270;
  x.fillStyle = C.ink; x.font = `700 68px ${SERIF}`;
  x.fillText('출처 확인서', M, y);
  y += 56;
  x.fillStyle = C.ink2; x.font = `400 22px ${SANS}`;
  x.fillText(`확인서 번호  ${info.no}`, M, y);
  x.fillText(`발급 일시  ${info.issued}`, M + 520, y);

  const rule = (yy) => { x.strokeStyle = C.rule; x.lineWidth = 2; x.beginPath(); x.moveTo(M, yy); x.lineTo(W - M, yy); x.stroke(); };
  const head = (t) => { y += 58; x.fillStyle = C.fern; x.font = `650 24px ${SANS}`; x.fillText(t, M, y); y += 16; rule(y); y += 10; };
  const row = (k, v, opt = {}) => {
    y += 42;
    x.fillStyle = C.ink2; x.font = `400 23px ${SANS}`; x.fillText(k, M, y);
    x.fillStyle = opt.color || C.ink; x.font = `${opt.weight || 500} ${opt.size || 23}px ${opt.serif ? SERIF : SANS}`;
    const ls = wrap(x, v, W - M * 2 - 260);
    ls.forEach((l, i) => { x.fillText(l, M + 260, y + i * 32); });
    y += (ls.length - 1) * 32;
  };

  head('확인 대상 파일');
  row('파일 이름', info.file.name);
  row('형식과 크기', `${info.file.format}, ${info.file.w} × ${info.file.h}px, ${info.file.sizeText}`);
  row('SHA-256', info.sha256, { size: 20 });
  row('사진', '확인서에는 사진을 넣지 않았어요.', { color: C.ink2, weight: 400 });

  head('출처 ID 판독 결과');
  if (info.decode.ok) {
    row('출처 ID', info.decode.id, { serif: true, size: 34, weight: 700 });
    row('담긴 정보', `학교 코드 ${String(info.decode.payload.school).padStart(7, '0')}, ${info.decode.payload.year}학년도, 묶음 ${info.decode.payload.batch}`);
    row('신호 세기', `${Math.round(info.decode.signal * 100)}% (오류 보정 ${info.decode.flips}비트)`);
  } else {
    row('출처 ID', '읽지 못했어요', { serif: true, size: 34, weight: 700, color: C.amber });
    row('의미', '출처 ID가 없거나, 많이 잘리거나 변형된 사진일 수 있어요.', { weight: 400 });
  }

  head('발급 대장 대조');
  if (info.match) row('일치 기록', `${info.match.school || '학교 이름 없음'} (${info.match.year}학년도, 묶음 ${info.match.batch}), ${info.match.file}, ${info.match.createdText}`);
  else row('일치 기록', info.decode.ok ? '이 기기의 발급 대장에는 같은 출처 ID 기록이 없어요.' : '대조할 출처 ID가 없어요.', { weight: 400 });
  row('사진 지문', info.nearest ? `가장 가까운 기록: ${info.nearest.record.file} (64비트 중 ${info.nearest.dist}비트 다름${info.nearest.dist <= 10 ? ', 같은 사진일 가능성이 높아요' : ''})` : '비슷한 사진 기록이 없어요.', { weight: 400 });

  head('메타데이터');
  row('AI 생성 표시', info.meta.ai.length ? info.meta.ai.map((a) => a.label).join(', ') : '파일에 표시가 없어요.', { weight: 400 });
  row('C2PA 자격 증명', info.meta.c2pa ? '있어요.' : '없어요.', { weight: 400 });
  row('편집 프로그램', info.meta.software || '기록이 없어요.', { weight: 400 });
  if (info.forgery !== undefined) row('얼굴 합성 흔적', info.forgery ? `${info.forgery.score.toFixed(2)}, ${info.forgery.label} (공개 탐지 모델 MesoNet 참고값)` : '얼굴을 찾지 못했어요.', { weight: 400 });

  // summary box
  y += 60;
  x.font = `500 26px ${SERIF}`;
  const sl = wrap(x, info.summary, W - M * 2 - 64);
  const boxH = 56 + sl.length * 40;
  x.fillStyle = C.paper2; x.fillRect(M, y, W - M * 2, boxH);
  x.fillStyle = C.leaf; x.fillRect(M, y, 8, boxH);
  x.fillStyle = C.ink;
  sl.forEach((l, i) => x.fillText(l, M + 36, y + 52 + i * 40));
  y += boxH;

  // QR and notes
  const qr = window.qrcode(0, 'M');
  qr.addData(verifyUrl(info));
  qr.make();
  const n = qr.getModuleCount(), cell = Math.floor(200 / n), qs = cell * n, qy = H - M - qs;
  x.fillStyle = '#FFFFFF'; x.fillRect(M, qy, qs, qs);
  x.fillStyle = C.ink;
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) x.fillRect(M + col * cell, qy + r * cell, cell, cell);
  x.font = `400 21px ${SANS}`; x.fillStyle = C.ink2;
  const notes = [
    'QR을 찍으면 확인 화면이 열려요. 같은 사진을 올리면 확인서와 같은 파일인지 바로 비교해요.',
    '이 확인서는 DeepFence 파일럿 데모가 브라우저에서 만든 결과예요. 법적 효력이 없고, 수사나 삭제 요청에 쓸 때는 담당 기관의 확인을 받아야 해요.',
    '출처 ID가 읽히지 않는다고 해서 다른 출처의 사진이라는 뜻은 아니에요.',
  ];
  let ny = qy + 8;
  for (const t of notes) {
    for (const l of wrap(x, t, W - M * 2 - qs - 40)) { ny += 30; x.fillText(l, M + qs + 40, ny); }
    ny += 10;
  }
  return c;
}

export async function saveCertificatePNG(canvas, no) {
  downloadBlob(await canvasToBlob(canvas, 'image/png'), `${no}.png`);
}

export async function saveCertificatePDF(canvas, no) {
  await loadScript(vendor('jspdf.umd.min.js'));
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: `출처 확인서 ${no}`, creator: 'DeepFence 파일럿 데모' });
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  pdf.save(`${no}.pdf`);
}

export { nowStamp };

// ---- 보호 처리 확인서 (album delivery): one or more A4 pages ----------------------------
const TARGET_LABEL = { taesd: 'Stable Diffusion 1.5 계열', taesdxl: 'SDXL 계열', taef1: 'FLUX.1 계열', none: '생성 모델은 뺌' };
const STRENGTH_LABEL = { low: '약하게', std: '표준', high: '강하게' };

export async function renderDeliveryCertificate(p) {
  await loadScript(vendor('qrcode.js'));
  const files = p.files || [];
  const classes = [...new Set(files.map((f) => f.cls))].sort((a, b) => a - b);
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const no = `DFP-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${crypto.getRandomValues(new Uint16Array(1))[0].toString(16).toUpperCase().padStart(4, '0')}`;
  const day = (iso) => { const t = new Date(iso); return `${t.getFullYear()}.${pad(t.getMonth() + 1)}.${pad(t.getDate())}`; };
  const ats = files.map((f) => f.at).sort();
  const idOf = (c) => `DF-${p.schoolCode}-${p.year}-${String(c).padStart(3, '0')}`;
  const read = files.filter((f) => f.idRead).length;
  const avgPsnr = files.reduce((s, f) => s + f.psnr, 0) / Math.max(1, files.length);
  const withFace = files.filter((f) => f.dmin !== null && f.dmin !== undefined);
  const moved = withFace.filter((f) => f.dmin >= 0.6).length;
  const uniq = (arr) => [...new Set(arr)];
  const strength = uniq(files.map((f) => STRENGTH_LABEL[f.strength] || f.strength)).join(', ');
  const targets = uniq(files.map((f) => TARGET_LABEL[f.target] || f.target)).join(', ');
  const guard = uniq(files.map((f) => (f.identity ? '막음' : '막지 않음'))).join(', ');
  const notes = [
    'QR을 찍으면 출처 확인 화면이 열려요. 퍼진 사진을 올리면 출처 ID로 학교와 반을 확인해요.',
    '보호 처리는 생성 모델과 얼굴 교체 모델의 합성을 어렵게 만들지만, 모든 합성을 막지는 못해요.',
    '이 확인서는 DeepFence 파일럿 데모가 브라우저에서 만든 처리 기록이에요. 법적 효력이 없어요.',
  ];
  await ensureFonts([p.school, '보호 처리 확인서 이어서 납품 정보 보호 설정 점검 결과 반별 처리 내역 공통 반 출처 ID 사진 얼굴 평균 PSNR 판독 학교 학년도 앨범 부수 처리한 사진 처리 기간 강도 막은 생성 모델 얼굴 교체 모델 출처 ID 판독 얼굴 인식 거리 쪽 장 개 권', strength, targets, guard, ...notes]);

  const pages = [];
  let c, x, y;
  const page = async (first) => {
    c = makeCanvas(W, H); x = c.getContext('2d');
    x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, W, H);
    await drawHeader(x, first ? 170 : 110);
    pages.push(c);
    y = first ? 270 : 200;
    if (!first) { x.fillStyle = C.ink2; x.font = `400 22px ${SANS}`; x.fillText(`보호 처리 확인서 ${no} (이어서)`, M, y); y += 10; }
  };
  const rule = (yy) => { x.strokeStyle = C.rule; x.lineWidth = 2; x.beginPath(); x.moveTo(M, yy); x.lineTo(W - M, yy); x.stroke(); };
  const head = (t) => { y += 66; x.fillStyle = C.fern; x.font = `650 24px ${SANS}`; x.fillText(t, M, y); y += 16; rule(y); y += 12; };
  const row = (k, v, opt = {}) => {
    y += 44;
    x.fillStyle = C.ink2; x.font = `400 23px ${SANS}`; x.fillText(k, M, y);
    x.fillStyle = opt.color || C.ink; x.font = `${opt.weight || 500} ${opt.size || 23}px ${SANS}`;
    const ls = wrap(x, v, W - M * 2 - 260);
    ls.forEach((l, i) => x.fillText(l, M + 260, y + i * 32));
    y += (ls.length - 1) * 32;
  };

  await page(true);
  x.fillStyle = C.ink; x.font = `700 68px ${SERIF}`;
  x.fillText('보호 처리 확인서', M, y);
  y += 56;
  x.fillStyle = C.ink2; x.font = `400 22px ${SANS}`;
  x.fillText(`확인서 번호  ${no}`, M, y);
  x.fillText(`발급 일시  ${nowStamp(d)}`, M + 520, y);

  head('납품 정보');
  row('학교', `${p.school} (학교 코드 ${p.schoolCode})`);
  row('학년도', `${p.year}학년도${p.copies ? `, 앨범 ${p.copies.toLocaleString('ko-KR')}권` : ''}`);
  row('처리한 사진', `${files.length.toLocaleString('ko-KR')}장, ${classes.length}개 묶음`);
  if (ats.length) row('처리 기간', ats[0].slice(0, 10) === ats.at(-1).slice(0, 10) ? day(ats[0]) : `${day(ats[0])} ~ ${day(ats.at(-1))}`);

  head('보호 설정');
  row('강도', strength || '–');
  row('막은 생성 모델', targets || '–');
  row('얼굴 교체 모델', guard || '–');

  head('점검 결과');
  row('출처 ID 판독', `${read}/${files.length}장 (${files.length ? Math.round((read / files.length) * 100) : 0}%)`);
  row('평균 PSNR', `${avgPsnr.toFixed(1)}dB, 높을수록 원본과 가까워요.`);
  row('얼굴 인식 거리', withFace.length ? `얼굴이 있는 사진 ${withFace.length}장 중 ${moved}장이 0.6 이상이에요. 얼굴 인식 모델이 다른 사람으로 봐요.` : '얼굴이 있는 사진이 없어요.');

  // per-class table
  const cols = [['반', 120, 'l'], ['출처 ID', 360, 'l'], ['사진', 130, 'r'], ['얼굴', 130, 'r'], ['평균 PSNR', 160, 'r'], ['판독', 148, 'r']];
  const tableHead = () => {
    y += 20;
    x.fillStyle = C.paper2; x.fillRect(M, y, W - M * 2, 48);
    x.fillStyle = C.ink2; x.font = `650 21px ${SANS}`;
    let cx = M;
    for (const [t, w, al] of cols) { x.textAlign = al === 'r' ? 'right' : 'left'; x.fillText(t, al === 'r' ? cx + w - 16 : cx + 16, y + 32); cx += w; }
    x.textAlign = 'left';
    y += 48;
  };
  head('반별 처리 내역');
  tableHead();
  for (const cl of classes) {
    if (y + 46 > H - M - 40) { await page(false); tableHead(); }
    const fs = files.filter((f) => f.cls === cl);
    const vals = [cl === 0 ? '공통' : `${cl}반`, idOf(cl), `${fs.length}장`, `${fs.reduce((s, f) => s + f.faces, 0)}개`, `${(fs.reduce((s, f) => s + f.psnr, 0) / fs.length).toFixed(1)}dB`, `${fs.filter((f) => f.idRead).length}/${fs.length}`];
    x.fillStyle = C.ink; x.font = `400 22px ${SANS}`;
    let cx = M;
    vals.forEach((v, i) => { const [, w, al] = cols[i]; x.textAlign = al === 'r' ? 'right' : 'left'; x.fillText(v, al === 'r' ? cx + w - 16 : cx + 16, y + 31); cx += w; });
    x.textAlign = 'left';
    y += 46;
    x.strokeStyle = C.rule; x.lineWidth = 1; x.beginPath(); x.moveTo(M, y); x.lineTo(W - M, y); x.stroke();
  }

  // QR and notes at the bottom of the last page
  const qr = window.qrcode(0, 'M');
  qr.addData(new URL('verify.html', location.href.split('?')[0]).href);
  qr.make();
  const n = qr.getModuleCount(), cell = Math.floor(180 / n), qs = cell * n;
  if (y + qs + 60 > H - M) await page(false);
  const qy = H - M - qs;
  x.fillStyle = C.ink;
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) x.fillRect(M + col * cell, qy + r * cell, cell, cell);
  x.font = `400 21px ${SANS}`; x.fillStyle = C.ink2;
  let ny = qy;
  for (const t of notes) {
    for (const l of wrap(x, t, W - M * 2 - qs - 40)) { ny += 30; x.fillText(l, M + qs + 40, ny); }
    ny += 10;
  }
  if (pages.length > 1) {
    pages.forEach((pg, i) => { const g = pg.getContext('2d'); g.fillStyle = C.ink2; g.font = `400 18px ${SANS}`; g.textAlign = 'right'; g.fillText(`${i + 1}/${pages.length}쪽`, W - M, H - 40); });
  }
  pages.no = no;
  return pages;
}

export async function pagesToPdfBlob(pages, title) {
  await loadScript(vendor('jspdf.umd.min.js'));
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title, creator: 'DeepFence 파일럿 데모' });
  pages.forEach((pg, i) => { if (i) pdf.addPage(); pdf.addImage(pg.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST'); });
  return pdf.output('blob');
}
