import { readFileSync, writeFileSync } from 'node:fs'

const j = JSON.parse(readFileSync('ui-audit/before/measurements.json', 'utf8'))
const keys = Object.keys(j.pages)
const rows = keys.map((k) => {
  const p = j.pages[k]
  return `| ${k} | ${p.viewport.width} | ${p.titleRect ? p.titleRect.left : '—'} | ${p.cardLefts.join(',') || '—'} | ${p.cardRights.join(',') || '—'} | ${p.cardGaps.join(',') || '—'} | ${p.titleToCardLeft ?? '—'} | ${p.modalOffset.x}/${p.modalOffset.y} |`
})

const text = `UILINT — ПОПЫТКА ЗАПУСКА (до правок)
====================================

Инструмент: uilint 0.2.168 (npm, "AI-powered UI consistency checking").
В проекте не установлен; запускался через npx.

1) Запуск на снимке Telegram (1280px):
   npx --yes uilint@0.2.168 scan --input-file ui-audit/before/1280-telegram.html --output text

   Результат: процесс падает до анализа:
   SyntaxError: The requested module '@opentelemetry/api' does not provide
   an export named 'SeverityNumber'
   (Node.js v26.13.0; ошибка в @opentelemetry/exporter-trace-otlp-http).

   Причина: uilint 0.2.168 несовместим с установленной Node 26 (ESM/OTel).
   Других версий Node в системе нет.

2) Требования uilint, которых нет в проекте/на машине:
   - Ollama + модель (qwen3-coder:30b по умолчанию) — "ollama" отсутствует в PATH;
   - сканирование HTML, а не живого Electron-окна; uilint не измеряет геометрию
     (центрирование, «3px off», gap 14 vs 16) — он даёт LLM-советы по стилям.

ВЫВОД: uilint в этом окружении недоступен. По условию задачи использую
Playwright-измерения на реальном собранном Electron-приложении.

PLAYWRIGHT-АУДИТ (до правок)
============================

Скрипт: ui-audit/measure.mjs
Снимки: ui-audit/before/<ширина>-<страница>.png
Сырые данные: ui-audit/before/measurements.json
Запуск: реальный out/main + test-e2e/electron-main.cjs, временный --user-data-dir.
Окно: 1280x860, 768x900, 375x900. Минимум продукта — 860x600 (src/main/index.ts:381),
поэтому 375/768 — проверка адаптивности рендерера, а не достижимый размер окна.

Ключевые метрики (1280, если не указано иное):
${rows.join('\n')}

Расшифровка колонок:
  titleLeft      — левый край заголовка страницы (.title)
  cardLeft/Right — левые/правые края всех карточек (data-slot=card)
  cardGaps       — вертикальные промежутки между соседними карточками, px
  title→card     — насколько заголовок левее левого края карточек, px
  modalOffset    — смещение центра копии класс-рецепта модалки от центра окна, px

НАЙДЕННЫЕ ГЕОМЕТРИЧЕСКИЕ ОТКЛОНЕНИЯ
-----------------------------------
1. Заголовок страницы на 8px левее карточек на всех ширинах и страницах
   (BasePage: header px-2 = 8px, страницы: px-4 = 16px; 72 vs 80 при 1280,
   8 vs 16 при 375). Одинаковый сдвиг — системный, а не случайный.
2. Ширина карточек меняется на 8px при появлении вертикального скролла:
   Telegram (без скролла) — right 1264, width 1184;
   Zapret/Hosts/Settings (со скроллом) — right 1256, width 1176.
   Причина: .content overflow-y-auto без scrollbar-gutter: stable
   (base-page.tsx:61, main.css:501 ширина скроллбара 8px).
   Любое изменение высоты контента двигает правый край всех карточек.
3. Вертикальный ритм карточек 16px — стабилен; но внутренний верх карточки
   24px, а на многих страницах дополнительно CardContent pt-4 → 40px
   (hosts.tsx:285 и др., telegram.tsx:444, zapret.tsx:581).
4. Модалка обновления SkipNet: класс-рецепт центрируется на 0/0px во всех
   проверенных ширинах, т.е. математически ок; но реализация нарушает правило
   «без absolute + translate» (app-update-overlay.tsx:124).
5. Радиусы: карточка 14px, кнопка 10px, Input 14px, кастомный select 6px,
   бейдж 4px/6px. Высоты полей: 36px (Input), 32px (h-8 override и hosts
   select), 28px (h-7 в hosts-service-card). В одной карточке Telegram
   Input 36px стоит рядом с icon-кнопками 32px.
6. Типографика: фактические размеры 10/11/12/14/16/18/36px.
   10px и 11px — самодельные (text-[10px]: 8 мест, text-[11px]: 61 место).
7. Горизонтального переполнения нет ни на одной проверенной ширине.
8. На 375px баннер обновления Zapret ломается: заголовок в 5 строк,
   подзаголовок обрезан, кнопки сжаты (скрин 375-zapret.png).

СТАТИЧЕСКАЯ ИНВЕНТАРИЗАЦИЯ
==========================
- 76 «косметических» arbitrary-токенов в 14 файлах; из них 60× text-[11px]
  и 5× text-[10px] (по grep: 61 и 8), 2× z-[200], w-[min(560px,92vw)],
  text-[#FAFAFA], max-w-[180px], min-w-[220px], rounded-[2px], scale-[0.9].
- Дублирующиеся паттерны: 3 копии строки проверки обновлений, 3 разных
  error-баннера, 3 варианта Input, 4 вызова нативного window.confirm,
  2 разных способа заголовка карточки (обычный и flex-row вручную).
- Полный список: ui-audit/raw-inventory.json и UI_AUDIT.md.
`

writeFileSync('ui-audit-before.txt', text)
console.log('written ui-audit-before.txt', text.length)
