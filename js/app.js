import { Bitmap, PRINTER_WIDTH as W, binarize, imageToCanvas, loadFonts } from './bitmap.js';
import { drivers, driverById, requestOptions, listServices, detectDriver, shortUuid, diagnose, BY } from './printers/index.js';
import { loadIndex, loadTemplate, defaults } from './templates.js';
import { initNodesUI } from './nodes-ui.js';

const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('tp.' + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('tp.' + k, JSON.stringify(v)); },
};

// ---------------------------------------------------------------- журнал
function log(msg, kind = '') {
  const t = new Date().toLocaleTimeString();
  $('#log').textContent = `${t} ${kind ? kind + ' ' : ''}${msg}\n` + $('#log').textContent;
  if (kind === '⚠') console.warn(msg); else console.log(msg);
}

// ---------------------------------------------------------------- ползунки и прокрутка на телефоне
// Палец, начавший прокрутку страницы на ползунке, не должен менять значение:
// при вертикальном свайпе браузер присылает pointercancel — возвращаем прежнее значение.
document.addEventListener('pointerdown', e => {
  const r = e.target;
  if (!(r instanceof HTMLInputElement) || r.type !== 'range' || e.pointerType === 'mouse') return;
  const start = r.value;
  const done = () => { r.removeEventListener('pointercancel', cancel); r.removeEventListener('pointerup', done); };
  const cancel = () => {
    done();
    if (r.value !== start) { r.value = start; r.dispatchEvent(new Event('input', { bubbles: true })); }
  };
  r.addEventListener('pointercancel', cancel);
  r.addEventListener('pointerup', done);
}, true);

// ---------------------------------------------------------------- формы из описания параметров
// Типы: text, textarea, number, range (hex: true — показывать 0xNN), select, checkbox, image (файл)
function buildForm(container, params, values, onChange) {
  container.innerHTML = '';
  for (const p of params) {
    const label = document.createElement('label');
    const v = values[p.id];
    let input;
    if (p.type === 'checkbox') {
      label.className = 'check';
      input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!v });
      label.append(input, ' ' + p.label);
    } else {
      const out = document.createElement('output');
      const fmt = x => p.hex ? '0x' + Number(x).toString(16).toUpperCase().padStart(2, '0') : x;
      if (p.type === 'textarea') {
        input = document.createElement('textarea');
        input.value = v ?? '';
        if (p.rows) input.rows = p.rows;
        label.classList.add('full');
      } else if (p.type === 'select') {
        input = document.createElement('select');
        for (const o of p.options) {
          const [val, text] = typeof o === 'object' ? [o.value, o.label] : [o, o];
          input.append(new Option(text, val, false, String(val) === String(v)));
        }
      } else if (p.type === 'image') {
        input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
      } else {
        input = Object.assign(document.createElement('input'), { type: p.type === 'range' ? 'range' : p.type === 'number' ? 'number' : 'text' });
        for (const k of ['min', 'max', 'step', 'placeholder']) if (p[k] !== undefined) input[k] = p[k];
        input.value = v ?? '';
      }
      const head = document.createElement('span');
      head.textContent = p.label + ' ';
      if (p.type === 'range') { out.textContent = fmt(v); head.append(out); }
      label.append(head, input);
      input._fmt = x => { out.textContent = fmt(x); };
    }
    if (p.hint) label.append(Object.assign(document.createElement('span'), { className: 'hint', textContent: p.hint }));
    const read = () => {
      if (p.type === 'checkbox') return input.checked;
      if (p.type === 'image') return input.files[0] || null;
      if (p.type === 'number' || p.type === 'range') return Number(input.value);
      return input.value;
    };
    input.addEventListener(p.type === 'range' || p.type === 'text' || p.type === 'textarea' || p.type === 'number' ? 'input' : 'change', () => {
      values[p.id] = read();
      input._fmt?.(values[p.id]);
      onChange(values, p.id);
    });
    container.append(label);
  }
}

// ---------------------------------------------------------------- предпросмотр
let current = null;            // Bitmap, который уйдёт на печать
let currentName = 'print';

function show(bm, name) {
  current = bm;
  if (name) currentName = name;
  const c = $('#preview');
  if (!bm) {
    c.width = W; c.height = 1;
    $('#previewInfo').textContent = 'Нет картинки';
  } else {
    bm.drawTo(c, 1);
    const mm = (bm.h * 25.4 / 203).toFixed(0);
    $('#previewInfo').textContent = `${bm.w} × ${bm.h} точек · ${mm} мм ленты`;
  }
  updateButtons();
}

$('#zoom').addEventListener('change', e => $('#preview').classList.toggle('zoom', e.target.checked));
$('#preview').classList.toggle('zoom', $('#zoom').checked);

// ---------------------------------------------------------------- картинка из фото / файла
const IMG_DEFAULTS = { algo: 'threshold', sizeMode: 'auto', threshold: 128, brightness: 0, contrast: 0, invert: false };
const img = { ...IMG_DEFAULTS, ...store.get('image', {}), rotate: 0 };
let source = null;             // HTMLCanvasElement с исходной картинкой

function rotated(canvas, quarter) {
  if (!quarter) return canvas;
  const c = document.createElement('canvas');
  const odd = quarter % 2 === 1;
  c.width = odd ? canvas.height : canvas.width;
  c.height = odd ? canvas.width : canvas.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(quarter * Math.PI / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

/** Исходник -> canvas шириной 384 (белый фон), без сглаживания для схем и со сглаживанием для фото. */
function toPrinterCanvas(src) {
  const photo = img.algo !== 'threshold';
  let w = src.width, h = src.height, x = 0, cropX = 0;
  if (img.sizeMode === 'fit' || (img.sizeMode === 'auto' && w > W)) {
    h = Math.max(1, Math.round(h * W / w)); w = W;
  } else if (img.sizeMode === 'native' && w > W) {
    cropX = Math.floor((w - W) / 2);
  }
  if (w < W) x = Math.floor((W - w) / 2);
  const c = document.createElement('canvas');
  c.width = W; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, h);
  ctx.imageSmoothingEnabled = photo;
  ctx.imageSmoothingQuality = 'high';
  if (cropX) ctx.drawImage(src, cropX, 0, W, h, 0, 0, W, h);
  else ctx.drawImage(src, x, 0, w, h);
  return c;
}

function processImage() {
  if (!source) return;
  const c = toPrinterCanvas(rotated(source, img.rotate));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  const g = new Float32Array(c.width * c.height);
  const f = Math.pow((img.contrast + 100) / 100, 2);
  const b = img.brightness * 1.28;
  for (let i = 0; i < g.length; i++) {
    const l = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    g[i] = Math.max(0, Math.min(255, (l - 128) * f + 128 + b));
  }
  let bm = binarize({ g, w: c.width, h: c.height }, img.algo, img.threshold);
  if (img.invert) bm = bm.invert();
  show(bm);
}

async function setSource(file) {
  if (!file || !file.type.startsWith('image/')) return;
  try {
    source = await imageToCanvas(file);
    img.rotate = 0;
    $('#fileName').textContent = `${file.name || 'картинка'} · ${source.width}×${source.height}`;
    currentName = (file.name || 'print').replace(/\.[^.]+$/, '');
    // подсказка: широкая фотография — включить режим «фото», ровно 384 — «как есть»
    if (source.width === W) { img.algo = 'threshold'; img.sizeMode = 'auto'; syncImageControls(); }
    processImage();
    log(`Картинка ${source.width}×${source.height}`);
  } catch (e) {
    log('Не удалось открыть картинку: ' + e.message, '⚠');
  }
}

function syncImageControls() {
  for (const k of ['algo', 'sizeMode', 'threshold', 'brightness', 'contrast']) $('#' + k).value = img[k];
  $('#invert').checked = img.invert;
  for (const k of ['threshold', 'brightness', 'contrast']) $('#' + k + 'Out').textContent = img[k];
}
syncImageControls();

for (const k of ['algo', 'sizeMode', 'threshold', 'brightness', 'contrast', 'invert']) {
  const el = $('#' + k);
  el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    img[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    if ($('#' + k + 'Out')) $('#' + k + 'Out').textContent = img[k];
    const { rotate, ...keep } = img;
    store.set('image', keep);
    processImage();
  });
}
$('#rotateBtn').addEventListener('click', () => { img.rotate = (img.rotate + 1) % 4; processImage(); });
$('#resetBtn').addEventListener('click', () => { Object.assign(img, IMG_DEFAULTS, { rotate: 0 }); store.set('image', IMG_DEFAULTS); syncImageControls(); processImage(); });
$('#fileInput').addEventListener('change', e => setSource(e.target.files[0]));
$('#camInput').addEventListener('change', e => setSource(e.target.files[0]));
const drop = $('#drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); setSource(e.dataTransfer.files[0]); });
window.addEventListener('paste', e => {
  const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
  if (f) { switchTab('image'); setSource(f); }
});

// ---------------------------------------------------------------- вкладки
let tab = 'image';
function switchTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  $('#tab-image').hidden = t !== 'image';
  $('#tab-templates').hidden = t !== 'templates';
  if (t === 'image') { if (source) processImage(); else show(null); }
  if (t === 'templates') initTemplates().then(() => nodesMode() ? nodesUI.open(selectNodes) : renderTemplate());
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

// ---------------------------------------------------------------- шаблоны
let index = null, tpl = null, tplValues = null, tplEntry = null;

async function initTemplates() {
  if (index) return;
  try {
    index = await loadIndex();
  } catch (e) {
    $('#tplList').innerHTML = `<li class="muted">${e.message}</li>`;
    return;
  }
  const sel = $('#sectionSelect');
  sel.innerHTML = '';
  for (const s of index.sections) sel.append(new Option(`${s.title} (${s.count})`, s.id));
  const nn = await nodesUI.count();
  if (nn) sel.append(new Option(`Ноды Blender (${nn})`, NODES));
  sel.value = store.get('section', index.sections[0]?.id);
  if (!sel.value && index.sections[0]) sel.value = index.sections[0].id;
  sel.addEventListener('change', () => { store.set('section', sel.value); sectionChanged(); });
  $('#tplSearch').addEventListener('input', () => nodesMode() ? nodesUI.search() : listTemplates());
  sectionChanged(false);
}

const NODES = '__nodes';
const nodesMode = () => $('#sectionSelect').value === NODES;
function selectNodes() {
  if (!nodesMode()) { $('#sectionSelect').value = NODES; store.set('section', NODES); sectionChanged(false); }
}
function sectionChanged(rerender = true) {
  const on = nodesMode();
  $('#nodesUI').hidden = !on;
  $('#tplList').hidden = on;
  $('#tplForm').hidden = on || !tpl?.params.length;
  $('#tplSearch').placeholder = on ? 'Поиск ноды' : 'Поиск шаблона';
  if (on) { if (rerender) nodesUI.open(selectNodes); }
  else { listTemplates(); if (rerender) renderTemplate(); }
}

function listTemplates() {
  const ul = $('#tplList');
  ul.innerHTML = '';
  const q = $('#tplSearch').value.trim().toLowerCase();
  const sections = q ? index.sections : index.sections.filter(s => s.id === $('#sectionSelect').value);
  for (const s of sections) {
    for (const g of s.groups) {
      const items = g.items.filter(it => !q || (it.title + ' ' + (it.description || '')).toLowerCase().includes(q));
      if (!items.length) continue;
      if (g.title || q) ul.append(Object.assign(document.createElement('li'), { className: 'group', textContent: [q ? s.title : '', g.title].filter(Boolean).join(' › ') }));
      for (const it of items) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = `${esc(it.title)}${it.description ? `<small>${esc(it.description)}</small>` : ''}`;
        b.classList.toggle('active', tplEntry?.path === it.path);
        b.addEventListener('click', () => openTemplate(it));
        li.append(b);
        ul.append(li);
      }
    }
  }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function openTemplate(entry) {
  try {
    tpl = await loadTemplate(entry);
    tplEntry = entry;
    tplValues = defaults(tpl.params);
    currentName = entry.path.split('/').pop().replace(/\.\w+$/, '');
    const form = $('#tplForm');
    form.hidden = !tpl.params.length || nodesMode();
    buildForm(form, tpl.params, tplValues, debounce(renderTemplate, 120));
    listTemplates();
    renderTemplate();
  } catch (e) {
    log(`Шаблон ${entry.path}: ${e.message}`, '⚠');
  }
}

let renderSeq = 0;
async function renderTemplate() {
  if (tab !== 'templates') return;
  if (nodesMode()) return nodesUI.render();
  if (!tpl) { show(null); return; }
  const seq = ++renderSeq;
  try {
    await loadFonts(new URL('../', import.meta.url).href);
    let out = await tpl.render(tplValues);
    if (Array.isArray(out)) out = Bitmap.stack(out, 0);
    if (seq !== renderSeq) return;
    show(out.w === W ? out : out.toWidth(W));
  } catch (e) {
    log('Ошибка шаблона: ' + e.message, '⚠');
    console.error(e);
  }
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------------------------------------------------------------- принтер
// cfg.driver: 'auto' (по сервисам) или id драйвера; cfg.detected — последний определённый драйвер
const cfg = { driver: 'auto', ...store.get('printer', {}) };
let driver = driverById(cfg.driver) || driverById(cfg.detected) || drivers[0];
let printer = null, device = null, busy = false;

function driverSettings() {
  return { ...driver.defaults, ...(cfg[driver.id] || {}) };
}

function initDriverUI() {
  const sel = $('#driverSelect');
  sel.innerHTML = '';
  sel.append(new Option('Автоопределение (по Bluetooth-сервисам)', 'auto', false, cfg.driver === 'auto'));
  for (const d of drivers) sel.append(new Option(d.name, d.id, false, d.id === cfg.driver));
  sel.onchange = () => {
    cfg.driver = sel.value;
    driver = driverById(sel.value) || driverById(cfg.detected) || drivers[0];
    store.set('printer', cfg);
    initDriverUI();
  };
  $('#driverNote').textContent = cfg.driver === 'auto'
    ? `Настройки ниже — для «${driver.name}»${cfg.detected ? ' (определён при последнем подключении)' : ''}.`
    : '';
  $('#scanAll').checked = !!cfg.scanAll;
  $('#scanAll').onchange = e => { cfg.scanAll = e.target.checked; store.set('printer', cfg); };
  const vals = driverSettings();
  buildForm($('#driverSettings'), driver.settings, vals, v => { cfg[driver.id] = { ...v }; store.set('printer', cfg); });
}
initDriverUI();

function setState(text, cls, title = '') {
  const el = $('#printerState');
  el.textContent = text;
  el.title = title;
  el.className = 'chip ' + cls;
}

// ---------------------------------------------------------------- состояние принтера
// Заряд, температура и бумага — если драйвер умеет их сообщать (status()). Опрос раз в 5 с, кроме времени печати.
let statusTimer = null, lastPrinterError = '';
function idleState() {
  if (!printer?.connected) { setState('не подключён', 'off'); return; }
  setState(printer.name, 'on');
  refreshStatus();
}
async function refreshStatus() {
  if (!printer?.connected || !printer.status || busy) return;
  let st;
  try { st = await printer.status(); } catch { return; }
  if (busy || !printer?.connected) return;
  const parts = [printer.name];
  if (st.battery != null) parts.push(`${st.battery}%`);
  if (st.temperature != null) parts.push(`${st.temperature}°C`);
  if (st.error) parts.push(st.error);
  const title = [st.battery != null && `заряд ${st.battery}% (примерно)`, st.temperature != null && `температура ${st.temperature} °C`,
    st.error || 'готов'].filter(Boolean).join(', ');
  setState(parts.join(' · '), st.error ? 'busy' : 'on', title);
  const err = st.error || '';
  if (err !== lastPrinterError) {
    if (err) log('Принтер сообщает: ' + err, '⚠'); else if (lastPrinterError) log('Принтер готов');
    lastPrinterError = err;
  }
}
function watchStatus(on) {
  clearInterval(statusTimer); statusTimer = null; lastPrinterError = '';
  if (on && printer?.status) { statusTimer = setInterval(refreshStatus, 5000); refreshStatus(); }
}

function updateButtons() {
  $('#printBtn').disabled = !current || busy || !navigator.bluetooth;
  $('#saveBtn').disabled = !current;
  $('#queueAddBtn').disabled = !current;
  $('#connectBtn').textContent = printer?.connected ? 'Отключить' : 'Подключить';
}

async function connect(dev) {
  setState('подключение…', 'busy');
  printer = null;
  let lastErr, drv = null;
  for (let i = 1; i <= 3; i++) {              // BLE иногда рвётся с первого раза (ошибка 147)
    try {
      const server = dev.gatt.connected ? dev.gatt : await dev.gatt.connect();
      if (!drv) {
        const services = await listServices(server);
        log(`Сервисы: ${services.map(shortUuid).join(', ') || 'нет известных'}`);
        const det = await detectDriver(dev, services, cfg.driver, server);
        if (!det.driver) {
          server.disconnect();
          const err = new Error(`«${dev.name || 'устройство'}» — незнакомая модель. Запустите «Диагностику» в разделе «Устройства» и пришлите отчёт`);
          err.final = true;
          throw err;
        }
        drv = det.driver;
        log(`Драйвер: ${drv.name} — ${BY[det.by]}${det.service ? ' (' + det.service + ')' : ''}`);
        if (cfg.driver === 'auto') cfg.detected = drv.id;
        if (drv !== driver) { driver = drv; }
        store.set('printer', cfg);
        initDriverUI();
      }
      printer = await drv.connect(dev, log, server);
      break;
    } catch (e) {
      lastErr = e;
      if (e.final) break;
      log(`Попытка ${i}: ${e.message}`, '⚠');
      await new Promise(r => setTimeout(r, 800));
    }
  }
  if (!printer) { setState('ошибка', 'off'); throw lastErr; }
  device = dev;
  setState(printer.name, 'on');
  log(`Подключено: ${printer.name} (${drv.name})`);
  watchStatus(true);
  updateButtons();
}

const ANDROID_HINT = 'Проверьте: Bluetooth включён; включено «Местоположение» (геолокация); '
  + 'у Chrome есть разрешение «Устройства поблизости» (Настройки → Приложения → Chrome → Разрешения); '
  + 'страница открыта именно в Chrome, а не во встроенном браузере Telegram/VK и т. п.';

// Браузеры на движке Chrome, где Web Bluetooth обычно выключен
const OTHER_BROWSER = [
  [/YaBrowser|YaSearchBrowser|YaApp/i, 'Яндекс Браузер'],
  [/SamsungBrowser/i, 'Samsung Internet'],
  [/MiuiBrowser|XiaoMi/i, 'Браузер Xiaomi'],
  [/OPR\/|Opera/i, 'Opera'],
  [/Telegram|TgWebView/i, 'Встроенный браузер Telegram'],
  [/VKAndroidApp|VKClient/i, 'Встроенный браузер VK'],
  [/; wv\)/, 'Встроенный браузер приложения'],
].find(([re]) => re.test(navigator.userAgent))?.[1] || null;

function notice(text) {
  const el = $('#notice');
  el.textContent = text;
  el.hidden = !text;
}

async function onConnectClick() {
  if (printer?.connected) {
    await printer.disconnect();
    return;
  }
  notice('');
  try {
    // getAvailability() не всегда точен — только предупреждаем и всё равно пробуем открыть список
    const avail = navigator.bluetooth.getAvailability ? await navigator.bluetooth.getAvailability().catch(() => null) : null;
    if (avail === false) log('getAvailability() = false — пробую всё равно', '⚠');
    log('Открываю список устройств…');
    const dev = await navigator.bluetooth.requestDevice(requestOptions({ all: cfg.scanAll }));
    dev.addEventListener('gattserverdisconnected', () => {
      watchStatus(false);
      setState('не подключён', 'off');
      log('Принтер отключился');
      updateButtons();
    });
    await connect(dev);
  } catch (e) {
    log(`Подключение: ${e.name}: ${e.message}`, '⚠');
    const cancelled = e.name === 'NotFoundError' && /cancel/i.test(e.message);
    if (!cancelled) {
      const hint = e.name === 'NotFoundError' || e.name === 'NotAllowedError' || /adapter|permission|globally disabled/i.test(e.message)
        ? ANDROID_HINT : 'Подробности — в «Журнале» внизу.';
      notice(OTHER_BROWSER
        ? `${OTHER_BROWSER} не умеет подключаться к Bluetooth-устройствам. Откройте эту страницу в Google Chrome (меню ⋮ → «Открыть в…» или скопируйте адрес).`
        : `Не удалось подключиться: ${e.message.replace(/\.$/, '')}. ${hint}`);
    }
    idleState();
  }
}
$('#connectBtn').addEventListener('click', onConnectClick);

// ---------------------------------------------------------------- диагностика
// Подключается к любому Bluetooth-устройству и составляет отчёт о его сервисах —
// по нему видно, на каком протоколе работает незнакомый принтер.
async function runDiagnostics() {
  const out = $('#diagOut');
  notice('');
  let dev = null;
  try {
    const usePrinter = printer?.connected && device;
    if (!usePrinter) {
      log('Диагностика: выберите устройство…');
      dev = await navigator.bluetooth.requestDevice(requestOptions({ all: true }));
    }
    const target = usePrinter ? device : dev;
    out.hidden = false;
    out.textContent = `Подключаюсь к ${target.name || 'устройству'}…`;
    const server = target.gatt.connected ? target.gatt : await target.gatt.connect();
    out.textContent = await diagnose(target, server, log);
    $('#diagCopy').hidden = false;
  } catch (e) {
    if (!(e.name === 'NotFoundError' && /cancel/i.test(e.message))) {
      out.hidden = false;
      out.textContent = `Диагностика не удалась: ${e.name}: ${e.message}`;
      log('Диагностика: ' + e.message, '⚠');
    }
  } finally {
    if (dev && dev !== device) dev.gatt?.disconnect();   // своё временное подключение закрываем
  }
}
$('#diagBtn').addEventListener('click', runDiagnostics);
$('#diagCopy').addEventListener('click', async () => {
  const text = $('#diagOut').textContent;
  try {
    await navigator.clipboard.writeText(text);
    $('#diagCopy').textContent = 'Скопировано ✓';
  } catch {
    const r = document.createRange(); r.selectNodeContents($('#diagOut'));
    getSelection().removeAllRanges(); getSelection().addRange(r);
    $('#diagCopy').textContent = 'Выделено — скопируйте';
  }
  setTimeout(() => { $('#diagCopy').textContent = 'Скопировать отчёт'; }, 2000);
});

async function doPrint() {
  if (!current) return;
  busy = true; updateButtons();
  const prog = $('#progress');
  try {
    if (!printer?.connected) {
      if (device) await connect(device);
      else { await onConnectClick(); }
      if (!printer?.connected) return;
    }
    const copies = Math.max(1, Math.min(20, Number($('#copies').value) || 1));
    const job = copies > 1 ? Bitmap.stack(Array(copies).fill(current), 24) : current;
    const s = driverSettings();
    prog.hidden = false; prog.value = 0;
    setState('печать…', 'busy');
    log(`Печать ${job.w}×${job.h}, копий ${copies}`);
    await printer.print(job, { ...s, onProgress: v => { prog.value = v; } });
    log('Готово ✓');
  } catch (e) {
    log('Печать: ' + e.message, '⚠');
  } finally {
    busy = false;
    idleState();
    setTimeout(() => { prog.hidden = true; }, 1500);
    updateButtons();
  }
}
$('#printBtn').addEventListener('click', doPrint);

// ---------------------------------------------------------------- ноды Blender и очередь печати
const nodesUI = initNodesUI({
  store, show, log, print: doPrint,
  base: new URL('../', import.meta.url).href,
  ensureFonts: () => loadFonts(new URL('../', import.meta.url).href),
  isActive: () => tab === 'templates' && nodesMode(),
});
$('#queueAddBtn').addEventListener('click', () => nodesUI.addCurrent(tab === 'templates' && nodesMode(), current, currentName));

$('#saveBtn').addEventListener('click', () => {
  if (!current) return;
  const a = document.createElement('a');
  a.href = current.toPNG();
  a.download = `${currentName}_384.png`;
  a.click();
});

// ---------------------------------------------------------------- старт
if (!navigator.bluetooth) {
  $('#noBle').hidden = false;
  $('#connectBtn').disabled = true;
}
loadFonts(new URL('../', import.meta.url).href);
updateButtons();
log('Готово к работе. Включите принтер и нажмите «Подключить».');
log(`Браузер: ${navigator.userAgent}; Web Bluetooth: ${navigator.bluetooth ? 'есть' : 'нет'}; https: ${isSecureContext}`);
if (OTHER_BROWSER) notice(`Похоже, это ${OTHER_BROWSER}. Печать по Bluetooth надёжно работает только в Google Chrome — откройте страницу в нём.`);
document.documentElement.dataset.ready = '1';

// офлайн-режим и установка на главный экран
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
