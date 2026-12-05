// Текст нод точка в точку как у node384.py (Pillow, fontmode "1").
// Глифы и метрики выгружает node_printer/export_font.py в data/node-font.json;
// правила раскладки описаны там же и сверены с Pillow на всех строках нод.

let FONT = null;

export async function loadPilFont(base = location.href) {
  if (FONT) return FONT;
  const r = await fetch(new URL('data/node-font.json', base), { cache: 'no-cache' });
  if (!r.ok) throw new Error('data/node-font.json: ' + r.status);
  FONT = (await r.json()).sizes;
  return FONT;
}

const PIXEL = v => (v + 32) >> 6;

function face(size) {
  const f = FONT?.[size];
  if (!f) throw new Error('шрифт нод не загружен (' + size + ' px)');
  return f;
}

// glyph: [adv, advL, bbL0, bbL1, dx, first, [dy_m, dy_t, dy_s], w, h, rows, T, H]; без чернил (пробел): [adv, advL, bbL0, bbL1, T]
// T - верх контура в 1/64: строку Pillow округляет по самому высокому глифу, Y += H[top] - H[свой]
const glyph = (f, c) => f.glyphs[c] ?? f.glyphs['?'];

/** Ширина как font.getlength(s) (метрики сглаженного режима), в точках. */
export function pilLength(s, size) {
  const f = face(size);
  let W = 0;
  for (let i = 0; i < s.length; i++) {
    W += glyph(f, s[i])[1];
    if (i) W += f.kernL[s[i - 1] + s[i]] ?? 0;
  }
  return W / 64;
}

/** [l, r] как у ImageDraw.textbbox((x, y), s, anchor) — для fit_text. */
export function pilSpan(s, size, x, anchor) {
  const f = face(size);
  const p = [0];
  for (let i = 1; i < s.length; i++) p.push(p[i - 1] + glyph(f, s[i - 1])[1] + (f.kernL[s[i - 1] + s[i]] ?? 0));
  const W = p[p.length - 1] + glyph(f, s[s.length - 1])[1];
  const ox = 64 * (anchor[0] === 'l' ? x : anchor[0] === 'r' ? x - PIXEL(W) : x - PIXEL(Math.floor(W / 2)));
  let r = W;
  for (let i = 0; i < s.length; i++) if (s[i] !== ' ') r = Math.max(r, p[i] + glyph(f, s[i])[3] * 64);
  const l = Math.min(0, glyph(f, s[0])[2] * 64);
  return [Math.floor((ox + l) / 64), Math.ceil((ox + r) / 64)];
}

/** Рисует s на Bitmap, как dt.text((x, y), s, anchor) в Pillow; x, y — целые. */
export function pilText(bm, x, y, s, size, anchor = 'lm', ink = 1) {
  if (!s) return;
  const f = face(size);
  const p = [0];
  for (let i = 1; i < s.length; i++) p.push(p[i - 1] + glyph(f, s[i - 1])[0] * 64 + (f.kern[s[i - 1] + s[i]] ?? 0));
  const W = p[p.length - 1] + glyph(f, s[s.length - 1])[0] * 64;
  x = Math.floor(x); y = Math.floor(y);
  const ox = anchor[0] === 'l' ? x : anchor[0] === 'r' ? x - PIXEL(W) : x - PIXEL(Math.floor(W / 2));
  const g0 = glyph(f, s[0]);
  const shift = g0.length > 5 ? g0[5] - g0[4] : 0;
  const fix = f.fix[anchor + '|' + s] ?? 0;
  const va = 'mts'.indexOf(anchor[1]);
  const T = g => g[g.length > 5 ? 10 : 4];
  let top = g0;
  for (let i = 1; i < s.length; i++) if (T(glyph(f, s[i])) > T(top)) top = glyph(f, s[i]);
  const lift = top.length > 5 ? top[11] : 0;
  for (let i = 0; i < s.length; i++) {
    const g = glyph(f, s[i]);
    if (g.length <= 5) continue;
    const [, , , , dx, , dy, w, h, rows, , H] = g;
    const X = ox + Math.floor(p[i] / 64 + 0.5) + dx + shift + fix, Y = y + dy[va] + lift - H;
    for (let j = 0; j < h; j++) {
      const row = rows[j];
      for (let k = 0; k < w; k++) if ((row >> (w - 1 - k)) & 1) bm.put(X + k, Y + j, ink);
    }
  }
}

/** Цифра в кружке как mark_dots: getbbox(anchor="lt") и floor от центра. */
export function pilMark(bm, cx, cy, num, ink = 1) {
  const f = face(13);
  const [l, t, r, b] = f.marks[num] ?? [0, 0, 0, 0];
  pilText(bm, Math.floor(cx - (l + r) / 2), Math.floor(cy - (t + b) / 2), String(num), 13, 'lt', ink);
}
