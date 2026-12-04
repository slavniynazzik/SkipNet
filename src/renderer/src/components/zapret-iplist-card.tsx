import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  ChevronDown,
  ChevronRight,
  ListChecks,
  Loader2,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Button } from '@renderer/components/ui/button'
import { cn, POWER_ON_BANNER_STYLE } from '@renderer/lib/utils'
import { pluralRu } from '@renderer/lib/plural'
import {
  zapretGetCuratedIpSets,
  zapretGetIpList,
  zapretGetListsStatus,
  zapretSetIpSetMode,
  zapretUpdateLists,
  zapretApplyIpListPatch,
  zapretClearIpList,
  zapretRestoreIpListBackup,
  type CuratedIpSet,
  type IpListSnapshot,
  type IpSetMode,
  type ZapretListsScope,
  type ZapretListsStatus
} from '@renderer/utils/ipc'

interface Props {
  disabled?: boolean
  disabledReason?: string
  /** Changes whenever the installed Zapret bundle changes, forcing a reload. */
  refreshKey?: string | number
}

function ipsetModeLabelFor(mode: IpSetMode | undefined): string {
  return mode === 'loaded' ? 'По списку' : mode === 'any' ? 'Все IP' : 'Отключён'
}

const ZapretIpListCard: React.FC<Props> = ({ disabled = false, disabledReason, refreshKey }) => {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<IpListSnapshot | null>(null)
  const [sets, setSets] = useState<CuratedIpSet[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [listsStatus, setListsStatus] = useState<ZapretListsStatus | null>(null)
  const [updating, setUpdating] = useState<ZapretListsScope | null>(null)
  const [ipsetBusy, setIpsetBusy] = useState(false)

  const refresh = async (): Promise<void> => {
    try {
      const [snap, list, lists] = await Promise.all([
        zapretGetIpList(),
        zapretGetCuratedIpSets(),
        zapretGetListsStatus()
      ])
      setSnapshot(snap)
      setSets(list)
      setListsStatus(lists)
    } catch {
      // Bundle may not be installed yet — leave snapshot null.
      setSnapshot(null)
      setSets([])
      setListsStatus(null)
    }
  }

  useEffect(() => {
    void refresh()
  }, [refreshKey])

  // The IPSet mode can be changed from the network card, and the list files
  // can be edited outside SkipNet. Re-read them whenever the card is opened so
  // the counters are never a stale snapshot from application start.
  useEffect(() => {
    if (open) void refresh()
  }, [open])

  const togglePicked = (id: string): void => {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const updateFromGithub = async (scope: ZapretListsScope): Promise<void> => {
    if (busy || updating || ipsetBusy) return
    const before = listsStatus?.summary
    setUpdating(scope)
    const label = scope === 'ip' ? 'IP-список' : scope === 'hosts' ? 'списки хостов' : 'все списки'
    const tId = toast.loading(`Скачиваем ${label} из GitHub…`)
    try {
      const result = await zapretUpdateLists(scope)
      // The update itself succeeded. Reading the new snapshot is a separate
      // concern: a failed read must not turn a successful download into
      // "Не удалось обновить" (R23).
      const [snapResult, listsResult] = await Promise.allSettled([
        zapretGetIpList(),
        zapretGetListsStatus()
      ])
      if (snapResult.status === 'fulfilled') setSnapshot(snapResult.value)
      const nextStatus = listsResult.status === 'fulfilled' ? listsResult.value : result.status
      setListsStatus(nextStatus)
      const after = nextStatus.summary
      // Show the delta explicitly: an update that downloads identical content
      // must still prove that it ran and that the counters were re-read.
      const delta =
        before && after
          ? ` · хосты ${before.hostEntries} → ${after.hostEntries} · IP ${before.ipsetEntries} → ${after.ipsetEntries}`
          : ''
      // When IPSet mode is off, the downloaded ranges live in `.backup` and the
      // visible IP counter cannot grow. Say so, otherwise the update looks like
      // a no-op even though the download succeeded.
      const parked =
        scope !== 'hosts' && after && after.ipsetMode !== 'loaded' && after.ipsetBackupEntries > 0
          ? ` IP-диапазоны сохранены в резервную копию (режим «${ipsetModeLabelFor(after.ipsetMode)}»).`
          : ''
      toast.success(`Обновлено: ${label}`, {
        id: tId,
        description: `${result.updated.length} ${pluralRu(result.updated.length, ['файл', 'файла', 'файлов'])}, ${result.totalEntries} ${pluralRu(result.totalEntries, ['запись', 'записи', 'записей'])}${delta}.${parked} Перезапустите Zapret, чтобы применить изменения.`,
        style: POWER_ON_BANNER_STYLE
      })
    } catch (e) {
      toast.error(`Не удалось обновить ${label}`, {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setUpdating(null)
    }
  }

  /**
   * A downloaded IP list is parked in `ipset-all.txt.backup` while IPSet mode
   * is `none`/`any`. Offer the one click that actually activates it, otherwise
   * the visible IP counter can never leave "1 диапазон".
   */
  const enableLoadedIpSet = async (): Promise<void> => {
    if (busy || updating || ipsetBusy) return
    setIpsetBusy(true)
    const tId = toast.loading('Включаем режим IPSet «По списку»…')
    try {
      await zapretSetIpSetMode('loaded')
      await refresh()
      toast.success('Режим IPSet: «По списку»', {
        id: tId,
        description: 'IP-диапазоны из ipset-all.txt теперь применяются. Перезапустите Zapret.',
        style: POWER_ON_BANNER_STYLE
      })
    } catch (e) {
      toast.error('Не удалось включить режим «По списку»', {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setIpsetBusy(false)
    }
  }

  const apply = async (mode: 'append' | 'replace'): Promise<void> => {
    if (busy) return
    if (picked.size === 0 && custom.trim() === '') {
      toast.warning('Нечего применять — выбери набор или впиши IP вручную')
      return
    }
    setBusy(true)
    const tId = toast.loading(
      mode === 'replace' ? 'Перезаписываем список IP…' : 'Добавляем IP в список…'
    )
    try {
      const snap = await zapretApplyIpListPatch({
        setIds: [...picked],
        customCidrs: custom.length ? [custom] : [],
        replace: mode === 'replace'
      })
      setSnapshot(snap)
      setPicked(new Set())
      setCustom('')
      toast.success(`Готово — в списке ${snap.total} запис${endingFor(snap.total)}`, {
        id: tId,
        style: POWER_ON_BANNER_STYLE
      })
    } catch (e) {
      toast.error('Не удалось обновить список IP', {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setBusy(false)
    }
  }

  const clearAll = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const tId = toast.loading('Очищаем список IP…')
    try {
      const snap = await zapretClearIpList()
      setSnapshot(snap)
      toast.success('Список IP очищен', { id: tId })
    } catch (e) {
      toast.error('Не удалось очистить список', {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setBusy(false)
    }
  }

  const restore = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const tId = toast.loading('Восстанавливаем список из бэкапа…')
    try {
      const snap = await zapretRestoreIpListBackup()
      setSnapshot(snap)
      toast.success(`Восстановлено — ${snap.total} запис${endingFor(snap.total)}`, {
        id: tId,
        style: POWER_ON_BANNER_STYLE
      })
    } catch (e) {
      toast.error('Не удалось восстановить', {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setBusy(false)
    }
  }

  const pickedCount = useMemo(() => picked.size, [picked])

  const summary = listsStatus?.summary
  const hostEntries = useMemo(
    () =>
      summary?.hostEntries ??
      (listsStatus?.files ?? [])
        .filter((f) => f.id !== 'ipset')
        .reduce((total, f) => total + f.entries, 0),
    [listsStatus, summary]
  )
  const uniqueHostEntries = summary?.uniqueHostEntries ?? hostEntries
  const ipsetEntries =
    summary?.ipsetEntries ?? (listsStatus?.files ?? []).find((f) => f.id === 'ipset')?.entries ?? 0
  const ipsetBackupEntries = summary?.ipsetBackupEntries ?? 0
  const ipsetMode = summary?.ipsetMode
  const ipsetModeLabel = ipsetModeLabelFor(ipsetMode)
  const fileBreakdown = useMemo(
    () => (listsStatus?.files ?? []).map((file) => `${file.name}: ${file.entries}`).join('\n'),
    [listsStatus]
  )
  const listsUpdatedAt = useMemo(() => {
    const stamps = (listsStatus?.files ?? [])
      .map((f) => f.updatedAt)
      .filter((v): v is string => !!v)
      .sort()
    return stamps.length ? stamps[stamps.length - 1] : null
  }, [listsStatus])

  const updatesBusy = busy || updating !== null || ipsetBusy

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <div className="min-w-0 flex-1">
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-muted-foreground" />
            Список хостов и IP
            {listsStatus && (
              <span
                className="text-xs font-normal text-muted-foreground"
                title={fileBreakdown || undefined}
              >
                {hostEntries} {pluralRu(hostEntries, ['хост', 'хоста', 'хостов'])} · {ipsetEntries}{' '}
                {pluralRu(ipsetEntries, ['диапазон', 'диапазона', 'диапазонов'])} IP
                {updating && <Loader2 className="ml-1.5 inline h-3 w-3 animate-spin" />}
              </span>
            )}
            {!listsStatus && snapshot && (
              <span className="text-xs font-normal text-muted-foreground">
                {snapshot.total} запис{endingFor(snapshot.total)} в list-general.txt
              </span>
            )}
          </CardTitle>
        </div>
        <Button
          variant={open ? 'secondary' : 'outline'}
          size="sm"
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          onClick={() => setOpen((v) => !v)}
          className="shrink-0"
        >
          {open ? (
            <>
              <ChevronDown className="h-3.5 w-3.5" /> Свернуть
            </>
          ) : (
            <>
              <ChevronRight className="h-3.5 w-3.5" /> Развернуть
            </>
          )}
        </Button>
      </CardHeader>

      {open && (
        <CardContent className="space-y-4 pt-0">
          {!snapshot ? (
            <p className="text-sm text-muted-foreground">
              Не удалось прочитать <code className="text-xs">lists/list-general.txt</code>.
              Установите или обновите Zapret-бандл.
            </p>
          ) : (
            <>
              {listsStatus?.available && (
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <RefreshCw className="h-4 w-4 text-muted-foreground" />
                        Обновление из GitHub
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Источник: Flowseal/zapret-discord-youtube. Загружаются актуальные списки
                        хостов и IP-диапазонов. Файлы <code className="text-xs">*-user.txt</code> не
                        затрагиваются, а прежние версии сохраняются в{' '}
                        <code className="text-xs">.backup</code>.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          Хосты: {hostEntries} записей
                          {uniqueHostEntries !== hostEntries
                            ? ` (уникальных ${uniqueHostEntries})`
                            : ''}
                        </span>
                        <span>
                          IP: {ipsetEntries}{' '}
                          {pluralRu(ipsetEntries, ['диапазон', 'диапазона', 'диапазонов'])}
                          {ipsetMode ? ` (режим «${ipsetModeLabel}»)` : ''}
                        </span>
                        {ipsetBackupEntries > 0 && (
                          <span>в резервной копии: {ipsetBackupEntries}</span>
                        )}
                        {listsUpdatedAt && <span>Файлы от: {formatWhen(listsUpdatedAt)}</span>}
                        {updating && <span className="text-primary">обновляем…</span>}
                      </div>
                      {ipsetMode && ipsetMode !== 'loaded' && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/5 px-2 py-1.5">
                          <span className="text-xs leading-relaxed text-muted-foreground">
                            Режим IPSet «{ipsetModeLabel}»: скачанный IP-список сохраняется в
                            резервную копию и не применяется, пока не включён «По списку».
                          </span>
                          {ipsetBackupEntries > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                void enableLoadedIpSet()
                              }}
                              disabled={disabled || updatesBusy}
                            >
                              {ipsetBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ShieldCheck className="h-3.5 w-3.5" />
                              )}
                              Включить «По списку»
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void updateFromGithub('hosts')
                        }}
                        disabled={disabled || updatesBusy}
                        title="Скачать list-general.txt, list-exclude.txt, list-google.txt и ipset-exclude.txt из репозитория Flowseal"
                      >
                        {updating === 'hosts' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        Списки хостов
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void updateFromGithub('ip')
                        }}
                        disabled={disabled || updatesBusy}
                        title="Скачать .service/ipset-service.txt и записать его в lists/ipset-all.txt"
                      >
                        {updating === 'ip' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        IP-список
                      </Button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    После обновления перезапустите Zapret, чтобы winws перечитал списки.
                  </p>
                </div>
              )}

              <div>
                <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                  Готовые наборы
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {sets.map((s) => {
                    const checked = picked.has(s.id)
                    return (
                      <label
                        key={s.id}
                        className={cn(
                          'flex cursor-pointer select-none items-start gap-2 rounded-lg border p-2.5 transition',
                          checked
                            ? 'border-primary bg-primary/10'
                            : 'border-border hover:bg-accent/30',
                          (disabled || busy) && 'pointer-events-none opacity-50'
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePicked(s.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium">{s.name}</span>
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-mono text-muted-foreground">
                              {s.cidrs.length} зап.
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">{s.description}</p>
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                  Свои хосты / IP
                </div>
                <textarea
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  disabled={disabled || busy}
                  placeholder={'example.com\n*.example.org\n1.2.3.4\n2606:4700::/32'}
                  rows={4}
                  spellCheck={false}
                  className={cn(
                    'w-full rounded-lg border border-border bg-background/60 p-2 font-mono text-xs',
                    'placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none',
                    (disabled || busy) && 'pointer-events-none opacity-50'
                  )}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  По одному в строке. Поддерживаются домены, IPv4/IPv6 и CIDR. Невалидные строки
                  игнорируются.
                </p>
              </div>

              {snapshot.preview.length > 0 && (
                <div>
                  <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                    Текущий список (первые {snapshot.preview.length} из {snapshot.total})
                  </div>
                  <pre className="max-h-32 overflow-auto rounded-lg border border-border bg-background/40 p-2 font-mono text-xs leading-snug">
                    {snapshot.preview.join('\n')}
                    {snapshot.total > snapshot.preview.length ? '\n…' : ''}
                  </pre>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={() => {
                    void apply('append')
                  }}
                  disabled={disabled || busy || (pickedCount === 0 && custom.trim() === '')}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PlusCircle className="h-3.5 w-3.5" />
                  )}
                  Добавить выбранное
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void apply('replace')
                  }}
                  disabled={disabled || busy || (pickedCount === 0 && custom.trim() === '')}
                  title="Перезаписать список выбранными наборами и своими IP — текущее содержимое будет удалено"
                >
                  Заменить список
                </Button>
                <div className="ml-auto flex items-center gap-2">
                  {snapshot.hasBackup && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void restore()
                      }}
                      disabled={disabled || busy}
                      title="Восстановить исходный list-general.txt (бэкап создаётся при первом изменении)"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Из бэкапа
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      void clearAll()
                    }}
                    disabled={disabled || busy || snapshot.total === 0}
                    className="text-destructive hover:opacity-80"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Очистить
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      )}
    </Card>
  )
}

function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function endingFor(n: number): string {
  // Russian noun ending: 1 → ь, 2-4 → и, 5+ / 0 / 11-14 → ей
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return 'ь'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'и'
  return 'ей'
}

export default ZapretIpListCard
