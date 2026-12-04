import type { ActivityEntry } from './activity'

/**
 * What of their recent dictations may go with a question, so they can ask Wiser "what did I dictate about the budget?".
 * Only when they switch it on (it is off until then): short excerpts of the last two weeks, newest first, with
 * anything that looks like a secret masked. Never audio, and never anything older or longer than this.
 */

export interface DictationExcerpt {
  at: number
  text: string
}

export const DICTATION_MEMORY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000
export const MAX_DICTATION_EXCERPTS = 30
export const MAX_EXCERPT_CHARACTERS = 220
/** A few words ("ok thanks") are not worth remembering or sending. */
const MIN_WORDS = 6

export function dictationExcerpts(entries: readonly Pick<ActivityEntry, 'at' | 'kind' | 'heard'>[], now: number, mask: (text: string) => string = (text) => text): DictationExcerpt[] {
  const seen = new Set<string>()
  const excerpts: DictationExcerpt[] = []
  for (const entry of [...entries].sort((a, b) => b.at - a.at)) {
    if (entry.kind !== 'dictation' || !entry.heard) continue
    if (entry.at > now || now - entry.at > DICTATION_MEMORY_WINDOW_MS) continue
    const text = mask(entry.heard).replace(/\s+/g, ' ').trim()
    if (text.split(' ').length < MIN_WORDS) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    excerpts.push({ at: entry.at, text: shorten(text) })
    if (excerpts.length >= MAX_DICTATION_EXCERPTS) break
  }
  return excerpts
}

/** Cut at a word, so an excerpt never ends mid-word. */
function shorten(text: string): string {
  if (text.length <= MAX_EXCERPT_CHARACTERS) return text
  const cut = text.slice(0, MAX_EXCERPT_CHARACTERS)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : MAX_EXCERPT_CHARACTERS)}…`
}
