// Reads what an image file says about itself: format, EXIF camera/software fields, XMP,
// PNG text chunks, C2PA (Content Credentials) markers and AI-generation labels.
// Only labels written into the file are found; missing labels prove nothing.

const AI_WORDS = [
  ['Stable Diffusion', /stable[\s_-]?diffusion|sdxl|sd_xl|automatic1111|a1111/i],
  ['ComfyUI', /comfyui/i],
  ['InvokeAI', /invokeai/i],
  ['Midjourney', /midjourney/i],
  ['DALL-E / OpenAI', /dall[·\s_-]?e|openai|gpt-4o|chatgpt/i],
  ['Adobe Firefly', /firefly/i],
  ['Google Imagen / Gemini', /imagen|gemini|nano[\s_-]?banana/i],
  ['FLUX', /\bflux(\.1)?\b|black forest labs/i],
  ['NovelAI', /novelai/i],
  ['Leonardo', /leonardo\.ai/i],
  ['Ideogram', /ideogram/i],
  ['Runway / Kling / Sora', /runwayml|\bkling\b|\bsora\b/i],
  ['얼굴 교체 도구', /faceswap|deepfacelab|roop|facefusion|inswapper|reactor/i],
];
const SOURCE_TYPES = {
  trainedalgorithmicmedia: 'AI로 생성된 사진이라고 표시되어 있어요.',
  compositewithtrainedalgorithmicmedia: 'AI 생성 요소가 합성되었다고 표시되어 있어요.',
  algorithmicmedia: '알고리즘으로 만든 이미지라고 표시되어 있어요.',
  compositesynthetic: '합성 이미지라고 표시되어 있어요.',
};

const td = new TextDecoder('utf-8', { fatal: false });
const latin = new TextDecoder('latin1');
const u16 = (v, o, le) => v.getUint16(o, le);
const u32 = (v, o, le) => v.getUint32(o, le);

function detectFormat(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'JPEG';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'PNG';
  if (b.length > 12 && latin.decode(b.subarray(0, 4)) === 'RIFF' && latin.decode(b.subarray(8, 12)) === 'WEBP') return 'WebP';
  if (b.length > 6 && latin.decode(b.subarray(0, 3)) === 'GIF') return 'GIF';
  if (b.length > 2 && b[0] === 0x42 && b[1] === 0x4d) return 'BMP';
  if (b.length > 12 && latin.decode(b.subarray(4, 8)) === 'ftyp') return /heic|heix|mif1|avif/.test(latin.decode(b.subarray(8, 12))) ? 'HEIF/AVIF' : 'MP4 계열';
  return '알 수 없음';
}

const TAGS = { 0x010e: 'ImageDescription', 0x010f: 'Make', 0x0110: 'Model', 0x0131: 'Software', 0x0132: 'DateTime', 0x013b: 'Artist', 0x8298: 'Copyright', 0x9003: 'DateTimeOriginal', 0x9286: 'UserComment', 0xa430: 'CameraOwnerName' };

// Parse a TIFF/EXIF block (starting at the byte-order mark).
function parseExif(bytes) {
  const out = {};
  if (bytes.length < 8) return out;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = bytes[0] === 0x49;
  if (!(le || bytes[0] === 0x4d)) return out;
  const readIfd = (off, depth) => {
    if (depth > 2 || off + 2 > bytes.length) return;
    const n = u16(v, off, le);
    for (let i = 0; i < n && i < 200; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > bytes.length) return;
      const tag = u16(v, e, le), type = u16(v, e + 2, le), cnt = u32(v, e + 4, le);
      if (tag === 0x8769) { readIfd(u32(v, e + 8, le), depth + 1); continue; }
      const name = TAGS[tag];
      if (!name || (type !== 2 && type !== 7) || cnt > 4096) continue;
      const p = cnt <= 4 ? e + 8 : u32(v, e + 8, le);
      if (p + cnt > bytes.length) continue;
      let s = bytes.subarray(p, p + cnt);
      if (tag === 0x9286 && s.length > 8) s = s.subarray(8);
      const text = td.decode(s).replace(/\0+$/g, '').trim();
      if (text) out[name] = text.slice(0, 300);
    }
  };
  readIfd(u32(v, 4, le), 0);
  return out;
}

function scanXmp(xml, res) {
  res.xmp = true;
  const tool = /CreatorTool\s*=\s*"([^"]{1,120})"|<xmp:CreatorTool>([^<]{1,120})</.exec(xml);
  if (tool) res.fields.CreatorTool = (tool[1] || tool[2]).trim();
  const dst = /DigitalSourceType[^>]*?(?:=\s*"|>)[^"<]*?digitalsourcetype\/([a-zA-Z]+)/i.exec(xml);
  if (dst) {
    const key = dst[1].toLowerCase();
    if (SOURCE_TYPES[key]) res.ai.push({ label: 'IPTC 출처 유형', detail: SOURCE_TYPES[key] });
  }
  if (/c2pa|contentcredentials/i.test(xml)) res.c2pa = true;
  if (/<photoshop:History>|stEvt:softwareAgent/i.test(xml)) res.edited = true;
}

function parseJpeg(b, res) {
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) break;
    const m = b[o + 1];
    if (m === 0xd9 || m === 0xda) break;
    if (m >= 0xd0 && m <= 0xd7) { o += 2; continue; }
    const len = (b[o + 2] << 8) | b[o + 3];
    if (len < 2 || o + 2 + len > b.length) break;
    const seg = b.subarray(o + 4, o + 2 + len);
    if (m === 0xe1) {
      const head = latin.decode(seg.subarray(0, Math.min(40, seg.length)));
      if (head.startsWith('Exif\0')) Object.assign(res.fields, parseExif(seg.subarray(6)));
      else if (head.startsWith('http://ns.adobe.com/xap/1.0/')) scanXmp(td.decode(seg), res);
    } else if (m === 0xeb) {
      if (/c2pa|jumb/i.test(latin.decode(seg.subarray(0, Math.min(200, seg.length))))) res.c2pa = true;
    } else if (m === 0xfe) {
      const c = td.decode(seg).trim();
      if (c) res.fields.Comment = c.slice(0, 300);
    }
    o += 2 + len;
  }
}

function parsePng(b, res) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 8;
  while (o + 12 <= b.length) {
    const len = v.getUint32(o), type = latin.decode(b.subarray(o + 4, o + 8));
    if (o + 12 + len > b.length) break;
    const d = b.subarray(o + 8, o + 8 + len);
    if (type === 'tEXt' || type === 'iTXt') {
      const z = d.indexOf(0);
      const key = latin.decode(d.subarray(0, z > 0 ? z : 0));
      let val = d.subarray(z + 1);
      if (type === 'iTXt') {
        // compression flag, method, language\0, translated keyword\0, text
        let p = 2, zeros = 0;
        while (p < val.length && zeros < 2) { if (val[p] === 0) zeros++; p++; }
        val = val[0] === 0 ? val.subarray(p) : new Uint8Array();
      }
      const text = td.decode(val);
      if (/^(parameters|prompt|workflow|invokeai_metadata|sd-metadata|dream)$/i.test(key)) res.ai.push({ label: `PNG '${key}' 항목`, detail: '생성 도구가 남기는 설정 기록이 있어요.' });
      if (key === 'XML:com.adobe.xmp') scanXmp(text, res);
      else if (key && text) res.fields[key] = text.slice(0, 300);
    } else if (type === 'zTXt') {
      const z = d.indexOf(0);
      const key = latin.decode(d.subarray(0, z > 0 ? z : 0));
      if (/^(parameters|prompt|workflow)$/i.test(key)) res.ai.push({ label: `PNG '${key}' 항목`, detail: '생성 도구가 남기는 설정 기록이 있어요.' });
    } else if (type === 'eXIf') Object.assign(res.fields, parseExif(d));
    else if (type === 'caBX') res.c2pa = true;
    if (type === 'IEND') break;
    o += 12 + len;
  }
}

function parseWebp(b, res) {
  let o = 12;
  while (o + 8 <= b.length) {
    const type = latin.decode(b.subarray(o, o + 4));
    const len = b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24);
    if (len < 0 || o + 8 + len > b.length) break;
    const d = b.subarray(o + 8, o + 8 + len);
    if (type === 'EXIF') Object.assign(res.fields, parseExif(latin.decode(d.subarray(0, 4)) === 'Exif' ? d.subarray(6) : d));
    else if (type === 'XMP ') scanXmp(td.decode(d), res);
    else if (type === 'C2PA') res.c2pa = true;
    o += 8 + len + (len & 1);
  }
}

export async function readMeta(file) {
  const b = new Uint8Array(await file.arrayBuffer());
  const res = { format: detectFormat(b), fields: {}, ai: [], c2pa: false, xmp: false, edited: false };
  try {
    if (res.format === 'JPEG') parseJpeg(b, res);
    else if (res.format === 'PNG') parsePng(b, res);
    else if (res.format === 'WebP') parseWebp(b, res);
  } catch (e) { res.error = '메타데이터 일부를 읽지 못했어요.'; }
  if (!res.c2pa && b.length < 64e6) {
    // Some writers embed a JUMBF box elsewhere; look for its label.
    const s = latin.decode(b.subarray(0, Math.min(b.length, 4e6)));
    if (/jumb[\s\S]{0,64}c2pa/.test(s)) res.c2pa = true;
  }
  const blob = Object.values(res.fields).join(' \n ');
  for (const [name, re] of AI_WORDS) if (re.test(blob)) res.ai.push({ label: name, detail: '메타데이터에 이 도구 이름이 있어요.' });
  const sw = res.fields.Software || res.fields.CreatorTool || '';
  if (/photoshop|lightroom|gimp|snapseed|picsart|meitu|faceapp|photoroom|canva|after effects/i.test(sw)) res.edited = true;
  return res;
}
