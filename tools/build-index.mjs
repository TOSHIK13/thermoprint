// Собирает templates/index.json — список всех шаблонов для сайта.
// Запуск: node tools/build-index.mjs  (на GitHub это делается автоматически при пуше)
//
// templates/<раздел>/_section.json          { "title", "order", "description" }
// templates/<раздел>/<шаблон>.js|.json       шаблоны без группы
// templates/<раздел>/<группа>/_section.json  { "title", "order" } — необязательно
// templates/<раздел>/<группа>/<шаблон>.*
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TPL = join(ROOT, 'templates');

const readJson = f => JSON.parse(readFileSync(f, 'utf8'));
const meta = dir => existsSync(join(dir, '_section.json')) ? readJson(join(dir, '_section.json')) : {};
const byOrder = (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title, 'ru');
const pretty = id => id.replace(/^\d+[-_]/, '').replace(/[-_]/g, ' ');

function item(file) {
  const path = relative(ROOT, file).split(sep).join('/');
  if (file.endsWith('.json')) {
    const d = readJson(file);
    return { path, title: d.title || pretty(file.split(sep).pop()), description: d.description || '', order: d.order };
  }
  const src = readFileSync(file, 'utf8');
  const str = key => src.match(new RegExp('\\b' + key + String.raw`\s*:\s*(['"` + '`' + String.raw`])((?:\\.|(?!\1).)*)\1`))?.[2] || '';
  return { path, title: str('title') || pretty(file.split(sep).pop().replace(/\.js$/, '')), description: str('description') };
}

function items(dir) {
  return readdirSync(dir)
    .filter(f => /\.(js|json)$/.test(f) && !f.startsWith('_') && statSync(join(dir, f)).isFile())
    .sort()
    .map(f => item(join(dir, f)));
}

const sections = [];
for (const s of readdirSync(TPL).sort()) {
  const sdir = join(TPL, s);
  if (!statSync(sdir).isDirectory() || s.startsWith('_') || s.startsWith('.')) continue;
  const m = meta(sdir);
  const groups = [];
  const own = items(sdir);
  if (own.length) groups.push({ id: '', title: '', order: -1, items: own });
  for (const g of readdirSync(sdir).sort()) {
    const gdir = join(sdir, g);
    if (!statSync(gdir).isDirectory() || g.startsWith('_')) continue;
    const gm = meta(gdir);
    const list = items(gdir);
    if (list.length) groups.push({ id: g, title: gm.title || pretty(g), order: gm.order, items: list });
  }
  groups.sort(byOrder);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  if (count) sections.push({ id: s, title: m.title || pretty(s), description: m.description || '', order: m.order, count, groups });
}
sections.sort(byOrder);

writeFileSync(join(TPL, 'index.json'), JSON.stringify({ generated: new Date().toISOString(), sections }, null, 1) + '\n');
console.log(`templates/index.json: ${sections.length} разделов, ${sections.reduce((n, s) => n + s.count, 0)} шаблонов`);
