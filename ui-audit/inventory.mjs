import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve('src/renderer')
const files = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(tsx|ts|css)$/.test(name)) files.push(full)
  }
}
walk(root)

const lines = []
for (const file of files) {
  const rel = path.relative(process.cwd(), file).replaceAll('\\', '/')
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, i) => lines.push({ rel, line: i + 1, text: line }))
}

// Extract class-like tokens from quoted strings on className/class lines.
const tokens = new Map()
const classLine = /(className|class)=|^\s*['"`]|cn\(|\bclassName\b/
for (const { rel, line, text } of lines) {
  if (!classLine.test(text)) continue
  // only consider literal-looking chunks
  for (const raw of text.match(/['"`]([^'"`]*?)['"`]/g) ?? []) {
    const body = raw.slice(1, -1)
    for (const tok of body.split(/\s+/)) {
      if (!/^[a-z0-9!:_\-/[\].%#(),]+$/i.test(tok)) continue
      if (!/[-:]/.test(tok)) continue
      const key = tok
      if (!tokens.has(key)) tokens.set(key, [])
      const arr = tokens.get(key)
      if (arr.length < 4) arr.push(`${rel}:${line}`)
      else arr.push('')
    }
  }
}

const families = {
  spacing: /^(?:[pm][trblxy]?|gap|space-[xy]|inset|top|left|right|bottom)-(?:\[[^\]]+\]|[\d.]+)$/,
  text: /^text-(?:\[[^\]]+\]|xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|\d+xl)$/,
  radius: /^rounded(?:-[trblse]{1,4})?(?:-(?:\[[^\]]+\]|none|xs|sm|md|lg|xl|2xl|3xl|full))?$/,
  shadow: /^shadow(?:-(?:\[[^\]]+\]|none|xs|sm|md|lg|xl|2xl))?$/,
  width: /^(?:w|h|size|min-w|min-h|max-w|max-h)-(?:\[[^\]]+\]|[\d./]+)$/
}

const report = {}
for (const [family, re] of Object.entries(families)) {
  const counts = new Map()
  for (const [tok, locs] of tokens) {
    if (!re.test(tok)) continue
    counts.set(tok, (counts.get(tok) ?? 0) + locs.length)
  }
  report[family] = [...counts.entries()].sort((a, b) => b[1] - a[1])
}

const arbitrary = []
for (const { rel, line, text } of lines) {
  if (!/(className|class)=|cn\(|\bclassName\b/.test(text)) continue
  for (const m of text.matchAll(/[a-z-]+-\[[^\]]+\]/gi)) {
    arbitrary.push({ where: `${rel}:${line}`, token: m[0], text: text.trim() })
  }
}

const nativeDialogs = lines
  .filter((l) => /window\.(confirm|alert|prompt)\(/.test(l.text))
  .map((l) => `${l.rel}:${l.line}  ${l.text.trim()}`)

const centering = lines
  .filter((l) => /-translate-[xy]-1\/2|left-1\/2|top-1\/2/.test(l.text))
  .map((l) => `${l.rel}:${l.line}  ${l.text.trim()}`)

writeFileSync(
  'ui-audit/raw-inventory.json',
  JSON.stringify({ generatedAt: new Date().toISOString(), report, arbitrary, nativeDialogs, centering }, null, 2)
)

console.log('arbitrary:', arbitrary.length)
for (const [family, rows] of Object.entries(report)) {
  console.log(`\n## ${family}`)
  for (const [tok, n] of rows.slice(0, 30)) console.log(`${tok}\t${n}`)
}
