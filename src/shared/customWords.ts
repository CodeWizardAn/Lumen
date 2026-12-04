/**
 * Words the person wants spelled right when they dictate: names, products, jargon (Settings → General → "Words Wiser
 * should spell right"). Kept on this Mac; each dictation sends them as a hint to speech-to-text and to the tidy model,
 * so "Supabase" doesn't come out as "super base". The server (server/src/customWords.ts) keeps the same limits.
 */

export const MAX_CUSTOM_WORDS = 100
export const MAX_CUSTOM_WORD_LENGTH = 40

/**
 * Words from text (one per line, or separated by commas or semicolons) or from a list: trimmed, one line each, once each
 * (the first spelling wins when two differ only in capitals), nothing empty or longer than MAX_CUSTOM_WORD_LENGTH, at
 * most MAX_CUSTOM_WORDS. Never throws; anything else gives an empty list.
 */
export function normalizeCustomWords(input: unknown, limit = MAX_CUSTOM_WORDS): string[] {
  const parts = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\n\r,;]+/) : []
  const words: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    if (typeof part !== 'string') continue
    const word = part.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
    const key = word.toLowerCase()
    if (!word || word.length > MAX_CUSTOM_WORD_LENGTH || seen.has(key)) continue
    seen.add(key)
    words.push(word)
    if (words.length >= limit) break
  }
  return words
}

/**
 * Words read off their screen as they ask a question (the app, the window, the names and terms in it): heard as
 * key terms, so a question about what is on screen spells it the way the screen does. Fewer than their own words
 * and these together stay inside what speech-to-text takes (about 100 terms, server/src/deepgram.ts).
 */
export const MAX_SCREEN_WORDS = 40

/** The screen-words header, or null when there are none. Encoded like customWordsHeader. */
export function screenWordsHeader(words: readonly string[]): string | null {
  const safe = normalizeCustomWords([...words], MAX_SCREEN_WORDS)
  return safe.length > 0 ? safe.map(encodeURIComponent).join(',') : null
}

/** The header the server reads, or null when there are no words (nothing is sent). Each word is encoded so any script fits in a header. */
export function customWordsHeader(words: readonly string[]): string | null {
  const safe = normalizeCustomWords([...words])
  return safe.length > 0 ? safe.map(encodeURIComponent).join(',') : null
}
