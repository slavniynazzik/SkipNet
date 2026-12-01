/**
 * RFC 8484 DNS-over-HTTPS for the community DNS profiles.
 *
 * SkipNet's generic refresh uses the JSON API of Google/Cloudflare/AdGuard.
 * The catalog's profiles (Comss, DNS-AI, GeoHide, Malw.link, Zapret DNS, …)
 * only implement the binary wire format, and their answers differ by design:
 * several replace blocked addresses with their own relay. Querying the
 * profile's own endpoint is therefore the only way to learn what that profile
 * would actually resolve for a resource.
 *
 * The encoder/decoder are deliberately small and synchronous so they can be
 * unit-tested without network access.
 */

import { isIP } from 'node:net'

const DOH_TIMEOUT_MS = 4_000
const MAX_RESPONSE_BYTES = 64 * 1024

/**
 * A profile DoH URL comes from the (remotely updatable) catalog, so it is
 * untrusted input that ends up in a privileged `fetch`. Only public HTTPS
 * hostnames are allowed: no credentials, no IP literals (which would let a
 * mirror point SkipNet at loopback/LAN/metadata), and no local-only suffixes.
 * The downloaded-catalog gate additionally pins endpoints to the bundled ones.
 */
export function validateDohUrl(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'некорректный URL'
  }
  if (url.protocol !== 'https:') return 'нужен https'
  if (url.username || url.password) return 'URL с учётными данными запрещён'
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return 'пустой хост'
  if (isIP(host) !== 0) return 'IP-адрес вместо имени хоста запрещён'
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return 'локальные имена запрещены'
  }
  return null
}

async function readCappedBody(
  response: Response,
  max: number
): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > max) return null
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    return buffer.length > 0 && buffer.length <= max ? buffer : null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.length
      if (total > max) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) return null
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
}

/** Encode a hostname as DNS labels. */
export function encodeDnsName(name: string): Buffer {
  const trimmed = name.replace(/\.$/, '')
  if (trimmed.length === 0) throw new Error('пустое имя')
  const parts = trimmed.split('.')
  const buffers: Buffer[] = []
  for (const part of parts) {
    const bytes = Buffer.from(part, 'ascii')
    if (bytes.length === 0 || bytes.length > 63) {
      throw new Error(`недопустимая метка DNS: ${part}`)
    }
    buffers.push(Buffer.from([bytes.length]), bytes)
  }
  buffers.push(Buffer.from([0]))
  return Buffer.concat(buffers)
}

/** Build an A-record query packet and return it with its random id. */
export function buildDnsQuery(name: string, id = Math.floor(Math.random() * 0xffff)): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(id & 0xffff, 0)
  header.writeUInt16BE(0x0100, 2) // recursion desired
  header.writeUInt16BE(1, 4) // one question
  const tail = Buffer.from([0, 1, 0, 1]) // type A, class IN
  return Buffer.concat([header, encodeDnsName(name), tail])
}

interface ParsedName {
  name: string
  next: number
}

/** Read a (possibly compressed) DNS name, refusing loops and truncation. */
export function readDnsName(buf: Buffer, start: number): ParsedName {
  const labels: string[] = []
  let pos = start
  let next = -1
  let guard = 0
  while (guard++ < 128) {
    if (pos >= buf.length) throw new Error('обрезанный DNS-ответ')
    const len = buf[pos]
    if (len === 0) {
      pos += 1
      break
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new Error('обрезанный DNS-указатель')
      const pointer = ((len & 0x3f) << 8) | buf[pos + 1]
      if (next < 0) next = pos + 2
      pos = pointer
      continue
    }
    if ((len & 0xc0) !== 0) throw new Error('неизвестный формат DNS-метки')
    if (pos + 1 + len > buf.length) throw new Error('обрезанная DNS-метка')
    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('ascii'))
    pos += 1 + len
  }
  return { name: labels.join('.'), next: next < 0 ? pos : next }
}

/**
 * Extract A records from a wire response. Returns the answer addresses; a
 * non-zero RCODE is reported as an empty list (the caller treats it as "this
 * profile has nothing to say").
 */
export function parseDnsResponse(buf: Buffer, expectedId?: number): string[] {
  if (buf.length < 12) throw new Error('короткий DNS-ответ')
  if (expectedId !== undefined && buf.readUInt16BE(0) !== expectedId) {
    throw new Error('DNS-ответ не совпадает с запросом')
  }
  const rcode = buf.readUInt16BE(2) & 0xf
  if (rcode !== 0) return []
  const questions = buf.readUInt16BE(4)
  const answers = buf.readUInt16BE(6)
  let pos = 12
  for (let i = 0; i < questions; i++) {
    pos = readDnsName(buf, pos).next + 4
    if (pos > buf.length) throw new Error('обрезанный вопрос DNS')
  }
  const ips: string[] = []
  for (let i = 0; i < answers; i++) {
    pos = readDnsName(buf, pos).next
    if (pos + 10 > buf.length) throw new Error('обрезанный ответ DNS')
    const type = buf.readUInt16BE(pos)
    const klass = buf.readUInt16BE(pos + 2)
    const length = buf.readUInt16BE(pos + 8)
    pos += 10
    if (pos + length > buf.length) throw new Error('обрезанные данные DNS')
    if (type === 1 && klass === 1 && length === 4) {
      ips.push(`${buf[pos]}.${buf[pos + 1]}.${buf[pos + 2]}.${buf[pos + 3]}`)
    }
    pos += length
  }
  return ips
}

/** Ask one DoH endpoint for the A records of `hostname`. Never throws. */
export async function queryProfileDoh(
  dohUrl: string,
  hostname: string,
  signal?: AbortSignal
): Promise<string[]> {
  if (validateDohUrl(dohUrl) !== null) return []
  const id = Math.floor(Math.random() * 0xffff)
  let packet: Buffer
  try {
    packet = buildDnsQuery(hostname, id)
  } catch {
    return []
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOH_TIMEOUT_MS)
  const onAbort = (): void => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(dohUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/dns-message',
        accept: 'application/dns-message'
      },
      body: new Uint8Array(packet),
      signal: controller.signal,
      redirect: 'error'
    })
    if (!response.ok) return []
    const buffer = await readCappedBody(response, MAX_RESPONSE_BYTES)
    if (!buffer) return []
    return parseDnsResponse(buffer, id)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
