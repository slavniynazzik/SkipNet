/**
 * One-click "Flowseal" preset shared by the hosts page and its unit test.
 *
 * Ids are stable across catalog releases. Enabling only writes addresses to the
 * system hosts file; it never happens on its own — the user must press the
 * button and confirm the edit.
 */

export const FLOWSEAL_SERVICE_IDS = ['hosts.discord', 'hosts.flowseal_discord_voice'] as const

export function flowsealServicesToEnable(
  services: ReadonlyArray<{ id: string }>,
  selection: Record<string, HostsSelection> | undefined
): string[] {
  const present = new Set(services.map((service) => service.id))
  return FLOWSEAL_SERVICE_IDS.filter((id) => {
    if (!present.has(id)) return false
    const current = selection?.[id]
    return !current || current === 'off'
  })
}
