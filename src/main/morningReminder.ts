import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { emptyResurfaceState, isResurfaceTime, pickResurfaced, reminderText, type ResurfaceState } from '../shared/resurface'
import { localDayKey } from '../shared/scraps'
import { showQuietNotice } from './quietNotice'
import type { ScrapStore } from './scrapStore'

/**
 * Once a day, after 9, one thing they saved comes back as a notification (what and when: src/shared/resurface.ts).
 * It is all on this Mac: nothing is sent anywhere to pick it or show it, and the log never says which scrap.
 */

const CHECK_EVERY_MS = 10 * 60_000
/** Shortly after launch too, so a Mac opened at 10 doesn't wait for the first tick. */
const FIRST_CHECK_AFTER_MS = 45_000

export interface MorningReminderOptions {
  store: ScrapStore
  isEnabled: () => boolean
  /** They clicked the notification: show that scrap. */
  onOpen: (scrapId: string) => void
  log: (message: string) => void
  now?: () => number
}

export class MorningReminder {
  private state: ResurfaceState
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: MorningReminderOptions) {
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

  /** Today's reminder: when it's the morning, none has been shown today, and something has aged enough to bring back. */
  check(): void {
    if (!this.options.isEnabled()) return
    const now = this.options.now?.() ?? Date.now()
    if (!isResurfaceTime(new Date(now), this.state)) return
    const scraps = this.options.store.list(false)
    const scrap = pickResurfaced(scraps, this.state, now)
    if (!scrap || !this.show(scrap.id, now)) return
    // Scraps they've deleted since are forgotten, so the file doesn't grow for ever.
    const kept = new Set(scraps.map((item) => item.id))
    const shown = Object.fromEntries(Object.entries(this.state.shown).filter(([id]) => kept.has(id)))
    this.state = { lastShownDay: localDayKey(now), shown: { ...shown, [scrap.id]: now } }
    this.write()
  }

  /** Settings → "Show one now": any saved scrap, whatever the hour. It doesn't use up today's reminder. */
  showNow(): boolean {
    const now = this.options.now?.() ?? Date.now()
    const scrap = pickResurfaced(this.options.store.list(false), this.state, now, Math.random, true)
    return scrap ? this.show(scrap.id, now) : false
  }

  private show(scrapId: string, now: number): boolean {
    const scrap = this.options.store.get(scrapId, false)
    if (!scrap) return false
    const { title, body } = reminderText(scrap, now)
    showQuietNotice({ title, body, label: 'morning reminder', onOpen: () => this.options.onOpen(scrapId), log: this.options.log })
    return true
  }

  private read(): ResurfaceState {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath(), 'utf8')) as Partial<ResurfaceState>
      const shown: Record<string, number> = {}
      for (const [id, at] of Object.entries(parsed.shown ?? {})) if (typeof at === 'number') shown[id] = at
      return { lastShownDay: typeof parsed.lastShownDay === 'string' ? parsed.lastShownDay : null, shown }
    } catch {
      return emptyResurfaceState()
    }
  }

  private write(): void {
    try {
      writeFileSync(this.filePath(), JSON.stringify(this.state))
    } catch {
      // The reminder just might show twice in a day; nothing else depends on this file.
    }
  }

  private filePath(): string {
    return join(app.getPath('userData'), 'resurfaced.json')
  }
}
