import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { AnswerCard } from '../shared/ipc'
import { emptyRecapState, isRecapTime, weekKey, weeklyRecap, type RecapState } from '../shared/weeklyRecap'
import { showQuietNotice } from './quietNotice'
import type { ScrapStore } from './scrapStore'

/**
 * Once a week, after 9, a quiet notification looks back on what they kept in the last seven days (what and when:
 * src/shared/weeklyRecap.ts). Clicking it, or the system showing nothing, opens the recap as a card. It is all on this
 * Mac: nothing is sent anywhere to build or show it, and the log never says what was in it.
 */

const CHECK_EVERY_MS = 10 * 60_000
/** Shortly after launch too, so a Mac opened on Monday at 10 doesn't wait for the first tick. */
const FIRST_CHECK_AFTER_MS = 60_000

export interface WeeklyRecapNoticeOptions {
  store: ScrapStore
  isEnabled: () => boolean
  /** They clicked the notification (or it could not be shown): show the recap. */
  onOpen: (card: Extract<AnswerCard, { kind: 'notes' }>) => void
  log: (message: string) => void
  now?: () => number
}

export class WeeklyRecapNotice {
  private state: RecapState
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: WeeklyRecapNoticeOptions) {
    this.state = this.read()
  }

  start(): void {
    setTimeout(() => this.check(), FIRST_CHECK_AFTER_MS).unref()
    this.timer = setInterval(() => this.check(), CHECK_EVERY_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** This week's recap: once, after 9, and only when they kept enough to look back on. */
  check(): void {
    if (!this.options.isEnabled()) return
    const now = this.options.now?.() ?? Date.now()
    if (!isRecapTime(new Date(now), this.state)) return
    if (!this.show(now)) return
    this.state = { lastShownWeek: weekKey(now) }
    this.write()
  }

  /** Settings → "Show this week's": whatever the day. It doesn't use up the week's recap. False when they kept too little. */
  showNow(): boolean {
    return this.show(this.options.now?.() ?? Date.now())
  }

  private show(now: number): boolean {
    const recap = weeklyRecap(this.options.store.list(false), now)
    if (!recap) return false
    showQuietNotice({ title: recap.title, body: recap.body, label: 'weekly recap', onOpen: () => this.options.onOpen(recap.card), log: this.options.log })
    return true
  }

  private read(): RecapState {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath(), 'utf8')) as Partial<RecapState>
      return { lastShownWeek: typeof parsed.lastShownWeek === 'string' ? parsed.lastShownWeek : null }
    } catch {
      return emptyRecapState()
    }
  }

  private write(): void {
    try {
      writeFileSync(this.filePath(), JSON.stringify(this.state))
    } catch {
      // The recap might show twice in a week; nothing else depends on this file.
    }
  }

  private filePath(): string {
    return join(app.getPath('userData'), 'weekly-recap.json')
  }
}
