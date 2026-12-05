import { useEffect, useRef, useState } from 'react'
import { Dialog } from 'radix-ui'
import { Loader2, Download, Sparkles, X } from 'lucide-react'
import { appInstallUpdate } from '@renderer/utils/ipc'
import { useUpdateCheck } from '@renderer/hooks/use-update-check'
import { Button } from '@renderer/components/ui/button'
import { parseReleaseNotes } from '@renderer/lib/release-notes'

const POLL_INTERVAL_MS = 60 * 60 * 1000 // 1 h

export default function AppUpdateOverlay(): React.ReactElement | null {
  // Shared cached check. The `autoCheckUpdate` gate lives in the hook, so a
  // user who disabled automatic checks never sees a flash of the overlay on
  // startup, and the hourly refresh reuses the same SWR entry instead of a
  // second fetch path. A manual check from Settings is stored by the same
  // hook for the session, so the overlay appears even with the gate off.
  const appUpdates = useUpdateCheck('app')
  const { info, enabled, refresh, dismiss, clearManual, recoverFromTagMismatch } = appUpdates

  const [installing, setInstalling] = useState(false)
  const installingRef = useRef(false)
  const installRef = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)
  const [dismissing, setDismissing] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const id = window.setInterval(() => {
      void refresh()
    }, POLL_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [enabled, refresh])

  useEffect(() => {
    // Re-show the overlay when a *newer* release arrives after the user
    // dismissed the previous one in this session.
    setClosing(false)
  }, [info?.tag])

  const visible = !!info && info.hasUpdate && !!info.tag && !info.dismissed && !closing

  const handleInstall = async (): Promise<void> => {
    // Two clicks in the same tick would both see `installing === false` and
    // start two ~100 MB downloads / two installers.
    if (!info?.tag || installingRef.current) return
    installingRef.current = true
    setInstalling(true)
    setError(null)
    try {
      await appInstallUpdate(info.tag)
      // Main process will quit SkipNet within ~1 s. We just keep the
      // spinner up; user perceives "downloading… closing…".
      clearManual()
    } catch (e) {
      installingRef.current = false
      setInstalling(false)
      // A stale banner tag is recoverable: refresh the check result (and the
      // banner) so a second click installs the tag main actually expects.
      const recovered = await recoverFromTagMismatch(e)
      if (!recovered) setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleLater = async (): Promise<void> => {
    if (dismissing) return
    // The install already started a process that will quit the app; hiding
    // the modal now would only expose a dead window behind it.
    if (installingRef.current) return
    if (!info?.tag) {
      setClosing(true)
      return
    }
    setDismissing(true)
    // The hook awaits `app:dismissUpdate`, toasts on failure and resolves
    // false; only then may the overlay hide (R12). The banner was never
    // optimistically dismissed, so a failed write leaves it on screen.
    const ok = await dismiss(info)
    setDismissing(false)
    if (!ok) return
    setClosing(true)
  }

  if (!visible || !info) return null

  const releaseBlocks = parseReleaseNotes(info.releaseNotes)

  return (
    // Radix Dialog gives this overlay real dialog semantics for free: focus
    // trap, `role="dialog"`, `aria-modal`, `aria-labelledby` from the title,
    // an inert/aria-hidden background and focus restoration on close.
    <Dialog.Root
      open
      onOpenChange={(next) => {
        // Escape and any programmatic close route through «Позже»; the
        // overlay itself only hides after the awaited dismiss succeeds.
        if (!next) void handleLater()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-modal"
          style={{
            background: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)'
          }}
        />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // Esc must behave exactly like the «Позже» button.
            event.preventDefault()
            void handleLater()
          }}
          onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            // Primary action first, not the close «X».
            event.preventDefault()
            installRef.current?.focus()
          }}
          className="fixed inset-0 z-modal grid place-items-center overflow-y-auto p-4 outline-none"
        >
          <div className="relative w-full max-w-2xl rounded-2xl border border-border bg-popover p-6 text-popover-foreground shadow-2xl sm:p-7">
            {/* Card uses the same theme tokens as the rest of the UI: bg-popover
              and text-popover-foreground resolve to white-on-dark in dark mode
              and dark-on-white in light mode automatically via next-themes.
              No hard-coded green / white anywhere — the modal now blends with
              whatever theme the user has picked under Settings. */}
            <button
              type="button"
              onClick={() => {
                void handleLater()
              }}
              disabled={installing || dismissing}
              aria-label="Закрыть"
              className="absolute top-3 right-3 size-8 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-stroke"
            >
              <X className="size-4" />
            </button>

            <div className="flex items-start gap-4">
              <div className="shrink-0 size-12 rounded-xl bg-accent inline-flex items-center justify-center text-foreground">
                <Sparkles className="size-6" />
              </div>
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-xl sm:text-2xl font-semibold leading-tight">
                  Доступно обновление SkipNet
                </Dialog.Title>
                <div className="mt-1 text-sm text-muted-foreground">
                  Текущая версия: <span className="font-mono">v{info.installed}</span>
                  {info.latest ? (
                    <>
                      {'  ->  '}
                      <span className="font-mono font-semibold text-foreground">
                        v{info.latest}
                      </span>
                    </>
                  ) : null}
                </div>
                {releaseBlocks.length > 0 ? (
                  <div className="custom-scrollbar mt-4 max-h-52 overflow-y-auto rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed">
                    <div className="space-y-2.5 pr-1">
                      {releaseBlocks.map((block, index) =>
                        block.type === 'heading' ? (
                          <div
                            key={`${block.type}-${index}`}
                            className="pt-1 text-sm font-semibold text-foreground first:pt-0"
                          >
                            {block.text}
                          </div>
                        ) : block.type === 'bullet' ? (
                          <div key={`${block.type}-${index}`} className="flex gap-2">
                            <span
                              aria-hidden
                              className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-muted-foreground/60"
                            />
                            <span className="min-w-0">{block.text}</span>
                          </div>
                        ) : (
                          <p key={`${block.type}-${index}`} className="text-muted-foreground">
                            {block.text}
                          </p>
                        )
                      )}
                    </div>
                  </div>
                ) : null}
                {error ? (
                  <div className="mt-3 text-sm text-destructive">
                    Не удалось установить обновление: {error}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  void handleLater()
                }}
                disabled={installing || dismissing}
              >
                {dismissing ? 'Сохраняем...' : 'Позже'}
              </Button>
              <Button ref={installRef} onClick={handleInstall} disabled={installing || dismissing}>
                {installing ? (
                  <>
                    <Loader2 className="size-4 mr-2 animate-spin" />
                    Загрузка...
                  </>
                ) : (
                  <>
                    <Download className="size-4 mr-2" />
                    Установить
                  </>
                )}
              </Button>
            </div>

            <div className="mt-3 text-xs text-muted-foreground leading-relaxed">
              SkipNet закроется на 5-10 секунд для установки и запустится снова автоматически. Все
              настройки и конфиги сохраняются.
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
