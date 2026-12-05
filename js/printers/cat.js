// Драйвер «кошачьих» принтеров MX05–MX10, GB01–GB03, GT01 и подобных (приложения iPrint / Fun Print старых версий).
// Протокол: всё пишется в AE01, ответы и «пауза» — в AE02; пакет 51 78 ID 00 LEN(2) DATA CRC8 FF.
// Проверено на MX06 (прошивка 1.0.11).
import { crc8, encodeRows } from './mxw01.js';
import { probeWith } from './probe.js';

const SERVICES = [0xae30, 0xaf30];
const CONTROL = 0xae01, NOTIFY = 0xae02;
const WIDTH = 384, ROW_BYTES = WIDTH / 8;

export function command(id, payload = [0x00]) {
  const p = Uint8Array.from(payload);
  const out = new Uint8Array(8 + p.length);
  out.set([0x51, 0x78, id & 0xff, 0x00, p.length & 0xff, (p.length >> 8) & 0xff]);
  out.set(p, 6);
  out[6 + p.length] = crc8(p);
  out[7 + p.length] = 0xff;
  return out;
}

const LATTICE_START = [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c];
const LATTICE_END = [0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17];
const sleep = ms => new Promise(r => setTimeout(r, ms));

class CatPrinter {
  constructor(device, server, chars, log) {
    Object.assign(this, { device, server, log, control: chars.control, notify: chars.notify });
    this.waiters = new Map();
    this.paused = false;
    this.resume = null;
    this.busy = false;
    this._handler = e => this._onNotify(e.target.value);
    this.notify.addEventListener('characteristicvaluechanged', this._handler);
  }

  get name() { return this.device.name || 'принтер'; }
  get connected() { return !!this.device.gatt?.connected; }

  _onNotify(dv) {
    const b = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    if (b.length < 7 || b[0] !== 0x51 || b[1] !== 0x78) return;
    const id = b[2];
    const payload = b.slice(6, Math.min(b.length, 6 + (b[4] | (b[5] << 8))));
    if (id === 0xae) {                         // управление потоком: 0x10 — подождать, 0x00 — продолжать
      this.paused = !!payload[0];
      if (!this.paused && this.resume) { this.resume(); this.resume = null; }
      return;
    }
    const w = this.waiters.get(id);
    if (w) { this.waiters.delete(id); w(payload); }
  }

  _w(id, payload) { return this.control.writeValueWithoutResponse(command(id, payload)); }

  _ask(id, payload, ms = 3000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiters.delete(id); reject(new Error(`принтер не ответил (0x${id.toString(16)})`)); }, ms);
      this.waiters.set(id, p => { clearTimeout(t); resolve(p); });
      this._w(id, payload).catch(reject);
    });
  }

  /**
   * Ответ A3 (MX06): [флаги, готовность, датчик бумаги].
   * флаги бит0 — нет бумаги (и при открытой крышке); готовность 00 — готов, 02 — бумага есть, крышка открыта,
   * 03 — нет бумаги, 80 — печатает; датчик ~55–60 — бумага прижата, >100 — нет бумаги / крышка открыта.
   */
  async status() {
    const p = await this._ask(0xa3, [0x00]);
    const f = p[0] ?? 0, r = p[1] ?? 0, errs = [];
    if ((r & 0x03) === 0x02) errs.push('открыта крышка');
    else if ((f & 0x01) || (r & 0x01)) errs.push('нет бумаги');
    if (f & 0x04) errs.push('перегрев');
    if (f & 0x08) errs.push('низкий заряд');
    return { raw: p, ok: !errs.length, busy: !!((f | r) & 0x80), sensor: p[2], error: errs.join(', ') || undefined };
  }

  /** opts: energy 0..0xFFFF (нагрев), speed (меньше — медленнее и темнее), rotate180, onProgress */
  async print(bm, { energy = 0x3000, speed = 32, rotate180 = false, pacing = 4, onProgress = () => {} } = {}) {
    if (bm.w !== WIDTH) throw new Error(`ширина картинки ${bm.w}, нужно ${WIDTH}`);
    if (this.busy) throw new Error('принтер занят');
    this.busy = true;
    try {
      const st = await this.status().catch(() => null);
      if (st && !st.ok && st.error) throw new Error(`принтер: ${st.error}`);
      const img = rotate180 ? bm.flip180() : bm;
      const { buf } = encodeRows(img);
      const rows = img.h;
      this.log?.(`Энергия 0x${energy.toString(16).toUpperCase()}, скорость ${speed}, строк ${rows}`);
      await this._w(0xa4, [0x33]);                         // качество
      await this._w(0xaf, [energy & 0xff, (energy >> 8) & 0xff]);
      await this._w(0xbe, [0x00]);                         // режим «картинка»
      await this._w(0xbd, [speed & 0xff]);
      await this._w(0xa6, LATTICE_START);
      for (let y = 0; y < rows; y++) {
        if (this.paused) await new Promise(r => { this.resume = r; setTimeout(r, 3000); });
        await this._w(0xa2, buf.subarray(y * ROW_BYTES, (y + 1) * ROW_BYTES));
        if (pacing) await sleep(pacing);
        if (y % 16 === 0) onProgress(y / rows);
      }
      await this._w(0xa6, LATTICE_END);
      await this._w(0xbd, [8]);
      await this._w(0xa1, [0x60, 0x00]);                   // прогнать бумагу, чтобы оторвать
      onProgress(1);
      await sleep(500);
    } finally {
      this.busy = false;
    }
  }

  async disconnect() {
    this.notify.removeEventListener('characteristicvaluechanged', this._handler);
    try { await this.notify.stopNotifications(); } catch {}
    this.device.gatt?.disconnect();
  }
}

async function chars(server) {
  for (const uuid of SERVICES) {
    try {
      const s = await server.getPrimaryService(uuid);
      return { control: await s.getCharacteristic(CONTROL), notify: await s.getCharacteristic(NOTIFY) };
    } catch {}
  }
  return null;
}

export default {
  id: 'cat',
  name: 'MX05–MX10 / GB01–GB03 («кошачий» принтер, протокол 51 78)',
  width: WIDTH,
  services: SERVICES,
  defaults: { energy: 0x3000, speed: 32, rotate180: false, pacing: 4 },
  settings: [
    { id: 'energy', type: 'range', label: 'Нагрев (энергия)', min: 0x1000, max: 0xffff, step: 0x400, hex: true,
      hint: 'Бледно — больше, расплывается — меньше. Обычно 0x2000–0x5000' },
    { id: 'speed', type: 'number', label: 'Скорость (меньше — медленнее и темнее)', min: 8, max: 64 },
    { id: 'rotate180', type: 'checkbox', label: 'Перевернуть на 180°' },
    { id: 'pacing', type: 'number', label: 'Пауза между строками, мс', min: 0, max: 50 },
  ],
  requestOptions: {
    filters: [{ namePrefix: 'MX0' }, { namePrefix: 'MX1' }, { namePrefix: 'GB0' }, { namePrefix: 'GT0' }],
    optionalServices: SERVICES,
  },
  matches(device) { return /^(MX(0[5-9]|10)|GB0\d|GT0\d)/i.test(device.name || ''); },

  /** Отвечает ли устройство на «кошачью» команду статуса 51 78 A3. */
  async probe(server) {
    const c = await chars(server);
    if (!c) return false;
    return probeWith(c, command(0xa3, [0x00]), [0x51, 0x78]);
  },

  async connect(device, log, server = null) {
    if (!server?.connected) server = await device.gatt.connect();
    const c = await chars(server);
    if (!c) throw new Error('у устройства нет сервиса AE30/AF30');
    await c.notify.startNotifications();
    return new CatPrinter(device, server, c, log);
  },
};
