import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, RefreshCw } from 'lucide-react'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { useUpdateCheck } from '@renderer/hooks/use-update-check'
import { tgwsPatch, zapretPatch } from '@renderer/lib/config-patch'
import { Card, CardContent, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Label } from '@renderer/components/ui/label'
import { Switch } from '@renderer/components/ui/switch'
import { SettingRow } from '@renderer/components/ui/setting-row'
import { Button } from '@renderer/components/ui/button'
import { appRelaunch, getAppVersion } from '@renderer/utils/ipc'
import BasePage from '@renderer/components/base/base-page'
import WallpaperCard from '@renderer/components/wallpaper-card'
import {
  BUNDLED_TGWS_VERSION,
  BUNDLED_ZAPRET_VERSION,
  POWER_ON_BANNER_STYLE
} from '@renderer/lib/utils'

const themes: AppTheme[] = ['light', 'dark']
const themeLabels: Record<AppTheme, string> = {
  light: 'Светлая',
  dark: 'Тёмная'
}

/**
 * Suffix for a version row: an explicit check can find an update even with
 * automatic checks off, and the result must stay visible after navigating
 * away from Settings.
 */
function availableLabel(
  info: { hasUpdate: boolean; tag?: string; latest?: string } | undefined
): string {
  if (!info?.hasUpdate || !info.tag) return ''
  return ` · доступно ${info.latest ? `v${info.latest}` : info.tag}`
}

const Settings: React.FC = () => {
  const { appConfig, patchAppConfig } = useAppConfig()
  const appUpdates = useUpdateCheck('app')
  const tgwsUpdates = useUpdateCheck('tgws')
  const zapretUpdates = useUpdateCheck('zapret')
  // Explicit checks store their result for the session, so these survive the
  // route to Telegram/Zapret/Home and the banners there pick them up too.
  const appUpdate = appUpdates.info
  const tgwsUpdate = tgwsUpdates.info
  const zapretUpdate = zapretUpdates.info
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const checkingRef = useRef(false)
  const [appVersion, setAppVersion] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getAppVersion()
      .then((value) => {
        if (!cancelled) setAppVersion(value)
      })
      .catch(() => {
        if (!cancelled) setAppVersion(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const checkUpdates = async (): Promise<void> => {
    if (checkingRef.current) return
    checkingRef.current = true
    setCheckingUpdates(true)
    try {
      // Manual checks work even when automatic ones are switched off; they
      // force a fresh IPC round-trip and share the result with the banners.
      const [tgws, zapret, app] = await Promise.allSettled([
        tgwsUpdates.check(),
        zapretUpdates.check(),
        appUpdates.check()
      ])
      const ok: string[] = []
      const failed: string[] = []
      if (tgws.status === 'fulfilled') {
        ok.push(
          tgws.value.hasUpdate
            ? `TgWsProxy: доступно v${tgws.value.latest}`
            : `TgWsProxy: v${tgws.value.installed ?? BUNDLED_TGWS_VERSION} — актуально`
        )
      } else {
        failed.push(
          `TgWsProxy: ${tgws.reason instanceof Error ? tgws.reason.message : String(tgws.reason)}`
        )
      }
      if (zapret.status === 'fulfilled') {
        ok.push(
          zapret.value.hasUpdate
            ? `Zapret: доступно v${zapret.value.latest}`
            : `Zapret: v${zapret.value.installed ?? BUNDLED_ZAPRET_VERSION} — актуально`
        )
      } else {
        failed.push(
          `Zapret: ${zapret.reason instanceof Error ? zapret.reason.message : String(zapret.reason)}`
        )
      }
      if (app.status === 'fulfilled') {
        ok.push(
          app.value.hasUpdate
            ? `SkipNet: доступно v${app.value.latest}`
            : `SkipNet: v${app.value.installed} — актуально`
        )
      } else {
        failed.push(
          `SkipNet: ${app.reason instanceof Error ? app.reason.message : String(app.reason)}`
        )
      }
      if (failed.length > 0) {
        toast.error('Проверка обновлений', { description: failed.join(' · ') })
      } else {
        toast.success('Проверка обновлений завершена', {
          description: ok.join(' · '),
          style: POWER_ON_BANNER_STYLE
        })
      }
    } finally {
      checkingRef.current = false
      setCheckingUpdates(false)
    }
  }

  return (
    <BasePage title="Настройки">
      <div className="px-4 pb-6 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Внешний вид</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-sm">Тема</Label>
              <div className="flex gap-2 mt-2">
                {themes.map((theme) => (
                  <Button
                    key={theme}
                    size="sm"
                    variant={appConfig?.appTheme === theme ? 'default' : 'outline'}
                    onClick={() => {
                      void patchAppConfig({ appTheme: theme })
                    }}
                  >
                    {themeLabels[theme]}
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <WallpaperCard />

        <Card>
          <CardHeader>
            <CardTitle>Запуск</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SettingRow label="Запускать при входе в Windows" htmlFor="settings-auto-launch">
              <Switch
                id="settings-auto-launch"
                checked={appConfig?.autoLaunch ?? false}
                onCheckedChange={(v) => {
                  void patchAppConfig({ autoLaunch: v })
                }}
              />
            </SettingRow>
            <SettingRow label="Тихий старт (без окна)" htmlFor="settings-silent-start">
              <Switch
                id="settings-silent-start"
                checked={appConfig?.silentStart ?? false}
                onCheckedChange={(v) => {
                  void patchAppConfig({ silentStart: v })
                }}
              />
            </SettingRow>
            <SettingRow label="Автозапуск Telegram" htmlFor="settings-tgws-autostart">
              <Switch
                id="settings-tgws-autostart"
                checked={appConfig?.tgws?.autoStart ?? false}
                disabled={!appConfig?.tgws}
                onCheckedChange={(v) => {
                  void patchAppConfig(tgwsPatch({ autoStart: v }))
                }}
              />
            </SettingRow>
            <SettingRow label="Автозапуск Zapret" htmlFor="settings-zapret-autostart">
              <Switch
                id="settings-zapret-autostart"
                checked={appConfig?.zapret?.autoStart ?? false}
                disabled={!appConfig?.zapret}
                onCheckedChange={(v) => {
                  void patchAppConfig(zapretPatch({ autoStart: v }))
                }}
              />
            </SettingRow>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Интерфейс</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SettingRow
              label="Иконка в трее"
              htmlFor="settings-tray-icon"
              description="Если выключена — при нажатии на «X» приложение полностью закрывается и завершает работу."
            >
              <Switch
                id="settings-tray-icon"
                checked={!(appConfig?.disableTray ?? false)}
                onCheckedChange={(v) => {
                  void patchAppConfig({ disableTray: !v })
                }}
              />
            </SettingRow>
            <SettingRow
              label="Убрать иконку с панели задач"
              htmlFor="settings-taskbar-icon"
              description="Не применяется, если иконка в трее выключена: в этом случае «X» полностью закрывает приложение."
            >
              <Switch
                id="settings-taskbar-icon"
                checked={appConfig?.hideTaskbarIcon ?? false}
                onCheckedChange={(v) => {
                  void patchAppConfig({ hideTaskbarIcon: v })
                }}
              />
            </SettingRow>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Обновления</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SettingRow
              label="Проверять обновления автоматически"
              htmlFor="settings-auto-update"
              description="Показывает окно обновления SkipNet, когда выходит новая версия."
            >
              <Switch
                id="settings-auto-update"
                checked={appConfig?.autoCheckUpdate ?? true}
                onCheckedChange={(v) => {
                  void patchAppConfig({ autoCheckUpdate: v })
                }}
              />
            </SettingRow>
            <SettingRow
              label="SkipNet"
              description={`Установлено: v${appVersion ?? '…'}${availableLabel(appUpdate)}`}
            >
              <span className="text-xs text-muted-foreground">Приложение</span>
            </SettingRow>
            <SettingRow
              label="Telegram WS (TgWsProxy)"
              description={`Установлено: v${appConfig?.tgws?.installedVersion ?? BUNDLED_TGWS_VERSION}${availableLabel(tgwsUpdate)}`}
            >
              <span className="text-xs text-muted-foreground">Компонент</span>
            </SettingRow>
            <SettingRow
              label="Zapret"
              description={`Установлено: v${appConfig?.zapret?.installedVersion ?? BUNDLED_ZAPRET_VERSION}${availableLabel(zapretUpdate)}`}
            >
              <span className="text-xs text-muted-foreground">Компонент</span>
            </SettingRow>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stroke pt-3">
              <span className="text-xs text-muted-foreground">
                Проверка идёт через GitHub, при блокировке — через резервное зеркало.
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={checkingUpdates}
                onClick={() => {
                  void checkUpdates()
                }}
              >
                {checkingUpdates ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                Проверить обновления
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Дополнительно</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SettingRow
              label="Отключить аппаратное ускорение"
              htmlFor="settings-disable-gpu"
              description="Изменение применится после перезапуска приложения."
            >
              <Switch
                id="settings-disable-gpu"
                checked={appConfig?.disableGPU ?? false}
                onCheckedChange={(v) => {
                  void patchAppConfig({ disableGPU: v })
                }}
              />
            </SettingRow>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await appRelaunch()
                } catch (e) {
                  toast.error('Не удалось перезапустить приложение', {
                    description: e instanceof Error ? e.message : String(e)
                  })
                }
              }}
            >
              Перезапустить приложение
            </Button>
          </CardContent>
        </Card>
      </div>
    </BasePage>
  )
}

export default Settings
