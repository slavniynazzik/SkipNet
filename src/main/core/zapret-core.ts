/**
 * Zapret core detection.
 *
 * Flowseal's `zapret-discord-youtube` 2.0.0 moved from the original zapret
 * core (`winws.exe`) to zapret2 (`winws2.exe`) and added Lua filter scripts.
 * SkipNet now bundles 2.0.0 but must be able to install and run either bundle:
 *
 *  - `winws.exe`  — zapret 1.x, strategies are plain `.bat` command lines;
 *  - `winws2.exe` — zapret2, strategies load `lua/*.lua` before their rules.
 *
 * Everything that enumerates, kills or verifies the core goes through this
 * module so a future upstream rename only has to touch one list.
 */

import { existsSync, readFileSync } from 'fs'
import path from 'path'

/** Last 1.x bundle SkipNet shipped, used when config claims 2.x but only winws.exe exists. */
export const LAST_ZAPRET_1X_VERSION = '1.10.4'

/**
 * Written into the bundle root after every install and shipped inside the
 * packaged bundle. It lets the updater read the *actual* installed version
 * instead of trusting `config.yaml` — an app update replaces `resources/zapret`
 * and would otherwise leave a stale 2.x version behind a 1.x core, blocking
 * every future Zapret update.
 */
export const ZAPRET_VERSION_MARKER = '.skipnet-version'

/**
 * Upstream 2.0.0 ships `lists/ipset-all.txt` as a one-line documentation
 * placeholder (a reserved TEST-NET-3 address), and SkipNet 1.9.0 installed
 * exactly that file. Preserving it as "user data" on the next in-app Zapret
 * update would keep `Loaded 1 ip/subnets` forever, so the updater recognises it
 * and lets the new bundle's real list win. Any other content is user data and
 * is still preserved.
 */
export const LEGACY_IPSET_PLACEHOLDER = '203.0.113.113/32'

export function isLegacyIpSetPlaceholder(text: string): boolean {
  return text.trim() === LEGACY_IPSET_PLACEHOLDER
}

/** Every known core executable name, newest first. */
export const ZAPRET_CORE_IMAGES = ['winws2.exe', 'winws.exe'] as const

export type ZapretCoreImage = (typeof ZAPRET_CORE_IMAGES)[number]

/** Case-insensitive check for a process/tasklist image name. */
export function isZapretCoreImage(image: string | undefined | null): boolean {
  const value = (image ?? '').trim().toLowerCase()
  return (ZAPRET_CORE_IMAGES as readonly string[]).includes(value)
}

/**
 * Pick the core that is actually present in `bundleDir`.
 *
 * `winws2.exe` wins when both exist because that is the bundle's declared
 * generation; the strategy `.bat` is still the authority on which binary runs.
 * Returns `null` for a missing/partial bundle.
 */
export function detectZapretCore(bundleDir: string): ZapretCoreImage | null {
  for (const image of ZAPRET_CORE_IMAGES) {
    if (existsSync(path.join(bundleDir, 'bin', image))) return image
  }
  return null
}

/** Absolute path of the detected core, or `null`. */
export function zapretCorePath(bundleDir: string): string | null {
  const image = detectZapretCore(bundleDir)
  return image ? path.join(bundleDir, 'bin', image) : null
}

/**
 * Human-readable generation label used in logs and the UI. Kept short because
 * it can be rendered next to a version number.
 */
export function zapretCoreLabel(bundleDir: string): 'zapret2' | 'zapret' | null {
  const image = detectZapretCore(bundleDir)
  if (!image) return null
  return image === 'winws2.exe' ? 'zapret2' : 'zapret'
}

/**
 * zapret2 needs its Lua engine scripts. A 2.0+ archive without them cannot
 * start, so the installer treats that as a corrupt archive instead of letting
 * the first Start fail with a cryptic `lua-init` error.
 *
 * `general.bat` lists all three in order; `blobs.lua` is loaded first.
 */
export function hasZapret2Lua(bundleDir: string): boolean {
  const luaDir = path.join(bundleDir, 'lua')
  if (!existsSync(luaDir)) return false
  return (
    existsSync(path.join(luaDir, 'blobs.lua')) &&
    existsSync(path.join(luaDir, 'zapret-lib.lua')) &&
    existsSync(path.join(luaDir, 'zapret-antidpi.lua'))
  )
}

/** Read the installer-written version marker, or `null` when absent/invalid. */
export function readZapretBundleVersion(bundleDir: string): string | null {
  try {
    const raw = readFileSync(path.join(bundleDir, ZAPRET_VERSION_MARKER), 'utf-8').trim()
    return /^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/.test(raw) ? raw : null
  } catch {
    return null
  }
}

function majorOf(version: string): number {
  const match = /^(\d+)/.exec(version.trim())
  return match ? Number.parseInt(match[1], 10) : 0
}

/**
 * Pick the version to report for the bundle that is actually on disk.
 *
 * `config.yaml` is the source of truth only while it agrees with the files.
 * An app update (NSIS) replaces `resources/zapret` wholesale but leaves the
 * user's config untouched, so a stale `installedVersion: 2.x` in front of a
 * 1.x core would otherwise tell the updater "already up to date" and hide
 * every 2.x feature (zapret2, YouTube WS, new strategies) forever.
 *
 * Order: installer marker → config, sanity-checked against the detected core
 * → bundled default.
 */
export function resolveInstalledVersion(
  cfgInstalled: string | undefined,
  bundleDir: string,
  bundledVersion: string
): string {
  const marker = readZapretBundleVersion(bundleDir)
  if (marker) return marker

  const raw = (cfgInstalled ?? '').trim()
  const core = detectZapretCore(bundleDir)

  if (core === 'winws.exe') {
    // zapret2 is the only 2.x core; a 2.x claim here is stale config.
    return raw && majorOf(raw) < 2 ? raw : LAST_ZAPRET_1X_VERSION
  }
  if (core === 'winws2.exe') {
    return raw && majorOf(raw) >= 2 ? raw : bundledVersion
  }
  return raw || bundledVersion
}
