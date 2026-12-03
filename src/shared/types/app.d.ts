interface AppVersion {
  version: string
  changelog: string
}

interface AppConfig {
  // ---- Migration marker
  configVersion?: number
  // BUILD_ID baked into the main bundle that last wrote this config. When a
  // freshly-installed build sees a different value here it regenerates the
  // TG WS secret + URL so two installs never share credentials.
  lastBuildId?: string

  // ---- Appearance & locale
  appTheme: AppTheme
  customTheme?: string
  wallpaper?: WallpaperConfig
  disableTray?: boolean
  hideTaskbarIcon?: boolean
  autoLaunch?: boolean
  silentStart?: boolean
  language?: 'en-US' | 'ru-RU' | 'zh-CN'

  // ---- Updates
  autoCheckUpdate: boolean
  // Tag the user explicitly dismissed via the "Later" button on the
  // full-screen SkipNet-update overlay. The overlay stays hidden until
  // GitHub publishes a release with a different tag.
  dismissedAppUpdateTag?: string

  // ---- Logs
  maxLogDays: number

  // ---- Shortcuts
  showWindowShortcut?: string
  restartAppShortcut?: string
  tgwsToggleShortcut?: string
  zapretToggleShortcut?: string

  // ---- GPU / low-level
  disableGPU: boolean

  // ---- Feature-specific sub-configs
  tgws?: TgwsConfig
  zapret?: ZapretConfig
}

/**
 * Deep-partial shape for config patches.
 *
 * `Partial<AppConfig>` only makes `tgws`/`zapret` optional as whole objects, so
 * a leaf-only patch (`{ zapret: { checkUpdates: true } }`) was rejected by the
 * compiler even though `deepMerge` handles it correctly.
 */
type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

type AppConfigPatch = DeepPartial<AppConfig>

interface WallpaperConfig {
  enabled: boolean
  /** Where the wallpaper comes from. */
  source: 'image' | 'video' | 'workshop'
  /** Absolute path for the `image` / `video` sources. */
  path?: string
  /** Wallpaper Engine Steam Workshop item id (`source: 'workshop'`). */
  workshopId?: string
  /** Wallpaper opacity in percent (10–100). */
  opacity?: number
  /** Gaussian blur in pixels (0–32). */
  blur?: number
  /** Dark overlay in percent (0–90) for readability. */
  dim?: number
}

interface TgwsConfig {
  enabled: boolean
  autoStart?: boolean
  host: string            // default 127.0.0.1
  port: number            // default 1443
  secret: string          // 32-hex MTProto secret
  dcIp?: string[]         // e.g. ['2:149.154.167.220']
  bufKb?: number          // default 256
  poolSize?: number       // default 4
  verbose?: boolean
  cfproxy?: boolean
  cfproxyPriority?: boolean
  cfproxyUserDomain?: string
  fakeTlsDomain?: string
  // Version of the TgWsProxy_windows.exe shipped/updated in the bundled
  // resources/tgws/ folder. Set by the auto-updater. Used to decide whether a
  // newer Flowseal/tg-ws-proxy release is available.
  installedVersion?: string
  // Tag the user explicitly dismissed via "Later"; updater stays quiet
  // for that exact tag until upstream ships a fresher one.
  dismissedUpdateTag?: string
}

interface ZapretConfig {
  enabled: boolean
  autoStart?: boolean
  activeStrategy?: string          // file name of the .bat strategy
  gameFilter?: boolean             // legacy on/off flag, migrated to gameFilterMode
  // Game filter (utils/game_filter.enabled). `disabled` leaves
  // general.bat's default 12 port so the extra rules are effectively off.
  gameFilterMode?: 'disabled' | 'all' | 'tcp' | 'udp'
  gameFilterTcpRange?: string      // e.g. '1024-65535' or '1024-1934,1936-65535'
  gameFilterUdpRange?: string
  ipsetMode?: 'none' | 'loaded' | 'any'
  // Flowseal 2.0+ "YouTube WS" mode (utils/youtube_ws.enabled). Undefined
  // means "leave upstream's default", which is ws-disorder.
  youtubeWsMode?: 'disabled' | 'ws-fake' | 'ws-disorder' | 'ws-disorder2'
  // Automatic Zapret update check (banner on the Zapret page). Mirrors
  // `utils/check_updates.enabled` in the bundle.
  checkUpdates?: boolean
  // Version of the unpacked Flowseal/zapret-discord-youtube bundle in the
  // bundled resources/zapret folder. Set when the user installs/updates from
  // the auto-updater. Used to decide whether a newer GitHub release exists.
  installedVersion?: string
  // ISO timestamp + tag the user explicitly dismissed via "Later". The
  // updater will stay quiet for that exact tag until a newer one ships.
  dismissedUpdateTag?: string
}

type CoreStatusState = 'stopped' | 'starting' | 'running' | 'stopping' | 'error'

interface CoreStatus {
  state: CoreStatusState
  pid?: number
  startedAt?: number
  lastError?: string
}
