import { cleanReleaseNoteText, parseReleaseNotes, releaseNotesToText } from '../src/renderer/src/lib/release-notes'

describe('cleanReleaseNoteText', () => {
  it('strips markdown emphasis, code spans and links', () => {
    expect(cleanReleaseNoteText('**Защита** от `Zip Slip`')).toBe('Защита от Zip Slip')
    expect(cleanReleaseNoteText('[Ссылка](https://example.com) и __текст__')).toBe(
      'Ссылка и текст'
    )
    expect(cleanReleaseNoteText('<https://example.com>')).toBe('https://example.com')
  })

  it('removes typographic quotes, dashes and ellipses', () => {
    expect(cleanReleaseNoteText('кнопка «Позже» — 5–10 секунд…')).toBe(
      'кнопка Позже - 5-10 секунд...'
    )
    expect(cleanReleaseNoteText('“текст” и ‘другой’')).toBe('текст и другой')
  })

  it('keeps identifiers with single underscores intact', () => {
    expect(cleanReleaseNoteText('файл ACTIVE_DISCORD_UDP.bin и winws2.exe')).toBe(
      'файл ACTIVE_DISCORD_UDP.bin и winws2.exe'
    )
  })

  it('collapses leftover layout characters and whitespace', () => {
    expect(cleanReleaseNoteText('## Заголовок > цитата | таблица')).toBe(
      'Заголовок цитата таблица'
    )
  })
})

describe('parseReleaseNotes', () => {
  it('returns no blocks for empty input', () => {
    expect(parseReleaseNotes(undefined)).toEqual([])
    expect(parseReleaseNotes('')).toEqual([])
    expect(parseReleaseNotes('   \n\n')).toEqual([])
  })

  it('splits headings, bullets and paragraphs without markers', () => {
    const blocks = parseReleaseNotes(
      [
        '### Безопасность',
        '',
        'Обновление безопасности и стабильности.',
        '',
        '- **Защита** от Zip Slip.',
        '- Лимиты распаковки.',
        '',
        '---',
        '',
        'Финальный абзац.'
      ].join('\n')
    )

    expect(blocks).toEqual([
      { type: 'heading', text: 'Безопасность' },
      { type: 'paragraph', text: 'Обновление безопасности и стабильности.' },
      { type: 'bullet', text: 'Защита от Zip Slip.' },
      { type: 'bullet', text: 'Лимиты распаковки.' },
      { type: 'paragraph', text: 'Финальный абзац.' }
    ])
  })

  it('joins wrapped paragraph lines', () => {
    expect(parseReleaseNotes('Первая строка\nвторая строка')).toEqual([
      { type: 'paragraph', text: 'Первая строка вторая строка' }
    ])
  })

  it('treats blockquotes as plain paragraphs', () => {
    expect(parseReleaseNotes('> цитата\n> продолжение')).toEqual([
      { type: 'paragraph', text: 'цитата продолжение' }
    ])
  })

  it('parses the 1.9.5 changelog section without raw formatting symbols', () => {
    const text = releaseNotesToText(
      [
        '### Безопасность и установка',
        '',
        '- **Защита от Zip Slip.** Установка отклоняет `..` и absolute paths.',
        '',
        '### Проверки',
        '',
        '`pnpm typecheck`, `pnpm lint` и `pnpm test` — успешно.'
      ].join('\n')
    )

    expect(text).not.toContain('###')
    expect(text).not.toContain('**')
    expect(text).not.toContain('`')
    expect(text).not.toContain('«')
    expect(text).toContain('Безопасность и установка')
    expect(text).toContain('Защита от Zip Slip. Установка отклоняет .. и absolute paths.')
  })
})
