import { describe, expect, it } from 'vitest'
import { pickAutoProfiles } from '@main/core/hosts-auto'
import { AUTO_PROFILE, resolveServiceProfile } from '@main/core/hosts-selection'

function catalog(): HostsCatalog {
  return {
    meta: {
      version: 'cat-auto',
      sha256: '',
      createdAt: '',
      schemaVersion: 1,
      source: 'unit-test'
    },
    dnsProfiles: [
      { id: 'geohide', name: 'GeoHide', order: 1 },
      { id: 'comss_dns', name: 'Comss DNS', order: 2 }
    ],
    services: [
      {
        id: 'dns.ai',
        name: 'AI',
        category: 'ai',
        kind: 'dns',
        order: 1,
        icon: '',
        domains: [
          {
            hostname: 'chatgpt.com',
            answers: { geohide: ['10.0.0.1'], comss_dns: ['10.0.0.2'] }
          },
          {
            hostname: 'claude.ai',
            answers: { geohide: ['10.0.0.3'], comss_dns: ['10.0.0.4'] }
          }
        ]
      }
    ]
  }
}

function state(selection: HostsSelection = AUTO_PROFILE): HostsState {
  return {
    version: 1,
    catalogVersion: 'cat-auto',
    selection: { 'dns.ai': selection },
    defaultDnsProfile: 'geohide',
    adobeBlock: false
  }
}

describe('automatic DNS profile pick', () => {
  it('picks the profile whose addresses answer for the most hostnames', async () => {
    const result = await pickAutoProfiles(catalog(), state(), async () =>
      new Map([
        ['10.0.0.2', true],
        ['10.0.0.4', true],
        ['10.0.0.1', false],
        ['10.0.0.3', false]
      ])
    )

    expect(result.autoProfiles['dns.ai']).toBe('comss_dns')
    expect(result.changed).toEqual(['dns.ai'])
    expect(result.unresolved).toEqual([])
  })

  it('keeps the profile when nothing answered (offline / cold cache)', async () => {
    const current = state()
    current.autoProfiles = { 'dns.ai': 'geohide' }

    const result = await pickAutoProfiles(catalog(), current, async () => new Map())

    expect(result.autoProfiles['dns.ai']).toBe('geohide')
    expect(result.unresolved).toEqual(['dns.ai'])
    expect(result.changed).toEqual([])
  })

  it('does not flap between profiles with identical scores', async () => {
    const current = state()
    current.autoProfiles = { 'dns.ai': 'comss_dns' }

    const result = await pickAutoProfiles(catalog(), current, async () =>
      new Map([
        ['10.0.0.1', true],
        ['10.0.0.2', true],
        ['10.0.0.3', true],
        ['10.0.0.4', true]
      ])
    )

    expect(result.autoProfiles['dns.ai']).toBe('comss_dns')
    expect(result.changed).toEqual([])
  })

  it('resolves auto to the deterministic fallback until a pick exists', () => {
    const cat = catalog()
    const service = cat.services[0]
    expect(resolveServiceProfile(cat, service, state())).toBe('geohide')

    const picked = state()
    picked.autoProfiles = { 'dns.ai': 'comss_dns' }
    expect(resolveServiceProfile(cat, service, picked)).toBe('comss_dns')
  })

  it('ignores an auto pick that no longer has answers', () => {
    const cat = catalog()
    const current = state()
    current.defaultDnsProfile = 'comss_dns'
    current.autoProfiles = { 'dns.ai': 'removed_profile' }

    expect(resolveServiceProfile(cat, cat.services[0], current)).toBe('comss_dns')
  })
})
