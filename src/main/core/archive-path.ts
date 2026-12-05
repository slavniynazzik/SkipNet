/**
 * Safe extraction rules for component archives.
 *
 * Archive entry names are attacker-controlled in the threat model (a
 * compromised upstream release, a mirror that swaps bytes before the digest is
 * checked, or a corrupted download). The installer runs elevated, so an entry
 * such as `C:/Windows/System32/evil.dll` or `../../outside.txt` must never
 * escape the staging directory, even when it is written by `AdmZip`.
 *
 * The helpers here are pure and unit-testable without an Electron runtime.
 * Kept separate from `zapret.ts` so the rules can be reused by any future
 * archive installer.
 */

import path from 'node:path'

/** Hard ceilings for one archive extraction. A real Zapret bundle is ~5 MB. */
export const MAX_ARCHIVE_ENTRIES = 20_000
export const MAX_ARCHIVE_ENTRY_BYTES = 64 * 1024 * 1024
export const MAX_ARCHIVE_TOTAL_BYTES = 512 * 1024 * 1024

export type ArchiveBudgetError =
  | 'entry-count'
  | 'entry-size'
  | 'total-size'

/**
 * Validate a budget update before writing the next entry.
 *
 * `entryBytes` is the size of the current entry, `totalBytes` is the running
 * total including it, and `entries` is the number of files already written.
 */
export function checkArchiveBudget(input: {
  entryBytes: number
  totalBytes: number
  entries: number
}): ArchiveBudgetError | null {
  if (!Number.isFinite(input.entries) || input.entries >= MAX_ARCHIVE_ENTRIES) {
    return 'entry-count'
  }
  if (!Number.isFinite(input.entryBytes) || input.entryBytes > MAX_ARCHIVE_ENTRY_BYTES) {
    return 'entry-size'
  }
  if (!Number.isFinite(input.totalBytes) || input.totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
    return 'total-size'
  }
  return null
}

/**
 * Normalise and validate an archive-relative path.
 *
 * Returns a forward-slash path without leading `./` or empty segments, or
 * `null` when the entry is unsafe:
 *  - empty / NUL-containing;
 *  - POSIX or Windows absolute (`/foo`, `\\server\share`, `C:\foo`);
 *  - drive-letter or alternate-data-stream style (`C:foo`, `file:stream`);
 *  - contains a `..` segment;
 *  - resolves to the extraction root itself.
 */
export function safeArchiveRelativePath(value: string): string | null {
  if (typeof value !== 'string') return null
  if (!value || value.includes('\0')) return null
  const normalized = value.replace(/\\/g, '/')
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized)) return null
  if (/^[a-zA-Z]:/.test(normalized)) return null

  const segments: string[] = []
  for (const segment of normalized.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') return null
    // A colon in any segment is either a drive prefix or an NTFS ADS.
    if (segment.includes(':')) return null
    segments.push(segment)
  }
  if (segments.length === 0) return null
  return segments.join('/')
}

/**
 * Resolve `relativePath` below `stagingDir`, refusing escapes.
 *
 * The containment check is the authoritative guard: even if a platform treats
 * a path as relative in a surprising way, the resolved file must stay strictly
 * inside the staging directory.
 */
export function resolveArchiveEntryPath(
  stagingDir: string,
  relativePath: string
): string | null {
  const safe = safeArchiveRelativePath(relativePath)
  if (!safe) return null
  const root = path.resolve(stagingDir)
  const target = path.resolve(root, ...safe.split('/'))
  if (target === root) return null
  if (!target.startsWith(root + path.sep)) return null
  return target
}

/**
 * Pick the version to record in the bundle's `.skipnet-version` marker.
 *
 * The archive's top-level folder is preferred (`zapret-discord-youtube-1.7.7/`
 * → `1.7.7`). When the archive is unpacked at the root or uses a custom prefix,
 * the release tag the download was requested for is used instead. Anything that
 * is not a plain numeric version is ignored, so a hostile tag cannot inject
 * arbitrary text into the marker/config.
 */
const VERSION_RE = /^\d+(?:\.\d+){1,3}(?:[-+][\w.]+)?$/

export function resolveArchiveVersion(
  rootPrefix: string,
  expectedVersion?: string
): string | undefined {
  const inferred = rootPrefix.match(/zapret-discord-youtube-(.+?)\/?$/i)?.[1]?.trim()
  if (inferred && VERSION_RE.test(inferred)) return inferred
  const expected = expectedVersion?.trim()
  if (expected && VERSION_RE.test(expected)) return expected
  return undefined
}
