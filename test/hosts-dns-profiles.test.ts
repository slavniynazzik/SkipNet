import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateHostsCatalog } from '@main/core/hosts-catalog'

const catalog = validateHostsCatalog(
  JSON.parse(readFileSync(path.resolve(process.cwd(), 'resources/hosts-catalog.json'), 'utf8'))
)

const EXPECTED = [
  'Zapret DNS',
  'XBOX DNS',
  'Comss DNS',
  'AstraCat',
  'GeoHide',
  'DNS-AI',
  'Malw.link'
]

describe('hosts DNS profiles', () => {
  it('ships exactly the profiles the editor offers', () => {
    expect(catalog.dnsProfiles.map((profile) => profile.name)).toEqual(EXPECTED)
  })

  it('gives every profile a resolver endpoint or plain servers', () => {
    for (const profile of catalog.dnsProfiles) {
      expect(
        Boolean(profile.doh) || (profile.servers?.length ?? 0) > 0,
        profile.id
      ).toBe(true)
    }
  })

  it('has answers for Malw.link so the profile is usable offline', () => {
    const answers = catalog.services
      .flatMap((service) => service.domains ?? [])
      .filter((domain) => (domain.answers.malw_link?.length ?? 0) > 0)

    expect(answers.length).toBeGreaterThan(500)
  })

  it('keeps profile ids unique and order stable', () => {
    const ids = catalog.dnsProfiles.map((profile) => profile.id)
    expect(new Set(ids).size).toBe(ids.length)
    const orders = catalog.dnsProfiles.map((profile) => profile.order)
    expect([...orders].sort((a, b) => a - b)).toEqual(orders)
  })
})
