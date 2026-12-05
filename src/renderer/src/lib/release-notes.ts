/**
 * Turn a GitHub release body into plain, readable blocks for the in-app
 * update dialog.
 *
 * The release body is Markdown written for GitHub (`###`, `**`, bullet lists,
 * backticks, links). The dialog used to print it verbatim, so users saw the
 * formatting characters instead of the text. This module strips them and also
 * normalises typographic quotes/dashes that look out of place in the app.
 *
 * Only display text is affected; nothing here is persisted or sent back to
 * the main process.
 */

export type ReleaseNoteBlock =
  | { type: 'heading'; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'paragraph'; text: string }

const TYPOGRAPHIC_QUOTES = /[«»“”„‟‘’]/g
const TYPOGRAPHIC_DASHES = /[—–]/g

/** Strip inline Markdown and typographic noise, keeping the words. */
export function cleanReleaseNoteText(input: string): string {
  let text = input

  // Images `![alt](url)` and links `[text](url)` lose the URL but keep the
  // label. Autolinks keep the URL as plain text.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  text = text.replace(/<(https?:\/\/[^>]+)>/g, '$1')

  // Inline code and emphasis markers. Single underscores are left alone so
  // identifiers such as `ACTIVE_DISCORD_UDP.bin` survive intact.
  text = text.replace(/`([^`]*)`/g, '$1')
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1')
  text = text.replace(/__([^_]+)__/g, '$1')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')

  // Any leftover formatting characters that only exist for Markdown layout.
  text = text.replace(/[*#`>|~]/g, ' ')

  // Typography: the update dialog should read like plain app copy.
  text = text.replace(TYPOGRAPHIC_QUOTES, '')
  text = text.replace(TYPOGRAPHIC_DASHES, '-')
  text = text.replace(/…/g, '...')
  text = text.replace(/•/g, ' ')

  // Collapse whitespace and pull punctuation back to the preceding word.
  // Do not touch dots: `..` and `...` are meaningful text, not punctuation
  // that should be glued to the previous word.
  text = text.replace(/[ \t]+/g, ' ')
  text = text.replace(/\s+([,;:!?])/g, '$1')
  return text.trim()
}

/**
 * Split a Markdown release body into headings, bullets and paragraphs.
 *
 * Blank lines and horizontal rules end a paragraph. Consecutive list items
 * become separate bullets so the UI can render a real list without printing
 * the `-` marker.
 */
export function parseReleaseNotes(notes: string | undefined | null): ReleaseNoteBlock[] {
  if (!notes) return []

  const blocks: ReleaseNoteBlock[] = []
  let paragraph: string[] = []

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const text = cleanReleaseNoteText(paragraph.join(' '))
    paragraph = []
    if (text) blocks.push({ type: 'paragraph', text })
  }

  for (const raw of notes.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const trimmed = line.trim()

    if (!trimmed) {
      flushParagraph()
      continue
    }

    // `---`, `***`, `___` are horizontal rules, not content.
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      flushParagraph()
      continue
    }

    const heading = /^#{1,6}\s+(.*)$/.exec(trimmed)
    if (heading) {
      flushParagraph()
      const text = cleanReleaseNoteText(heading[1])
      if (text) blocks.push({ type: 'heading', text })
      continue
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
    if (bullet) {
      flushParagraph()
      const text = cleanReleaseNoteText(bullet[1])
      if (text) blocks.push({ type: 'bullet', text })
      continue
    }

    // Blockquote markers are layout, not content.
    const quote = /^>\s?(.*)$/.exec(trimmed)
    paragraph.push(quote ? quote[1] : trimmed)
  }

  flushParagraph()
  return blocks
}

/** One-line plain text form, used where a single string is required. */
export function releaseNotesToText(notes: string | undefined | null): string {
  return parseReleaseNotes(notes)
    .map((block) => block.text)
    .join('\n')
}
