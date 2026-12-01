/**
 * DNS-profile selection helpers for the hosts page.
 *
 * The catalog only carries answers for a subset of (service, profile) pairs.
 * A profile with zero answers would render an empty managed block, so it must
 * never become the default; and a `<select>` whose `value` is not among its
 * options silently displays the first option instead of the real state.
 */

export const AUTO_PROFILE_ID = 'auto'

/** Synthetic option for "SkipNet picks the profile that opens the resource". */
export const AUTO_PROFILE: HostsDnsProfile = {
  id: AUTO_PROFILE_ID,
  name: 'Авто (подобрать)',
  order: -999
}

export function hasAnswers(service: HostsService, profileId: string): boolean {
  return (service.domains ?? []).some((domain) => (domain.answers[profileId]?.length ?? 0) > 0)
}

/** True when at least one profile has addresses for this service. */
export function hasAnyAnswers(service: HostsService): boolean {
  return (service.domains ?? []).some((domain) =>
    Object.values(domain.answers).some((ips) => ips.length > 0)
  )
}

/** Synthetic option for "DNS service enabled but no usable profile". */
export const OFF_PROFILE: HostsDnsProfile = { id: 'off', name: 'Нет профиля', order: 0 }

/**
 * Initial profile used when the user enables a DNS service.
 *
 * `auto` is the default: SkipNet probes the profiles and keeps the one whose
 * addresses answer. Falls back to `'off'` when no profile has addresses for
 * this service instead of returning `profiles[0]`.
 */
export function defaultProfileFor(
  service: HostsService,
  profiles: HostsDnsProfile[],
  preferred?: string
): string {
  if (service.kind !== 'dns') return 'hosts'
  if (preferred === AUTO_PROFILE_ID && hasAnyAnswers(service)) return AUTO_PROFILE_ID
  if (preferred && hasAnswers(service, preferred)) return preferred
  if (hasAnyAnswers(service)) return AUTO_PROFILE_ID
  return profiles.find((profile) => hasAnswers(service, profile.id))?.id ?? 'off'
}

/**
 * Options for the per-service profile picker.
 *
 * `auto` is always offered first; then the profiles that have answers for this
 * service (every profile when none do). The current value is always inserted:
 * a stored profile that has no answers (or `'off'`) stays visible.
 */
export function profileOptionsFor(
  service: HostsService,
  profiles: HostsDnsProfile[],
  selected: string
): HostsDnsProfile[] {
  const usable = profiles.filter((profile) => hasAnswers(service, profile.id))
  const options = usable.length > 0 ? [...usable] : [...profiles]

  if (selected !== 'off' && options.length > 0) options.unshift(AUTO_PROFILE)

  if (!selected || selected === 'off') {
    if (!options.some((profile) => profile.id === 'off')) options.unshift(OFF_PROFILE)
    return options
  }
  if (!options.some((profile) => profile.id === selected)) {
    const stored = profiles.find((profile) => profile.id === selected)
    options.unshift(stored ?? { id: selected, name: selected, order: 0 })
  }
  return options
}
