// Шаблон «Текст»: несколько строк, размер, выравнивание, рамка.
// Это образец для новых шаблонов — скопируйте файл в любую папку templates/ и поменяйте.
export default {
  title: 'Текст',
  description: 'Надпись с переносом по словам',
  params: [
    { id: 'text', type: 'textarea', label: 'Текст', default: 'Привет!\nЭто термопринтер', rows: 4 },
    { id: 'size', type: 'range', label: 'Размер шрифта', min: 12, max: 120, step: 1, default: 40 },
    { id: 'align', type: 'select', label: 'Выравнивание', default: 'm',
      options: [{ value: 'l', label: 'Слева' }, { value: 'm', label: 'По центру' }, { value: 'r', label: 'Справа' }] },
    { id: 'weight', type: 'select', label: 'Начертание', default: 'bold',
      options: [{ value: 'bold', label: 'Жирный' }, { value: 'normal', label: 'Обычный' }] },
    { id: 'border', type: 'checkbox', label: 'Рамка', default: false },
    { id: 'invert', type: 'checkbox', label: 'Белым по чёрному', default: false },
    { id: 'margin', type: 'range', label: 'Поля, точек', min: 0, max: 60, default: 12 },
  ],
  render(v, kit) {
    const { W, Bitmap } = kit;
    const pad = v.margin + (v.border ? 8 : 0);
    const lines = kit.wrap(v.text, W - 2 * pad, v.size, v.weight);
    const lh = Math.round(v.size * 1.2);
    const h = Math.max(lh, lines.length * lh) + 2 * pad;
    let bm = new Bitmap(W, h);
    const x = v.align === 'l' ? pad : v.align === 'r' ? W - pad : W / 2;
    lines.forEach((line, i) => bm.text(x, pad + i * lh + lh / 2, line, { size: v.size, weight: v.weight, anchor: v.align + 'm' }));
    if (v.border) bm.rect(v.margin, v.margin, W - 1 - v.margin, h - 1 - v.margin, 10, null, true);
    if (v.invert) bm = bm.invert();
    return bm;
  },
};
