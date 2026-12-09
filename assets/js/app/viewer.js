// Before/after viewer with a draggable divider, an amplified-difference mode and face boxes.
import { h, displayCopy, makeCanvas, ctx2d } from './common.js';

export class CompareViewer {
  constructor(root) {
    this.root = root;
    this.mode = 'compare';
    this.pos = 50;
    this.stage = h('div', { class: 'cv-stage' });
    this.base = h('div', { class: 'cv-layer cv-base' });
    this.top = h('div', { class: 'cv-layer cv-top' });
    this.boxes = h('div', { class: 'cv-boxes', 'aria-hidden': 'true' });
    this.handle = h('div', { class: 'cv-handle', 'aria-hidden': 'true' });
    this.tagL = h('span', { class: 'cv-tag cv-tag-l' }, '보호 전');
    this.tagR = h('span', { class: 'cv-tag cv-tag-r' }, '보호 후');
    this.range = h('input', { type: 'range', min: '0', max: '100', value: '50', class: 'cv-range', 'aria-label': '보호 전후 경계 위치' });
    this.stage.append(this.base, this.top, this.boxes, this.handle, this.tagL, this.tagR);
    this.root.append(this.stage, this.range);
    this.range.addEventListener('input', () => this.setPos(+this.range.value));
    const drag = (e) => {
      const r = this.stage.getBoundingClientRect();
      this.setPos(((e.clientX - r.left) / r.width) * 100);
    };
    this.stage.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'compare') return;
      this.stage.setPointerCapture(e.pointerId);
      drag(e);
      const move = (ev) => drag(ev);
      const up = () => { this.stage.removeEventListener('pointermove', move); this.stage.removeEventListener('pointerup', up); };
      this.stage.addEventListener('pointermove', move);
      this.stage.addEventListener('pointerup', up);
    });
    this.root.hidden = true;
  }

  setPos(p) {
    this.pos = Math.max(0, Math.min(100, p));
    this.range.value = String(Math.round(this.pos));
    this.top.style.clipPath = `inset(0 0 0 ${this.pos}%)`;
    this.handle.style.left = `${this.pos}%`;
  }

  show(before, after = null) {
    this.before = displayCopy(before);
    this.after = after ? displayCopy(after) : null;
    this.diff = null;
    this.root.hidden = false;
    this.stage.style.aspectRatio = `${this.before.width} / ${this.before.height}`;
    this.render();
  }

  clearBoxes() { this.boxes.replaceChildren(); }

  setBoxes(faces, srcW) {
    this.clearBoxes();
    if (!this.before) return;
    const s = 100 / srcW, sy = 100 / (srcW * (this.before.height / this.before.width));
    faces.forEach((f, i) => {
      const b = h('span', { class: 'cv-box' }, h('em', {}, String(i + 1)));
      Object.assign(b.style, { left: `${f.box.x * s}%`, top: `${f.box.y * sy}%`, width: `${f.box.w * s}%`, height: `${f.box.h * sy}%` });
      this.boxes.append(b);
    });
  }

  setMode(mode) {
    this.mode = mode;
    this.render();
  }

  makeDiff(gain = 10) {
    const a = ctx2d(this.before).getImageData(0, 0, this.before.width, this.before.height).data;
    const c = makeCanvas(this.before.width, this.before.height), x = ctx2d(c);
    const img = x.createImageData(c.width, c.height), d = img.data;
    const b = ctx2d(this.after).getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) {
      for (let k = 0; k < 3; k++) d[i + k] = 128 + (b[i + k] - a[i + k]) * gain;
      d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  render() {
    if (!this.before) return;
    const comparing = this.mode === 'compare' && this.after;
    let baseImg = this.before, topImg = null;
    if (this.mode === 'diff' && this.after) { this.diff = this.diff || this.makeDiff(); baseImg = this.diff; }
    else if (this.mode === 'after' && this.after) baseImg = this.after;
    else if (comparing) topImg = this.after;
    this.base.replaceChildren(baseImg);
    this.top.replaceChildren(...(topImg ? [topImg] : []));
    this.top.hidden = !topImg;
    this.handle.hidden = !topImg;
    this.range.hidden = !topImg;
    this.tagL.textContent = this.mode === 'diff' ? '차이 10배 확대' : this.mode === 'after' ? '보호 후' : '보호 전';
    this.tagR.hidden = !topImg;
    this.boxes.hidden = this.mode === 'diff';
    this.stage.dataset.mode = topImg ? 'compare' : 'single';
    if (topImg) this.setPos(this.pos);
  }
}
