/**
 * Persisted selections for the hosts editor.
 *
 * The catalog is immutable data; this file stores which services are enabled
 * and which DNS profile each one uses. It lives next to the rest of SkipNet's
 * user data so a catalog update never touches the user's choices.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import path from 'node:path'
import { dataDir } from '../utils/dirs'
import { renameWithRetry } from '../utils/fs-retry'
import { appLog } from '../utils/app-logger'
import {
  hashHostsContent,
  importLegacySelection,
  parseEditorBlock
} from './hosts-render'
import {
  AUTO_PROFILE,
  defaultProfileForService,
  hasAnswers,
  profilesWithAnswers
} from './hosts-selection'

const STATE_FILE = 'hosts-state.json'

const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i

export function hostsStatePath(): string {
  return path.join(dataDir(), STATE_FILE)
}

export function defaultHostsState(catalog: HostsCatalog): HostsState {
  const defaultProfile = catalog.dnsProfiles.length > 0 ? AUTO_PROFILE : ''

  const selection: Record<string, HostsSelection> = {}
  for (const service of catalog.services) selection[service.id] = 'off'

  return {
    version: 1,
    catalogVersion: catalog.meta.version,
    selection,
    defaultDnsProfile: defaultProfile,
    adobeBlock: false
  }
}

/**
 * Reconcile an arbitrary persisted state with the current catalog:
 * unknown services are ignored, new services default to off, and selections
 * that do not make sense for the service kind are normalised.
 */
export function normalizeHostsState(input: unknown, catalog: HostsCatalog): HostsState {
  const base = defaultHostsState(catalog)
  if (!input || typeof input !== 'object') return base

  const raw = input as Partial<HostsState>
  const profileIds = new Set(catalog.dnsProfiles.map((profile) => profile.id))
  const defaultProfile =
    raw.defaultDnsProfile === AUTO_PROFILE ||
    (typeof raw.defaultDnsProfile === 'string' && profileIds.has(raw.defaultDnsProfile))
      ? raw.defaultDnsProfile
      : base.defaultDnsProfile

  const selection: Record<string, HostsSelection> = {}
  for (const service of catalog.services) {
    const value = raw.selection?.[service.id]
    if (service.kind === 'hosts') {
      selection[service.id] = value === 'hosts' ? 'hosts' : 'off'
    } else {
      // A DNS service cannot use the pinned-address mode. `auto` is kept as is:
      // the picked profile lives in `autoProfiles` and is re-evaluated by the
      // reachability check. A profile with no answers for this service would
      // render an empty entry set, so it falls back to a usable one.
      const wasEnabled = typeof value === 'string' && value !== 'off'
      if (!wasEnabled) {
        selection[service.id] = 'off'
      } else if (value === AUTO_PROFILE && profilesWithAnswers(catalog, service).length > 0) {
        selection[service.id] = AUTO_PROFILE
      } else if (
        typeof value === 'string' &&
        profileIds.has(value) &&
        hasAnswers(service, value)
      ) {
        selection[service.id] = value
      } else {
        selection[service.id] =
          defaultProfileForService(catalog, service, defaultProfile) ?? 'off'
      }
    }
  }

  const autoProfiles: Record<string, string> = {}
  if (
    raw.autoProfiles &&
    typeof raw.autoProfiles === 'object' &&
    !Array.isArray(raw.autoProfiles)
  ) {
    for (const service of catalog.services) {
      if (service.kind !== 'dns') continue
      const picked = (raw.autoProfiles as Record<string, unknown>)[service.id]
      if (
        typeof picked === 'string' &&
        profileIds.has(picked) &&
        hasAnswers(service, picked)
      ) {
        autoProfiles[service.id] = picked
      }
    }
  }

  const skippedIps = Array.isArray(raw.skippedIps)
    ? [
        ...new Set(
          raw.skippedIps
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.trim())
            .filter((value) => value.length > 0 && isIP(value) === 4)
        )
      ]
    : []

  // Verified overrides are IPv4 only: mixing A and AAAA pins makes clients
  // prefer IPv6 on networks where it is broken, which is exactly the
  // "everything hangs" symptom we are trying to remove.
  const resolvedIps: Record<string, string[]> = {}
  if (raw.resolvedIps && typeof raw.resolvedIps === 'object' && !Array.isArray(raw.resolvedIps)) {
    for (const [hostname, value] of Object.entries(raw.resolvedIps as Record<string, unknown>)) {
      const host = hostname.trim().toLowerCase()
      if (!HOSTNAME_RE.test(host) || !Array.isArray(value)) continue
      const ips = [
        ...new Set(
          value
            .filter((ip): ip is string => typeof ip === 'string')
            .map((ip) => ip.trim())
            .filter((ip) => isIP(ip) === 4)
        )
      ].slice(0, 4)
      if (ips.length > 0) resolvedIps[host] = ips
    }
  }

  const restoreSelection: Record<string, HostsSelection> = {}
  if (
    raw.restoreSelection &&
    typeof raw.restoreSelection === 'object' &&
    !Array.isArray(raw.restoreSelection)
  ) {
    for (const service of catalog.services) {
      const value = (raw.restoreSelection as Record<string, unknown>)[service.id]
      if (typeof value !== 'string' || value === 'off') continue
      if (service.kind === 'hosts') {
        if (value === 'hosts') restoreSelection[service.id] = 'hosts'
      } else if (value === AUTO_PROFILE || profileIds.has(value)) {
        restoreSelection[service.id] = value
      }
    }
  }

  return {
    version: 1,
    catalogVersion: catalog.meta.version,
    selection,
    defaultDnsProfile: defaultProfile,
    autoProfiles: Object.keys(autoProfiles).length > 0 ? autoProfiles : undefined,
    autoCheckedAt:
      typeof raw.autoCheckedAt === 'string' ? raw.autoCheckedAt : undefined,
    adobeBlock: raw.adobeBlock === true,
    skippedIps,
    resolvedIps,
    resolvedAt: typeof raw.resolvedAt === 'string' ? raw.resolvedAt : undefined,
    restoreSelection,
    appliedAt: typeof raw.appliedAt === 'string' ? raw.appliedAt : undefined,
    renderedHash: typeof raw.renderedHash === 'string' ? raw.renderedHash : undefined
  }
}

export function loadHostsState(catalog: HostsCatalog): HostsState {
  const file = hostsStatePath()
  try {
    if (!existsSync(file)) return defaultHostsState(catalog)
    const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as unknown
    return normalizeHostsState(parsed, catalog)
  } catch (e) {
    console.warn(
      `[hosts-state] ${e instanceof Error ? e.message : String(e)} - using defaults`
    )
    return defaultHostsState(catalog)
  }
}

export interface LoadHostsStateOptions {
  /**
   * Current bytes of the system hosts file. Used only to rebuild a corrupt
   * state file; recovery never writes the hosts file.
   */
  hostsContent?: string
  /** Injected clock for tests. */
  now?: () => Date
  /** Injected reader so a transient I/O error can be exercised in tests. */
  readText?: (file: string) => string
}

/**
 * Errors that mean "the file is there but Windows would not give it to us",
 * as opposed to "the bytes are not valid JSON". Renaming a perfectly good
 * state file because Defender held it for a moment would lose the user's
 * selection, so these are surfaced as a warning instead of a recovery.
 */
function isTransientReadError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return (
    code === 'EPERM' ||
    code === 'EACCES' ||
    code === 'EBUSY' ||
    code === 'EMFILE' ||
    code === 'ENFILE' ||
    code === 'EAGAIN'
  )
}

function corruptStatePath(file: string, now: () => Date): string {
  const stamp = now().toISOString().replace(/[:.]/g, '-')
  const base = file.replace(/\.json$/i, '')
  return `${base}.corrupt-${stamp}.json`
}

/**
 * Move the unparseable state aside and rebuild the selection from the managed
 * block that is currently on disk. Falling back to `defaultHostsState` (the old
 * behaviour) silently switched every service off even though the user's pins
 * were still present in the hosts file.
 *
 * Recovery is read-only with respect to `hosts`: the rebuilt state is written
 * only after the corrupt file has been moved out of the way, so a failed move
 * cannot destroy the evidence.
 */
async function recoverCorruptState(
  catalog: HostsCatalog,
  file: string,
  options: LoadHostsStateOptions
): Promise<{ state: HostsState; recovery: HostsStateRecovery }> {
  const now = options.now ?? (() => new Date())
  const corruptPath = corruptStatePath(file, now)
  let moved = false
  try {
    await renameWithRetry(file, corruptPath)
    moved = true
  } catch (e) {
    appLog(
      'warn',
      `hosts-state: не удалось переместить повреждённый файл — ${
        e instanceof Error ? e.message : String(e)
      }`
    )
  }

  const base = defaultHostsState(catalog)
  const hostsContent = options.hostsContent ?? ''
  const pairs = hostsContent ? parseEditorBlock(hostsContent) : []
  const imported = pairs.length > 0
    ? importLegacySelection(catalog, pairs, base.defaultDnsProfile)
    : {}
  const recoveredFromHosts = Object.keys(imported).length > 0

  // `renderedHash` is only set when the selection actually came from the file:
  // it tells `buildStatus` that the current hosts content is the baseline, so a
  // later change is still reported as an external edit.
  const state: HostsState = recoveredFromHosts
    ? {
        ...base,
        selection: { ...base.selection, ...imported },
        renderedHash: hashHostsContent(hostsContent)
      }
    : base

  const location = moved ? ` Файл сохранён как «${path.basename(corruptPath)}».` : ''
  const warning = recoveredFromHosts
    ? 'Состояние hosts повреждено и восстановлено по блоку в файле hosts.' +
      location +
      ' Проверьте выбор сервисов и нажмите «Применить».'
    : 'Состояние hosts повреждено; подходящего блока в файле hosts нет — ' +
      'выбор сервисов сброшен к значениям по умолчанию.' +
      location

  if (moved) {
    // Persist the rebuilt state so the next start (and the next IPC call)
    // sees it instead of falling back to defaults. The hosts file is untouched.
    try {
      await saveHostsState(state)
    } catch (e) {
      appLog(
        'warn',
        `hosts-state: восстановленное состояние не сохранено — ${
          e instanceof Error ? e.message : String(e)
        }`
      )
    }
  }

  appLog('warn', `hosts-state: ${warning}`)
  return {
    state,
    recovery: { recovered: true, warning, corruptPath: moved ? corruptPath : undefined }
  }
}

/**
 * Async variant used by the hosts editor: recovers a corrupt state file as a
 * side effect and reports what happened so the UI can show a banner.
 *
 * A transient read failure (AV/indexer holding `hosts-state.json`) does not
 * count as corruption: the file is left untouched and defaults are returned
 * with a `readWarning` instead.
 */
export async function loadHostsStateRecovering(
  catalog: HostsCatalog,
  options: LoadHostsStateOptions = {}
): Promise<{ state: HostsState; recovery?: HostsStateRecovery; readWarning?: string }> {
  const file = hostsStatePath()
  const readText = options.readText ?? ((target: string) => readFileSync(target, 'utf8'))
  if (!existsSync(file)) return { state: defaultHostsState(catalog) }

  let raw: string
  try {
    raw = readText(file)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT') return { state: defaultHostsState(catalog) }
    if (isTransientReadError(e)) {
      const warning =
        'Не удалось прочитать файл состояния hosts (файл занят другим процессом). ' +
        'Показан выбор по умолчанию; существующий файл не изменён — повторите позже.'
      appLog(
        'warn',
        `hosts-state: ${e instanceof Error ? e.message : String(e)} — чтение отложено`
      )
      return { state: defaultHostsState(catalog), readWarning: warning }
    }
    return recoverCorruptState(catalog, file, options)
  }

  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown
    return { state: normalizeHostsState(parsed, catalog) }
  } catch {
    return recoverCorruptState(catalog, file, options)
  }
}

export async function saveHostsState(state: HostsState): Promise<void> {
  const target = hostsStatePath()
  const tmp = `${target}.${randomUUID()}.tmp`
  try {
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx'
    })
    // AV/indexer handles make Windows fail with EPERM/EBUSY briefly; retrying
    // is what keeps "настройки hosts не сохраняются" from happening on those
    // machines (CA7).
    await renameWithRetry(tmp, target)
  } catch (e) {
    try {
      await unlink(tmp)
    } catch {
      /* noop */
    }
    throw new Error(
      `Не удалось сохранить настройки hosts: ${e instanceof Error ? e.message : String(e)}`
    )
  }
}
