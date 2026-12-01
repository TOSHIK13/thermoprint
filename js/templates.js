// Загрузка шаблонов. Список берётся из templates/index.json (его собирает tools/build-index.mjs,
// на GitHub — автоматически при каждом пуше). Шаблон бывает двух видов:
//   *.js   — модуль: export default { title, description, params, render(values, kit) }
//   *.json — данные: { "renderer": "имя", "title": ..., ... } — рисует renderers/<имя>.js,
//            модуль которого: export default { params(data), render(data, values, kit) }
import * as bitmap from './bitmap.js';

const ROOT = new URL('../', import.meta.url);

export async function loadIndex() {
  const r = await fetch(new URL('templates/index.json', ROOT), { cache: 'no-cache' });
  if (!r.ok) throw new Error('нет templates/index.json — запустите node tools/build-index.mjs');
  return r.json();
}

/** Набор инструментов, который получает шаблон при рисовании. */
export const kit = {
  W: bitmap.PRINTER_WIDTH,
  DPI: 203,
  mm: mm => Math.round(mm * 203 / 25.4),
  Bitmap: bitmap.Bitmap,
  measure: bitmap.measure,
  pyRound: bitmap.pyRound,
  imageToCanvas: bitmap.imageToCanvas,
  grayFromCanvas: bitmap.grayFromCanvas,
  binarize: bitmap.binarize,
  url: path => new URL(path, ROOT).href,
  async json(path) { return (await fetch(new URL(path, ROOT))).json(); },
};

/** Перенос текста по словам под ширину maxW (точки). */
kit.wrap = function wrap(text, maxW, size = 24, weight = 'bold') {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (bitmap.measure(t, size, weight).width <= maxW || !line) line = t;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
};

export async function loadTemplate(entry) {
  const url = new URL(entry.path, ROOT);
  if (entry.path.endsWith('.js')) {
    const mod = (await import(url.href)).default;
    return {
      ...mod,
      params: typeof mod.params === 'function' ? mod.params() : (mod.params || []),
      render: values => mod.render(values, kit),
    };
  }
  const data = await (await fetch(url)).json();
  const renderer = (await import(new URL(`renderers/${data.renderer}.js`, ROOT).href)).default;
  const params = typeof renderer.params === 'function' ? renderer.params(data) : (renderer.params || []);
  return {
    title: data.title, description: data.description, params,
    render: values => renderer.render(data, values, kit),
  };
}

export function defaults(params) {
  const v = {};
  for (const p of params) v[p.id] = p.default ?? (p.type === 'checkbox' ? false : p.type === 'number' || p.type === 'range' ? (p.min ?? 0) : '');
  return v;
}
