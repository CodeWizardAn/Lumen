import type { AnswerCard } from './ipc'
import { localDayKey, SCRAP_CATEGORIES, SCRAP_CATEGORY_META, savedWhen, type ScrapCategory, type ScrapItem } from './scraps'

/**
 * The weekly recap: once a week, what they kept in the last seven days, in a quiet notification that opens as a card.
 * Pure rules, no clock or Electron here (src/main/weeklyRecap.ts does the showing). It is built on this Mac from their
 * scraps' titles and counts; nothing is sent anywhere to make it.
 */

export const RECAP_WINDOW_MS = 7 * 24 * 3_600_000
/** Fewer than this and there is no week to look back on: it stays quiet. */
export const RECAP_MIN_SCRAPS = 3
/** The local hour from which the week's recap may appear. */
export const RECAP_FROM_HOUR = 9
const MAX_POINTS = 8
const MAX_TITLE_CHARACTERS = 70

export interface RecapState {
  /** The Monday (local YYYY-MM-DD) of the week it was last shown for: at most one a week. */
  lastShownWeek: string | null
}

export const emptyRecapState = (): RecapState => ({ lastShownWeek: null })

/** The local date of the Monday that starts the week `time` falls in. */
export function weekKey(time: number): string {
  const date = new Date(time)
  const daysSinceMonday = (date.getDay() + 6) % 7
  return localDayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysSinceMonday).getTime())
}

/** After 9 in the morning, and nothing shown yet this week. */
export function isRecapTime(now: Date, state: RecapState): boolean {
  return now.getHours() >= RECAP_FROM_HOUR && state.lastShownWeek !== weekKey(now.getTime())
}

/** What they kept in the last seven days, newest first. */
export function keptThisWeek(scraps: readonly ScrapItem[], now: number): ScrapItem[] {
  return scraps.filter((scrap) => now - scrap.at <= RECAP_WINDOW_MS && scrap.at <= now).sort((a, b) => b.at - a.at)
}

/** "3 ideas, 2 to read and 1 fix": the biggest group first. */
export function countsSentence(scraps: readonly ScrapItem[]): string {
  const counts = new Map<ScrapCategory, number>()
  for (const scrap of scraps) counts.set(scrap.category, (counts.get(scrap.category) ?? 0) + 1)
  const parts = SCRAP_CATEGORIES.filter((category) => counts.has(category))
    .sort((a, b) => counts.get(b)! - counts.get(a)!)
    .map((category) => {
      const count = counts.get(category)!
      const meta = SCRAP_CATEGORY_META[category]
      return `${count} ${(count === 1 ? meta.singular : meta.label).toLowerCase()}`
    })
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** A title as a line on a card: no characters the card would read as formatting or maths, and not too long. */
function plainTitle(title: string): string {
  const clean = title.replace(/[$*_`[\]]/g, '').replace(/\s+/g, ' ').trim()
  return clean.length <= MAX_TITLE_CHARACTERS ? clean : `${clean.slice(0, MAX_TITLE_CHARACTERS).replace(/\s+\S*$/, '')}…`
}

export interface WeeklyRecap {
  title: string
  body: string
  card: Extract<AnswerCard, { kind: 'notes' }>
}

/** The recap of the last seven days, or null when they kept too little to look back on. */
export function weeklyRecap(scraps: readonly ScrapItem[], now: number): WeeklyRecap | null {
  const week = keptThisWeek(scraps, now)
  if (week.length < RECAP_MIN_SCRAPS) return null
  const counts = countsSentence(week)
  const shown = week.slice(0, MAX_POINTS)
  const points = [
    `You kept ${week.length} things this week: ${counts}.`,
    ...shown.map((scrap) => `${plainTitle(scrap.title)} (${SCRAP_CATEGORY_META[scrap.category].singular.toLowerCase()}, ${savedWhen(now - scrap.at)})`)
  ]
  if (week.length > shown.length) points.push(`And ${week.length - shown.length} more in your Scrapbook.`)
  return {
    title: 'Your week in Wiser',
    body: `You kept ${week.length} things this week: ${counts}. Open to see them.`,
    card: { kind: 'notes', title: 'Your week in Wiser', points, flashcards: [] }
  }
}
