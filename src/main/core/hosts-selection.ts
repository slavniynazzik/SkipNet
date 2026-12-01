/**
 * Selection resolution shared by the catalog state, the renderer and the
 * reachability planner.
 *
 * A DNS service can be switched to `auto`: SkipNet then picks the profile whose
 * addresses actually answered the reachability probe (`state.autoProfiles`).
 * Until that pick exists, the same deterministic fallback is used everywhere so
 * the UI, the managed block and the probe agree on what is selected.
 */

export const AUTO_PROFILE = 'auto'

export function hasAnswers(service: HostsService, profileId: string): boolean {
  if (!profileId) return false
  return (service.domains ?? []).some(
    (domain) => (domain.answers[profileId]?.length ?? 0) > 0
  )
}

export function profilesWithAnswers(
  catalog: HostsCatalog,
  service: HostsService
): string[] {
  return catalog.dnsProfiles
    .filter((profile) => hasAnswers(service, profile.id))
    .map((profile) => profile.id)
}

/**
 * Deterministic profile used when nothing was auto-picked yet.
 *
 * `preferred` (the user's global profile) wins only when it actually has
 * addresses for this service; otherwise the profile covering the most
 * hostnames is used, which is the same score the automatic picker uses.
 * Returns null when no profile has any answer at all.
 */
export function defaultProfileForService(
  catalog: HostsCatalog,
  service: HostsService,
  preferred?: string
): string | null {
  if (preferred && hasAnswers(service, preferred)) return preferred
  let best: string | null = null
  let bestCovered = -1
  for (const profile of catalog.dnsProfiles) {
    let covered = 0
    for (const domain of service.domains ?? []) {
      if ((domain.answers[profile.id]?.length ?? 0) > 0) covered += 1
    }
    if (covered > bestCovered) {
      bestCovered = covered
      best = profile.id
    }
  }
  return bestCovered > 0 ? best : null
}

/**
 * The concrete profile a service will render with, or null when the service is
 * off / has no usable addresses.
 */
export function resolveServiceProfile(
  catalog: HostsCatalog,
  service: HostsService,
  state: HostsState
): string | null {
  const value = state.selection[service.id]
  if (!value || value === 'off') return null
  if (service.kind === 'hosts') return value === 'hosts' ? 'hosts' : null

  const preferred = state.defaultDnsProfile
  if (value === AUTO_PROFILE) {
    const picked = state.autoProfiles?.[service.id]
    if (picked && hasAnswers(service, picked)) return picked
    return defaultProfileForService(catalog, service, preferred)
  }
  if (value === 'hosts') {
    return defaultProfileForService(catalog, service, preferred)
  }
  return value
}
