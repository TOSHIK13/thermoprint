// Раздел «Ноды Blender» во вкладке «Шаблоны» и очередь печати.
// Редактор (шейдеры / геометрия / композитинг / текстуры) -> меню как Shift+A -> нода ->
// какие панели развернуть, какие списки показать.
import { Bitmap } from './bitmap.js';
import { loadNodes, renderBlocks, layoutLabels, nodeLists, panelOpen, allPanels } from './nodes.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GAP = 24;                                  // белая лента между этикетками, как между копиями

export function initNodesUI({ store, show, log, print, base, ensureFonts, isActive }) {
  let data = null, node = null, menuKey = store.get('nodeMenu', 'input');
  let editor = store.get('nodeEditor', 'shader');
  const states = store.get('nodeStates', {});    // tag -> {open, lists, zone}
  let editing = null;                            // индекс записи очереди, которую правим
  const queue = store.get('queue', []).filter(e => e.type === 'node');   // картинки не сохраняются между сессиями
  let lastWarns = [];

  const ui = {
    root: $('#nodesUI'), menus: $('#nodeMenus'), list: $('#nodeList'), cfg: $('#nodeCfg'),
    qList: $('#queueList'), qCount: $('#queueCount'), pack: $('#queuePack'),
  };
  ui.pack.checked = store.get('queuePack', true);

  async function load() {
    data ??= await loadNodes(base);
    return data;
  }
  const stateOf = tag => (states[tag] ??= { open: {}, lists: {} });
  const saveStates = () => store.set('nodeStates', states);
  const saveQueue = () => store.set('queue', queue.filter(e => e.type === 'node').map(({ type, tag, state, name }) => ({ type, tag, state, name })));

  // ------------------------------------------------------------ редакторы, меню и список нод
  const editorOf = m => m.editor || 'shader';
  const editorMenus = () => data.menus.filter(m => editorOf(m) === editor);
  const subMenus = key => data.menus.filter(s => s.parent === key);
  const nodesIn = m => [m, ...subMenus(m.key).flatMap(s => [s, ...subMenus(s.key)])]
    .reduce((n, x) => n + x.items.filter(i => !i.sep).length, 0);

  function editorBar() {
    const bar = Object.assign(document.createElement('div'), { className: 'node-editors' });
    const eds = data.editors || [{ key: 'shader', title: 'Шейдеры' }];
    if (!eds.some(e => e.key === editor)) editor = eds[0].key;
    for (const e of eds) {
      const b = btn(e.title, 'btn small' + (e.key === editor ? ' primary' : ' ghost'), () => {
        if (editor === e.key) return;
        editor = e.key; store.set('nodeEditor', editor);
        menuKey = editorMenus()[0]?.key; store.set('nodeMenu', menuKey);
        $('#tplSearch').value = '';
        drawMenus(); drawList();
      });
      b.title = e.hint || '';
      bar.append(b);
    }
    return bar;
  }

  function drawMenus() {
    ui.menus.innerHTML = '';
    ui.menus.append(editorBar());
    const mine = editorMenus();
    if (!mine.some(m => m.key === menuKey)) menuKey = mine[0]?.key;
    const walk = (m, depth) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'node-menu' + (depth ? ' sub' : '') + (m.key === menuKey ? ' active' : '');
      if (depth > 1) b.style.paddingLeft = `${depth * 0.9}em`;
      b.innerHTML = `${depth ? '› ' : ''}${esc(m.title)} <small>${nodesIn(m)}</small>`;
      b.addEventListener('click', () => { menuKey = m.key; store.set('nodeMenu', m.key); $('#tplSearch').value = ''; drawMenus(); drawList(); });
      ui.menus.append(b);
      for (const s of mine.filter(x => x.parent === m.key)) walk(s, depth + 1);
    };
    for (const m of mine.filter(m => !m.parent)) walk(m, 0);
  }

  function drawList() {
    const q = $('#tplSearch').value.trim().toLowerCase();
    ui.list.innerHTML = '';
    const cur = data.menus.find(m => m.key === menuKey);
    const below = m => [m, ...subMenus(m.key).flatMap(below)];
    const menus = q ? editorMenus() : cur ? below(cur) : [];
    for (const m of menus) {
      let items = m.items;
      if (q) items = items.filter(x => !x.sep && (x.title + ' ' + x.head + ' ' + x.idname).toLowerCase().includes(q));
      if (!items.length) continue;
      if (q || m !== cur) ui.list.append(Object.assign(document.createElement('li'), { className: 'group', textContent: m.title }));
      for (const it of items) {
        const li = document.createElement('li');
        if (it.sep) { li.className = 'sep'; ui.list.append(li); continue; }
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = it.title;
        b.title = it.idname;
        b.classList.toggle('active', node === it);
        b.addEventListener('click', () => { editing = null; openNode(it); });
        li.append(b);
        ui.list.append(li);
      }
    }
    if (!ui.list.children.length) ui.list.innerHTML = '<li class="muted">Ничего не найдено</li>';
  }

  // ------------------------------------------------------------ настройки ноды
  function openNode(it, state = null) {
    node = it;
    if (state) states[it.tag] = structuredClone(state);
    drawList();
    drawCfg();
    render();
  }

  function check(label, checked, onChange, hint = '') {
    const l = document.createElement('label');
    l.className = 'check';
    const i = Object.assign(document.createElement('input'), { type: 'checkbox', checked });
    i.addEventListener('change', () => onChange(i.checked));
    l.append(i, ' ', label);
    if (hint) l.append(Object.assign(document.createElement('small'), { className: 'hint', textContent: ' ' + hint }));
    return l;
  }

  function drawCfg() {
    const c = ui.cfg;
    c.innerHTML = '';
    if (!node) { c.hidden = true; return; }
    c.hidden = false;
    const st = stateOf(node.tag);
    const changed = () => { saveStates(); drawCfg(); render(); };
    const h = document.createElement('div');
    h.className = 'full node-title';
    h.innerHTML = `<b>${esc(node.title)}</b> <span class="muted">${esc(node.idname)}${node.source ? ' · ' + esc(node.source) : ' · собрана по описанию Blender'}</span>`
      + (node.note ? `<div class="hint">${esc(node.note)}</div>` : '');
    c.append(h);

    const panels = allPanels(node);
    if (panels.length) {
      const box = group('Панели — раскрыть прямо в ноде');
      for (const { panel: p, depth } of panels) {
        const l = check((depth ? '› ' : '') + p.label, panelOpen(p, st), v => { st.open[p.label] = v; changed(); },
          p.children?.length ? `(${p.children.length})` : '(пусто)');
        if (depth) l.style.marginLeft = `${depth * 1.2}em`;
        box.append(l);
      }
      c.append(box);
    }
    const lists = nodeLists(node, st);
    if (lists.length) {
      const box = group('Выпадающие списки — напечатать целиком рядом');
      for (const l of lists) {
        box.append(check(l.title, st.lists?.[l.key] !== false, v => { st.lists[l.key] = v; changed(); },
          `(${l.list.groups.reduce((s, g) => s + g.items.length, 0)})`));
      }
      c.append(box);
    }
    if (node.zone) {
      const box = group('Зона');
      box.append(check(`Конец зоны: «${node.zone.head}»`, st.zone !== false, v => { st.zone = v; changed(); }));
      c.append(box);
    }
    if (!panels.length && !lists.length && !node.zone) {
      c.append(Object.assign(document.createElement('div'), { className: 'full hint', textContent: 'У этой ноды нет панелей и списков — печатается как есть.' }));
    }
    const row = document.createElement('div');
    row.className = 'full row wrap';
    if (editing !== null) {
      const save = btn('Сохранить в очереди', 'btn small primary', () => {
        queue[editing] = nodeEntry();
        saveQueue(); editing = null; drawQueue(); drawCfg();
      });
      const cancel = btn('Отмена', 'btn small ghost', () => { editing = null; drawCfg(); });
      row.append(save, cancel);
    }
    row.append(btn('Сбросить вид', 'btn small ghost', () => { delete states[node.tag]; changed(); }));
    const w = document.createElement('span');
    w.className = 'hint';
    w.id = 'nodeWarns';
    row.append(w);
    c.append(row);
  }

  function group(title) {
    const d = document.createElement('div');
    d.className = 'node-group';
    d.append(Object.assign(document.createElement('div'), { className: 'node-group-title', textContent: title }));
    return d;
  }
  function btn(text, cls, fn) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: text });
    b.addEventListener('click', fn);
    return b;
  }

  // ------------------------------------------------------------ рисование
  function nodeImage(entries) {
    const blocks = [];
    lastWarns = [];
    for (const e of entries) {
      if (e.type === 'bitmap') { blocks.push({ label: true, img: e.bm }); continue; }
      const n = data.byTag[e.tag];
      if (!n) { log(`Нода ${e.tag} не найдена в data/blender-nodes.json`, '⚠'); continue; }
      const bs = renderBlocks(n, e.state);
      for (const b of bs) lastWarns.push(...b.warns.map(w => ({ ...w, node: n.title })));
      blocks.push(...bs);
    }
    const labels = layoutLabels(blocks, ui.pack.checked);
    return labels.length ? Bitmap.stack(labels, GAP) : null;
  }

  async function render() {
    if (!isActive()) return;
    if (!node) { show(null); return; }
    await ensureFonts();
    const img = nodeImage([{ type: 'node', tag: node.tag, state: stateOf(node.tag) }]);
    show(img, `node_${node.tag}`);
    const w = $('#nodeWarns');
    if (w) {
      const cut = lastWarns.filter(x => x.cut).length, small = lastWarns.length - cut;
      w.textContent = lastWarns.length ? `Мелкий шрифт: ${small}, обрезано: ${cut}` : '';
      w.title = lastWarns.map(x => `${x.text} → ${x.cut || x.size + ' px'}`).join('\n');
    }
  }

  // ------------------------------------------------------------ очередь
  const nodeEntry = () => ({ type: 'node', tag: node.tag, state: structuredClone(stateOf(node.tag)), name: node.title });

  function add(entry) {
    queue.push(entry);
    saveQueue();
    drawQueue();
    log(`В очередь: ${entry.name} (всего ${queue.length})`);
  }

  function describe(e) {
    if (e.type === 'bitmap') return `картинка ${e.bm.w}×${e.bm.h}`;
    const n = data?.byTag[e.tag];
    if (!n) return '';
    const open = allPanels(n).map(x => x.panel).filter(x => panelOpen(x, e.state)).map(x => x.label);
    const lists = nodeLists(n, e.state).filter(l => e.state.lists?.[l.key] !== false).length;
    return [open.length ? '▾ ' + open.join(', ') : '', lists ? `списков: ${lists}` : '', n.zone && e.state.zone !== false ? '+ конец зоны' : '']
      .filter(Boolean).join(' · ');
  }

  function drawQueue() {
    ui.qCount.textContent = queue.length ? `(${queue.length})` : '';
    ui.qList.innerHTML = '';
    $('#queueEmpty').hidden = !!queue.length;
    for (const b of ['#queueShow', '#queuePrint', '#queueClear']) $(b).disabled = !queue.length;
    queue.forEach((e, i) => {
      const li = document.createElement('li');
      const name = btn('', 'q-name', () => {
        if (e.type === 'bitmap') { show(e.bm, e.name); return; }
        const n = data?.byTag[e.tag];
        if (!n) return;
        editing = i;
        if (!isActive()) $('.tab[data-tab="templates"]').click();
        selectNodes();
        editor = editorOf(n.menu); menuKey = n.menu.key; drawMenus();
        openNode(n, e.state);
      });
      name.innerHTML = `<span class="q-num">${i + 1}</span> ${esc(e.name)}<small>${esc(describe(e))}</small>`;
      const up = btn('↑', 'btn small ghost', () => move(i, -1)); up.disabled = i === 0; up.title = 'Выше';
      const dn = btn('↓', 'btn small ghost', () => move(i, 1)); dn.disabled = i === queue.length - 1; dn.title = 'Ниже';
      const rm = btn('✕', 'btn small ghost', () => { queue.splice(i, 1); if (editing === i) editing = null; saveQueue(); drawQueue(); });
      rm.title = 'Убрать';
      li.append(name, up, dn, rm);
      ui.qList.append(li);
    });
  }
  function move(i, d) {
    [queue[i], queue[i + d]] = [queue[i + d], queue[i]];
    editing = null;
    saveQueue(); drawQueue();
  }

  async function queueImage() {
    if (queue.some(e => e.type === 'node')) await load();
    await ensureFonts();
    return nodeImage(queue);
  }

  // ------------------------------------------------------------ события
  let selectNodes = () => {};
  $('#queueShow').addEventListener('click', async () => {
    const img = await queueImage();
    show(img, 'queue');
    log(`Очередь: ${queue.length} шт. -> ${img ? Math.round(img.h * 25.4 / 203) : 0} мм ленты`);
  });
  $('#queuePrint').addEventListener('click', async () => {
    const img = await queueImage();
    if (!img) return;
    show(img, 'queue');
    await print();
  });
  $('#queueClear').addEventListener('click', () => {
    if (!confirm('Очистить очередь печати?')) return;
    queue.length = 0; editing = null; saveQueue(); drawQueue();
  });
  ui.pack.addEventListener('change', () => { store.set('queuePack', ui.pack.checked); render(); });

  drawQueue();
  if (queue.length) load().then(drawQueue).catch(() => {});

  return {
    /** Показать раздел нод (вызывается при выборе «Ноды Blender» в списке разделов). */
    async open(selectFn) {
      selectNodes = selectFn;
      try { await load(); } catch (e) { ui.list.innerHTML = `<li class="muted">${esc(e.message)}</li>`; return; }
      drawMenus(); drawList(); drawCfg();
      await render();
    },
    search: () => data && drawList(),
    render,
    count: async () => { try { await load(); return Object.keys(data.byTag).length; } catch { return 0; } },
    /** «В очередь» из нижней панели: в разделе нод — нода с настройками, иначе текущая картинка. */
    addCurrent(nodesMode, bm, name) {
      if (nodesMode && node) add(nodeEntry());
      else if (bm) add({ type: 'bitmap', bm, name });
    },
    setSelect(fn) { selectNodes = fn; },
  };
}
