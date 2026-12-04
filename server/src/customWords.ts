import type { SpeechSetup } from './languages'

/**
 * Words the person wants spelled right (Settings → General → "Words Wiser should spell right"): names, products, jargon.
 * The app sends them in `x-wiser-words`, each percent-encoded and joined with commas (so a name with an accent or in
 * another script survives a header, and a comma never splits one). The list in the app (src/shared/customWords.ts)
 * must keep the same limits; a test checks it.
 *
 * Two places use them:
 *  - Whisper's prompt: Whisper copies the spelling of what it is shown, so "Supabase" in the prompt is how "super base"
 *    stops coming out. The prompt holds only the last 224 tokens and already carries a style sentence, a sentence per
 *    language they speak and the phrase before, so the words get what is left, never more.
 *  - The tidy model, told to write them exactly as shown instead of "fixing" them.
 */

export const MAX_CUSTOM_WORDS = 100
export const MAX_CUSTOM_WORD_LENGTH = 40

/** Whisper keeps 224 tokens of prompt; stay clear of it so the style sentence at the front is never the part cut off. */
const MAX_PROMPT_TOKENS = 200
const VOCABULARY_PREFIX = 'Names and terms: '

/** The words in the header: decoded, one line each, once each (case aside), at most MAX_CUSTOM_WORDS. Empty when there is nothing usable. */
export function parseCustomWords(header: string | null | undefined, limit = MAX_CUSTOM_WORDS): string[] {
  const words: string[] = []
  const seen = new Set<string>()
  for (const part of (header ?? '').split(',')) {
    let word: string
    try {
      word = decodeURIComponent(part)
    } catch {
      continue
    }
    word = word.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
    const key = word.toLowerCase()
    if (!word || word.length > MAX_CUSTOM_WORD_LENGTH || seen.has(key)) continue
    seen.add(key)
    words.push(word)
    if (words.length >= limit) break
  }
  return words
}

/** Words read off their screen as they asked (`x-wiser-screen-words`), as many as the app sends (src/shared/customWords.ts). */
export const MAX_SCREEN_WORDS = 40

/**
 * A question's speech setup with their own words and the screen's as key terms (deduplicated, theirs first). Only
 * their own words go into Whisper's prompt as well: a long list there was measured to hurt more than it helps.
 */
export function withQuestionWords(setup: SpeechSetup, ownWords: readonly string[], screenWords: readonly string[]): SpeechSetup {
  const withOwn = withCustomWords(setup, ownWords)
  const seen = new Set<string>()
  const keyTerms = [...ownWords, ...screenWords].filter((word) => {
    const key = word.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return keyTerms.length > 0 ? { ...withOwn, keyTerms } : withOwn
}

/**
 * A rough count of the tokens Whisper will read: about three letters of English to a token, and a token for nearly every
 * letter of scripts like Devanagari or Tamil, which is why a prompt in them fills up so fast.
 */
export function estimatePromptTokens(text: string): number {
  let tokens = 0
  for (const character of text) tokens += character.charCodeAt(0) <= 0x24f ? 1 / 3 : 1
  return Math.ceil(tokens)
}

/** "Names and terms: A, B, C." with as many words as fit in `budgetTokens`, the first ones first; '' when not even one fits. */
export function vocabularySentence(words: readonly string[], budgetTokens: number): string {
  const kept: string[] = []
  for (const word of words) {
    const candidate = `${VOCABULARY_PREFIX}${[...kept, word].join(', ')}.`
    if (estimatePromptTokens(candidate) > budgetTokens) break
    kept.push(word)
  }
  return kept.length > 0 ? `${VOCABULARY_PREFIX}${kept.join(', ')}.` : ''
}

/**
 * The speech setup with their words added to the end of its prompt, in whatever room the rest of the prompt leaves
 * (`alsoInPrompt` is what will be added after it, such as the phrase before). Nothing is added when there are no words
 * or no room, so the setup that worked before still works.
 */
export function withCustomWords(setup: SpeechSetup, words: readonly string[], alsoInPrompt = ''): SpeechSetup {
  if (words.length === 0) return setup
  setup = { ...setup, keyTerms: words }
  const room = MAX_PROMPT_TOKENS - estimatePromptTokens(setup.prompt) - estimatePromptTokens(alsoInPrompt)
  const sentence = vocabularySentence(words, room)
  if (!sentence) return setup
  // The words are a sentence of their own, so an echo of them can be told from an echo of what comes before (promptEcho.ts splits on sentences).
  const lead = setup.prompt.trim()
  return { ...setup, prompt: [lead && !/[.!?।۔؟]$/.test(lead) ? `${lead}.` : lead, sentence].filter(Boolean).join(' ') }
}

/** For the tidy model's instructions: their words, to be written exactly as shown. Empty without words. */
export function spellingRule(words: readonly string[]): string {
  if (words.length === 0) return ''
  return `\n\nSPELLINGS: these are the speaker's own names and terms. Wherever the transcript has something that sounds like one of them, write it exactly as shown here, in this spelling and capitalisation: ${words.join(', ')}`
}
