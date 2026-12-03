import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ZAPRET_CORE_IMAGES,
  detectZapretCore,
  hasZapret2Lua,
  isZapretCoreImage,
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
