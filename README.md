# ТермоПечать

Веб-страница для печати на мини-термопринтеры по Bluetooth прямо из браузера (Web Bluetooth).
Ничего устанавливать не нужно: откройте сайт в **Chrome на Android** (или Chrome / Edge на компьютере),
нажмите «Подключить», выберите принтер, загрузите картинку — «Печатать».

Сейчас поддерживаются **MXW01 / MXW-W5** и **MX05–MX10 / GB01–GB03** (проверено на MX06) — модель определяется автоматически. Ширина печати 384 точки (48 мм), 203 dpi.

## Возможности

- печать фото и готовых картинок: порог (для схем и текста) или дизеринг (Флойд–Стейнберг, Аткинсон, растр) для фото;
- яркость, контраст, инверсия, поворот, несколько копий, сохранение результата в PNG;
- шаблоны по разделам: выбираете шаблон, меняете текст / параметры, печатаете;
- настройки принтера (плотность, поворот) запоминаются в браузере.

Плотность: `0x5D` — обычная термобумага, `0xFF` — наклейки.

## Как добавить шаблон

1. Положите файл в папку раздела: `templates/<раздел>/<имя>.js` (или в подпапку-группу `templates/<раздел>/<группа>/`).
2. Новому разделу добавьте `_section.json`: `{ "title": "Наклейки", "order": 20, "description": "..." }`.
3. Запушьте. GitHub Actions сам пересоберёт список `templates/index.json`.
   Локально: `node tools/build-index.mjs`.

Шаблон — это модуль (образец — [templates/text/text.js](templates/text/text.js)):

```js
export default {
  title: 'Бирка',
  description: 'Короткое описание',
  params: [                       // форма строится автоматически
    { id: 'name', type: 'text', label: 'Имя', default: 'Вася' },
    // типы: text, textarea, number, range (min/max/step), select (options), checkbox, image
  ],
  render(values, kit) {           // вернуть kit.Bitmap (или массив — склеится в ленту)
    const bm = new kit.Bitmap(kit.W, 100);
    bm.text(kit.W / 2, 50, values.name, { size: 40, anchor: 'mm' });
    return bm;
  },
};
```

`kit`: `W` (384), `mm(мм)` → точки, `Bitmap` (text, rect, line, circle, paste, invert, …), `measure`, `wrap(текст, ширина, размер)`,
`imageToCanvas`, `grayFromCanvas`, `binarize`, `url(путь)`, `json(путь)`.

Много однотипных шаблонов удобнее описывать данными: `templates/.../имя.json` с полем `"renderer": "xxx"` —
его рисует общий модуль `renderers/xxx.js` (`export default { params(data), render(data, values, kit) }`).

## Ноды Blender

Вкладка «Шаблоны» → раздел «Ноды Blender»: меню как Shift+A в редакторе шейдеров. Выберите ноду,
отметьте, какие панели раскрыть прямо в ноде и какие выпадающие списки напечатать рядом (с номерами ①②…),
затем «＋ В очередь». В очереди записи можно переставлять (↑ ↓), открыть для правки, показать все сразу
и напечатать одной лентой. «Несколько нод на этикетке» ставит узкие ноды и списки рядом.

Рисует `js/nodes.js` (порт `node_printer/node384.py` + `all_nodes.py`). Текст нод — не шрифтом браузера
(он сглаживает), а глифами Pillow (DejaVu Sans Condensed Bold) из `data/node-font.json` (`js/pilfont.js`): точка в точку как в node384.py.
Данные — `data/blender-nodes.json`; после правок в node_printer пересобрать оба файла
(шрифт — после данных: в него попадают только символы из подписей):

    cd ..\node_printer
    .venv\Scripts\python.exe export_web.py
    .venv\Scripts\python.exe export_font.py

## Как добавить принтер

1. Узнайте, какие сервисы у принтера: «Устройства» → «Диагностика устройства» (отчёт можно скопировать).
   Если сервиса нет в отчёте — допишите его UUID в `KNOWN_SERVICES` в [js/printers/index.js](js/printers/index.js)
   (браузер показывает странице только заранее перечисленные сервисы).
2. Создайте драйвер в `js/printers/` (образец — [mxw01.js](js/printers/mxw01.js)) и добавьте его в список `drivers`
   в [js/printers/index.js](js/printers/index.js). Драйвер описывает:
   - `services: [0xae30, …]` — по ним модель определяется автоматически при подключении;
   - `requestOptions.filters` и `matches(device)` — поиск и запасное определение по имени;
   - `defaults`, `settings` — настройки в «Устройствах»;
   - `connect(device, log, server)` — возвращает объект с `print(bitmap, settings)`, `disconnect()` и (необязательно) `status()`.

В режиме «Автоопределение» страница подключается, смотрит сервисы и выбирает драйвер сама;
незнакомое устройство можно найти, включив «Показывать все Bluetooth-устройства».

## Запуск локально

```
python -m http.server 8765
```

и откройте http://localhost:8765 (Web Bluetooth работает на localhost и https).

Шрифты DejaVu — см. [fonts/LICENSE.txt](fonts/LICENSE.txt).
