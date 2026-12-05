import { create } from 'zustand'
import { toast } from 'sonner'
import {
  zapretGetStrategyTestResults,
  zapretIsStrategyTestRunning,
  type StrategyTestProgress,
  type StrategyTestReport
} from '@renderer/utils/ipc'
import { POWER_ON_BANNER_STYLE } from '@renderer/lib/utils'

interface ZapretTestStore {
  progress: StrategyTestProgress | null
  report: StrategyTestReport | null
  isRunning: boolean
  /**
   * True once the initial `zapret:getStrategyTestResults` /
   * `zapret:isStrategyTestRunning` pair has settled. The Zapret page waits for
   * this before its auto-test so a stale "no report" snapshot cannot trigger
   * a second sweep while hydration is still in flight (R22).
   */
  hydrated: boolean
  set: (patch: Partial<ZapretTestStore>) => void
}

export const useZapretTestStore = create<ZapretTestStore>((set) => ({
  progress: null,
  report: null,
  isRunning: false,
  hydrated: false,
  set: (patch) => set(patch)
}))

let lastToastedRanAt: number | null = null
// Set as soon as a live progress event arrives. The hydration request below is
// fired at the same time but resolves later, and must not overwrite fresher
// state with its earlier snapshot.
let progressSeen = false

export const attachZapretTestStore = (): (() => void) => {
  progressSeen = false
  lastToastedRanAt = null
  let detached = false

  const off = window.skipnet.on('zapret:testProgress', (...args) => {
    const [p] = args as [StrategyTestProgress]
    progressSeen = true
    const isRunning = p.phase === 'starting' || p.phase === 'testing'
    useZapretTestStore.getState().set({
      progress: p,
      isRunning,
      report: p.report ?? useZapretTestStore.getState().report
    })

    // Single global completion notification — appears on whichever tab
    // the user is currently looking at. Same vivid-green styling as the
    // other "power-on" success toasts (zapret install, copy-link, etc).
    if (p.phase === 'completed' && p.report && p.report.ranAt !== lastToastedRanAt) {
      lastToastedRanAt = p.report.ranAt
      if (p.report.cancelled) {
        // A cancelled sweep is not a success: don't report "прошли проверку"
        // for a partial (or empty) result set.
        toast.info('Тестирование стратегий отменено', {
          description: 'Прежняя стратегия восстановлена.',
          duration: 6000
        })
      } else {
        const passed = Object.values(p.report.results).filter((r) => r.passed).length
        const total = Object.keys(p.report.results).length
        // Upstream always names a "best" config, even when every probe failed;
        // only show the hint when that strategy actually passed traffic.
        const best = p.report.bestStrategy
        const bestPassed = best ? p.report.results[best]?.passed === true : false
        toast.success('Тестирование стратегий завершено', {
          description:
            total > 0
              ? `Прошли проверку: ${passed} из ${total}` +
                (bestPassed && best ? `. Лучшая: ${best}` : '')
              : undefined,
          style: POWER_ON_BANNER_STYLE,
          duration: 6000
        })
      }
    }
    if (p.phase === 'error') {
      toast.error('Тест стратегий завершён с ошибкой', {
        description: p.message,
        duration: 6000
      })
    }
  })

  // Hydrate initial state. If a sweep is currently running we mark
  // isRunning=true so the strategies card is locked out immediately
  // even before the next 'testing' tick lands.
  Promise.all([
    zapretGetStrategyTestResults().catch(() => null),
    zapretIsStrategyTestRunning().catch(() => false)
  ]).then(([report, running]) => {
    // A detach during hydration (HMR / StrictMode double mount) must not let
    // the old session's snapshot overwrite the fresh one.
    if (detached || progressSeen) return
    useZapretTestStore.getState().set({
      report: report ?? null,
      isRunning: running,
      progress: running ? { phase: 'testing' } : null
    })
  }).finally(() => {
    if (!detached) useZapretTestStore.getState().set({ hydrated: true })
  })

  return () => {
    detached = true
    off()
    // Module-level toast bookkeeping must not leak across attach sessions.
    progressSeen = false
    lastToastedRanAt = null
  }
}
