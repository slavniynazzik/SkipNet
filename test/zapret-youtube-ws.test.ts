import { mkdtempSync, readFileSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_YOUTUBE_WS_MODE,
  YOUTUBE_WS_MODES,
  applyYoutubeWsToBundle,
  isValidYoutubeWsMode,
  parseYoutubeWsMode,
  type YoutubeWsSettings
} from '@main/core/zapret-youtube-ws'

let root: string

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

describe('YouTube WS modes', () => {
  it('mirrors the four upstream modes', () => {
    expect(YOUTUBE_WS_MODES).toEqual(['disabled', 'ws-fake', 'ws-disorder', 'ws-disorder2'])
    expect(DEFAULT_YOUTUBE_WS_MODE).toBe('ws-disorder')
  })

  it('validates known modes only', () => {
    expect(isValidYoutubeWsMode('ws-disorder')).toBe(true)
    expect(isValidYoutubeWsMode('disabled')).toBe(true)
    expect(isValidYoutubeWsMode('WS-FAKE')).toBe(false)
    expect(isValidYoutubeWsMode('nope')).toBe(false)
    expect(isValidYoutubeWsMode(null)).toBe(false)
  })
})

describe('parseYoutubeWsMode', () => {
  it('parses CRLF, whitespace and case', () => {
    expect(parseYoutubeWsMode('mode=ws-fake\r\n')).toBe('ws-fake')
    expect(parseYoutubeWsMode('  MODE = WS-Disorder2 \r\n')).toBe('ws-disorder2')
  })

  it('ignores comments and unknown values', () => {
    expect(parseYoutubeWsMode('# mode=ws-fake\nmode=disabled\n')).toBe('disabled')
    expect(parseYoutubeWsMode('mode=bogus\n')).toBeNull()
    expect(parseYoutubeWsMode('')).toBeNull()
  })

  it('takes the last valid assignment like upstream findstr', () => {
    expect(parseYoutubeWsMode('mode=ws-fake\r\nmode=ws-disorder2\r\n')).toBe('ws-disorder2')
  })
})

describe('applyYoutubeWsToBundle', () => {
  function settings(file: string, mode: YoutubeWsSettings['mode']): YoutubeWsSettings {
    return { file, mode, enabled: mode !== 'disabled', supported: true, configured: true }
  }

  it('writes the explicit mode, including disabled', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'skipnet-yws-'))
    const file = path.join(root, 'utils', 'youtube_ws.enabled')

    expect(applyYoutubeWsToBundle(settings(file, 'disabled'))).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('mode=disabled\r\n')
    expect(parseYoutubeWsMode(readFileSync(file, 'utf8'))).toBe('disabled')

    applyYoutubeWsToBundle(settings(file, 'ws-disorder2'))
    expect(parseYoutubeWsMode(readFileSync(file, 'utf8'))).toBe('ws-disorder2')
  })

  it('does not touch the bundle when zapret2 is unavailable', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'skipnet-yws-'))
    const file = path.join(root, 'utils', 'youtube_ws.enabled')
    const legacy: YoutubeWsSettings = {
      ...settings(file, 'ws-fake'),
      supported: false
    }

    expect(applyYoutubeWsToBundle(legacy)).toBe(false)
    expect(() => readFileSync(file, 'utf8')).toThrow()
  })
})
