/**
 * Zapret core detection.
 *
 * Flowseal's `zapret-discord-youtube` 2.0.0 moved from the original zapret
 * core (`winws.exe`) to zapret2 (`winws2.exe`) and added Lua filter scripts.
 * SkipNet bundles 1.10.4 but must be able to install and run either bundle:
 *
 *  - `winws.exe`  — zapret 1.x, strategies are plain `.bat` command lines;
 *  - `winws2.exe` — zapret2, strategies load `lua/*.lua` before their rules.
 *
 * Everything that enumerates, kills or verifies the core goes through this
 * module so a future upstream rename only has to touch one list.
 */

import { existsSync } from 'fs'
import path from 'path'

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
