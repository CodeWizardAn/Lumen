/**
 * Spoken shortcuts (Settings → Voice): a phrase they say and the text Wiser writes instead, so "my sign-off" types their
 * whole sign-off and "my address" their address. The list is theirs, kept on this Mac; nothing here knows any phrase.
 *
 * A shortcut fires only when a whole dictation (or, hands-free, a whole phrase) is its phrase and nothing else, so one
 * said in the middle of a sentence is written as said. The words are compared without capitals, punctuation or spaces:
 * the tidy model writes "my sign off" as "My sign-off." and that is still the phrase.
 */

export interface SpokenShortcut {
  /** What they say. */
  say: string
  /** What is written instead; may be several lines. */
  write: string
}

export const MAX_SPOKEN_SHORTCUTS = 40
export const MAX_SHORTCUT_SAY_LENGTH = 60
export const MAX_SHORTCUT_WRITE_LENGTH = 2_000

/** A phrase as it is matched: its letters and digits, in lower case, in any script. */
export function shortcutKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * Shortcuts from anything (the settings file, the Hub): each with a phrase and a text, trimmed, within the limits, once
 * per phrase (the first wins), at most MAX_SPOKEN_SHORTCUTS. Never throws; anything else gives an empty list.
 */
export function normalizeSpokenShortcuts(input: unknown): SpokenShortcut[] {
  if (!Array.isArray(input)) return []
  const shortcuts: SpokenShortcut[] = []
  const seen = new Set<string>()
  for (const item of input) {
    const say = typeof item?.say === 'string' ? item.say.replace(/\s+/g, ' ').trim() : ''
    const write = typeof item?.write === 'string' ? item.write.replace(/\r\n?/g, '\n').trim() : ''
    const key = shortcutKey(say)
    if (!key || !write || say.length > MAX_SHORTCUT_SAY_LENGTH || write.length > MAX_SHORTCUT_WRITE_LENGTH || seen.has(key)) continue
    seen.add(key)
    shortcuts.push({ say, write })
    if (shortcuts.length >= MAX_SPOKEN_SHORTCUTS) break
  }
  return shortcuts
}

/**
 * The text to write for what was dictated: a shortcut's text when the dictation is exactly its phrase (keeping the space
 * before it, so a hands-free phrase still follows the one before), otherwise the dictation as it is.
 */
export function expandSpokenShortcut(text: string, shortcuts: readonly SpokenShortcut[]): { text: string; expanded: boolean } {
  const key = shortcutKey(text)
  if (!key) return { text, expanded: false }
  const match = shortcuts.find((shortcut) => shortcutKey(shortcut.say) === key)
  if (!match) return { text, expanded: false }
  return { text: `${/^\s*/.exec(text)?.[0] ?? ''}${match.write}`, expanded: true }
}
