/**
 * "YouTube WS" mode introduced by Flowseal `zapret-discord-youtube` 2.0.0.
 *
 * The new zapret2 strategy engine can route `googlevideo` through a separate
 * WS profile that improves video buffering at the cost of speed. `service.bat`
 * reads the choice from `utils/youtube_ws.enabled` (`mode=<name>`), and
 * `general.bat` calls `service.bat load_youtube_ws` before spawning winws2.
 *
 * Important: the upstream default when the file is *missing* is
 * `ws-disorder`, so turning the feature off must write `mode=disabled` — never
 * delete the file. SkipNet mirrors the same four upstream modes.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { zapretBundleDir } from '../utils/dirs'
import { getAppConfig, patchAppConfig } from '../config'
import { detectZapretCore } from './zapret-core'

export type YoutubeWsMode = 'disabled' | 'ws-fake' | 'ws-disorder' | 'ws-disorder2'

export const YOUTUBE_WS_MODES: readonly YoutubeWsMode[] = [
  'disabled',
  'ws-fake',
  'ws-disorder',
  'ws-disorder2'
]

/** Same default `service.bat` uses when no settings file exists. */
export const DEFAULT_YOUTUBE_WS_MODE: YoutubeWsMode = 'ws-disorder'

export interface YoutubeWsSettings {
  mode: YoutubeWsMode
  enabled: boolean
  /** False on 1.x bundles — the feature only exists in zapret2. */
  supported: boolean
  /** True when `utils/youtube_ws.enabled` exists (the user/upstream chose a mode). */
  configured: boolean
  file: string
}

export interface SetYoutubeWsResult extends YoutubeWsSettings {
  /** False when the bundle cannot use the setting yet (it is still saved). */
  applied: boolean
}

export function youtubeWsFile(bundleDir: string = zapretBundleDir()): string {
  return path.join(bundleDir, 'utils', 'youtube_ws.enabled')
}

/** YouTube WS is only implemented by the zapret2 core (`winws2.exe`). */
export function isYoutubeWsSupported(bundleDir: string = zapretBundleDir()): boolean {
  return detectZapretCore(bundleDir) === 'winws2.exe'
}

export function isValidYoutubeWsMode(value: unknown): value is YoutubeWsMode {
  return typeof value === 'string' && (YOUTUBE_WS_MODES as readonly string[]).includes(value)
}

/** Parse `mode=<name>` from settings-file text, tolerating CRLF and whitespace. */
export function parseYoutubeWsMode(text: string): YoutubeWsMode | null {
  // Upstream's `findstr` loop keeps assigning, so the last valid `mode=` line
  // wins. Mirror that instead of trusting the first match.
  const re = /^\s*mode\s*=\s*([a-z0-9-]+)\s*$/gim
  let found: YoutubeWsMode | null = null
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const value = m[1].toLowerCase()
    if (isValidYoutubeWsMode(value)) found = value
  }
  return found
}

/** Parse `mode=<name>` from the settings file. */
function readFileMode(file: string): YoutubeWsMode | null {
  try {
    return parseYoutubeWsMode(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Effective settings. The file is authoritative (it can also be changed from
 * the upstream console); config is the fallback used when the file is absent
 * so SkipNet remembers a choice made before an update.
 */
export function getYoutubeWsSettings(
  zapret: ZapretConfig | undefined = undefined
): YoutubeWsSettings {
  const bundleDir = zapretBundleDir()
  const file = youtubeWsFile(bundleDir)
  const supported = isYoutubeWsSupported(bundleDir)
  const configured = existsSync(file)
  const fileMode = configured ? readFileMode(file) : null
  const configMode = isValidYoutubeWsMode(zapret?.youtubeWsMode) ? zapret?.youtubeWsMode : null
  // An existing but malformed file makes upstream fall back to `disabled`, so
  // reflect that instead of showing a mode the runtime is not using.
  const mode: YoutubeWsMode = configured
    ? fileMode ?? 'disabled'
    : configMode ?? DEFAULT_YOUTUBE_WS_MODE
  return { mode, enabled: mode !== 'disabled', supported, configured, file }
}

/**
 * Write `utils/youtube_ws.enabled` for the current bundle.
 *
 * Returns false (and touches nothing) on 1.x bundles that would only be
 * confused by an unknown file. `disabled` is written explicitly.
 */
export function applyYoutubeWsToBundle(settings: YoutubeWsSettings): boolean {
  if (!settings.supported) return false
  const file = settings.file
  mkdirSync(path.dirname(file), { recursive: true })
  // ASCII-only: the bundled .bat files are read with the OEM code page.
  writeFileSync(file, `mode=${settings.mode}\r\n`, 'ascii')
  return true
}

/** Validate, persist and (when possible) apply a YouTube WS mode change. */
export async function setYoutubeWsMode(mode: unknown): Promise<SetYoutubeWsResult> {
  if (!isValidYoutubeWsMode(mode)) {
    throw new Error('Неизвестный режим YouTube WS')
  }
  await patchAppConfig({ zapret: { youtubeWsMode: mode } })

  const cfg = await getAppConfig()
  const current = getYoutubeWsSettings(cfg.zapret)
  const next: YoutubeWsSettings = { ...current, mode, enabled: mode !== 'disabled' }
  const applied = applyYoutubeWsToBundle(next)
  return {
    ...getYoutubeWsSettings(cfg.zapret),
    mode,
    enabled: mode !== 'disabled',
    applied
  }
}
