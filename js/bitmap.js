// 1-битная картинка для термопринтера и пиксельные примитивы без сглаживания.
// Bitmap.data[y * w + x] = 1 — чёрная точка, 0 — белая.

export const PRINTER_WIDTH = 384;

/** Округление как в Python (банковское): нужно, чтобы ноды совпадали с node384.py точка в точку. */
export function pyRound(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(v);
}

const cornerCache = new Map();
/** Левый верхний угол скругления радиуса r, толщина t (порт node384._corner). */
function corner(r, t = 2) {
  const key = r + ':' + t;
  if (cornerCache.has(key)) return cornerCache.get(key);
  const xo = [];
  for (let j = 0; j < r; j++) {
    xo.push(Math.floor(r - Math.sqrt(Math.max(0, r * r - (r - j - 0.5) ** 2)) + 0.5));
  }
  const s = new Set();
  const add = (x, y) => s.add(x + ',' + y);
  for (let j = 0; j < r; j++) {
    for (let x = xo[j]; x < Math.min(r, xo[j] + t); x++) add(x, j);
    if (j) for (let x = xo[j]; x < Math.min(r, xo[j - 1]); x++) add(x, j);
  }
  for (const p of [...s]) { const [x, y] = p.split(',').map(Number); add(y, x); }
  const pts = [...s].map(p => p.split(',').map(Number));
  const start = [];
  for (let j = 0; j < r; j++) start.push(Math.min(...pts.filter(p => p[1] === j).map(p => p[0])));
  const res = { pts, start };
  cornerCache.set(key, res);
  return res;
}

// ---------------------------------------------------------------- шрифты
export const FONTS = {
  bold: { family: 'TPBold', url: 'fonts/DejaVuSansCondensed-Bold.ttf' },
  regular: { family: 'TPRegular', url: 'fonts/DejaVuSans.ttf' },
};
let fontsReady = null;
export function loadFonts(base = '') {
  if (!fontsReady) {
    fontsReady = Promise.all(Object.values(FONTS).map(async f => {
      try {
        const face = new FontFace(f.family, `url(${base}${f.url})`);
        await face.load();
        document.fonts.add(face);
      } catch (e) {
        console.warn('Шрифт не загрузился, будет системный', f.url, e);
      }
    }));
  }
  return fontsReady;
}

const measureCtx = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  return c.getContext('2d');
})();

export function fontCss(size, weight = 'bold') {
  const f = FONTS[weight] || FONTS.bold;
  return `${size}px ${f.family}, Arial, sans-serif`;
}

export function measure(text, size, weight = 'bold') {
  measureCtx.font = fontCss(size, weight);
  const m = measureCtx.measureText(text);
  return {
    width: m.width,
    left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight,
    ascent: m.fontBoundingBoxAscent ?? size * 0.93, descent: m.fontBoundingBoxDescent ?? size * 0.24,
    inkTop: m.actualBoundingBoxAscent, inkBottom: m.actualBoundingBoxDescent,
  };
}

// ---------------------------------------------------------------- Bitmap
export class Bitmap {
  constructor(w, h) {
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.data = new Uint8Array(this.w * this.h);
  }

  get(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x] : 0; }

  put(x, y, ink = 1) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = ink;
  }

  /** Закрашенный прямоугольник, края включительно. */
  box(x0, y0, x1, y1, ink = 1) {
    const ya = Math.max(0, y0), yb = Math.min(this.h - 1, y1);
    const xa = Math.max(0, x0), xb = Math.min(this.w - 1, x1);
    for (let y = ya; y <= yb; y++) this.data.fill(ink, y * this.w + xa, y * this.w + xb + 1);
  }

  /** Линия толщиной 2 «на координате v» занимает пиксели v-1 и v. */
  hline(x0, x1, y) { this.box(Math.min(x0, x1), y - 1, Math.max(x0, x1), y); }
  vline(x, y0, y1) { this.box(x - 1, Math.min(y0, y1), x, Math.max(y0, y1)); }

  /** Линия 2 точки под любым углом (Брезенхем). */
  line(x0, y0, x1, y1, t = 2) {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      for (let k = 0; k < t; k++) this.put(x0, y0 + k);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  /** Скруглённая рамка 2 точки. fill: null — без заливки, 0 — белая, 1 — чёрная. */
  rect(x0, y0, x1, y1, r, fill = null, stroke = true) {
    const X0 = x0 - 1, Y0 = y0 - 1, X1 = x1, Y1 = y1;
    r = Math.max(0, Math.min(r, Math.floor((X1 - X0 + 1) / 2), Math.floor((Y1 - Y0 + 1) / 2)));
    const c = r ? corner(r) : { pts: [], start: [] };
    if (fill !== null && fill !== undefined) {
      for (let y = Y0; y <= Y1; y++) {
        const d = y - Y0 < r ? y - Y0 : (Y1 - y < r ? Y1 - y : null);
        const i = d !== null ? c.start[d] : 0;
        this.box(X0 + i, y, X1 - i, y, fill);
      }
    }
    if (stroke) {
      for (const [x, y] of c.pts) {
        this.put(X0 + x, Y0 + y); this.put(X1 - x, Y0 + y);
        this.put(X0 + x, Y1 - y); this.put(X1 - x, Y1 - y);
      }
      this.box(X0 + r, Y0, X1 - r, Y0 + 1);
      this.box(X0 + r, Y1 - 1, X1 - r, Y1);
      this.box(X0, Y0 + r, X0 + 1, Y1 - r);
      this.box(X1 - 1, Y0 + r, X1, Y1 - r);
    }
  }

  /** Кольцо диаметром 2r, центр между пикселями (cx-1, cx); halo — белый ореол вокруг. */
  circle(cx, cy, r, fill = null, halo = 0) {
    if (halo) {
      const R = r + halo;
      this.rect(cx - R + 1, cy - R + 1, cx + R - 1, cy + R - 1, R, 0, false);
    }
    this.rect(cx - r + 1, cy - r + 1, cx + r - 1, cy + r - 1, r, fill);
  }

  /** Спрайт из строк: «#» — чёрная точка. */
  sprite(x, y, rows, ink = 1) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] === '#') this.put(x + i, y + j, ink);
    });
  }

  /**
   * Текст без сглаживания (порог 50%). anchor как в Pillow: первая буква l/m/r — по горизонтали,
   * вторая t/m/s/b — верх / середина / базовая линия / низ.
   */
  text(x, y, str, { size = 13, weight = 'bold', anchor = 'lm', ink = 1, threshold = 128 } = {}) {
    if (!str) return;
    const m = measure(str, size, weight);
    const ha = anchor[0], va = anchor[1] || 'm';
    // 'c' / 'i' — центр по самим буквам (чернилам), а не по метрикам шрифта
    let left = ha === 'l' ? x : ha === 'r' ? x - m.width : ha === 'c' ? x - (m.right - m.left) / 2 : x - m.width / 2;
    let base;
    if (va === 'i') base = y + (m.inkTop - m.inkBottom) / 2;
    else if (va === 't') base = y + m.ascent;
    else if (va === 'b') base = y - m.descent;
    else if (va === 's') base = y;
    else base = y + (m.ascent - m.descent) / 2;
    const pad = 2;
    const cw = Math.ceil(m.width + m.left + m.right + 2 * pad) + 2;
    const ch = Math.ceil(m.ascent + m.descent + 2 * pad) + 2;
    const ox = Math.floor(left) - Math.ceil(m.left) - pad;
    const oy = Math.floor(base - m.ascent) - pad;
    const c = document.createElement('canvas');
    c.width = Math.max(1, cw); c.height = Math.max(1, ch);
    const ctx = c.getContext('2d');
    ctx.font = fontCss(size, weight);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#000';
    ctx.fillText(str, left - ox, base - oy);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let j = 0; j < c.height; j++) {
      for (let i = 0; i < c.width; i++) {
        if (px[(j * c.width + i) * 4 + 3] >= threshold) this.put(ox + i, oy + j, ink);
      }
    }
  }

  /** Вставка другой картинки. mode: 'or' — только чёрное, 'copy' — целиком. */
  paste(bm, x, y, mode = 'or') {
    for (let j = 0; j < bm.h; j++) {
      for (let i = 0; i < bm.w; i++) {
        const v = bm.data[j * bm.w + i];
        if (v || mode === 'copy') this.put(x + i, y + j, v);
      }
    }
  }

  /** Рамка вокруг чёрных точек или null для пустой картинки. */
  bbox() {
    let x0 = this.w, y0 = this.h, x1 = -1, y1 = -1;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.data[y * this.w + x]) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x0, y0, x1, y1 };
  }

  crop(x0, y0, x1, y1) {
    const out = new Bitmap(x1 - x0 + 1, y1 - y0 + 1);
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) out.data[y * out.w + x] = this.get(x0 + x, y0 + y);
    return out;
  }

  trim() {
    const b = this.bbox();
    return b ? this.crop(b.x0, b.y0, b.x1, b.y1) : new Bitmap(1, 1);
  }

  rotate90() {
    const out = new Bitmap(this.h, this.w);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) out.data[x * out.w + (this.h - 1 - y)] = this.data[y * this.w + x];
    return out;
  }

  flip180() {
    const out = new Bitmap(this.w, this.h);
    const n = this.data.length;
    for (let i = 0; i < n; i++) out.data[n - 1 - i] = this.data[i];
    return out;
  }

  invert() {
    const out = new Bitmap(this.w, this.h);
    for (let i = 0; i < this.data.length; i++) out.data[i] = this.data[i] ? 0 : 1;
    return out;
  }

  /** Привести к ширине принтера: узкую — по центру (или растянуть), широкую — уменьшить ближайшим соседом. */
  toWidth(W = PRINTER_WIDTH, { fit = false, align = 'center' } = {}) {
    if (this.w === W) return this;
    if (this.w > W || fit) {
      const nh = Math.max(1, Math.round(this.h * W / this.w));
      const out = new Bitmap(W, nh);
      for (let y = 0; y < nh; y++) {
        const sy = Math.min(this.h - 1, Math.floor(y * this.h / nh));
        for (let x = 0; x < W; x++) out.data[y * W + x] = this.data[sy * this.w + Math.min(this.w - 1, Math.floor(x * this.w / W))];
      }
      return out;
    }
    const out = new Bitmap(W, this.h);
    const ox = align === 'left' ? 0 : align === 'right' ? W - this.w : Math.floor((W - this.w) / 2);
    out.paste(this, ox, 0, 'copy');
    return out;
  }

  /** Отрисовка на canvas: scale — размер точки в пикселях экрана. */
  drawTo(canvas, scale = 1, { ink = '#111111', paper = '#ffffff' } = {}) {
    canvas.width = this.w * scale;
    canvas.height = this.h * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const img = ctx.createImageData(this.w, this.h);
    const parse = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
    const a = parse(ink), b = parse(paper);
    for (let i = 0; i < this.data.length; i++) {
      const c = this.data[i] ? a : b;
      img.data.set([c[0], c[1], c[2], 255], i * 4);
    }
    if (scale === 1) { ctx.putImageData(img, 0, 0); return; }
    const tmp = document.createElement('canvas');
    tmp.width = this.w; tmp.height = this.h;
    tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0, this.w * scale, this.h * scale);
  }

  toPNG() {
    const c = document.createElement('canvas');
    this.drawTo(c, 1, { ink: '#000000', paper: '#ffffff' });
    return c.toDataURL('image/png');
  }

  /** Склеить картинки одну под другой (лента), между ними gap белых строк. */
  static stack(list, gap = 0, W = PRINTER_WIDTH) {
    const h = list.reduce((s, b) => s + b.h, 0) + gap * Math.max(0, list.length - 1);
    const out = new Bitmap(W, h);
    let y = 0;
    for (const b of list) { out.paste(b, Math.floor((W - b.w) / 2), y, 'copy'); y += b.h + gap; }
    return out;
  }
}

// ---------------------------------------------------------------- картинка -> 1 бит

/** Яркость 0..255 из canvas; прозрачное — белое. */
export function grayFromCanvas(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const px = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = px[i * 4 + 3] / 255;
    const l = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    g[i] = l * a + 255 * (1 - a);
  }
  return { g, w, h };
}

/**
 * Перевод в 1 бит. algo: 'threshold' (как есть, порог), 'floyd' (Флойд–Стейнберг),
 * 'atkinson', 'ordered' (Байер 4×4). Для схем и текста — threshold, для фото — floyd/atkinson.
 */
export function binarize({ g, w, h }, algo = 'threshold', threshold = 128) {
  const out = new Bitmap(w, h);
  const d = out.data;
  if (algo === 'threshold') {
    for (let i = 0; i < w * h; i++) d[i] = g[i] < threshold ? 1 : 0;
    return out;
  }
  if (algo === 'ordered') {
    const M = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = (M[(y % 4) * 4 + (x % 4)] + 0.5) * 16;
      d[y * w + x] = g[y * w + x] < t ? 1 : 0;
    }
    return out;
  }
  const e = Float32Array.from(g);
  const spread = algo === 'atkinson'
    ? [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]]
    : [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const v = e[i] < threshold ? 0 : 255;
    d[i] = v === 0 ? 1 : 0;
    const err = e[i] - v;
    for (const [dx, dy, k] of spread) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < w && yy < h) e[yy * w + xx] += err * k;
    }
  }
  return out;
}

/** Загрузить картинку (File/Blob/URL) в canvas нужной ширины. resample: 'nearest' | 'smooth'. */
export async function imageToCanvas(src, { width = null, resample = 'nearest' } = {}) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth, h = img.naturalHeight;
    if (width && width !== w) { h = Math.max(1, Math.round(h * width / w)); w = width; }
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = resample !== 'nearest';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    if (typeof src !== 'string') URL.revokeObjectURL(url);
  }
}
