import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LAST_ZAPRET_1X_VERSION,
  LEGACY_IPSET_PLACEHOLDER,
  ZAPRET_CORE_IMAGES,
  ZAPRET_VERSION_MARKER,
  detectZapretCore,
  hasZapret2Lua,
  isLegacyIpSetPlaceholder,
  isZapretCoreImage,
  readZapretBundleVersion,
  resolveInstalledVersion,
  zapretCoreLabel,
  zapretCorePath
} from '@main/core/zapret-core'

let root: string

function makeBundle(files: string[]): string {
  root = mkdtempSync(path.join(os.tmpdir(), 'skipnet-core-'))
  for (const relative of files) {
    const file = path.join(root, ...relative.split('/'))
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, 'x')
  }
  return root
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

describe('isZapretCoreImage', () => {
  it('matches both generations case-insensitively', () => {
    expect(isZapretCoreImage('winws.exe')).toBe(true)
    expect(isZapretCoreImage('WINWS2.EXE')).toBe(true)
    expect(isZapretCoreImage('winws3.exe')).toBe(false)
    expect(isZapretCoreImage('')).toBe(false)
    expect(isZapretCoreImage(undefined)).toBe(false)
  })
})

describe('detectZapretCore', () => {
  it('detects the 1.x core', () => {
    const dir = makeBundle(['bin/winws.exe'])
    expect(detectZapretCore(dir)).toBe('winws.exe')
    expect(zapretCoreLabel(dir)).toBe('zapret')
    expect(zapretCorePath(dir)).toBe(path.join(dir, 'bin', 'winws.exe'))
  })

  it('detects the 2.x core and prefers it when both exist', () => {
    const dir = makeBundle(['bin/winws.exe', 'bin/winws2.exe'])
    expect(detectZapretCore(dir)).toBe('winws2.exe')
    expect(zapretCoreLabel(dir)).toBe('zapret2')
  })

  it('returns null for a partial bundle', () => {
    const dir = makeBundle(['bin/WinDivert64.sys'])
    expect(detectZapretCore(dir)).toBeNull()
    expect(zapretCoreLabel(dir)).toBeNull()
    expect(zapretCorePath(dir)).toBeNull()
  })

  it('lists winws2 before winws', () => {
    expect(ZAPRET_CORE_IMAGES).toEqual(['winws2.exe', 'winws.exe'])
  })
})

describe('hasZapret2Lua', () => {
  it('requires the three core Lua scripts', () => {
    const only = makeBundle(['lua/zapret-lib.lua'])
    expect(hasZapret2Lua(only)).toBe(false)
    expect(
      hasZapret2Lua(
        makeBundle(['lua/blobs.lua', 'lua/zapret-lib.lua', 'lua/zapret-antidpi.lua'])
      )
    ).toBe(true)
  })

  it('is false when lua/ is missing', () => {
    expect(hasZapret2Lua(makeBundle(['bin/winws2.exe']))).toBe(false)
  })
})

describe('bundle version marker', () => {
  it('reads a valid marker and ignores malformed ones', () => {
    const dir = makeBundle(['bin/winws2.exe'])
    writeFileSync(path.join(dir, ZAPRET_VERSION_MARKER), '2.0.0\n')
    expect(readZapretBundleVersion(dir)).toBe('2.0.0')

    writeFileSync(path.join(dir, ZAPRET_VERSION_MARKER), 'not-a-version')
    expect(readZapretBundleVersion(dir)).toBeNull()
  })

  it('returns null when the marker is absent', () => {
    expect(readZapretBundleVersion(makeBundle(['bin/winws.exe']))).toBeNull()
  })
})

describe('resolveInstalledVersion', () => {
  it('prefers the installer marker over stale config', () => {
    const dir = makeBundle(['bin/winws2.exe'])
    writeFileSync(path.join(dir, ZAPRET_VERSION_MARKER), '2.0.0\n')
    expect(resolveInstalledVersion('1.9.0', dir, '2.0.0')).toBe('2.0.0')
  })

  it('ignores a 2.x config when only winws.exe is on disk', () => {
    const dir = makeBundle(['bin/winws.exe'])
    expect(resolveInstalledVersion('2.0.0', dir, '2.0.0')).toBe(LAST_ZAPRET_1X_VERSION)
  })

  it('keeps a genuine 1.x config in front of a 1.x core', () => {
    const dir = makeBundle(['bin/winws.exe'])
    expect(resolveInstalledVersion('1.9.0', dir, '2.0.0')).toBe('1.9.0')
  })

  it('falls back to the bundled version when config is empty', () => {
    expect(resolveInstalledVersion(undefined, makeBundle(['bin/winws2.exe']), '2.0.0')).toBe(
      '2.0.0'
    )
    expect(resolveInstalledVersion('   ', makeBundle(['bin/winws.exe']), '2.0.0')).toBe(
      LAST_ZAPRET_1X_VERSION
    )
  })

  it('uses the bundled version when config is 1.x but the core is zapret2', () => {
    const dir = makeBundle(['bin/winws2.exe'])
    expect(resolveInstalledVersion('1.10.4', dir, '2.0.0')).toBe('2.0.0')
  })
})

describe('legacy ipset placeholder', () => {
  it('recognises the one-line 2.0.0 placeholder regardless of line endings', () => {
    expect(isLegacyIpSetPlaceholder(LEGACY_IPSET_PLACEHOLDER)).toBe(true)
    expect(isLegacyIpSetPlaceholder(`${LEGACY_IPSET_PLACEHOLDER}\r\n`)).toBe(true)
    expect(isLegacyIpSetPlaceholder(`  ${LEGACY_IPSET_PLACEHOLDER}\n\n`)).toBe(true)
  })

  it('treats any real address list as user data', () => {
    expect(isLegacyIpSetPlaceholder('1.0.0.0/24\r\n1.1.1.0/24\r\n')).toBe(false)
    expect(isLegacyIpSetPlaceholder('203.0.113.113/32\r\n1.1.1.0/24')).toBe(false)
    expect(isLegacyIpSetPlaceholder('')).toBe(false)
  })
})
