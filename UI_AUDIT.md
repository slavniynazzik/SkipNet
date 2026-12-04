# UI-аудит SkipNet (до правок)

Дата: 2026-12-03  
Область: `src/renderer/` (Electron 37, React 19, Tailwind 4, Radix, shadcn-подобные примитивы).

Методы:

- статическая инвентаризация className-токенов (`ui-audit/inventory.mjs`, `ui-audit/raw-inventory.json`);
- измерение реального собранного приложения через Playwright (`ui-audit/measure.mjs`, `ui-audit/before/measurements.json`, скриншоты `ui-audit/before/*.png`);
- попытка запуска `uilint` (результат и причина отказа — в `ui-audit-before.txt`).

Сводка: `ui-audit-before.txt`.

Ограничение измерений: минимальный размер окна продукта — 860×600 (`src/main/index.ts:381`). Ширины 375/768 проверяют адаптивность рендерера, но не являются достижимым размером окна.

---

## 1. Произвольные значения Tailwind

Всего 76 «косметических» arbitrary-токенов в 14 файлах.

| Токен | Кол-во | Где | Причина | Решение |
|---|---:|---|---|---|
| `text-[11px]` | 61 | `pages/home.tsx:165,171,177,401`; `pages/hosts.tsx:294,418,424,439,454,479,508,539,543,603,644,661`; `pages/zapret.tsx:479,494,499,525`; `components/zapret-network-card.tsx:185,238-240,265-267,300-301,333,347`; `components/zapret-maintenance-card.tsx:255,261-262,278,298,303,321`; `components/zapret-iplist-card.tsx:333,335,337,357,404,468,478`; `components/zapret-fakes-card.tsx:94,123-125,151`; `components/wallpaper-card.tsx:166,192,231,237,272,275,309`; `components/hosts-service-card.tsx:89`; `components/switcher-card.tsx:147`; `components/app-update-overlay.tsx:198` | Нет токена «caption». 61 место = де-факто второй базовый размер | `text-xs` (12px) для caption; `text-sm` для основного текста. Удалить 11px |
| `text-[10px]` | 8 | `pages/zapret.tsx:470`; `components/zapret-network-card.tsx:200,249,279`; `components/zapret-iplist-card.tsx:437`; `components/zapret-fakes-card.tsx:154`; `components/hosts-service-card.tsx:113`; `components/switcher-card.tsx:114` | Бейджи/версии «на глаз» | `text-xs` + `font-medium`; версии — tabular-nums |
| `text-[#FAFAFA]` | 1 | `pages/home.tsx:126` | Хардкод цвета поверх power-диска | `text-primary-foreground` (или `text-white` только на градиенте — задокументировать исключение) |
| `w-[min(560px,92vw)]` | 1 | `components/app-update-overlay.tsx:124` | Разовая ширина модалки | `max-w-xl` + `w-full` в flex-обёртке с `p-4` |
| `z-[200]` | 2 | `components/app-update-overlay.tsx:104,124` | Слои вне системы | Ввести `z-modal` в теме (`@theme`) или использовать `z-50` + portal (Radix уже портал) |
| `max-w-[180px]` | 1 | `pages/home.tsx:171` | Локальный перенос текста | `max-w-44` (11rem) из шкалы |
| `min-w-[220px]` | 1 | `pages/hosts.tsx:398` | Локальная ширина поиска | `min-w-56` |
| `rounded-[2px]` | 1 | `components/ui/tooltip.tsx:126` | Стрелка tooltip | `rounded-sm`; либо оставить как внутреннее исключение |
| `bg-radial-[at_30%_45%]` | 1 | `pages/home.tsx:118` | Свечение power-диска | Вынести в utility-класс темы `.power-disc`, чтобы не было arbitrary в JSX |
| `scale-[0.9]` | 1 | `pages/logs.tsx:87` | Самодельная кнопка очистки | `Button variant="ghost" size="icon-sm"` |
| `transition-[filter]` | 1 | `App.tsx:135` | Одноразовый transition | `transition-all`/`transition-opacity` |

Дополнительно: `h-14.25` (4 места) и `h-[calc(100vh-57px)]` — высота шапки 57px зашита в трёх местах (`base-page.tsx:37,38,61`, `app-sidebar.tsx:47`, `App.tsx:179`). Нужен один токен `--header-height` / класс `h-header`.

## 2. Дублирующиеся компоненты и паттерны

| Паттерн | Копии | Различия | Решение |
|---|---|---|---|
| Строка «Обновления X / Проверить» | `pages/zapret.tsx:279-298`, `pages/telegram.tsx:277-296`, `pages/settings.tsx:292-307` | Одинаковая разметка, разные тексты версий | Один `UpdateCheckRow` (или убрать со страниц компонентов, оставив баннер + Settings) |
| Error-баннер | `pages/zapret.tsx:579-585`, `pages/telegram.tsx:442-448`, `pages/hosts.tsx:574-588` | `POWER_OFF_BANNER_STYLE` vs `border-red-500/50` vs `border-red-500/40`; у hosts есть «Повторить» | Один `Alert`/`ErrorState` с tone=`danger`, action |
| Поле ввода | `ui/input.tsx:11` (h-9, rounded-xl), `pages/hosts.tsx:366-369` (h-8, rounded-md, raw `<select>`), `pages/hosts.tsx:400-405` (h-8 override), `components/hosts-service-card.tsx:100-104` (h-7, rounded-md, raw `<select>`), `components/zapret-network-card.tsx:351-359` (h-8) | 3 высоты (36/32/28), 2 радиуса (14/6), нативные select | `Input`, `Select` с size `sm|md`; высоты 32/36, радиус 10 |
| Заголовок карточки с кнопкой | `components/zapret-fakes-card.tsx:70`, `zapret-iplist-card.tsx:278`, `zapret-maintenance-card.tsx:214`, `zapret-network-card.tsx:163`, `pages/zapret.tsx:341-346` | Каждый заново собирает `flex flex-row ... space-y-0` | `CardHeader` с `actions`/compound API |
| Нативное подтверждение | `pages/hosts.tsx:206,211,235`; `components/zapret-maintenance-card.tsx:58` | Не стилизовано, блокирует renderer, не следует теме | Radix `AlertDialog` через общий `ConfirmDialog` |
| Самодельные кнопки | `pages/logs.tsx:83-95`; `pages/zapret.tsx:448-463` (выбор стратегии); `pages/hosts.tsx:664-670`; `components/app-update-overlay.tsx:131-139` | Разные hover/focus/active, часть без focus-visible | `Button`/`IconButton`, либо `PressableRow` для выбора стратегии |
| Бейджи/чипы | `zapret-network-card.tsx:198-207,249-251,277-286`, `zapret-iplist-card.tsx:437`, `hosts-service-card.tsx:113`, `zapret.tsx:470`, `switcher-card.tsx:112-120` | `rounded` (4px) и `rounded-md` (6px), `bg-muted`/`bg-primary/15` | `Badge` с вариантами `neutral/success/warning/danger/info` |
| Цветные статусы | `zapret.tsx:485-557` (amber/sky/red/emerald), `hosts.tsx:412+` (amber/sky), `logs.tsx:11-15` (sky/violet), `main.css` (`success/warning/destructive`) | Палитра Tailwind в обход семантических токенов | Использовать `success/warning/destructive` + добавить `info` |
| Тост-стили | `lib/utils.ts` `POWER_ON_BANNER_STYLE`; `pages/home.tsx:298-308` инлайн power-off | Инлайн-градиент в одном месте | `POWER_OFF_BANNER_STYLE` рядом с on-версией |

## 3. Геометрия и выравнивание (измерено)

| ID | Отклонение | Факт | Файл/строка | Причина | Решение |
|---|---|---|---|---|---|
| G1 | Заголовок страницы не совпадает по левому краю с карточками | На 1280: title left **72**, card left **80**; на 375: **8** vs **16**; сдвиг 8px на всех страницах | `components/base/base-page.tsx:38` (`px-2`) vs `pages/zapret.tsx:242`, `telegram.tsx:255`, `settings.tsx:129`, `hosts.tsx:283` (`px-4`) | Разные горизонтальные отступы шапки и контента | Один контейнер `px-4`/`px-6` для шапки и контента; заголовок в той же сетке |
| G2 | Правый край карточек «прыгает» при появлении скролла | Telegram без скролла: right **1264**, width **1184**; Zapret/Settings/Hosts: right **1256**, width **1176** | `base-page.tsx:61` (`overflow-y-auto`), `main.css:501` (скроллбар 8px) | Скроллбар занимает место внутри `.content` | `scrollbar-gutter: stable` на `.content` (или overlay-скроллбар), чтобы ширина не менялась |
| G3 | Верхний отступ карточки нестабилен | Card padding-top 24px; на hosts/telegram/zapret ещё `pt-4` → 40px | `hosts.tsx:285,413,434,448,473,500,530,576`; `telegram.tsx:444`; `zapret.tsx:581`; `ui/card.tsx:10` | `Card py-6` + локальные `pt-4` | `Card` без вертикального padding: padding задают Header/Content; убрать все `pt-4` |
| G4 | Модалка центрируется absolute+translate | Измеренное смещение 0/0px, но реализация нарушает правило | `app-update-overlay.tsx:124` | Историческая реализация | Обёртка `fixed inset-0 grid place-items-center p-4`, панель `w-full max-w-xl` |
| G5 | Высота шапки 57px зашита | `h-14.25` + `calc(100vh-57px)` | `base-page.tsx:37,61`; `app-sidebar.tsx:47`; `App.tsx:179` | Нет токена | `--header-h: 3.5rem` (56px), класс `h-header`; контент `calc(100vh-var(--header-h))` |
| G6 | Радиусы однотипных элементов разные | Card 14px, Button 10px, Input 14px, Select 6px, Badge 4/6px, Modal `rounded-2xl` (18px) | `ui/card.tsx:10`; `ui/button.tsx:8`; `ui/input.tsx:11`; `hosts.tsx:367`; `hosts-service-card.tsx:101` | Смешение shadcn-значений и ручных | Шкала: chip 6, control 10, card 14, modal 18; заменить `rounded-md` у контролов |
| G7 | Высоты контролов в одной строке разные | Input 36px рядом с icon-sm Button 32px (Telegram, строка ссылки) | `telegram.tsx:304-362` | Нет size-контракта | `control-md` = 36px для Input/Button; `control-sm` = 32px; в одной строке один размер |
| G8 | Значения gap/space разъезжаются | `gap-2` 60×, `gap-3` 27×, `mt-0.5` 23×, `mt-1` 10× | список — `ui-audit/raw-inventory.json` | Нет правила «что какой gap» | 4/8/12/16/24: внутри контрола 8, между полями 12, между блоками 16, секции 24 |

## 4. Типографика и цвета

| ID | Проблема | Факт | Решение |
|---|---|---|---|
| T1 | Семь фактических размеров шрифта | 10, 11, 12, 14, 16, 18, 36px | Шкала: 12 (caption), 14 (основной UI), 16 (карточный заголовок/body), 18 (заголовок страницы), 24 (только display в hosts-счётчике) |
| T2 | Заголовки карточек и страниц не иерархичны | Page title 18; CardTitle наследует 14/16; в hosts `text-4xl` (36) для счётчика | Page title `text-lg` (18) semibold; CardTitle `text-base` (16); счётчик `text-3xl` (30) |
| T3 | Хардкод цветов вместо токенов | `text-[#FAFAFA]`; `text-amber-400`, `emerald-400`, `sky-400`, `red-400/500`; `bg-black/20`; `#ff5f57` и др. в window controls | Семантические `success/warning/destructive/info`; window controls — документированное исключение (стандарт ОС) |
| T4 | Контраст третичного текста | `text-foreground/60`, `text-white/80` на градиентах, `text-muted-foreground/70` | Проверить ≥4.5:1 для 12–14px; версии/подписи — `text-muted-foreground` без дополнительной прозрачности |

## 5. Доступность и состояния

| ID | Проблема | Файл/строка | Решение |
|---|---|---|---|
| A1 | Глобально отключён outline у всех элементов | `main.css:464-468` (`*:focus{outline:none}`) | Убрать правило; `focus-visible:ring-2 ring-ring` глобально/в примитивах |
| A2 | Самодельные кнопки без focus-visible | `pages/zapret.tsx:448-463`; `pages/hosts.tsx:664-670`; `app-update-overlay.tsx:131-139`; `pages/logs.tsx:83-95` | Все интерактивные элементы — через Button/IconButton/PressableRow |
| A3 | Нативные confirm | `hosts.tsx:206,211,235`; `zapret-maintenance-card.tsx:58` | Общий `ConfirmDialog` (Radix AlertDialog), фокус-ловушка, Escape |
| A4 | Состояние «loading/empty/error» разное | `hosts.tsx:590` (голый спиннер), `logs.tsx:67-76`, `zapret.tsx:419-425`, пустые карточки | Единые `EmptyState`, `ErrorState`, `Skeleton` |
| A5 | `user-select: none` на всём | `main.css:455-457` | Оставить только для не-контентных зон; логи/ссылки/пути — `.select-text` |
| A6 | Язык статусов | `switcher-card.tsx:20-26` (Off/On/Starting), Home — «ПОДКЛЮЧЕНО/ОТКЛЮЧЕНО» | Один словарь статусов (RU), один компонент |

## 6. Информационная перегрузка

| ID | Проблема | Файл/строка | Решение |
|---|---|---|---|
| I1 | На Zapret друг за другом 4 свёрнутые карточки с одинаковой кнопкой «Развернуть» | `pages/zapret.tsx:300-338` | Сгруппировать «Активные фейки», «Список хостов и IP», «Обслуживание» в один блок «Дополнительно» с описаниями; на первом плане — статус, стратегии, фильтры |
| I2 | Дублирование блока обновлений на страницах | см. §2 | Оставить баннер обновления + «Проверить обновления» в Settings |
| I3 | Баннер «Что нового» показывает ссылку на обсуждение релиза | `update-banner.tsx:34-42` | Чистить строки-ссылки/заголовки; ограничить 1 строкой и не показывать URL |
| I4 | Пустая шапка Home + баннеры над контентом сдвигают диски | `pages/home.tsx:337-377` | Фиксированная зона уведомлений (или оверлей), контент не перецентровывается при появлении баннера |
| I5 | Тема в Settings подписана дважды («Внешний вид» → «Тема») | `pages/settings.tsx:130-137` | Убрать вложенный Label или объединить с CardTitle |
| I6 | На 375px баннер Zapret разваливается | `update-banner.tsx:61-101` (fixed row) | `flex-col sm:flex-row`, `min-w-0`, кнопки в отдельной строке |

## 7. Что уже хорошо (не ломать)

- Семантические токены `background/card/foreground/muted/primary/destructive/success/warning` уже есть в `main.css` и `@theme inline`.
- `Button`/`Card`/`Input`/`Switch`/`Tooltip`/`Sheet` уже на Radix/CVA; их достаточно доработать, а не переписывать.
- Единый вертикальный gap карточек 16px и padding 24px на всех страницах.
- Нет горизонтального переполнения на 860–1280px.
- Скринридерные атрибуты (`aria-label`, `aria-pressed`, `aria-expanded`, `role=switch`) присутствуют в ключевых местах.
- Тёмная/светлая темы и токены `oklch` работают; ломать палитру не нужно.

---

## 8. План правок (после согласования)

### Этап 0 — зафиксировать систему
1. `DESIGN.md`: шкалы spacing/type/radius/shadow/z-index, правила центрирования, состояния.
2. `main.css`: `--header-h`, `--color-info`, `--font-size-caption` (12px), убрать глобальный `outline:none`, добавить `scrollbar-gutter: stable`, `.power-disc` utility.
3. Примитивы в `components/ui/`: `Button` (size sm/md), `Card` (padding contract), `Input`, `Select`, `Badge`, `Alert`, `EmptyState`, `Modal`, `ConfirmDialog`, `PageHeader`, `UpdateCheckRow`.

### Этап 1 — каркас
4. `BasePage`: шапка и контент в одном `px`-контейнере; `h-header`; `scrollbar-gutter: stable`; заголовок совпадает с левым краем карточек.
5. `App`/sidebar: убрать `h-14.25`, использовать `--header-h`; проверить 860/1024/1280/1600.

### Этап 2 — страницы
6. Settings: убрать дубль «Тема», собрать строки настроек в `SettingRow` (label + hint + control).
7. Telegram: `Input`/icon-кнопки одного размера; ссылка и параметры в двух карточках без изменения логики.
8. Zapret: заголовки карточек через `CardHeader actions`; статусы и результаты теста — через `Badge`; «Дополнительно» (I1); стратегии — `PressableRow`.
9. Home: стабильная позиция power-дисков, компактные баннеры, версия — в футер, не absolute.
10. Hosts: `Select` вместо нативных, единые `h-8` контролы, `Alert` для предупреждений, `ConfirmDialog` вместо `window.confirm`; счётчик `text-3xl`.
11. Logs: кнопка очистки — `Button`; панель фильтров в `Card`; empty state.
12. About: только типографика/отступы.

### Этап 3 — состояния и a11y
13. focus-visible на всех интерактивных элементах; проверить Tab-порядок, Escape в модалках.
14. `EmptyState`/`ErrorState`/`Loading` для hosts, zapret-стратегий, logs.
15. Длинный текст: truncate/line-clamp, переносы в баннерах и заголовках.

### Этап 4 — измерение и проверка
16. Повторить `ui-audit/measure.mjs` → `ui-audit/after/*`, сравнить с `before`.
17. `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build:win`.
18. Отчёт «до/после» по каждому ID из этого файла.

### Критерии приёмки
- 0 косметических arbitrary-токенов, кроме документированных исключений (window controls, стрелка tooltip, внутренние классы shadcn sidebar).
- `title.left === card.left` на всех страницах и ширинах; правый край карточек не меняется при появлении скролла.
- Все карточки: gap 16, padding 24, radius 14.
- Размеры шрифтов только 12/14/16/18 (+30 для счётчика).
- Радиусы только 6 (chip) / 10 (control) / 14 (card) / 18 (modal).
- Модалки центрируются flex/grid, измеренное смещение ≤1px.
- У каждого интерактивного элемента видимый focus-visible.
- Нет горизонтального переполнения на 860/1024/1280/1600 и 375/768 (рендерер).

## 9. Открытые вопросы (нужно решение до кода)

1. **Визуальное направление.** Оставляем текущую айдентику (чёрный фон + стеклянные карточки + зелёный/красный power-акцент) и только систематизируем её — или упрощаем до плоских поверхностей без blur/градиентов?
2. **Home.** Оставляем большие power-диски (фирменный элемент) или заменяем на две компактные карточки статуса?
3. **Информационная архитектура Zapret.** Можно ли объединить «Активные фейки», «Список хостов и IP», «Обслуживание и диагностика» в один блок «Дополнительно» и убрать дублирующиеся строки «Обновления … / Проверить» со страниц (баннер + Settings остаются)?
4. **Минимальный размер текста.** Убираем 10/11px полностью, минимум 12px — подтверждаете? Это заметно увеличит плотность текста в hosts/zapret.
