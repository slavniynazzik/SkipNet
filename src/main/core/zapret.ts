import { spawn, spawnSync, ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import { existsSync, readdirSync, readFileSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from 'fs'
import path from 'path'
import AdmZip from 'adm-zip'
import { zapretBundleDir } from '../utils/dirs'
import { sysBin } from '../utils/sys-bin'
import { renameWithRetry } from '../utils/fs-retry'
import { hasReplacementChar, sameServiceImagePath } from '../utils/service-path'
import {
  ZAPRET_CORE_IMAGES,
  ZAPRET_VERSION_MARKER,
  hasZapret2Lua,
  isLegacyIpSetPlaceholder,
  isZapretCoreImage
} from './zapret-core'
import { applyYoutubeWsToBundle, getYoutubeWsSettings } from './zapret-youtube-ws'
import {
  enumerateOwnedProcessIdentities,
  isProcessAlive,
  killOwnedComponent
} from './process-kill'
import { parseTasklistCsv, trackProcess, untrackProcess } from './process-ownership'
import {
  checkArchiveBudget,
  resolveArchiveEntryPath,
  resolveArchiveVersion,
  safeArchiveRelativePath
} from './archive-path'
import { isWindowsServiceRunning } from './zapret-diagnostics'
import { getAppConfig } from '../config'
import { broadcast } from '../utils/broadcast'
import { applyGameFilterToBundle, getGameFilterSettings } from './zapret-settings'
import {
  collectComponentExecutableFiles,
  deleteManifest,
  readManifestOrNull,
  updateManifestEntries,
  verifyZapretBundle,
  writeManifestEntries
} from './binary-integrity'

export interface StrategyDescriptor {
  file: string
  title: string
  description: string
}

/**
 * User-owned files that a bundle update must never wipe.
 *
 * The updater swaps the whole `resources/zapret` tree, so without this list a
 * 2.0.0 install would reset the user's IPSet ranges, host exceptions, fake
 * selection and the YouTube WS / game-filter toggles to upstream defaults.
 * Paths are relative to the bundle root.
 */
const PRESERVED_BUNDLE_FILES = [
  'lists/ipset-all.txt',
  'lists/ipset-all.txt.backup',
  'lists/ipset-exclude-user.txt',
  'lists/list-general-user.txt',
  'lists/list-exclude-user.txt',
  'utils/game_filter.enabled',
  'utils/youtube_ws.enabled',
  'utils/check_updates.enabled',
  'bin/ACTIVE_DISCORD_UDP.bin',
  'bin/ACTIVE_GAME_UDP.bin'
] as const

/** Files worth keeping when the new archive no longer ships them. */
const PRESERVED_IF_MISSING = ['LICENSE.txt'] as const

/**
 * Copy the previous bundle's user files into the freshly extracted staging
 * directory. The new archive's versions are overwritten on purpose: these are
 * the user's choices, not upstream payload.
 */
function preserveBundleUserData(previousDir: string, stagingDir: string): string[] {
  if (!existsSync(previousDir)) return []
  const preserved: string[] = []
  const copy = (relative: string, overwrite: boolean): void => {
    const source = path.join(previousDir, ...relative.split('/'))
    const destination = path.join(stagingDir, ...relative.split('/'))
    if (!existsSync(source)) return
    if (!overwrite && existsSync(destination)) return
    // 1.9.0 shipped upstream's placeholder IP list; it is not a user choice.
    // Keep the freshly extracted bundle's real list instead of restoring it.
    if (relative === 'lists/ipset-all.txt' && existsSync(destination)) {
      try {
        if (isLegacyIpSetPlaceholder(readFileSync(source, 'utf-8'))) return
      } catch {
        /* unreadable: fall through and preserve as before */
      }
    }
    mkdirSync(path.dirname(destination), { recursive: true })
    copyFileSync(source, destination)
    preserved.push(relative)
  }
  for (const relative of PRESERVED_BUNDLE_FILES) copy(relative, true)
  for (const relative of PRESERVED_IF_MISSING) copy(relative, false)
  return preserved
}

let child: ChildProcess | null = null
let status: CoreStatus = { state: 'stopped' }

function log(type: ControllerLog['type'], payload: string): void {
  broadcast('log', {
    time: Date.now(),
    type,
    source: 'zapret',
    payload
  } satisfies ControllerLog)
}

function setStatus(next: Partial<CoreStatus>): void {
  status = { ...status, ...next }
  broadcast('zapret:status', status)
}

export function getZapretStatus(): CoreStatus {
  return status
}

/**
 * Scan zapretBundleDir() for `general*.bat` and extract the first
 * one-line REM/rem comment as a description. Returns an empty array
 * if the bundle isn't present yet.
 */
export function listStrategies(): StrategyDescriptor[] {
  const dir = zapretBundleDir()
  if (!existsSync(dir)) return []
  const out: StrategyDescriptor[] = []
  for (const f of readdirSync(dir)) {
    if (!/^general.*\.bat$/i.test(f)) continue
    const full = path.join(dir, f)
    let description = ''
    try {
      const head = readFileSync(full, 'utf-8').split(/\r?\n/).slice(0, 10)
      for (const line of head) {
        const m = line.match(/^\s*(?:::|REM)\s*(.+)$/i)
        if (m) { description = m[1].trim(); break }
      }
    } catch { /* noop */ }
    out.push({
      file: f,
      title: f.replace(/\.bat$/i, ''),
      description
    })
  }
  return out.sort((a, b) => a.title.localeCompare(b.title))
}

export interface InstallZapretArchiveOptions {
  /**
   * Release version the archive was downloaded for. Used when the archive
   * cannot be identified from its top-level folder, so the version marker is
   * written inside the same install transaction instead of in a second step.
   */
  expectedVersion?: string
}

export function installZapretArchive(
  zipBytes: Uint8Array,
  options: InstallZapretArchiveOptions = {}
): Promise<{ strategies: number; installedVersion?: string }> {
  // Hold the operation lock for the whole install: a Start/Stop IPC landing
  // while `resources/zapret` is renamed away would otherwise fail or spawn
  // from a half-written tree. The impl calls `stopZapretImpl` directly so it
  // does not re-enter this (non-reentrant) lock.
  return withLock(async () => {
    await preemptStrategyTest()
    return installZapretArchiveImpl(zipBytes, options)
  })
}

async function installZapretArchiveImpl(
  zipBytes: Uint8Array,
  options: InstallZapretArchiveOptions
): Promise<{ strategies: number; installedVersion?: string }> {
  if (!zipBytes || zipBytes.length === 0) {
    throw new Error('Пустой архив')
  }

  // Validate the archive *before* touching the running bypass: a corrupt or
  // incomplete archive must not tear down a working WinDivert setup.
  let zip: AdmZip
  try {
    zip = new AdmZip(Buffer.from(zipBytes))
  } catch (e) {
    throw new Error(`Не удалось прочитать архив: ${e instanceof Error ? e.message : String(e)}`)
  }

  const entries = zip.getEntries()
  const normalize = (n: string): string => n.replace(/\\/g, '/')

  const generalEntry = entries.find(
    (e) => !e.isDirectory && /(^|\/)general\.bat$/i.test(normalize(e.entryName))
  )
  if (!generalEntry) {
    throw new Error('Архив не содержит general.bat — это не сборка Zapret')
  }

  // The strategy path becomes the root prefix for every other entry. Validate
  // it before it is used as a string prefix, so a crafted `../general.bat`
  // cannot make the installer treat traversal entries as in-bundle files.
  const generalPath = safeArchiveRelativePath(normalize(generalEntry.entryName))
  if (!generalPath) {
    throw new Error('Архив содержит небезопасный путь к general.bat')
  }
  const rootPrefix = generalPath.includes('/')
    ? generalPath.slice(0, generalPath.lastIndexOf('/') + 1)
    : ''

  const entryNames = new Set(
    entries
      .filter((e) => !e.isDirectory)
      .map((e) => safeArchiveRelativePath(normalize(e.entryName)))
      .filter((name): name is string => !!name)
      .map((name) => name.toLowerCase())
  )

  // Validate the whole payload before stopping the running bypass. A malicious
  // or corrupt archive must not take down a working WinDivert setup.
  const filesToExtract: Array<{ entry: AdmZip.IZipEntry; rel: string }> = []
  let declaredTotalBytes = 0
  for (const e of entries) {
    if (e.isDirectory) continue
    const name = normalize(e.entryName)
    // Reject an unsafe name even when it would be skipped by the prefix
    // filter: a `C:/...` or `..` entry is never valid in a bundle.
    if (!safeArchiveRelativePath(name)) {
      throw new Error(`Архив содержит небезопасный путь: ${e.entryName}`)
    }
    if (rootPrefix && !name.startsWith(rootPrefix)) continue
    const rel = name.slice(rootPrefix.length)
    if (!rel) continue
    const safeRel = safeArchiveRelativePath(rel)
    if (!safeRel) {
      throw new Error(`Архив содержит небезопасный путь: ${e.entryName}`)
    }
    const declaredBytes = Number(e.header.size)
    declaredTotalBytes += Number.isFinite(declaredBytes) && declaredBytes > 0 ? declaredBytes : 0
    const budgetError = checkArchiveBudget({
      entryBytes: Number.isFinite(declaredBytes) ? declaredBytes : Number.NaN,
      totalBytes: declaredTotalBytes,
      entries: filesToExtract.length
    })
    if (budgetError) {
      throw new Error(`Архив превышает безопасные лимиты распаковки (${budgetError})`)
    }
    filesToExtract.push({ entry: e, rel: safeRel })
  }

  const recordedVersion = resolveArchiveVersion(rootPrefix, options.expectedVersion)

  const hasBin = ZAPRET_CORE_IMAGES.some((image) =>
    entryNames.has(`${rootPrefix}bin/${image}`.toLowerCase())
  )
  if (!hasBin) {
    throw new Error('Архив повреждён или неполный: не найден bin/winws.exe или bin/winws2.exe')
  }
  const hasWinws2 = entryNames.has(`${rootPrefix}bin/winws2.exe`.toLowerCase())
  if (hasWinws2) {
    const hasLua = ['blobs.lua', 'zapret-lib.lua', 'zapret-antidpi.lua'].every((name) =>
      entryNames.has(`${rootPrefix}lua/${name}`.toLowerCase())
    )
    if (!hasLua) {
      throw new Error(
        'Архив zapret2 повреждён: отсутствуют Lua-скрипты lua/blobs.lua, lua/zapret-lib.lua и lua/zapret-antidpi.lua'
      )
    }
  }

  const dest = zapretBundleDir()
  const resourcesRoot = path.dirname(dest)

  // Sweep leftovers from an earlier update whose cleanup was blocked by an AV
  // handle. Only our own uniquely-named sibling directories are touched.
  try {
    for (const name of readdirSync(resourcesRoot)) {
      if (/^zapret\.(staging|previous)-/i.test(name)) {
        try {
          rmSync(path.join(resourcesRoot, name), { recursive: true, force: true })
        } catch {
          /* locked by AV — leave it for the next run */
        }
      }
    }
  } catch {
    /* resources unreadable — continue, the swap will surface a real error */
  }

  // Stop a running core before touching the bundle directory; locked files on
  // Windows would otherwise make the swap fail with EBUSY. The tracked status
  // can be stale (orphan from a crashed session), so also probe the table.
  if (
    status.state === 'running' ||
    status.state === 'starting' ||
    (await isWinwsRunning())
  ) {
    try { await stopZapretImpl() } catch { /* best-effort */ }
  }
  // An orphan that appeared between the probe above and the kill would keep
  // both the .exe and the WinDivert .sys locked. One more kill makes the
  // sc delete safe.
  if (await isWinwsRunning()) {
    try { await killWinws() } catch { /* best-effort */ }
  }

  if (process.platform === 'win32') {
    for (const name of WINDIVERT_SERVICE_NAMES) {
      try { spawnSync(sysBin('sc.exe'), ['stop', name], { windowsHide: true, timeout: 3000 }) } catch { /* noop */ }
    }
    // `sc stop` is asynchronous; wait (bounded) for STOPPED before deleting so
    // the driver image is actually released.
    await waitForServicesStopped(WINDIVERT_SERVICE_NAMES)
    for (const name of WINDIVERT_SERVICE_NAMES) {
      try { spawnSync(sysBin('sc.exe'), ['delete', name], { windowsHide: true, timeout: 3000 }) } catch { /* noop */ }
    }
    detectedWinDivertSvc = null
    // Give the SCM a beat to actually release the .sys file handle.
    await new Promise((r) => setTimeout(r, 400))
  }

  // Extract into a sibling staging directory and only swap it into place once
  // every file is written. The previous bundle must survive a failed extract
  // (disk full, AV lock, corrupt entry) — deleting it first leaves Zapret
  // unstartable until the user reinstalls.
  // Random name: a pre-created `resources\zapret.staging` junction could
  // otherwise make rmSync delete an unrelated directory (the app is elevated).
  const staging = `${dest}.staging-${randomUUID()}`
  mkdirSync(staging, { recursive: true })

  let written = 0
  let extractedBytes = 0
  let preserved: string[] = []
  try {
    for (const { entry: e, rel } of filesToExtract) {
      // Resolve + containment check is authoritative: absolute/drive/UNC
      // names and any remaining `..` are rejected here even if the pre-scan
      // and extraction disagree about separators.
      const out = resolveArchiveEntryPath(staging, rel)
      if (!out) {
        throw new Error(`Архив содержит небезопасный путь: ${e.entryName}`)
      }
      const data = e.getData()
      const nextTotal = extractedBytes + data.length
      const budgetError = checkArchiveBudget({
        entryBytes: data.length,
        totalBytes: nextTotal,
        entries: written
      })
      if (budgetError) {
        throw new Error(`Архив превышает безопасные лимиты распаковки (${budgetError})`)
      }
      mkdirSync(path.dirname(out), { recursive: true })
      writeFileSync(out, data)
      extractedBytes = nextTotal
      written++
    }

    // Keep the user's lists, fake selection and toggles across the swap.
    preserved = preserveBundleUserData(dest, staging)

    // zapret2 loads Lua from `lua/`; without it the first Start would fail.
    if (hasWinws2 && !hasZapret2Lua(staging)) {
      throw new Error(
        'Архив zapret2 повреждён: отсутствуют Lua-скрипты lua/blobs.lua, lua/zapret-lib.lua и lua/zapret-antidpi.lua'
      )
    }

    // The archive ships `check_updates.enabled`; restore the user's choice
    // even when the previous bundle had the file removed.
    try {
      const cfg = await getAppConfig()
      if (cfg.zapret?.checkUpdates === false) {
        rmSync(path.join(staging, 'utils', 'check_updates.enabled'), { force: true })
      }
    } catch {
      /* config unavailable — keep the archive default */
    }

    const startWrapperRe = /start\s+"zapret:\s*%~n0"\s+\/min\s+/gi
    for (const f of readdirSync(staging)) {
      if (!/^general.*\.bat$/i.test(f)) continue
      const full = path.join(staging, f)
      try {
        const before = readFileSync(full, 'utf-8')
        // Node replaces invalid bytes with U+FFFD instead of throwing, so a
        // non-UTF-8 .bat would be silently corrupted by the rewrite. Skip it:
        // upstream ships chcp 65001, and a fork's encoding is not ours to fix.
        if (before.includes('\uFFFD')) continue
        const after = before.replace(startWrapperRe, '')
        if (after !== before) writeFileSync(full, after, 'utf-8')
      } catch { /* best-effort patch — bad encoding etc. */ }
    }
  } catch (e) {
    try { rmSync(staging, { recursive: true, force: true }) } catch { /* noop */ }
    throw e
  }

  // Swap the freshly extracted bundle into place. Keep the old one until the
  // new one is at its final path, then delete it best-effort.
  const previous = `${dest}.previous-${randomUUID()}`
  const hadPrevious = existsSync(dest)
  if (hadPrevious) {
    try {
      await renameWithRetry(dest, previous)
    } catch (e) {
      try { rmSync(staging, { recursive: true, force: true }) } catch { /* noop */ }
      throw new Error(
        `Не удалось заменить старый бандл Zapret: ${e instanceof Error ? e.message : String(e)}`
      )
    }
  }
  try {
    await renameWithRetry(staging, dest)
  } catch (e) {
    // Roll the old bundle back so the app keeps working.
    if (hadPrevious) {
      try { await renameWithRetry(previous, dest) } catch { /* noop */ }
    }
    try { rmSync(staging, { recursive: true, force: true }) } catch { /* noop */ }
    throw new Error(
      `Не удалось установить бандл Zapret: ${e instanceof Error ? e.message : String(e)}`
    )
  }

  // Re-hash the freshly installed payload and persist the manifest BEFORE the
  // old bundle is deleted. If hashing/verification fails, restore the previous
  // bundle and manifest so the next start keeps working instead of hitting a
  // fail-closed integrity error.
  const previousManifest = readManifestOrNull(resourcesRoot)
  try {
    const files = collectComponentExecutableFiles(resourcesRoot, dest)
    updateManifestEntries(resourcesRoot, files)
    verifyZapretBundle(dest)
    // Record the version in the same transaction as the verified files. The
    // updater prefers this marker over `config.yaml`, so a crash after the
    // directory swap can never leave a stale "already installed" claim.
    if (recordedVersion) {
      writeFileSync(path.join(dest, ZAPRET_VERSION_MARKER), `${recordedVersion}\n`)
    }
  } catch (e) {
    try { rmSync(dest, { recursive: true, force: true }) } catch { /* noop */ }
    if (hadPrevious) {
      try { await renameWithRetry(previous, dest) } catch { /* noop */ }
    }
    if (previousManifest) {
      try { writeManifestEntries(resourcesRoot, previousManifest) } catch { /* noop */ }
    } else {
      deleteManifest(resourcesRoot)
    }
    throw new Error(
      `Не удалось проверить целостность нового бандла Zapret: ${e instanceof Error ? e.message : String(e)}`
    )
  }

  if (hadPrevious) {
    try { rmSync(previous, { recursive: true, force: true }) } catch { /* noop */ }
  }

  const list = listStrategies()
  log(
    'info',
    `Zapret bundle installed: ${written} files, ${list.length} strategies` +
      (preserved.length ? `, preserved ${preserved.length} user files` : '') +
      (recordedVersion ? `, version ${recordedVersion}` : '')
  )
  return { strategies: list.length, installedVersion: recordedVersion }
}

// Serialise start/stop/restart so concurrent IPC invocations cannot race.
let opLock: Promise<void> = Promise.resolve()
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = opLock.then(fn, fn)
  opLock = next.then(() => undefined, () => undefined)
  return next
}

export function withZapretLock<T>(fn: () => Promise<T>): Promise<T> {
  return withLock(fn)
}

/**
 * The strategy tester shares winws.exe with the normal Start/Stop controls but
 * must not hold the operation lock for the whole sweep (CA5: 4–6 minutes of a
 * frozen UI). Instead it registers a cancellable session; Start/Stop ask it to
 * stop and wait (bounded) before taking over winws.exe.
 */
export interface StrategyTestSession {
  /** Ask the tester to stop its current strategy and persist a report. */
  abort: () => void
  /** Resolves once the tester has killed its own child and left the loop. */
  done: Promise<void>
}

let strategyTestSession: StrategyTestSession | null = null

export function registerStrategyTestSession(session: StrategyTestSession): void {
  strategyTestSession = session
}

export function unregisterStrategyTestSession(session: StrategyTestSession): void {
  if (strategyTestSession === session) strategyTestSession = null
}

/** Upper bound for waiting on a pre-empted sweep; it should be much faster. */
const STRATEGY_TEST_PREEMPT_TIMEOUT_MS = 3_000

async function preemptStrategyTest(): Promise<void> {
  const session = strategyTestSession
  if (!session) return
  session.abort()
  await Promise.race([
    session.done,
    new Promise<void>((resolve) => setTimeout(resolve, STRATEGY_TEST_PREEMPT_TIMEOUT_MS))
  ])
}

export function startZapret(): Promise<void> {
  return withLock(async () => {
    await preemptStrategyTest()
    await startZapretImpl()
  })
}
export function stopZapret(): Promise<void> {
  return withLock(async () => {
    await preemptStrategyTest()
    await stopZapretImpl()
  })
}

/** Kill any orphan Zapret core (`winws.exe`/`winws2.exe`) we own. */
export function killWinws(): Promise<void> {
  return killOwnedComponent('zapret', [...ZAPRET_CORE_IMAGES]).then((pids) => {
    if (pids.length > 0) log('info', `stopped zapret core (pids: ${pids.join(', ')})`)
  })
}

/**
 * Find the PID of a Zapret core running from our resources tree and remember
 * it, so the health loop can probe that exact process instead of the process
 * table.
 */
async function adoptOwnedWinwsPid(): Promise<number | null> {
  try {
    const owned = await enumerateOwnedProcessIdentities([...ZAPRET_CORE_IMAGES])
    for (const entry of owned) {
      // Record the real creation time (not the adoption moment) so R-12 can
      // prove this PID is still the same process when a stop arrives.
      trackProcess(entry.pid, entry.imagePath, 'zapret', entry.creationTime ?? Date.now())
    }
    return owned[0]?.pid ?? null
  } catch {
    return null
  }
}

/**
 * WinDivert service candidate names. Different zapret forks register
 * the driver under slightly different identifiers; we try them in order.
 * The first match is remembered in `detectedWinDivertSvc` to save on
 * repeated `sc query` calls during status checks.
 */
const WINDIVERT_SERVICE_NAMES = [
  'WinDivert',
  'windivert',
  'WinDivert64',
  'windivert64',
  'WinDivert14',
  'windivert14'
] as const
let detectedWinDivertSvc: string | null = null

interface ScQueryResult {
  exists: boolean
  state: 'running' | 'stopped' | 'start_pending' | 'stop_pending' | 'unknown'
  binaryPath: string | null
}

/** Run `sc query` + `sc qc` for a single service name. */
function scQueryOne(name: string): ScQueryResult {
  const q = spawnSync(sysBin('sc.exe'), ['query', name], { windowsHide: true, timeout: 2000, encoding: 'utf8' })
  if (q.status !== 0 || !q.stdout) return { exists: false, state: 'unknown', binaryPath: null }
  // `sc.exe` localises the field label (STATE / СОСТОЯНИЕ / …) but keeps the
  // numeric state and the English RUNNING token. Match the value only so the
  // status is correct on non-English Windows too.
  const stateMatch =
    q.stdout.match(/STATE\s*:\s*\d+\s+(\w+)/i) ??
    q.stdout.match(/:\s*\d+\s+([A-Z_]+)\s*$/im)
  const stateRaw = (stateMatch?.[1] ?? '').toLowerCase()
  const state: ScQueryResult['state'] =
    stateRaw === 'running' ? 'running' :
    stateRaw === 'stopped' ? 'stopped' :
    stateRaw === 'start_pending' ? 'start_pending' :
    stateRaw === 'stop_pending' ? 'stop_pending' : 'unknown'
  // `sc qc` exposes BINARY_PATH_NAME — needed so we can detect a stale
  // registration pointing at a previous install directory. The label is
  // localised, so fall back to the first path that ends in `.sys`.
  const qc = spawnSync(sysBin('sc.exe'), ['qc', name], { windowsHide: true, timeout: 2000, encoding: 'utf8' })
  const pathMatch =
    qc.stdout?.match(/BINARY_PATH_NAME\s*:\s*(.+)$/im) ??
    qc.stdout?.match(/:\s*([A-Za-z]:\\.*?\.sys)\s*$/im)
  return {
    exists: true,
    state,
    binaryPath: pathMatch?.[1].trim() ?? null
  }
}

/** Lightweight `sc query` state probe used while waiting for STOPPED. */
function scServiceState(name: string): ScQueryResult['state'] {
  const q = spawnSync(sysBin('sc.exe'), ['query', name], {
    windowsHide: true,
    timeout: 2000,
    encoding: 'utf8'
  })
  if (q.status !== 0 || !q.stdout) return 'unknown'
  const raw = (
    q.stdout.match(/STATE\s*:\s*\d+\s+(\w+)/i)?.[1] ??
    q.stdout.match(/:\s*\d+\s+([A-Z_]+)\s*$/im)?.[1] ??
    ''
  ).toLowerCase()
  return raw === 'running'
    ? 'running'
    : raw === 'stopped'
      ? 'stopped'
      : raw === 'start_pending'
        ? 'start_pending'
        : raw === 'stop_pending'
          ? 'stop_pending'
          : 'unknown'
}

/**
 * `sc stop` returns before the driver is actually unloaded. Poll (bounded)
 * until every service is STOPPED/absent so a following `sc delete` and the
 * directory swap do not race a mapped `WinDivert*.sys`.
 */
async function waitForServicesStopped(
  names: readonly string[],
  timeoutMs = 2_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const pending = names.some((name) => {
      const state = scServiceState(name)
      return state === 'running' || state === 'start_pending' || state === 'stop_pending'
    })
    if (!pending || Date.now() >= deadline) return
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** Find a registered WinDivert service (if any) and cache the winning name. */
function findWinDivertService(): { name: string; info: ScQueryResult } | null {
  const ordered = detectedWinDivertSvc
    ? [detectedWinDivertSvc, ...WINDIVERT_SERVICE_NAMES.filter((n) => n !== detectedWinDivertSvc)]
    : [...WINDIVERT_SERVICE_NAMES]
  for (const name of ordered) {
    const info = scQueryOne(name)
    if (info.exists) {
      detectedWinDivertSvc = name
      return { name, info }
    }
  }
  return null
}

/**
 * Pre-flight for Zapret: make sure WinDivert is loaded and ready BEFORE we
 * spawn winws.exe. Two failure modes we actively guard against:
 *
 *  1. Service registered but pointing at a stale path (user reinstalled
 *     SkipNet to a different folder, or the resources/ layout changed).
 *     Detected by comparing `BINARY_PATH_NAME` to the current .sys location.
 *     Fix: `sc delete` so winws.exe re-registers on demand.
 *
 *  2. Service registered but stopped (previous SkipNet quit ran `sc stop`).
 *     Fix: `sc start` it ourselves — this is synchronous from our process,
 *     so we avoid the SCM-is-busy race that used to hit winws.exe at boot.
 *
 * Returns silently on success; throws with a user-facing message on hard
 * failure so the caller can surface it through the Zapret status card.
 */
export function ensureWinDivertReady(): void {
  const bundle = zapretBundleDir()
  // Possible .sys locations across forks — pick whichever one actually
  // exists on disk so `sc create` (if needed) points at a real file.
  const sysCandidates = [
    path.join(bundle, 'bin', 'WinDivert64.sys'),
    path.join(bundle, 'bin', 'WinDivert.sys'),
    path.join(bundle, 'WinDivert64.sys'),
    path.join(bundle, 'WinDivert.sys')
  ]
  const expectedSys = sysCandidates.find((p) => existsSync(p))

  const svc = findWinDivertService()
  if (!svc) {
    log('info', 'WinDivert service not registered — winws.exe will register it')
    return
  }

  // Stale-path detection: the service points at a .sys that no longer
  // exists (old install folder was wiped). Wipe the registration so
  // winws.exe can re-create it at the current path.
  //
  // L1: compare only the file name, not the full path. `sc qc` is decoded with
  // the console OEM code page; on a Cyrillic install path the output contains
  // U+FFFD and never matches. Treating that as "stale" made us run
  // `sc stop` + `sc delete` and rebuild WinDivert on every single start. A
  // lossy path is *unknown*, so keep the registration.
  if (expectedSys && svc.info.binaryPath && hasReplacementChar(svc.info.binaryPath)) {
    log(
      'warn',
      'WinDivert service path could not be decoded (OEM code page) — keeping the registration'
    )
  } else if (expectedSys && svc.info.binaryPath) {
    const registered = svc.info.binaryPath.replace(/^\\\?\?\\/, '')
    if (!sameServiceImagePath(registered, expectedSys) || !existsSync(registered)) {
      log('warn', `WinDivert service points at stale path: ${svc.info.binaryPath}; re-registering`)
      spawnSync(sysBin('sc.exe'), ['stop', svc.name], { windowsHide: true, timeout: 2000 })
      spawnSync(sysBin('sc.exe'), ['delete', svc.name], { windowsHide: true, timeout: 2000 })
      detectedWinDivertSvc = null
      return
    }
  }

  // Service exists and path looks right. Start it synchronously so the
  // driver is live BEFORE winws.exe tries to use it.
  if (svc.info.state !== 'running') {
    log('info', `starting WinDivert service (${svc.name}, was ${svc.info.state})`)
    const r = spawnSync(sysBin('sc.exe'), ['start', svc.name], { windowsHide: true, timeout: 5000, encoding: 'utf8' })
    if (r.status !== 0) {
      // 1056 = service already running — benign race; anything else is a
      // hard failure worth surfacing.
      const alreadyRunning = /1056/.test(r.stdout ?? '') || /1056/.test(r.stderr ?? '')
      if (!alreadyRunning) {
        log('error', `sc start ${svc.name} failed: ${(r.stdout || r.stderr || '').trim()}`)
      }
    }
  }
}

/**
 * Is a Zapret core running?
 *
 * - with `pid`: liveness of that exact tracked PID (C7) — no image lookup;
 * - without: process-table probe over both `winws.exe` (1.x) and `winws2.exe`
 *   (2.x). This is used for orphan detection only; it never authorises a kill
 *   (a kill enumerates paths and checks ownership instead).
 */
export function isWinwsRunning(pid?: number): Promise<boolean> {
  if (pid) return isProcessAlive(pid)
  return new Promise((resolve) => {
    const p = spawn(
      sysBin('tasklist.exe'),
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true }
    )
    let out = ''
    p.stdout?.on('data', (b) => { out += b.toString() })
    p.on('exit', () =>
      resolve(parseTasklistCsv(out).some((entry) => isZapretCoreImage(entry.imageName)))
    )
    p.on('error', () => resolve(false))
  })
}

let stopRequested = false
// Set when start() has already decided on a terminal error status and is
// tearing the child down. The child's `exit` event must not overwrite that
// error with a generic "stopped".
let exitStatusSuppressed = false

/**
 * Health signals derived from winws.exe's own stdout. winws is the
 * authoritative source of truth on whether WinDivert actually loaded —
 * `sc query` is unreliable (modern WinDivert versions register the service
 * under version-suffixed names, or use unique per-session names). We trust
 * winws's logs instead.
 */
let winwsHealth: 'unknown' | 'capturing' | 'failed' = 'unknown'
let winwsLastError: string | null = null

function resetWinwsHealth(): void {
  winwsHealth = 'unknown'
  winwsLastError = null
}

function ingestWinwsLine(raw: string): void {
  // "windivert initialized. capture is started." — definitive success.
  // Variants from older Flowseal builds: "WinDivert: ok", "loaded".
  if (/windivert\s+initialized|capture\s+is\s+started|windivert.*\bok\b/i.test(raw)) {
    winwsHealth = 'capturing'
    return
  }
  // Hard failures we want to surface to the user instead of leaving
  // the UI sitting on "starting" until the 7-second timeout expires.
  if (
    /windivert.*failed|windivertopen.*failed|driver.*not.*loaded|access\s+is\s+denied|requires.*admin/i.test(raw)
  ) {
    winwsHealth = 'failed'
    winwsLastError = raw.trim()
  }
}

async function startZapretImpl(): Promise<void> {
  if (child) return
  const cfg = await getAppConfig()
  const z = cfg.zapret
  if (!z || !z.activeStrategy) {
    throw new Error('no active zapret strategy configured')
  }
  const dir = zapretBundleDir()
  // `activeStrategy` is a plain file name from `listStrategies()`. Reject
  // anything with a directory component so a corrupted/tampered config can
  // never make us spawn an arbitrary elevated `.bat` outside the bundle.
  const strategy = z.activeStrategy
  if (path.basename(strategy) !== strategy || !/^general.*\.bat$/i.test(strategy)) {
    setStatus({ state: 'error', lastError: `invalid strategy: ${strategy}` })
    log('error', `invalid strategy: ${strategy}`)
    throw new Error(`invalid zapret strategy: ${strategy}`)
  }
  const batPath = path.join(dir, strategy)
  if (!existsSync(batPath)) {
    setStatus({ state: 'error', lastError: `strategy not found: ${batPath}` })
    log('error', `strategy not found: ${batPath}`)
    throw new Error(`zapret strategy not found: ${batPath}`)
  }

  // Fail closed: never hand an unverified .bat to `cmd /c`. The manifest
  // lives in the bundled resources tree (admin-only when installed), so a
  // medium-integrity process cannot swap winws.exe/WinDivert/*.bat underneath
  // an elevated launch.
  try {
    verifyZapretBundle(dir)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    setStatus({ state: 'error', lastError: msg, pid: undefined })
    log('error', msg)
    throw new Error(msg)
  }

  // S3: BFE (Base Filtering Engine) is a hard dependency of WinDivert — winws
  // cannot open the driver without it. Without this preflight we spent the full
  // 7-second health window on a start that could never succeed.
  if (process.platform === 'win32' && !isWindowsServiceRunning('BFE')) {
    const msg = 'Служба BFE отключена — WinDivert не сможет перехватывать трафик'
    setStatus({ state: 'error', lastError: msg, pid: undefined })
    log('error', msg)
    throw new Error(msg)
  }

  setStatus({ state: 'starting', startedAt: Date.now(), lastError: undefined })
  log('info', `launching: ${batPath}`)
  stopRequested = false
  exitStatusSuppressed = false

  // general.bat reads game_filter.enabled during launch, so make sure the
  // runtime file reflects the current UI settings before spawning.
  try {
    applyGameFilterToBundle(getGameFilterSettings(z))
  } catch (e) {
    log('warn', `game filter file not written: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Flowseal 2.0+ reads `utils/youtube_ws.enabled` through service.bat. Write
  // the user's choice before the strategy starts; no-op on 1.x bundles.
  try {
    applyYoutubeWsToBundle(getYoutubeWsSettings(z))
  } catch (e) {
    log('warn', `youtube ws file not written: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Only kill stale winws.exe if one actually exists — saves ~150ms at
  // autostart on a fresh boot when there's nothing to clean up. WinDivert
  // is loaded on first .bat run, so we want the spawn ASAP.
  if (await isWinwsRunning()) {
    log('info', 'stale winws.exe detected — cleaning up')
    await killWinws()
  }

  ensureWinDivertReady()
  resetWinwsHealth()

  // .bat files were patched at install time to drop `start /min`, so winws.exe
  // is now a direct child of cmd — no visible window, no taskbar icon, and
  // the whole tree can be killed via taskkill /F /T /PID.
  const proc = spawn(sysBin('cmd.exe'), ['/c', batPath], {
    cwd: dir,
    windowsHide: true,
    detached: false,
    env: {
      ...process.env,
      // Skip the .bat's network update check — it can hang for several
      // seconds on cold-boot autostart while DNS/network is initialising.
      NO_UPDATE_CHECK: '1'
    }
  })
  child = proc
  trackProcess(proc.pid, sysBin('cmd.exe'), 'zapret')
  proc.stdout?.on('data', (buf) => {
    const s = buf.toString()
    log('info', s.trimEnd())
    for (const line of s.split(/\r?\n/)) ingestWinwsLine(line)
  })
  proc.stderr?.on('data', (buf) => {
    const s = buf.toString()
    log('warn', s.trimEnd())
    for (const line of s.split(/\r?\n/)) ingestWinwsLine(line)
  })
  proc.on('error', (err) => {
    log('error', `child error: ${err.message}`)
    untrackProcess(proc.pid)
    if (child !== proc) return
    setStatus({ state: 'error', lastError: err.message })
    child = null
  })
  proc.on('exit', (code, signal) => {
    log('info', `zapret exited code=${code} signal=${signal ?? 'none'}`)
    untrackProcess(proc.pid)
    // A late exit from an older cmd.exe must not overwrite the status of the
    // currently running instance (or null out its `child` reference).
    const isCurrent = child === proc
    if (isCurrent) child = null
    if (exitStatusSuppressed) {
      exitStatusSuppressed = false
      return
    }
    if (!isCurrent) return
    if (stopRequested) {
      setStatus({ state: 'stopped', pid: undefined, lastError: undefined })
    } else {
      setStatus({
        state: code === 0 || signal === 'SIGTERM' ? 'stopped' : 'error',
        pid: undefined,
        lastError: code && code !== 0 ? `Zapret core exited with code ${code}` : undefined
      })
    }
  })

  // C7: probe our own process once per 500 ms. The launcher PID is tracked at
  // spawn; once winws.exe appears we adopt its PID and check that exact process.
  // The image-name probe below is a fallback for the first iterations only.
  let trackedWinwsPid: number | null = null
  const deadline = Date.now() + 7000
  while (Date.now() < deadline) {
    if (!child) return   // cmd already died — exit handler will set error

    if (winwsHealth === 'failed') {
      log('error', `Zapret core reported a fatal error: ${winwsLastError ?? '(no detail)'}`)
      // Tear the child down before reporting: if it were left alive the next
      // start would see `child !== null` and silently do nothing. Clearing the
      // suppression flag afterwards is safe because `child` is already null,
      // so the late `exit` event fails the `isCurrent` check and cannot
      // overwrite this error.
      await killWinws()
      child = null
      exitStatusSuppressed = false
      setStatus({
        state: 'error',
        pid: undefined,
        lastError:
          winwsLastError ??
          'WinDivert не загрузился. Запустите SkipNet от администратора и попробуйте снова.'
      })
      return
    }

    if (winwsHealth === 'capturing') {
      // Resolve our own winws.exe PID the first time the health signal arrives.
      if (!trackedWinwsPid) trackedWinwsPid = await adoptOwnedWinwsPid()
      const alive = trackedWinwsPid
        ? await isWinwsRunning(trackedWinwsPid)
        : await isWinwsRunning()
      if (alive) {
        setStatus({ state: 'running', pid: trackedWinwsPid ?? child.pid })
        log('info', `Zapret core is capturing (${Date.now() - (status.startedAt ?? Date.now())}ms)`)
        return
      }
    }

    await new Promise((r) => setTimeout(r, 500))
  }

  if (child && (trackedWinwsPid ? await isWinwsRunning(trackedWinwsPid) : await isWinwsRunning())) {
    const pid = trackedWinwsPid ?? (await adoptOwnedWinwsPid()) ?? child.pid
    setStatus({ state: 'running', pid })
    log('warn', 'Zapret core is up but no health signal seen in 7s — assuming OK')
    return
  }

  // 7 s without a health signal: give up and *unwrap* the state. Before CA4
  // this branch left `child` set, so every later Start hit `if (child) return`
  // and Zapret stayed dead until the app was restarted.
  await killWinws()
  child = null
  exitStatusSuppressed = false
  setStatus({
    state: 'error',
    lastError: 'Ядро Zapret не запустилось за 7с — запустите приложение от администратора'
  })
  log('error', 'Zapret core did not appear — check admin rights / antivirus')
}

async function stopZapretImpl(): Promise<void> {
  stopRequested = true
  setStatus({ state: 'stopping', lastError: undefined })

  // C7: kill only the PIDs we tracked (launcher cmd tree + adopted winws.exe).
  // The owned-path fallback inside `killOwnedComponent` covers an orphan left
  // by a previous crash, but never a winws.exe from another installation.
  await killWinws()
  child = null
  await new Promise((r) => setTimeout(r, 150))
  setStatus({ state: 'stopped', pid: undefined, lastError: undefined })
  log('info', 'zapret stopped')
}

export async function restartZapret(): Promise<void> {
  await stopZapret()
  await new Promise((r) => setTimeout(r, 500))
  await startZapret()
}
