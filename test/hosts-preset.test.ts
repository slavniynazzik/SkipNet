import { describe, expect, it } from 'vitest'
import {
  FLOWSEAL_SERVICE_IDS,
  flowsealServicesToEnable
} from '../src/renderer/src/lib/hosts-preset'

const SERVICES = [
  { id: 'hosts.discord' },
  { id: 'hosts.flowseal_discord_voice' },
  { id: 'hosts.youtube' }
]

describe('flowsealServicesToEnable', () => {
  it('returns both preset ids when nothing is enabled yet', () => {
    expect(flowsealServicesToEnable(SERVICES, undefined)).toEqual([...FLOWSEAL_SERVICE_IDS])
    expect(flowsealServicesToEnable(SERVICES, {})).toEqual([...FLOWSEAL_SERVICE_IDS])
  })

  it('skips services that are already on', () => {
    expect(
      flowsealServicesToEnable(SERVICES, {
        'hosts.discord': 'hosts',
        'hosts.flowseal_discord_voice': 'off'
      })
    ).toEqual(['hosts.flowseal_discord_voice'])
  })

  it('returns nothing when the whole preset is already on', () => {
    expect(
      flowsealServicesToEnable(SERVICES, {
        'hosts.discord': 'hosts',
        'hosts.flowseal_discord_voice': 'hosts'
      })
    ).toEqual([])
  })

  it('ignores ids missing from the catalog', () => {
    expect(flowsealServicesToEnable([{ id: 'hosts.discord' }], undefined)).toEqual(['hosts.discord'])
    expect(flowsealServicesToEnable([], undefined)).toEqual([])
  })
})
