#!/usr/bin/env node
/**
 * Fill catalog answers for one DNS profile by querying its DoH endpoint.
 *
 * Usage:
 *   node scripts/refresh-dns-answers.mjs <profile-id> <doh-url> [--overwrite]
 *
 * The catalog is the checked-in `resources/hosts-catalog.json`. Existing
 * answers are kept unless `--overwrite` is given, so a re-run only fills gaps
 * (for example after a new profile was added). Uses RFC 8484 wire format: the
 * community DoH servers in the catalog do not implement the JSON API.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const catalogPath = path.join(root, 'resources', 'hosts-catalog.json')
const profileId = process.argv[2]
const dohUrl = process.argv[3]
const overwrite = process.argv.includes('--overwrite')

if (!profileId || !dohUrl) {
  console.error('usage: node scripts/refresh-dns-answers.mjs <profile-id> <doh-url> [--overwrite]')
  process.exit(2)
}

function encodeName(name) {
  const parts = name.replace(/\.$/, '').split('.')
  const labels = parts.map((part) => {
    const bytes = Buffer.from(part, 'ascii')
    if (bytes.length > 63) throw new Error(`label too long: ${part}`)
    return Buffer.concat([Buffer.from([bytes.length]), bytes])
  })
  return Buffer.concat([...labels, Buffer.from([0])])
}

function buildQuery(name) {
  const id = Math.floor(Math.random() * 0xffff)
  const header = Buffer.alloc(12)
  header.writeUInt16BE(id, 0)
  header.writeUInt16BE(0x0100, 2)
  header.writeUInt16BE(1, 4)
  const packet = Buffer.concat([header, encodeName(name), Buffer.from([0, 1, 0, 1])])
  return { id, packet }
}

function readName(buf, start) {
  const labels = []
  let pos = start
  let next = -1
  let guard = 0
  while (guard++ < 128) {
    if (pos >= buf.length) throw new Error('truncated name')
    const len = buf[pos]
    if (len === 0) {
      pos += 1
      break
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new Error('truncated pointer')
      const pointer = ((len & 0x3f) << 8) | buf[pos + 1]
      if (next < 0) next = pos + 2
      pos = pointer
      continue
    }
    if ((len & 0xc0) !== 0) throw new Error('bad label')
    if (pos + 1 + len > buf.length) throw new Error('truncated label')
    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('ascii'))
    pos += 1 + len
  }
  return { name: labels.join('.'), next: next < 0 ? pos : next }
}

function parseResponse(buf, expectedId) {
  if (buf.length < 12) throw new Error('short response')
  if (buf.readUInt16BE(0) !== expectedId) throw new Error('id mismatch')
  const rcode = buf.readUInt16BE(2) & 0xf
  if (rcode !== 0) return []
  const questions = buf.readUInt16BE(4)
  const answers = buf.readUInt16BE(6)
  let pos = 12
  for (let i = 0; i < questions; i++) {
    pos = readName(buf, pos).next + 4
  }
  const ips = []
  for (let i = 0; i < answers && pos < buf.length; i++) {
    pos = readName(buf, pos).next
    if (pos + 10 > buf.length) throw new Error('truncated answer')
    const type = buf.readUInt16BE(pos)
    const klass = buf.readUInt16BE(pos + 2)
    const length = buf.readUInt16BE(pos + 8)
    pos += 10
    if (pos + length > buf.length) throw new Error('truncated rdata')
    if (type === 1 && klass === 1 && length === 4) {
      ips.push([...buf.subarray(pos, pos + 4)].join('.'))
    }
    pos += length
  }
  return ips
}

function usable(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  if ([a, b].some((part) => part < 0 || part > 255)) return false
  if (ip === '0.0.0.0' || a === 0 || a === 10 || a === 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a >= 224) return false
  return true
}

async function query(hostname) {
  const { id, packet } = buildQuery(hostname)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(dohUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/dns-message',
          accept: 'application/dns-message'
        },
        body: packet,
        signal: AbortSignal.timeout(8_000)
      })
      if (!response.ok) return []
      const declared = Number(response.headers.get('content-length') ?? '')
      if (Number.isFinite(declared) && declared > 65_536) continue
      const body = Buffer.from(await response.arrayBuffer())
      if (body.length === 0 || body.length > 65_536) continue
      return parseResponse(body, id).filter(usable)
    } catch {
      /* retry once */
    }
  }
  return []
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let index = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const current = index++
      if (current >= items.length) return
      out[current] = await fn(items[current], current)
    }
  })
  await Promise.all(workers)
  return out
}

const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
if (!catalog.dnsProfiles.some((profile) => profile.id === profileId)) {
  console.error(`unknown profile: ${profileId}`)
  process.exit(2)
}

const domains = new Map()
for (const service of catalog.services) {
  for (const domain of service.domains ?? []) {
    if (!domains.has(domain.hostname) || overwrite) {
      domains.set(domain.hostname, domain)
    }
  }
}

const names = [...domains.keys()]
let done = 0
let filled = 0
const answers = await mapLimit(names, 8, async (name) => {
  const domain = domains.get(name)
  const has = (domain.answers[profileId]?.length ?? 0) > 0
  const result = has && !overwrite ? null : await query(name)
  done += 1
  if (done % 100 === 0) console.log(`${done}/${names.length}`)
  return { name, result }
})

for (const { name, result } of answers) {
  if (!result || result.length === 0) continue
  const domain = domains.get(name)
  domain.answers[profileId] = [...new Set(result)].slice(0, 8)
  filled += 1
}

if (filled === 0) {
  console.error('nothing filled')
  process.exit(1)
}

writeFileSync(catalogPath, JSON.stringify(catalog), 'utf8')
console.log(`filled ${filled} hostnames for ${profileId} (${dohUrl})`)
