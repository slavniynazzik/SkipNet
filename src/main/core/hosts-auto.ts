/**
 * Automatic DNS-profile choice for services switched to `auto`.
 *
 * The catalog carries a different answer set per DNS profile: community
 * profiles such as GeoHide, Zapret DNS and DNS-AI replace blocked addresses
 * with their own relay, while Comss/others return real addresses. "Which DNS
 * opens this resource" is therefore a question about that profile's addresses,
 * not about the generic resolvers.
 *
 * For every auto service we probe the first few addresses of each profile that
 * has answers for it and keep the profile that covers the most hostnames. The
 * result is persisted in `state.autoProfiles`; a manual profile choice always
 * wins over it.
 */

import { AUTO_PROFILE, profilesWithAnswers } from './hosts-selection'

/** How many addresses per hostname are worth probing for one profile. */
const IPS_PER_HOSTNAME = 2
/** Hard cap per (service, profile) so a huge catalog never stalls a check. */
const MAX_IPS_PER_PROFILE = 24

export interface AutoPickResult {
  /** service id → winning profile */
  autoProfiles: Record<string, string>
  /** How many auto services changed their profile. */
  changed: string[]
  /** Auto services with no profile that answered. */
  unresolved: string[]
}

function candidates(service: HostsService, profileId: string): string[] {
  const ips: string[] = []
  const seen = new Set<string>()
  for (const domain of service.domains ?? []) {
    const answers = domain.answers[profileId] ?? []
    let taken = 0
    for (const ip of answers) {
      if (taken >= IPS_PER_HOSTNAME) break
      if (seen.has(ip)) continue
      seen.add(ip)
      ips.push(ip)
      taken += 1
      if (ips.length >= MAX_IPS_PER_PROFILE) return ips
    }
  }
  return ips
}

/**
 * Pick a profile for every `auto` service.
 *
 * `probe` is injected so the caller decides between cached-only (fast toggle),
 * forced (explicit «Проверить адреса») and test doubles.
 */
export async function pickAutoProfiles(
  catalog: HostsCatalog,
  state: HostsState,
  probe: (ips: string[]) => Promise<Map<string, boolean>>
): Promise<AutoPickResult> {
  const autoProfiles: Record<string, string> = { ...(state.autoProfiles ?? {}) }
  const changed: string[] = []
  const unresolved: string[] = []

  const autoServices = catalog.services.filter(
    (service) =>
      service.kind === 'dns' && state.selection[service.id] === AUTO_PROFILE
  )
  if (autoServices.length === 0) return { autoProfiles, changed, unresolved }

  // One probe batch for all candidates: the cache is shared by address, so a
  // profile tried by several services is asked once per run.
  const perService = autoServices.map((service) => {
    const profileIds = profilesWithAnswers(catalog, service)
    const byProfile = new Map<string, string[]>()
    for (const profileId of profileIds) {
      byProfile.set(profileId, candidates(service, profileId))
    }
    return { service, profileIds, byProfile }
  })

  const allIps = [...new Set(perService.flatMap((item) => [...item.byProfile.values()].flat()))]
  const verdicts = allIps.length > 0 ? await probe(allIps) : new Map<string, boolean>()

  for (const { service, profileIds, byProfile } of perService) {
    const current = autoProfiles[service.id]
    let best: string | null = null
    let bestCovered = -1
    let bestAlive = -1
    for (const profileId of profileIds) {
      const candidate = byProfile.get(profileId) ?? []
      const candidateSet = new Set(candidate)
      const alive = candidate.filter((ip) => verdicts.get(ip) === true).length
      let covered = 0
      for (const domain of service.domains ?? []) {
        const answers = domain.answers[profileId] ?? []
        if (answers.some((ip) => candidateSet.has(ip) && verdicts.get(ip) === true)) {
          covered += 1
        }
      }
      // More covered hostnames wins; equal coverage prefers more live IPs and
      // then keeps the profile that was already chosen instead of flapping.
      const better =
        covered > bestCovered ||
        (covered === bestCovered && alive > bestAlive) ||
        (covered === bestCovered && alive === bestAlive && profileId === current)
      if (better) {
        bestCovered = covered
        bestAlive = alive
        best = profileId
      }
    }

    if (!best || bestCovered <= 0) {
      unresolved.push(service.id)
      continue
    }
    if (current !== best) changed.push(service.id)
    autoProfiles[service.id] = best
  }

  return { autoProfiles, changed, unresolved }
}
