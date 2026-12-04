import { localDayKey, savedWhen, type ScrapItem } from './scraps'

/**
 * The morning reminder: once a day, one thing they saved comes back as a notification. Pure rules, no clock or
 * Electron here, so what comes back and when stays easy to test (src/main/morningReminder.ts does the showing).
 */

/** A scrap is only brought back once it has had time to be forgotten. */
export const RESURFACE_MIN_AGE_MS = 20 * 3_600_000
/** And not again for two weeks. */
export const RESURFACE_REPEAT_MS = 14 * 24 * 3_600_000
/** The local hour from which the day's reminder may appear. */
export const RESURFACE_FROM_HOUR = 9
const MAX_BODY_CHARACTERS = 120

export interface ResurfaceState {
  /** The local day (YYYY-MM-DD) of the last reminder: at most one a day. */
  lastShownDay: string | null
  /** When each scrap was last brought back (ms). */
  shown: Record<string, number>
}

export const emptyResurfaceState = (): ResurfaceState => ({ lastShownDay: null, shown: {} })

/** After 9 in the morning, and nothing shown yet today. */
export function isResurfaceTime(now: Date, state: ResurfaceState): boolean {
  return now.getHours() >= RESURFACE_FROM_HOUR && state.lastShownDay !== localDayKey(now.getTime())
}

/**
 * What to bring back: a scrap that has aged a little and hasn't come back lately. Ones never shown go first,
 * picked at random so it isn't always the oldest; after that, the one shown longest ago.
 * `anyScrap` ignores the age and repeat rules (the "show one now" button).
 */
export function pickResurfaced(scraps: readonly ScrapItem[], state: ResurfaceState, now: number, random: () => number = Math.random, anyScrap = false): ScrapItem | null {
  const eligible = scraps.filter((scrap) => {
    if (anyScrap) return true
    const lastShown = state.shown[scrap.id]
    return now - scrap.at >= RESURFACE_MIN_AGE_MS && (lastShown === undefined || now - lastShown >= RESURFACE_REPEAT_MS)
  })
  const fresh = eligible.filter((scrap) => state.shown[scrap.id] === undefined)
  if (fresh.length > 0) return fresh[Math.floor(random() * fresh.length)] ?? null
  return [...eligible].sort((a, b) => (state.shown[a.id] ?? 0) - (state.shown[b.id] ?? 0))[0] ?? null
}

/** The notification: the scrap's title, then when they saved it and, in their own words if they spoke, what they said. */
export function reminderText(scrap: ScrapItem, now: number): { title: string; body: string } {
  const said = scrap.said ? `“${shorten(scrap.said)}”` : shorten(scrap.note)
  return { title: scrap.title, body: `You saved this ${savedWhen(now - scrap.at)}. ${said}` }
}

function shorten(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= MAX_BODY_CHARACTERS) return clean
  return `${clean.slice(0, MAX_BODY_CHARACTERS).replace(/\s+\S*$/, '')}…`
}
