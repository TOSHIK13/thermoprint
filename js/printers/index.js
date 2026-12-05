// Реестр драйверов принтеров и определение модели.
//
// Чтобы добавить модель: положите рядом файл драйвера (образец — mxw01.js) и допишите его в список ниже.
// Драйвер описывает:
//   id, name, width, defaults, settings     — что показать в «Устройствах»
//   services: [uuid, …]                     — Bluetooth-сервисы, по которым модель узнаётся автоматически
//   requestOptions: { filters, optionalServices } — как искать в списке устройств
//   matches(device)                         — запасной способ узнать модель по имени
//   probe(server)                           — (необязательно) проверить протокол, если сервисы совпадают у нескольких драйверов
//   connect(device, log, server)            — вернуть объект { name, connected, print(bitmap, settings), status(), disconnect() }
import mxw01 from './mxw01.js';
import cat from './cat.js';

export const drivers = [mxw01, cat];

/**
 * Сервисы, встречающиеся у мини-принтеров. Web Bluetooth показывает странице только те сервисы,
 * которые заранее перечислены, поэтому список нужен и для автоопределения, и для диагностики.
 */
export const KNOWN_SERVICES = {
  0xae30: '«Кошачьи» принтеры (MXW01, GB0x, MX05–MX10…)',
  0xaf30: '«Кошачьи» принтеры (вариант)',
  0xae00: 'Принтеры с последовательным портом AE00',
  0xff00: 'Phomemo и подобные (FF00)',
  0xfff0: 'Последовательный порт FFF0',
  0xffe0: 'Последовательный порт FFE0 (HM-10)',
  0x18f0: 'ESC/POS-принтеры (18F0)',
  0xfee7: 'Принтеры Tencent / Wechat (FEE7)',
  0xabf0: 'Последовательный порт ABF0',
  0xff10: 'Сервис FF10',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2': 'ESC/POS / Niimbot (E781…)',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455': 'Microchip ISSC — Bluetooth-порт',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'Nordic UART',
  0x180a: 'Информация об устройстве',
  0x180f: 'Батарея',
};

export const uuid = u => typeof u === 'number' ? BluetoothUUID.canonicalUUID(u) : String(u).toLowerCase();
/** Короткая запись: 0000ae30-0000-1000-8000-00805f9b34fb -> ae30 */
export const shortUuid = u => {
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(u);
  return m ? m[1] : u;
};
const knownName = u => {
  for (const [k, v] of Object.entries(KNOWN_SERVICES)) {
    if (uuid(/^\d+$/.test(k) ? Number(k) : k) === u) return v;
  }
  return '';
};

export function driverById(id) {
  return drivers.find(d => d.id === id) || null;
}

function allServices() {
  const keys = Object.keys(KNOWN_SERVICES).map(k => /^\d+$/.test(k) ? Number(k) : k);
  return [...new Set([...keys, ...drivers.flatMap(d => [...(d.services || []), ...(d.requestOptions.optionalServices || [])])].map(uuid))];
}

/**
 * Параметры поиска устройств. all = true — показать все Bluetooth-устройства вокруг
 * (если принтер незнакомый и не попадает в фильтры).
 */
export function requestOptions({ all = false } = {}) {
  const optionalServices = allServices();
  if (all) return { acceptAllDevices: true, optionalServices };
  return { filters: drivers.flatMap(d => d.requestOptions.filters || []), optionalServices };
}

/** Какие из известных сервисов есть у подключённого устройства. */
export async function listServices(server) {
  try {
    return (await server.getPrimaryServices()).map(s => s.uuid);
  } catch {
    return [];
  }
}

/**
 * Определить драйвер: выбранный вручную; иначе по сервисам. Если сервисы подходят нескольким драйверам
 * (MXW01 и MX06 оба на AE30) — по имени, затем пробной командой probe(server).
 * Возвращает { driver, by: 'manual'|'services'|'name'|'probe'|null, service }.
 */
export async function detectDriver(device, services, manualId, server = null) {
  if (manualId && manualId !== 'auto') {
    const d = driverById(manualId);
    if (d) return { driver: d, by: 'manual' };
  }
  const cands = [];
  let service;
  for (const d of drivers) {
    const hit = (d.services || []).map(uuid).find(u => services.includes(u));
    if (hit) { cands.push(d); service ??= shortUuid(hit); }
  }
  if (cands.length === 1) return { driver: cands[0], by: 'services', service };
  const pool = cands.length ? cands : drivers;
  const byName = pool.find(d => d.matches?.(device));
  if (byName) return { driver: byName, by: 'name', service };
  if (server) {
    for (const d of pool) {
      try { if (d.probe && await d.probe(server)) return { driver: d, by: 'probe', service }; } catch {}
    }
  }
  if (cands.length) return { driver: cands[0], by: 'services', service };
  return { driver: null, by: null };
}

export const BY = { manual: 'выбран вручную', services: 'по сервису', name: 'по имени', probe: 'по ответу на пробную команду' };

/** Полный отчёт об устройстве: сервисы, характеристики, их свойства и читаемые значения. */
export async function diagnose(device, server, log = () => {}) {
  const lines = [
    `Устройство: ${device.name || '(без имени)'}`,
    `Браузер: ${navigator.userAgent}`,
    `Время: ${new Date().toISOString()}`,
  ];
  const services = await server.getPrimaryServices().catch(e => { lines.push('Сервисы не получены: ' + e.message); return []; });
  if (!services.length) lines.push('Известных сервисов не найдено. Пришлите отчёт — список сервисов для поиска можно расширить.');
  for (const s of services) {
    const name = knownName(s.uuid);
    lines.push('', `Сервис ${shortUuid(s.uuid)}${name ? ' — ' + name : ''}`);
    const chars = await s.getCharacteristics().catch(e => { lines.push('  характеристики не получены: ' + e.message); return []; });
    for (const c of chars) {
      const p = c.properties;
      const props = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter(k => p[k]).join(', ');
      let value = '';
      if (p.read) {
        try {
          const dv = await c.readValue();
          const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
          const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join(' ');
          const text = /^[\x20-\x7e]+$/.test(new TextDecoder().decode(bytes)) ? ` «${new TextDecoder().decode(bytes)}»` : '';
          value = ` = ${hex.slice(0, 96)}${text}`;
        } catch (e) { value = ` (не читается: ${e.message})`; }
      }
      lines.push(`  ${shortUuid(c.uuid)} [${props}]${value}`);
    }
  }
  const det = await detectDriver(device, services.map(s => s.uuid), 'auto', server);
  lines.push('', det.driver
    ? `Подходящий драйвер: ${det.driver.name} (${BY[det.by]}${det.service ? ', сервис ' + det.service : ''})`
    : 'Подходящего драйвера нет — нужен новый.');
  log(`Диагностика: ${services.length} сервис(ов)`);
  return lines.join('\n');
}
