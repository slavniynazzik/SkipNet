import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { FolderOpen, Image, Layers, Loader2, RefreshCw, Video } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import { Select } from '@renderer/components/ui/select'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { wallpaperPatch } from '@renderer/lib/config-patch'
import {
  wallpaperListWorkshop,
  wallpaperOpenWorkshop,
  wallpaperPick,
  wallpaperResolve,
  type WallpaperState,
  type WorkshopWallpaper
} from '@renderer/utils/ipc'

const DEFAULTS: WallpaperConfig = {
  enabled: false,
  source: 'image',
  opacity: 100,
  blur: 0,
  dim: 0
}

const SOURCES: Array<{ value: WallpaperConfig['source']; label: string; icon: typeof Image }> = [
  { value: 'image', label: 'Изображение', icon: Image },
  { value: 'video', label: 'Видео', icon: Video },
  { value: 'workshop', label: 'Steam Workshop', icon: Layers }
]

const WallpaperCard: React.FC = () => {
  const { appConfig, patchAppConfig } = useAppConfig()
  const wallpaper = appConfig?.wallpaper ?? DEFAULTS
  const [resolved, setResolved] = useState<WallpaperState | null>(null)
  const [workshop, setWorkshop] = useState<WorkshopWallpaper[] | null>(null)
  const [listBusy, setListBusy] = useState(false)
  const [pickBusy, setPickBusy] = useState(false)
  const autoLoadRef = useRef(false)

  // Ask the main process how the saved config actually resolves (missing
  // files, uninstalled Workshop items, scene fallbacks, ...).
  const configKey = JSON.stringify(wallpaper)
  useEffect(() => {
    let cancelled = false
    wallpaperResolve()
      .then((state) => {
        if (!cancelled) setResolved(state)
      })
      .catch(() => {
        if (!cancelled) setResolved(null)
      })
    return () => {
      cancelled = true
    }
  }, [configKey])

  // Leaf-only patch: `next` carries just the changed wallpaper fields, so a
  // concurrent write (e.g. the main process resolving a different source)
  // is not rolled back by a stale full-object spread.
  const patch = (next: Partial<WallpaperConfig>): Promise<boolean> =>
    patchAppConfig(wallpaperPatch(next))

  // The list is cached for 20 s in the main process; only the explicit
  // «Обновить список» button forces a rescan of the Steam libraries.
  const loadWorkshop = async (force = false): Promise<void> => {
    if (listBusy) return
    setListBusy(true)
    const tId = toast.loading('Ищем обои в Steam Workshop…')
    try {
      const items = await wallpaperListWorkshop(force)
      setWorkshop(items)
      if (items.length === 0) {
        toast.warning('Обои Workshop не найдены', {
          id: tId,
          description:
            'Скачайте обои в Wallpaper Engine (Steam Workshop), затем нажмите «Обновить список».'
        })
      } else {
        toast.success(`Найдено обоев: ${items.length}`, { id: tId })
      }
    } catch (e) {
      toast.error('Не удалось прочитать Steam Workshop', {
        id: tId,
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setListBusy(false)
    }
  }

  const chooseFile = async (source: 'image' | 'video'): Promise<void> => {
    if (pickBusy) return
    setPickBusy(true)
    try {
      const result = await wallpaperPick()
      if (!result.path) return
      const saved = await patch({ enabled: true, source, path: result.path })
      if (saved) toast.success('Обои выбраны', { description: result.name })
    } catch (e) {
      toast.error('Не удалось выбрать файл', {
        description: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setPickBusy(false)
    }
  }

  // A saved Workshop wallpaper used to show an empty picker until the user
  // pressed "Обновить список". Load the list once when that source is active.
  useEffect(() => {
    if (autoLoadRef.current) return
    if (!wallpaper.enabled || wallpaper.source !== 'workshop') return
    autoLoadRef.current = true
    void loadWorkshop()
  }, [wallpaper.enabled, wallpaper.source])

  const effectiveSource = wallpaper.source
  const selectedItem = workshop?.find((item) => item.id === wallpaper.workshopId)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Обои</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <span id="wallpaper-enabled-label" className="text-sm">
              Свои обои
            </span>
            <span className="text-xs text-muted-foreground">
              Заменяют фоновую карту. Видео проигрывается без звука в цикле.
            </span>
          </div>
          <Switch
            id="wallpaper-enabled"
            aria-labelledby="wallpaper-enabled-label"
            checked={wallpaper.enabled}
            onCheckedChange={(enabled) => {
              void patch({ enabled })
            }}
          />
        </div>

        {wallpaper.enabled && (
          <>
            <div className="flex flex-wrap gap-2">
              {SOURCES.map(({ value, label, icon: Icon }) => (
                <Button
                  key={value}
                  size="sm"
                  variant={effectiveSource === value ? 'default' : 'outline'}
                  onClick={() => {
                    void patch({ source: value })
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </Button>
              ))}
            </div>

            {(effectiveSource === 'image' || effectiveSource === 'video') && (
              <div className="rounded-lg border border-stroke bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm">Файл обоев</div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {wallpaper.path
                        ? wallpaper.path
                        : 'Файл не выбран — откроется проводник Windows.'}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pickBusy}
                    onClick={() => {
                      void chooseFile(effectiveSource)
                    }}
                  >
                    {pickBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" />
                    )}
                    Выбрать файл
                  </Button>
                </div>
              </div>
            )}

            {effectiveSource === 'workshop' && (
              <div className="space-y-2 rounded-lg border border-stroke bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm">Обои из Steam Workshop</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      Список берётся из скачанных элементов Wallpaper Engine.
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={listBusy}
                    onClick={() => {
                      void loadWorkshop(true)
                    }}
                  >
                    {listBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Обновить список
                  </Button>
                </div>

                <Select
                  value={wallpaper.workshopId ?? ''}
                  onChange={(e) => {
                    void patch({ workshopId: e.target.value || undefined })
                  }}
                >
                  <option value="">
                    {workshop === null ? 'Нажмите «Обновить список»' : 'Выберите обои'}
                  </option>
                  {(workshop ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} — {item.type}
                      {item.playable ? '' : ' (превью)'}
                    </option>
                  ))}
                </Select>

                {selectedItem && (
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={() => {
                      void wallpaperOpenWorkshop(selectedItem.id)
                    }}
                  >
                    Открыть страницу элемента в Steam
                  </button>
                )}
                <p className="text-xs text-muted-foreground">
                  Сцены Wallpaper Engine (`.pkg`) не воспроизводятся без самого Wallpaper Engine —
                  для них показывается превью. Видео и изображения работают напрямую.
                </p>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <RangeField
                label="Прозрачность"
                value={wallpaper.opacity ?? 100}
                min={10}
                max={100}
                suffix="%"
                onCommit={(value) => {
                  void patch({ opacity: value })
                }}
              />
              <RangeField
                label="Размытие"
                value={wallpaper.blur ?? 0}
                min={0}
                max={32}
                suffix=" px"
                onCommit={(value) => {
                  void patch({ blur: value })
                }}
              />
              <RangeField
                label="Затемнение"
                value={wallpaper.dim ?? 0}
                min={0}
                max={90}
                suffix="%"
                onCommit={(value) => {
                  void patch({ dim: value })
                }}
              />
            </div>

            {resolved?.note && <p className="text-xs text-warning">{resolved.note}</p>}
            {resolved?.title && (
              <p className="text-xs text-muted-foreground">Сейчас: {resolved.title}</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

const RangeField: React.FC<{
  label: string
  value: number
  min: number
  max: number
  suffix: string
  /** Called once the drag/keyboard interaction ends, not on every pixel. */
  onCommit: (value: number) => void
}> = ({ label, value, min, max, suffix, onCommit }) => {
  const [local, setLocal] = useState(value)
  const committedRef = useRef(value)

  useEffect(() => {
    setLocal(value)
    committedRef.current = value
  }, [value])

  const commit = (): void => {
    if (local === committedRef.current) return
    committedRef.current = local
    onCommit(local)
  }

  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono">
          {local}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={local}
        onChange={(e) => setLocal(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
      />
    </label>
  )
}

export default WallpaperCard
