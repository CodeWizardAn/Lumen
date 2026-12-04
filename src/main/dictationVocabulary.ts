/**
 * Where dictation gets its spellings.
 *
 * Whisper hears sounds, not spellings, so a name it has never been told comes back
 * phonetically ("daemon" as "demn", "Mac" as "map"). The phonetic matcher in
 * dictationPhonetics can put the right spelling back, but only for terms it is given,
 * and the question of *which* terms is the whole problem.
 *
 * It used to be answered with a list written into the source: a few dozen brand names,
 * plus regular expressions for individual phrases that had once been misheard. A list
 * like that can only ever cover what its author happened to think of, every new miss
 * needs another line, and it spends its matching effort on terms the speaker will never
 * say. So there is no list here. Every term comes from somewhere that knows about this
 * speaker, this screen, or this moment:
 *
 *  - words the user declared in Settings, which are theirs and the most deliberate signal
 *  - identifiers read off the screen they are dictating into, which is what they are
 *    looking at and therefore likely to name
 *  - terms the active window contributed, such as its title or their selection
 *
 * Add a source by passing it in. Nothing is built in, and `collectVocabulary({})` is
 * empty by design.
 */

export interface VocabularySources {
  /** Words the user typed into Settings themselves. */
  customWords?: readonly string[]
  /** Identifiers harvested from what is on screen right now. */
  screenWords?: readonly string[]
  /** Anything the active window contributed: its title, a selection, a document name. */
  contextWords?: readonly string[]
}

/** Longer than this is a sentence that was caught by mistake, not a term worth spelling. */
const LONGEST_TERM_WORDS = 6
/** A term has to be long enough that matching it by sound means something. */
const SHORTEST_TERM_CHARACTERS = 2

function usable(term: string): boolean {
  const trimmed = term.trim()
  if (trimmed.length < SHORTEST_TERM_CHARACTERS) return false
  if (trimmed.split(/\s+/).length > LONGEST_TERM_WORDS) return false
  // Something has to be pronounceable in it, or it cannot be matched against speech.
  return /[\p{L}]/u.test(trimmed)
}

/**
 * The terms to try putting back into a transcript, best first.
 *
 * Order is deliberate: the matcher takes the first term that fits, so the user's own
 * words win over whatever happened to be on screen behind them. Spellings are compared
 * without case so "GitHub" and "github" are one term, and the first spelling seen is the
 * one kept, which is why the user's own comes first.
 */
export function collectVocabulary(sources: VocabularySources): string[] {
  const ordered = [
    ...(sources.customWords ?? []),
    ...(sources.screenWords ?? []),
    ...(sources.contextWords ?? [])
  ]
  const kept: string[] = []
  const seen = new Set<string>()
  for (const term of ordered) {
    if (typeof term !== 'string') continue
    const trimmed = term.trim()
    if (!usable(trimmed)) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(trimmed)
  }
  return kept
}
