import { Download, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'

export type UpdateBannerKind = 'zapret' | 'tgws'

interface UpdateBannerProps {
  kind: UpdateBannerKind
  /** The shared `useUpdateCheck` result for this component. */
  info: { latest?: string; installed?: string; releaseNotes?: string }
  /** True while the install IPC call is in flight. */
  installing: boolean
  onInstall: () => void
  /** Persist the dismissal; the banner hides only after main confirms it. */
  onDismiss: () => void
}

const COPY = {
  zapret: {
    name: 'Zapret',
    installingTitle: 'Устанавливаем Zapret…',
    installingSubtitle: 'Останавливаем ядро Zapret, распаковываем архив…',
    highlightsLabel: 'Что нового'
  },
  tgws: {
    name: 'TgWsProxy',
    installingTitle: 'Устанавливаем TgWsProxy…',
    installingSubtitle: 'Останавливаем прокси, перезаписываем бинарник…',
    highlightsLabel: ''
  }
} as const

/** First non-empty, non-heading line of a release body, trimmed for the banner. */
function firstReleaseLine(notes: string | undefined): string | null {
  if (!notes) return null
  for (const raw of notes.split(/\r?\n/)) {
    // Drop markdown noise and links: a release often starts with
    // "Обсуждение релиза — https://…", which is useless in a banner.
    const line = raw
      .replace(/^[#>*\-\s]+/, '')
      .replace(/[*_`]/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/[—–-]\s*$/, '')
      .trim()
    if (!line) continue
    if (/^full changelog/i.test(line)) continue
    if (/^обсуждение релиза/i.test(line)) continue
    return line.length > 160 ? `${line.slice(0, 157)}…` : line
  }
  return null
}

/**
 * Install banner shared by the Telegram and Zapret pages. The markup, icon
 * swap and "later / install" actions were byte-identical copies before Q3.
 * Home keeps its own details-only notice because it navigates instead of
 * installing.
 */
const UpdateBanner: React.FC<UpdateBannerProps> = ({
  kind,
  info,
  installing,
  onInstall,
  onDismiss
}) => {
  const copy = COPY[kind]
  const highlight = kind === 'zapret' ? firstReleaseLine(info.releaseNotes) : null
  return (
    <div
      className={cn(
        'relative flex flex-col gap-3 rounded-xl border border-stroke bg-card/70 px-4 py-3 backdrop-blur-xl transition sm:flex-row sm:items-center',
        installing && 'pointer-events-none opacity-80'
      )}
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
        {installing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-foreground">
          {installing ? copy.installingTitle : `Доступно обновление ${copy.name} — v${info.latest}`}
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {installing ? copy.installingSubtitle : `Текущая версия: v${info.installed ?? '?'}`}
        </div>
        {!installing && highlight && (
          <div className="text-xs text-muted-foreground/90 line-clamp-2">
            <span className="text-foreground/80">{copy.highlightsLabel}:</span> {highlight}
          </div>
        )}
      </div>
      {!installing && (
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
          <Button variant="ghost" size="sm" onClick={onDismiss}>
            Позже
          </Button>
          <Button size="sm" onClick={onInstall}>
            <Download className="size-3.5" />
            Обновить
          </Button>
        </div>
      )}
    </div>
  )
}

export default UpdateBanner
