// Драйвер «кошачьих» принтеров MXW01 и совместимых (MXW-W5 и др.) через Web Bluetooth.
// Протокол: https://github.com/dave9123/MXW01-catprinter/blob/main/PROTOCOL.md
// AE01 — команды, AE02 — уведомления, AE03 — данные картинки; пакет 22 21 ID 00 LEN(2) DATA CRC8 FF.

import { probeWith } from './probe.js';

const SERVICES = [0xae30, 0xaf30];
const CONTROL = 0xae01, NOTIFY = 0xae02, DATA = 0xae03;
const WIDTH = 384, ROW_BYTES = WIDTH / 8, MIN_ROWS = 90;

const CRC_TABLE = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    t[i] = c;
  }
  return t;
})();

export function crc8(bytes) {
  let c = 0;
  for (const b of bytes) c = CRC_TABLE[c ^ b];
  return c;
}

export function command(id, payload = [0x00]) {
  const p = Uint8Array.from(payload);
  const out = new Uint8Array(8 + p.length);
  out.set([0x22, 0x21, id & 0xff, 0x00, p.length & 0xff, (p.length >> 8) & 0xff]);
  out.set(p, 6);
  out[6 + p.length] = crc8(p);
  out[7 + p.length] = 0xff;
  return out;
}

/** Bitmap (ширина 384) -> строки по 48 байт, младший бит — левая точка. */
export function encodeRows(bm) {
  const rows = Math.max(bm.h, MIN_ROWS);
  const buf = new Uint8Array(rows * ROW_BYTES);
  for (let y = 0; y < bm.h; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (bm.data[y * bm.w + x]) buf[y * ROW_BYTES + (x >> 3)] |= 1 << (x & 7);
    }
  }
  return { buf, rows };
}

const ERRORS = { 1: 'нет бумаги или открыта крышка', 9: 'нет бумаги или открыта крышка', 4: 'перегрев', 8: 'низкий заряд' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

class MXW01Printer {
  constructor(device, server, chars, log) {
    this.device = device;
    this.server = server;
    this.control = chars.control;
    this.notify = chars.notify;
    this.data = chars.data;
    this.log = log;
    this.waiters = new Map();
    this.last = new Map();
    this.busy = false;
    this.notify.addEventListener('characteristicvaluechanged', e => this._onNotify(e.target.value));
  }

  get name() { return this.device.name || 'принтер'; }
  get connected() { return !!this.device.gatt?.connected; }

  _onNotify(dv) {
    const b = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    if (b.length < 6 || b[0] !== 0x22 || b[1] !== 0x21) return;
    const id = b[2];
    const len = b[4] | (b[5] << 8);
    const payload = b.slice(6, Math.min(b.length, 6 + len));
    payload.packet = b;                       // смещения в PROTOCOL.md считаются от начала пакета
    this.last.set(id, payload);
    const w = this.waiters.get(id);
    if (w) { this.waiters.delete(id); w(payload); }
  }

  _wait(id, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiters.delete(id); reject(new Error(`принтер не ответил (0x${id.toString(16)})`)); }, ms);
      this.waiters.set(id, p => { clearTimeout(t); resolve(p); });
    });
  }

  async _cmd(id, payload, waitMs = 0) {
    const p = waitMs ? this._wait(id, waitMs) : null;
    await this.control.writeValueWithoutResponse(command(id, payload));
    return p;
  }

  /** Состояние: { ok, state, battery, temperature, error } */
  async status() {
    const p = await this._cmd(0xa1, [0x00], 5000);
    const b = p.packet || new Uint8Array();
    // Пакет MXW-W5: 22 21 a1 03 0a 00 | 00 00 00 56 17 00 00 00 fe 00 — заряд [9], температура [10], ok [12], ошибка [13]
    const s = { raw: b, ok: false };
    if (b.length >= 14) {
      s.ok = b[12] === 0;
      s.state = b[6];                         // 0 — ждёт, 1 — принимает данные, 2 — печатает
      s.busy = b[6] !== 0;
      s.battery = b[9];
      s.temperature = b[10];
      if (!s.ok) s.error = ERRORS[b[13]] || `ошибка 0x${b[13].toString(16)}`;
    }
    return s;
  }

  /**
   * Печать Bitmap шириной 384.
   * opts: intensity 0..255, rotate180 (по умолчанию да — как print.py без --top-first),
   *       pacing мс между строками, onProgress(0..1)
   */
  async print(bm, { intensity = 0x5d, rotate180 = true, pacing = 15, onProgress = () => {} } = {}) {
    if (bm.w !== WIDTH) throw new Error(`ширина картинки ${bm.w}, нужно ${WIDTH}`);
    if (this.busy) throw new Error('принтер занят');
    this.busy = true;
    try {
      const img = rotate180 ? bm.flip180() : bm;
      const { buf, rows } = encodeRows(img);
      await this._cmd(0xa2, [intensity & 0xff]);
      await sleep(100);
      const st = await this.status();
      if (!st.ok && st.error) throw new Error(`принтер: ${st.error}`);
      this.log?.(`Статус: заряд ${st.battery ?? '?'}%, плотность 0x${intensity.toString(16).toUpperCase()}`);
      const ack = await this._cmd(0xa9, [rows & 0xff, (rows >> 8) & 0xff, 0x30, 0x00], 5000);
      if (!ack.length || ack[0] !== 0) throw new Error('принтер отклонил задание');
      for (let y = 0; y < rows; y++) {
        await this.data.writeValueWithoutResponse(buf.subarray(y * ROW_BYTES, (y + 1) * ROW_BYTES));
        if (pacing) await sleep(pacing);
        if (y % 16 === 0) onProgress(y / rows);
      }
      onProgress(1);
      const done = this._wait(0xaa, 15000 + (rows / 15) * 1000);
      await this._cmd(0xad, [0x00]);
      try { await done; } catch { this.log?.('Нет сигнала «печать окончена» — обычно это не страшно.'); }
    } finally {
      this.busy = false;
    }
  }

  async disconnect() {
    try { await this.notify.stopNotifications(); } catch {}
    this.device.gatt?.disconnect();
  }
}

export default {
  id: 'mxw01',
  name: 'MXW01 / MXW-W5 («кошачий» принтер, Fun Print)',
  width: WIDTH,
  /** По этим сервисам модель определяется автоматически. */
  services: SERVICES,
  defaults: { intensity: 0xff, rotate180: true, pacing: 15 },
  settings: [
    { id: 'intensity', type: 'range', label: 'Плотность', min: 0, max: 255, step: 1, hex: true,
      hint: 'Обычная термолента ~0x5D, наклейки 0xD0–0xFF' },
    { id: 'rotate180', type: 'checkbox', label: 'Перевернуть на 180° (как print.py без --top-first)' },
    { id: 'pacing', type: 'number', label: 'Пауза между строками, мс', min: 0, max: 100 },
  ],
  requestOptions: {
    filters: [{ services: [0xae30] }, { services: [0xaf30] }, { namePrefix: 'MXW' }],
    optionalServices: SERVICES,
  },
  /** Подходит ли найденное устройство этому драйверу (по имени). */
  matches(device) { return /^MXW/i.test(device.name || ''); },

  /** Отвечает ли устройство на команду статуса MXW01 (22 21 A1). MX05–MX10 на неё молчат. */
  async probe(server) {
    for (const uuid of SERVICES) {
      try {
        const s = await server.getPrimaryService(uuid);
        const c = { control: await s.getCharacteristic(CONTROL), notify: await s.getCharacteristic(NOTIFY) };
        return await probeWith(c, command(0xa1, [0x00]), [0x22, 0x21]);
      } catch {}
    }
    return false;
  },

  async connect(device, log, server = null) {
    if (!server?.connected) server = await device.gatt.connect();
    let service = null;
    for (const uuid of SERVICES) {
      try { service = await server.getPrimaryService(uuid); break; } catch {}
    }
    if (!service) throw new Error('у устройства нет сервиса AE30/AF30 — это не MXW01');
    const [control, notify, data] = await Promise.all([CONTROL, NOTIFY, DATA].map(u => service.getCharacteristic(u)));
    await notify.startNotifications();
    return new MXW01Printer(device, server, { control, notify, data }, log);
  },
};
