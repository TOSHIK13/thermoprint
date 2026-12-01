// Реестр драйверов принтеров. Чтобы добавить модель: положите рядом файл драйвера
// (по образцу mxw01.js: id, name, width, defaults, settings, requestOptions, matches, connect)
// и допишите его в список ниже.
import mxw01 from './mxw01.js';

export const drivers = [mxw01];

export function driverById(id) {
  return drivers.find(d => d.id === id) || drivers[0];
}

/** Общие параметры поиска: все фильтры и сервисы всех драйверов. */
export function requestOptions() {
  return {
    filters: drivers.flatMap(d => d.requestOptions.filters || []),
    optionalServices: [...new Set(drivers.flatMap(d => d.requestOptions.optionalServices || []))],
  };
}

export function driverFor(device, preferredId) {
  return drivers.find(d => d.id === preferredId && d.matches(device)) || drivers.find(d => d.matches(device)) || driverById(preferredId);
}
