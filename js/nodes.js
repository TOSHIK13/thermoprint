// Ноды Blender для термопринтера: порт node384.py + all_nodes.py (рисование точка в точку,
// насколько позволяет браузерный шрифт). Данные — data/blender-nodes.json (node_printer/export_web.py).
//
//   renderBlocks(node, state) -> [{img: Bitmap, warns, name}]  нода (+ списки рядом, если влезают)
//   layoutLabels(blocks, pack) -> [Bitmap]                     этикетки 384 точки, мин. 256 высотой
//
// state: { open: {подпись панели: true/false}, lists: {ключ списка: false}, zone: false }
import { Bitmap, PRINTER_WIDTH as W, pyRound } from './bitmap.js';
import { loadPilFont, pilText, pilSpan, pilLength, pilMark } from './pilfont.js';

export const SC = 250 / 627;
const H = 256, TOP = 4, VALUE_ROOM = 48, SIZES = [13, 12, 11];
const ROW = 17, PAD = 6, HEAD_H = 21;
const GAP_MIN = 4, VGAP = 10;

const CHEV = ['##.......##', '###.....###', '.###...###.', '..###.###..', '...#####...', '....###....'];
const CHEV_R = Array.from({ length: 11 }, (_, i) =>
  [...Array(6)].map((_, j) => CHEV[5 - j][i]).reverse().join(''));
const ICON = {
  obj: ['####....####', '#..........#', '#..........#', '#..........#', '....####....', '....####....',
    '....####....', '....####....', '#..........#', '#..........#', '#..........#', '####....####'],
  pipette: ['........###.', '.......#####', '......######', '.....######.', '....#.###...', '...#.#.#....',
    '..#.#.......', '.#.#........', '#.#.........', '##..........', '#...........'],
  colattr: ['##...###.###', '##...###.###', '##...###.###', '##..........', '##...###.###', '##...###.###',
    '##...###.###', '##..........', '##..........', '##..........'],
  text: ['##########', '#........#', '#.######.#', '#........#', '#.######.#', '#........#',
    '#.######.#', '#........#', '#.####...#', '#........#', '##########'],
  uv: ['####......', '####......', '####......', '####......', '#..#######', '#........#',
    '#........#', '#........#', '#........#', '##########'],
};
const ROWH = { label: 50, warn: 50, panel: 58, curve: 420, ramp: 282, picker: 500, sphere: 170 };

/** «Коэффициент…» -> «Коэфф.», без знаков ударения (как node384.abbr). */
export const abbr = t => t ? String(t).replace(/́/g, '').replace(/([Кк])оэффициент[\p{L}]*/gu, '$1оэфф.') : t;

// ---------------------------------------------------------------- слои: фигуры, текст, белый текст
class Layers {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.pc = new Bitmap(w, h);
    this.tx = new Bitmap(w, h);
    this.inv = [];
    this.warns = [];
  }
  result() {
    const out = new Bitmap(this.w, this.h);
    for (let i = 0; i < out.data.length; i++) out.data[i] = this.pc.data[i] | this.tx.data[i];
    for (const [x, y, s] of this.inv) pilText(out, x, y, s, 13, 'lm', 0);
    return out;
  }
}

function inkSpan(s, size, x, anchor) {
  return pilSpan(s, size, x, anchor);
}

/** Текст между lo и hi (точки): 13 -> 12 -> 11 px -> обрезка «…». */
function fitText(L, x, y, t, anchor, lo, hi) {
  t = abbr(t);
  if (!t) return;
  const fits = (s, sz) => { const [l, r] = inkSpan(s, sz, x, anchor); return l >= lo && r <= hi; };
  const put = (s, sz) => pilText(L.tx, x, y, s, sz, anchor);
  for (const sz of SIZES) {
    if (fits(t, sz)) {
      if (sz !== SIZES[0]) L.warns.push({ text: t, size: sz });
      put(t, sz);
      return;
    }
  }
  let s = t, tt = '…';
  while (s) {
    s = s.slice(0, -1);
    tt = s.trimEnd() + '…';
    if (fits(tt, 11)) break;
  }
  L.warns.push({ text: t, size: 11, cut: tt });
  put(tt, 11);
}

function markDots(L, cx, cy, num) {
  L.pc.circle(cx, cy, 8, 0);
  pilMark(L.tx, cx, cy, num);
}

// ---------------------------------------------------------------- нода (координаты — px скриншота Blender)
class N {
  constructor(L, ox, oy, w, h) {
    Object.assign(this, { L, ox, oy, w, h, pc: L.pc });
    this.HEAD = 64; this.LX = 38; this.rx = 399 + (w - 439);
    this.sockets = [];
  }
  X(x) { return pyRound(this.ox + x * SC); }
  Y(y) { return pyRound(this.oy + y * SC); }
  text(x, y, t, a = 'lm', lo = null, hi = null) {
    fitText(this.L, this.X(x), this.Y(y), t, a, lo !== null ? this.X(lo) : this.X(0) + 3, hi !== null ? this.X(hi) : this.X(this.w) - 3);
  }
  rect(x0, y0, x1, y1, r, fill = null) { this.pc.rect(this.X(x0), this.Y(y0), this.X(x1), this.Y(y1), pyRound(r * SC), fill); }
  hline(x0, x1, y) { this.pc.hline(this.X(x0), this.X(x1), this.Y(y)); }
  vline(x, y0, y1) { this.pc.vline(this.X(x), this.Y(y0), this.Y(y1)); }
  chev(cx, y) { this.pc.sprite(this.X(cx) - 5, this.Y(y) - 3, CHEV); }
  icon(x, cy, rows) { this.pc.sprite(this.X(x), this.Y(cy) - Math.floor(rows.length / 2), rows); }
  mark(x, y, num) { markDots(this.L, this.X(x), this.Y(y), num); }

  frame(title) {
    this.rect(0, 0, this.w, this.h, 40, 0);
    this.hline(0, this.w, this.HEAD);
    this.text(26, 34, title, 'lm', null, this.w - 26);
  }
  outSocket(y, label) { this.text(this.w - 37, y, label, 'rm'); this.sockets.push([this.w, y]); }
  inSocket(y, label) { if (label) this.text(40, y, label); this.sockets.push([0, y]); }
  slider(y, label, socket) {
    const x0 = this.LX;
    this.rect(x0, y - 28, this.rx, y + 28, 16);
    this.text(x0 + 12, y, '‹');
    this.text(this.rx - 11, y, '›', 'rm');
    this.text(x0 + 36, y, label, 'lm', null, this.rx - 30 - VALUE_ROOM / SC);
    if (socket) this.sockets.push([0, y]);
  }
  checkbox(y, label) {
    const x = this.X(this.LX) + 1, cy = this.Y(y);
    this.pc.rect(x, cy - 6, x + 13, cy + 7, 3);
    this.text(this.LX + 50, y, label, 'lm', null, this.rx);
  }
  color(y, label, socket = true) {
    const x = 198 + (this.w - 439);
    this.text(40, y, label, 'lm', null, x - 8);
    this.rect(x, y - 28, this.rx, y + 28, 14);
    if (socket) this.sockets.push([0, y]);
  }
  field(y, value) {
    this.rect(this.LX, y - 28, this.rx, y + 28, 16);
    if (value) this.text(this.LX + 20, y, value, 'lm', null, this.rx - 20);
  }
  dropdown(y, value, mark) {
    const rx = this.rx;
    this.rect(this.LX, y - 28, rx, y + 28, 16);
    let rxt = null;
    if (mark != null) { const mx = rx - 76; this.mark(mx, y, mark); rxt = mx - 22; }
    this.chev(rx - 32, y);
    if (value) this.text(this.LX + 20, y, value, 'lm', null, (rxt ?? rx - 52) - 12);
  }
  socket(x, y) { this.pc.circle(this.X(x), this.Y(y), 6, 0, 2); }
}

const itemH = it => it.kind === 'vec3' ? 50 + 52 * 3 + 16 : it.kind === 'vec2' ? 50 + 52 * 2 + 16 : ROWH[it.kind] ?? 66;

function itemsHeight(items) {
  let h = 73, prev = null;
  for (const it of items) {
    if (prev === 'out' && it.kind !== 'out') h += 6;
    h += itemH(it);
    prev = it.kind;
  }
  return h + 13;
}

/** Элементы сверху вниз. marks: Map(элемент -> номер списка). */
function drawItems(n, items, marks) {
  let y = 73, prev = null;
  for (const it of items) {
    const k = it.kind, lab = it.label || '';
    if (prev === 'out' && k !== 'out') y += 6;
    const h = itemH(it), c = y + Math.floor(h / 2), sock = it.socket;
    const pc = n.pc;
    if (k === 'out') n.outSocket(c, lab);
    else if (k === 'in') {
      if (it.multi) { n.rect(-9, c - 24, 9, c + 24, 9, 0); if (lab) n.text(40, c, lab); }   // вход-«капсула»
      else n.inSocket(c, lab);
    }
    else if (k === 'io') {
      if (sock) n.rect(-9, c - 24, 9, c + 24, 9, 0); else n.inSocket(c, lab);
      n.outSocket(c, '');
      if (sock && lab) n.text(40, c, lab);
    } else if (k === 'val') n.slider(c, lab, sock);
    else if (k === 'col') n.color(c, lab, !!sock);
    else if (k === 'chk') { n.checkbox(c, lab); if (sock) n.sockets.push([0, c]); }
    else if (k === 'dd') { n.dropdown(c, it.value || '', marks.get(it)); if (sock) n.sockets.push([0, c]); }
    else if (k === 'text') {
      n.field(c, it.list ? '' : lab);
      if (marks.get(it)) n.mark(n.rx - 30, c, marks.get(it));
      if (sock) n.sockets.push([0, c]);
    } else if (k === 'attr' || k === 'uvmap') {
      n.field(c, '');
      n.icon(n.LX + 14, c, k === 'attr' ? ICON.colattr : ICON.uv);
      if (sock) n.sockets.push([0, c]);
    } else if (k === 'obj') {
      n.field(c, '');
      n.icon(n.LX + 14, c, ICON.obj);
      n.text(n.LX + 56, c, lab, 'lm', null, n.rx - 50);
      n.icon(n.rx - 44, c, ICON.pipette);
      if (sock) n.sockets.push([0, c]);
    } else if (k === 'textdb') {
      n.field(c, '');
      n.icon(n.LX + 14, c, ICON.text);
      n.text(n.LX + 56, c, lab, 'lm', null, n.rx - 14);
    } else if (k === 'group') n.field(c, lab);
    else if (k === 'img') {
      n.rect(n.LX, c - 28, n.rx, c + 28, 16);
      const mid = Math.floor((n.LX + n.rx) / 2);
      n.vline(mid, c - 28, c + 28);
      n.text((n.LX + mid) / 2, c, '+ Новое', 'mm', n.LX + 8, mid - 8);
      n.text((mid + n.rx) / 2, c, 'Открыть', 'mm', mid + 8, n.rx - 8);
    } else if (k === 'tgl') {
      const opts = it.options;
      n.rect(n.LX, c - 28, n.rx, c + 28, 16);
      const step = (n.rx - n.LX) / opts.length;
      opts.forEach((o, j) => {
        const a = n.LX + step * j, b = n.LX + step * (j + 1);
        if (j) n.vline(a, c - 28, c + 28);
        n.text((a + b) / 2, c, o, 'mm', a + 6, b - 6);
      });
    } else if (k === 'label') n.text(n.LX, c, lab);
    else if (k === 'warn') n.text(n.LX, c, '! ' + lab);
    else if (k === 'add') { n.rect(n.LX, c - 28, n.LX + 70, c + 28, 16); n.text(n.LX + 35, c, '+', 'mm'); }
    else if (k === 'panel') {
      if (it._shown) pc.sprite(n.X(n.LX + 10) - 5, n.Y(c) - 3, CHEV);
      else pc.sprite(n.X(n.LX + 10) - 3, n.Y(c) - 5, CHEV_R);
      n.text(n.LX + 34, c, lab);
    } else if (k === 'vec3' || k === 'vec2') {
      const m = k === 'vec3' ? 3 : 2, ly = y + 25;
      n.text(40, ly, lab);
      if (sock) n.sockets.push([0, ly]);
      const top = y + 50;
      n.rect(n.LX, top, n.rx, top + 52 * m, 16);
      for (let j = 0; j < m; j++) {
        if (j) n.hline(n.LX, n.rx, top + 52 * j);
        n.text(n.LX + 22, top + 26 + 52 * j, 'XYZ'[j]);
      }
    } else if (k === 'curve') drawCurve(n, it, y, h);
    else if (k === 'ramp') drawRamp(n, it, y, marks.get(it));
    else if (k === 'picker') {
      const top = y + 8, side = 330;
      const l = n.LX + (n.rx - n.LX - side) / 2, r = n.LX + (n.rx - n.LX + side) / 2;
      n.rect(l, top, r, top + side, 4);
      pc.circle(n.X(l + 30), n.Y(top + 30), 4);
      const hb = top + side + 14;
      n.rect(l, hb, r, hb + 40, 4);
      pc.box(n.X(l + 14) - 2, n.Y(hb) - 3, n.X(l + 14) + 1, n.Y(hb + 40) + 2);
      n.rect(l, hb + 58, r, hb + 58 + 50, 14);
    } else if (k === 'sphere') {
      n.rect(n.LX, y + 4, n.rx, y + h - 4, 14);
      const cx = n.X((n.LX + n.rx) / 2), cy = n.Y(c);
      pc.circle(cx, cy, pyRound(70 * SC));
      pc.circle(cx + pyRound(20 * SC), cy - pyRound(20 * SC), 3);
      if (sock) n.sockets.push([0, c]);
    } else n.text(n.LX, c, `[${k}] ${lab}`);
    y += h;
    prev = k;
  }
  return y;
}

function drawCurve(n, it, y, h) {
  const pc = n.pc;
  const tabs = (it.label || '').replace(/ /g, '');
  const t0 = y + 6;
  if (tabs) {
    const tw = 46;
    n.rect(n.LX, t0, n.LX + tw * tabs.length, t0 + 48, 12);
    [...tabs].forEach((ch, j) => {
      if (j) n.vline(n.LX + tw * j, t0, t0 + 48);
      n.text(n.LX + tw * j + tw / 2, t0 + 24, ch, 'mm');
    });
  }
  const bw = 46, xs = n.rx - bw * 4;
  n.rect(xs, t0, n.rx, t0 + 48, 12);
  for (const j of [1, 2, 3]) n.vline(xs + bw * j, t0, t0 + 48);
  n.text(xs + bw * 0.5, t0 + 24, '+', 'mm');
  n.text(xs + bw * 1.5, t0 + 24, '-', 'mm');
  pc.box(n.X(xs + bw * 2.5) - 4, n.Y(t0 + 24) - 4, n.X(xs + bw * 2.5) + 4, n.Y(t0 + 24) + 4);
  pc.sprite(n.X(xs + bw * 3.5) - 5, n.Y(t0 + 24) - 3, CHEV);
  const b0 = y + h - 14 - 48;
  const top = t0 + 60, bot = b0 - 12;
  n.rect(n.LX, top, n.rx, bot, 10);
  const x0 = n.X(n.LX + 30), y0 = n.Y(bot - 30), x1 = n.X(n.rx - 30), y1 = n.Y(top + 30);
  pc.line(x0, y0, x1, y1);
  for (const [px, py] of [[x0, y0], [x1, y1]]) pc.circle(px + 1, py + 1, 4, 0);
  const hw = 46;
  n.rect(n.LX, b0, n.LX + hw * 3, b0 + 48, 12);
  for (const j of [1, 2]) n.vline(n.LX + hw * j, b0, b0 + 48);
  const cy = n.Y(b0 + 24);
  const g = [0, 1, 2].map(j => n.X(n.LX + hw * j + hw / 2));
  pc.line(g[0] - 9, cy + 6, g[0] - 3, cy - 6); pc.line(g[0] - 3, cy - 6, g[0] + 3, cy - 6); pc.line(g[0] + 3, cy - 6, g[0] + 9, cy + 6);
  pc.line(g[1] - 9, cy + 6, g[1], cy - 6); pc.line(g[1], cy - 6, g[1] + 9, cy + 6);
  pc.line(g[2] - 9, cy + 6, g[2] - 3, cy - 4); pc.line(g[2] - 3, cy - 4, g[2] + 9, cy - 4);
  const fx0 = n.LX + hw * 3 + 8, fx1 = n.rx;
  n.rect(fx0, b0, fx1, b0 + 48, 12);
  n.vline((fx0 + fx1) / 2, b0, b0 + 48);
  const val = tabs === 'XYZ' ? '-1.000' : '0.000';
  n.text(fx0 + (fx1 - fx0) / 4, b0 + 24, val, 'mm', fx0 + 4, (fx0 + fx1) / 2 - 4);
  n.text(fx0 + 3 * (fx1 - fx0) / 4, b0 + 24, val, 'mm', (fx0 + fx1) / 2 + 4, fx1 - 4);
}

function drawRamp(n, it, y, first) {
  const pc = n.pc, t0 = y + 6;
  n.hline(n.LX + 2, n.LX + 28, t0 + 24); n.vline(n.LX + 15, t0 + 11, t0 + 37);
  n.hline(n.LX + 50, n.LX + 76, t0 + 24);
  pc.sprite(n.X(n.LX + 104) - 5, n.Y(t0 + 24) - 3, CHEV);
  const mx = n.LX + 128, half = (n.rx - mx) * 0.42;
  n.rect(mx, t0, mx + half, t0 + 48, 12);
  n.text(mx + 8, t0 + 24, 'RGB', 'lm', mx + 4, mx + half - 70);
  if (first) n.mark(mx + half - 50, t0 + 24, first);
  pc.sprite(n.X(mx + half - 22) - 5, n.Y(t0 + 24) - 3, CHEV);
  n.rect(mx + half, t0, n.rx, t0 + 48, 12);
  n.text(mx + half + 8, t0 + 24, 'Линейно', 'lm', mx + half + 4, n.rx - 70);
  if (first) n.mark(n.rx - 50, t0 + 24, first + 1);
  pc.sprite(n.X(n.rx - 22) - 5, n.Y(t0 + 24) - 3, CHEV);
  const top = t0 + 68;
  n.rect(n.LX, top, n.rx, top + 50, 8);
  for (const xx of [n.LX + 4, n.rx - 4]) {
    const cx = n.X(xx), ty = n.Y(top + 54);
    for (let j = 0; j < 6; j++) pc.box(cx - j, ty + j, cx + j, ty + j);
  }
  const r1 = top + 80;
  n.rect(n.LX, r1, n.rx, r1 + 48, 12);
  const sp = n.LX + (n.rx - n.LX) * 0.33;
  n.vline(sp, r1, r1 + 48);
  n.text((n.LX + sp) / 2, r1 + 24, '0', 'mm');
  n.text(sp + 14, r1 + 24, 'Пол.', 'lm');
  n.text(n.rx - 14, r1 + 24, '0.000', 'rm');
  n.rect(n.LX, r1 + 60, n.rx, r1 + 60 + 48, 12);
}

function special(idname, n) {
  if (idname === 'NodeFrame') {
    n.rect(0, 0, n.w, n.h, 20, 0);
    n.text(26, 34, 'Рамка');
    return true;
  }
  if (idname === 'NodeReroute') {
    n.rect(0, 0, n.w, n.h, 40, 0);
    const cy = n.h / 2;
    n.hline(30, n.w / 2 - 30, cy);
    n.hline(n.w / 2 + 30, n.w - 30, cy);
    n.pc.circle(n.X(n.w / 2), n.Y(cy), 7, 0);
    n.text(n.w / 2, 40, 'Перенаправление', 'mm');
    return true;
  }
  return false;
}

const M = 12;   // поле вокруг ноды: сокеты выступают за корпус

/** Одна нода -> {img (обрезана по содержимому), warns}. Ширина растёт по 20 px, пока подписи не влезут. */
function drawNode({ head, items, marks = new Map(), idname = '', h = null, wmin = 439 }) {
  const hh = h ?? (idname === 'NodeFrame' ? 400 : idname === 'NodeReroute' ? 160 : Math.max(itemsHeight(items), 200));
  for (let w = wmin; ; w += 20) {
    // начало ноды как у sheet() в node384.py: по центру 384 точек (дробное), сверху TOP = 4 —
    // от дробной части зависит округление всех координат
    const L = new Layers(W, Math.ceil(hh * SC) + 2 * M);
    const n = new N(L, (W - w * SC) / 2, 4, w, hh);
    if (!special(idname, n)) {
      n.frame(head);
      drawItems(n, items, marks);
    }
    for (const [x, y] of n.sockets) n.socket(x, y);
    const bad = L.warns.some(x => x.cut || x.size === 11);
    if (w >= 700 || !bad) return { img: L.result().trim(), warns: L.warns, w };
  }
}

// ---------------------------------------------------------------- полные списки (точки принтера)
function columns(spec, maxH, stack = false) {
  const limit = maxH - HEAD_H - PAD;
  const cols = [];
  let cur = [], h = 0;
  for (const grp of spec.groups) {
    const g = (grp.head ? [{ head: grp.head }] : []).concat(grp.items);
    const gh = g.length * ROW;
    let sep = cur.length && (stack || !grp.head) ? 7 : 0;
    if (cur.length && (h + sep + gh > limit || (grp.head && !stack))) {
      cols.push(cur); cur = []; h = 0; sep = 0;
    }
    if (sep) { cur.push(null); h += sep; }
    for (const r of g) {
      if (h + ROW > limit && cur.length) { cols.push(cur); cur = []; h = 0; }
      cur.push(r); h += ROW;
    }
  }
  if (cur.length) cols.push(cur);
  return cols;
}

const rowText = r => typeof r === 'object' ? r.head : r;
const textW = s => pilLength(s, 13);
const colWidths = cols => cols.map(c => Math.ceil(Math.max(...c.filter(Boolean).map(r => textW(rowText(r))))) + 2 * PAD + 4);

function listSize(spec, maxH) {
  let cols = columns(spec, maxH);
  if (spec.groups.some(g => g.head) && colWidths(cols).reduce((a, b) => a + b, 0) > W - 8) cols = columns(spec, maxH, true);
  const cw = colWidths(cols);
  const titleW = Math.ceil(textW(spec.title)) + 2 * PAD + (spec.mark != null ? 22 : 0) + 4;
  const w = Math.max(cw.reduce((a, b) => a + b, 0), titleW);
  const h = HEAD_H + PAD + Math.max(...cols.map(c => c.reduce((s, r) => s + (r === null ? 7 : ROW), 0)));
  return { w, h, cols, cw };
}

/** Список отдельным блоком, как раскрытое меню Blender. mark — номер (как у поля на ноде). */
function drawList(list, mark) {
  const spec = {
    title: abbr(list.title), current: abbr(list.current), mark,
    groups: list.groups.map(g => ({ head: abbr(g.head), items: g.items.map(abbr) })),
  };
  let maxH = H - 2 * TOP, sz = listSize(spec, maxH);
  while ((W - sz.w) / 2 < 4 && maxH < 3000) { maxH += ROW; sz = listSize(spec, maxH); }
  const { w, h, cols, cw } = sz;
  const L = new Layers(w + 4, h + 4);
  const x = 1, y = 1, pc = L.pc;
  pc.rect(x + 1, y + 1, x + w, y + h, 5, 0);
  let tx = x + PAD;
  if (mark != null) { markDots(L, tx + 7, y + 11, mark); tx += 20; }
  pilText(L.tx, tx, y + 11, spec.title, 13, 'lm');
  pc.hline(x, x + w, y + HEAD_H);
  let cx = x;
  cols.forEach((col, ci) => {
    const colw = cw[ci];
    if (ci) pc.vline(cx + 1, y + HEAD_H, y + h);
    let yy = y + HEAD_H + Math.floor(PAD / 2);
    for (const r of col) {
      if (r === null) { pc.hline(cx + PAD + 2, cx + colw - PAD - 2, yy + 4); yy += 7; continue; }
      if (typeof r === 'object') {
        pc.box(cx + 3, yy + 1, cx + colw - 2, yy + ROW - 2);
        L.inv.push([cx + PAD + 2, yy + Math.floor(ROW / 2), r.head]);
        yy += ROW;
        continue;
      }
      if (r === spec.current) pc.rect(cx + 4, yy + 1, cx + colw - 3, yy + ROW - 1, 3);
      pilText(L.tx, cx + PAD + 2, yy + Math.floor(ROW / 2), r, 13, 'lm');
      yy += ROW;
    }
    cx += colw;
  });
  return L.result().trim();
}

// ---------------------------------------------------------------- нода с настройками -> блоки
export const panelOpen = (it, state) => state?.open?.[it.label] ?? !!it.open;

/** Видимые элементы: развёрнутые панели раскрываются прямо в ноде. */
export function visibleItems(node, state) {
  const out = [];
  const walk = items => {
    for (const it of items) {
      const shown = it.kind === 'panel' && panelOpen(it, state);
      out.push(it.kind === 'panel' ? { ...it, _shown: shown, _src: it } : it);
      if (shown) walk(it.children || []);                  // вложенные панели (ноды геометрии)
    }
  };
  walk(node.items);
  return out;
}

/** Все панели ноды, включая вложенные: [{panel, depth}]. */
export function allPanels(node) {
  const out = [];
  const walk = (items, depth) => {
    for (const it of items) if (it.kind === 'panel') { out.push({ panel: it, depth }); walk(it.children || [], depth + 1); }
  };
  walk(node.items, 0);
  return out;
}

/** Списки, которые можно показать для текущего вида ноды: [{key, title, owner, list}]. */
export function nodeLists(node, state) {
  const out = [];
  for (const it of visibleItems(node, state)) {
    if (it.list) out.push({ key: it.list.title, title: it.list.title, owner: it, list: it.list });
    if (it.lists) it.lists.forEach((l, k) => out.push({ key: l.title, title: l.title, owner: it, list: l, ramp: k }));
  }
  return out;
}

function stackV(imgs) {
  const w = Math.max(...imgs.map(i => i.w));
  const h = imgs.reduce((s, i) => s + i.h, 0) + VGAP * (imgs.length - 1);
  const out = new Bitmap(w, h);
  let y = 0;
  for (const i of imgs) { out.paste(i, 0, y); y += i.h + VGAP; }
  return out;
}

/** Нода + выбранные списки + конец зоны -> блоки (как all_nodes.blocks). */
export function renderBlocks(node, state = {}) {
  const items = visibleItems(node, state);
  const lists = nodeLists(node, state).filter(l => state.lists?.[l.key] !== false);
  const marks = new Map();
  let num = 0;
  for (const l of lists) {
    if (l.ramp === undefined) marks.set(l.owner, l.mark = ++num);
    else { if (l.ramp === 0) marks.set(l.owner, num + 1); l.mark = ++num; }
  }
  const main = drawNode({ head: node.head, items, marks, idname: node.special || '' });
  const side = [];
  if (node.zone && state.zone !== false) side.push(drawNode({ head: node.zone.head, items: node.zone.items, wmin: 360 }).img);
  for (const l of lists) side.push(drawList(l.list, l.mark));
  const name = `${node.tag} ${node.title}`;
  if (!side.length) return [{ img: main.img, warns: main.warns, name, special: !!node.special }];
  const col = stackV(side);
  if (main.img.w + col.w + 3 * GAP_MIN <= W) {
    const img = new Bitmap(main.img.w + 2 * GAP_MIN + col.w, Math.max(main.img.h, col.h));
    img.paste(main.img, 0, 0);
    img.paste(col, main.img.w + 2 * GAP_MIN, 0);
    return [{ img, warns: main.warns, name, special: !!node.special }];
  }
  return [{ img: main.img, warns: main.warns, name, special: !!node.special },
    ...side.map((img, k) => ({ img, warns: [], name: `${name} (${k + 1})` }))];
}

// ---------------------------------------------------------------- этикетки
/** Блоки -> этикетки. pack: узкие блоки встают рядом / под колонку, не удлиняя этикетку. */
export function layoutLabels(blocks, pack = true) {
  const labels = [];
  const height = cols => Math.max(H - 2 * TOP, ...cols.map(c => c.reduce((s, b) => s + b.img.h, 0) + VGAP * (c.length - 1)));
  const width = cols => cols.reduce((s, c) => s + Math.max(...c.map(b => b.img.w)), 0) + GAP_MIN * (cols.length + 1);
  const put = (cols, b) => {
    const hmax = height(cols);
    for (const c of cols) {
      const cw = Math.max(...c.map(x => x.img.w));
      const ch = c.reduce((s, x) => s + x.img.h, 0) + VGAP * c.length;
      if (b.img.w <= cw && ch + b.img.h <= hmax) { c.push(b); return true; }
    }
    if (width([...cols, [b]]) <= W) { cols.push([b]); return true; }
    return false;
  };
  for (const b of blocks) {
    if (b.label) { labels.push({ raw: b.img }); continue; }        // готовая картинка (не нода)
    const ok = pack && !b.special && labels.some(L => L.cols && !L.cols.some(c => c.some(x => x.special)) && put(L.cols, b));
    if (!ok) labels.push({ cols: [[b]] });
  }
  return labels.map(L => L.raw || renderCols(L.cols));
}

function renderCols(cols) {
  const widths = cols.map(c => Math.max(...c.map(b => b.img.w)));
  const imgs = cols.map(c => {                     // колонка: блоки по центру друг под другом
    const w = Math.max(...c.map(b => b.img.w));
    const h = c.reduce((s, b) => s + b.img.h, 0) + VGAP * (c.length - 1);
    const out = new Bitmap(w, h);
    let y = 0;
    for (const b of c) { out.paste(b.img, Math.floor((w - b.img.w) / 2), y); y += b.img.h + VGAP; }
    return out;
  });
  const h = Math.max(H, Math.max(...imgs.map(i => i.h)) + 2 * TOP);
  const gap = (W - widths.reduce((a, b) => a + b, 0)) / (cols.length + 1);
  const out = new Bitmap(W, h);
  let x = gap;
  imgs.forEach((im, k) => { out.paste(im, pyRound(x + (widths[k] - im.w) / 2), TOP); x += widths[k] + gap; });
  return out;
}

// ---------------------------------------------------------------- данные
let dataP = null;
export function loadNodes(base) {
  dataP ??= fetch(new URL('data/blender-nodes.json', base), { cache: 'no-cache' }).then(r => {
    if (!r.ok) throw new Error('нет data/blender-nodes.json — запустите node_printer/export_web.py');
    return Promise.all([r.json(), loadPilFont(base)]);
  }).then(([d]) => {
    d.byTag = {};
    for (const m of d.menus) for (const it of m.items) if (!it.sep) { it.menu = m; d.byTag[it.tag] = it; }
    return d;
  });
  return dataP;
}
