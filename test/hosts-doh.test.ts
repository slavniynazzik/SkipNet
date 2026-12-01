/**
 * RFC 8484 codec used to query the community DNS profiles.
 *
 * Fixtures are crafted by hand so the tests do not depend on a live endpoint:
 * the parse path is what decides whether a profile's answer is trusted.
 */
import { describe, expect, it } from 'vitest'
import {
  buildDnsQuery,
  encodeDnsName,
  parseDnsResponse,
  readDnsName,
  validateDohUrl
} from '@main/core/hosts-doh'

/** Build a response for `name` with the given A records. */
function response(
  id: number,
  name: string,
  ips: string[],
  options: { rcode?: number; compressed?: boolean } = {}
): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(id, 0)
  header.writeUInt16BE(0x8180 | (options.rcode ?? 0), 2)
  header.writeUInt16BE(1, 4)
  header.writeUInt16BE(ips.length, 6)
  const question = Buffer.concat([encodeDnsName(name), Buffer.from([0, 1, 0, 1])])
  const answers: Buffer[] = []
  for (const ip of ips) {
    const pointer = options.compressed === false ? encodeDnsName(name) : Buffer.from([0xc0, 0x0c])
    const record = Buffer.alloc(10)
    record.writeUInt16BE(1, 0)
    record.writeUInt16BE(1, 2)
    record.writeUInt32BE(300, 4)
    record.writeUInt16BE(4, 8)
    answers.push(Buffer.concat([pointer, record, Buffer.from(ip.split('.').map(Number))]))
  }
  return Buffer.concat([header, question, ...answers])
}

describe('profile DoH URL validation', () => {
  it('accepts public https endpoints', () => {
    expect(validateDohUrl('https://dns.malw.link/dns-query')).toBeNull()
    expect(validateDohUrl('https://dns.zapret.moe/dns-query')).toBeNull()
  })

  it('rejects plain http, credentials and non-https schemes', () => {
    expect(validateDohUrl('http://dns.example/dns-query')).not.toBeNull()
    expect(validateDohUrl('ftp://dns.example/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://user:pass@dns.example/dns-query')).not.toBeNull()
    expect(validateDohUrl('not a url')).not.toBeNull()
  })

  it('rejects IP literals and local-only names', () => {
    expect(validateDohUrl('https://127.0.0.1/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://10.0.0.5/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://[::1]/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://localhost/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://router.local/dns-query')).not.toBeNull()
    expect(validateDohUrl('https://meta.internal/dns-query')).not.toBeNull()
  })
})

describe('DNS wire codec', () => {
  it('encodes labels and a terminating zero', () => {
    expect([...encodeDnsName('a.bc')]).toEqual([1, 97, 2, 98, 99, 0])
    expect([...encodeDnsName('example.com.')]).toEqual([
      7, 101, 120, 97, 109, 112, 108, 101, 3, 99, 111, 109, 0
    ])
  })

  it('rejects empty labels', () => {
    expect(() => encodeDnsName('a..b')).toThrow()
    expect(() => encodeDnsName('')).toThrow()
  })

  it('writes a single A question with recursion desired', () => {
    const packet = buildDnsQuery('example.com', 0x1234)
    expect(packet.readUInt16BE(0)).toBe(0x1234)
    expect(packet.readUInt16BE(2)).toBe(0x0100)
    expect(packet.readUInt16BE(4)).toBe(1)
    expect(packet.readUInt16BE(6)).toBe(0)
  })

  it('parses compressed answers', () => {
    const buf = response(7, 'chatgpt.com', ['48.102.233.174', '1.2.3.4'])
    expect(parseDnsResponse(buf, 7)).toEqual(['48.102.233.174', '1.2.3.4'])
  })

  it('parses uncompressed answers too', () => {
    const buf = response(9, 'claude.ai', ['9.9.9.9'], { compressed: false })
    expect(parseDnsResponse(buf, 9)).toEqual(['9.9.9.9'])
  })

  it('returns an empty list for NXDOMAIN', () => {
    const buf = response(3, 'missing.example', [], { rcode: 3 })
    expect(parseDnsResponse(buf, 3)).toEqual([])
  })

  it('rejects a response to another query', () => {
    const buf = response(1, 'example.com', ['1.1.1.1'])
    expect(() => parseDnsResponse(buf, 2)).toThrow()
  })

  it('rejects truncated data instead of guessing', () => {
    const buf = response(1, 'example.com', ['1.1.1.1'])
    expect(() => parseDnsResponse(buf.subarray(0, 20), 1)).toThrow()
    expect(() => parseDnsResponse(Buffer.alloc(4), 1)).toThrow()
  })

  it('reads a name and reports where the record continues', () => {
    const name = encodeDnsName('example.com')
    const parsed = readDnsName(Buffer.concat([name, Buffer.alloc(8)]), 0)
    expect(parsed.name).toBe('example.com')
    expect(parsed.next).toBe(name.length)
  })
})
