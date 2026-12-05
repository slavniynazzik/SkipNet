import path from 'node:path'
import {
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_ARCHIVE_TOTAL_BYTES,
  checkArchiveBudget,
  resolveArchiveEntryPath,
  resolveArchiveVersion,
  safeArchiveRelativePath
} from '../src/main/core/archive-path'

describe('safeArchiveRelativePath', () => {
  it('accepts normal archive entries', () => {
    expect(safeArchiveRelativePath('bin/winws.exe')).toBe('bin/winws.exe')
    expect(safeArchiveRelativePath('zapret-discord-youtube-1.7.7/bin/winws.exe')).toBe(
      'zapret-discord-youtube-1.7.7/bin/winws.exe'
    )
  })

  it('normalises separators and removes redundant ./ segments', () => {
    expect(safeArchiveRelativePath('.\\lists\\ipset-all.txt')).toBe('lists/ipset-all.txt')
    expect(safeArchiveRelativePath('./a/./b')).toBe('a/b')
  })

  it('rejects empty, NUL-containing and root-only entries', () => {
    expect(safeArchiveRelativePath('')).toBeNull()
    expect(safeArchiveRelativePath('a\0b')).toBeNull()
    expect(safeArchiveRelativePath('.')).toBeNull()
    expect(safeArchiveRelativePath('./')).toBeNull()
  })

  it('rejects POSIX absolute and rooted entries', () => {
    expect(safeArchiveRelativePath('/etc/passwd')).toBeNull()
    expect(safeArchiveRelativePath('\\Windows\\System32\\evil.dll')).toBeNull()
  })

  it('rejects Windows absolute, drive-letter and UNC entries', () => {
    expect(safeArchiveRelativePath('C:/Windows/System32/evil.dll')).toBeNull()
    expect(safeArchiveRelativePath('C:\\Windows\\System32\\evil.dll')).toBeNull()
    expect(safeArchiveRelativePath('C:evil.dll')).toBeNull()
    expect(safeArchiveRelativePath('\\\\server\\share\\evil.dll')).toBeNull()
    expect(safeArchiveRelativePath('\\\\?\\C:\\Windows\\evil.dll')).toBeNull()
  })

  it('rejects parent traversal in any position', () => {
    expect(safeArchiveRelativePath('../evil.bat')).toBeNull()
    expect(safeArchiveRelativePath('a/../../evil.bat')).toBeNull()
    expect(safeArchiveRelativePath('a/..\\evil.bat')).toBeNull()
  })

  it('rejects NTFS alternate-data-stream style names', () => {
    expect(safeArchiveRelativePath('bin/winws.exe:evil')).toBeNull()
  })
})

describe('resolveArchiveEntryPath', () => {
  const staging = path.resolve('C:', 'SkipNet', 'zapret.staging-test')

  it('resolves a normal entry strictly inside the staging directory', () => {
    const out = resolveArchiveEntryPath(staging, 'bin/winws.exe')
    expect(out).toBe(path.join(staging, 'bin', 'winws.exe'))
    expect(out?.startsWith(staging + path.sep)).toBe(true)
  })

  it('refuses every escaping entry', () => {
    for (const rel of [
      '../evil.bat',
      'C:/Windows/evil.bat',
      'C:\\Windows\\evil.bat',
      '/Windows/evil.bat',
      '\\\\server\\share\\evil.bat'
    ]) {
      expect(resolveArchiveEntryPath(staging, rel)).toBeNull()
    }
  })
})

describe('checkArchiveBudget', () => {
  it('accepts a bundle well below the ceilings', () => {
    expect(checkArchiveBudget({ entryBytes: 5 * 1024 * 1024, totalBytes: 5 * 1024 * 1024, entries: 76 })).toBeNull()
  })

  it('rejects too many entries', () => {
    expect(
      checkArchiveBudget({ entryBytes: 1, totalBytes: 1, entries: MAX_ARCHIVE_ENTRIES })
    ).toBe('entry-count')
  })

  it('rejects a single oversized entry', () => {
    expect(
      checkArchiveBudget({
        entryBytes: MAX_ARCHIVE_ENTRY_BYTES + 1,
        totalBytes: MAX_ARCHIVE_ENTRY_BYTES + 1,
        entries: 1
      })
    ).toBe('entry-size')
  })

  it('rejects an oversized total', () => {
    expect(
      checkArchiveBudget({
        entryBytes: 1,
        totalBytes: MAX_ARCHIVE_TOTAL_BYTES + 1,
        entries: 1
      })
    ).toBe('total-size')
  })

  it('rejects non-finite sizes', () => {
    expect(checkArchiveBudget({ entryBytes: Number.NaN, totalBytes: 1, entries: 0 })).toBe(
      'entry-size'
    )
  })
})

describe('resolveArchiveVersion', () => {
  it('infers the version from the upstream top-level folder', () => {
    expect(resolveArchiveVersion('zapret-discord-youtube-1.7.7/')).toBe('1.7.7')
  })

  it('falls back to the expected release version for custom prefixes', () => {
    expect(resolveArchiveVersion('custom-bundle/', '2.0.0')).toBe('2.0.0')
    expect(resolveArchiveVersion('', '1.10.4')).toBe('1.10.4')
  })

  it('ignores non-semver tags and unsafe folder names', () => {
    expect(resolveArchiveVersion('', 'latest')).toBeUndefined()
    expect(resolveArchiveVersion('', '../2.0.0')).toBeUndefined()
    expect(resolveArchiveVersion('zapret-discord-youtube-evil/')).toBeUndefined()
    expect(resolveArchiveVersion('')).toBeUndefined()
  })
})
