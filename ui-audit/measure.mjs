import { _electron as electron } from '@playwright/test'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const req = createRequire(path.resolve('package.json'))
const electronBinary = req('electron')
const appRoot = process.cwd()
const stage = process.argv[2] === 'after' ? 'after' : 'before'
const outDir = path.resolve(`ui-audit/${stage}`)
mkdirSync(outDir, { recursive: true })
const userDataDir = mkdtempSync(path.join(tmpdir(), 'skipnet-ui-'))

const PAGES = [
  ['home', '#/home'],
  ['telegram', '#/telegram'],
  ['zapret', '#/zapret'],
  ['hosts', '#/hosts'],
  ['settings', '#/settings'],
  ['logs', '#/logs'],
  ['about', '#/about']
]

const results = { generatedAt: new Date().toISOString(), pages: {}, uilintProbe: null }

const app = await electron.launch({
  executablePath: electronBinary,
  args: [path.join(appRoot, 'test-e2e/electron-main.cjs'), `--user-data-dir=${userDataDir}`],
  cwd: appRoot,
  timeout: 30000
})
const page = await app.firstWindow({ timeout: 30000 })
await page.waitForLoadState('domcontentloaded')

async function setWindow(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(320, 480)
      win.setSize(size.width, size.height)
      win.show()
    },
    { width, height }
  )
  await page.waitForTimeout(350)
}

async function measure(name) {
  await page.waitForTimeout(350)
  return page.evaluate((pageName) => {
    const round = (n) => Math.round(n * 100) / 100
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { left: round(r.left), top: round(r.top), width: round(r.width), height: round(r.height), right: round(r.right), bottom: round(r.bottom) }
    }
    const visible = (el) => {
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    }
    const hist = (values) => {
      const map = {}
      for (const v of values) map[v] = (map[v] ?? 0) + 1
      return Object.entries(map).sort((a, b) => b[1] - a[1])
    }

    const cards = [...document.querySelectorAll('[data-slot="card"]')].filter(visible)
    const cardRects = cards.map(rect)
    const cardGaps = []
    for (let i = 1; i < cardRects.length; i++) {
      const gap = cardRects[i].top - cardRects[i - 1].bottom
      if (gap > -2 && gap < 100) cardGaps.push(round(gap))
    }

    const title = document.querySelector('.title')
    const content = document.querySelector('.content')
    const firstCard = cardRects[0]

    const buttons = [...document.querySelectorAll('[data-slot="button"]')].filter(visible)
    const inputs = [...document.querySelectorAll('[data-slot="input"]')].filter(visible)

    const textEls = [...document.querySelectorAll('.main *')].filter(
      (el) => visible(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    )
    const fontSizes = hist(textEls.map((el) => getComputedStyle(el).fontSize))

    // Probe: the exact class recipe used by the app update modal, injected into
    // this page to measure its true centre offset at the current viewport.
    // Reproduce the modal centering structure (full-screen grid + padded
    // panel) with inline styles so Tailwind JIT does not need to see it.
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;inset:0;display:grid;place-items:center;padding:16px;pointer-events:none'
    const panel = document.createElement('div')
    panel.style.cssText = 'width:100%;max-width:560px;height:200px'
    probe.appendChild(panel)
    document.body.appendChild(probe)
    const pr = panel.getBoundingClientRect()
    const modalOffset = {
      x: round(pr.left + pr.width / 2 - window.innerWidth / 2),
      y: round(pr.top + pr.height / 2 - window.innerHeight / 2),
      panelWidth: round(pr.width)
    }
    probe.remove()

    const overflow = {
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth
    }

    const unique = (values) => [...new Set(values.map((v) => (typeof v === 'number' ? round(v) : v)))]
    return {
      page: pageName,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overflow,
      titleRect: title ? rect(title) : null,
      titleFontSize: title ? getComputedStyle(title).fontSize : null,
      contentRect: content ? rect(content) : null,
      firstCard: firstCard ?? null,
      titleToCardLeft: title && firstCard ? round(firstCard.left - rect(title).left) : null,
      cardLefts: unique(cardRects.map((r) => r.left)),
      cardRights: unique(cardRects.map((r) => r.right)),
      cardWidths: unique(cardRects.map((r) => r.width)),
      cardGaps,
      cardRadius: unique(cards.map((el) => getComputedStyle(el).borderRadius)),
      cardPaddingTop: unique(cards.map((el) => getComputedStyle(el).paddingTop)),
      cardInnerGap: unique(cards.map((el) => getComputedStyle(el).gap)),
      buttonHeights: hist(buttons.map((el) => round(el.getBoundingClientRect().height))),
      buttonRadii: hist(buttons.map((el) => getComputedStyle(el).borderRadius)),
      inputHeights: hist(inputs.map((el) => round(el.getBoundingClientRect().height))),
      inputRadii: hist(inputs.map((el) => getComputedStyle(el).borderRadius)),
      fontSizes,
      modalOffset,
      scrollbarWidth: window.innerWidth - document.documentElement.clientWidth
    }
  }, name)
}

await setWindow(1280, 860)
for (const [name, hash] of PAGES) {
  await page.evaluate((h) => { location.hash = h }, hash)
  await page.waitForTimeout(650)
  results.pages[name] = await measure(name)
  await page.screenshot({ path: path.join(outDir, `1280-${name}.png`), fullPage: true })
  if (name === 'home' || name === 'settings' || name === 'zapret') {
    writeFileSync(path.join(outDir, `1280-${name}.html`), await page.content())
  }
}

for (const width of [768, 375]) {
  await setWindow(width, 900)
  for (const [name, hash] of [['home', '#/home'], ['zapret', '#/zapret'], ['settings', '#/settings']]) {
    await page.evaluate((h) => { location.hash = h }, hash)
    await page.waitForTimeout(650)
    results.pages[`${name}@${width}`] = await measure(`${name}@${width}`)
    await page.screenshot({ path: path.join(outDir, `${width}-${name}.png`), fullPage: true })
  }
}

writeFileSync(`ui-audit/${stage}/measurements.json`, JSON.stringify(results, null, 2))
console.log(JSON.stringify(results, null, 2))
await app.close()
rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 })

