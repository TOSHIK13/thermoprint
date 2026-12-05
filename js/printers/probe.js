// Общая проверка протокола: ответит ли принтер на пробную команду.
/** Отправить пакет в AE01 и подождать ответ с заданным заголовком в AE02. */
export async function probeWith({ control, notify }, packet, header, ms = 1200) {
  await notify.startNotifications();
  return new Promise(resolve => {
    const done = ok => { clearTimeout(t); notify.removeEventListener('characteristicvaluechanged', h); resolve(ok); };
    const h = e => {
      const b = new Uint8Array(e.target.value.buffer, e.target.value.byteOffset, e.target.value.byteLength);
      if (b[0] === header[0] && b[1] === header[1]) done(true);
    };
    const t = setTimeout(() => done(false), ms);
    notify.addEventListener('characteristicvaluechanged', h);
    control.writeValueWithoutResponse(packet).catch(() => done(false));
  });
}
