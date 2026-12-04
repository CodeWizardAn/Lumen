import type { DictationLanguagePreference } from '../shared/ipc'
export { tidyDictation } from './wiserServer'

export interface DictationContext {
  frontApp: string | null
  windowTitle: string | null
  selectedText?: string | null
  screenWords?: string[] | null
}

/** Formats active app and window context lines for the tidy prompt. */
export function tidyContextPrompt(context?: DictationContext | null): string {
  if (!context) return ''
  const parts: string[] = []
  if (context.frontApp) parts.push(`Active application: ${context.frontApp}`)
  if (context.windowTitle) parts.push(`Window: ${context.windowTitle}`)
  if (context.selectedText) parts.push(`Selected text: ${context.selectedText}`)
  if (context.screenWords && context.screenWords.length > 0) {
    parts.push(`Screen vocabulary: ${context.screenWords.join(', ')}`)
  }
  if (parts.length === 0) return ''
  return parts.join('\n')
}

/** Formats active app and window context as a single summary string. */
export function formatTidyContext(context?: DictationContext | null): string {
  if (!context) return ''
  const parts: string[] = []
  if (context.frontApp) parts.push(`Active application: ${context.frontApp}`)
  if (context.windowTitle) parts.push(`Window: ${context.windowTitle}`)
  if (context.selectedText) parts.push(`Selected text: ${context.selectedText}`)
  if (context.screenWords && context.screenWords.length > 0) {
    parts.push(`Screen vocabulary: ${context.screenWords.join(', ')}`)
  }
  return parts.join(', ')
}

/** Prepends active application and window context to a dictation transcript for LLM post-processing. */
export function formatTidyPrompt(text: string, context?: DictationContext | null): string {
  const contextHeader = tidyContextPrompt(context)
  if (!contextHeader) return text
  return `${contextHeader}\n\n${text}`
}

/** Prepares a structured payload for the tidy endpoint. */
export function createTidyRequest(text: string, mode: TidyMode = 'tidy', context?: DictationContext | null): {
  text: string
  mode: TidyMode
  context?: DictationContext
} {
  return {
    text,
    mode,
    ...(context ? { context } : {})
  }
}

/**
 * How long a dictation may be before a model is no longer the right tool for it.
 */

const MAX_CHARACTERS = 4_000

/** Hindi in Roman letters, as people type and Whisper writes it. Only words that are not also English ("do", "the", "par"). */
const HINDI_WORDS = new Set(
  (
    'hai hain nahi nahin kya kyun kyu kaise kaisa kab kahan kaun mujhe mera meri mere tera teri tum tumhe tumhara aap aapko aapka humein humko bhai yaar ' +
    'kal aaj abhi karo karna karenge karunga karungi kiya kiye kar bhej bhejna bhejo bhejunga bhejungi dena dunga dungi lena lunga hoga hogi tha thi ' +
    'raha rahi rahe toh bhi aur lekin magar matlab haan theek thik accha acha chalo ruko suno dekho batao bolo chahiye sakta sakte sakti wala wali liye mein'
  ).split(' ')
)
const DEVANAGARI = /[ऀ-ॿ]/

/** Hindi or Hinglish: Devanagari letters, or at least two different Hindi words in Roman letters. */
export function looksHinglish(heard: string): boolean {
  if (DEVANAGARI.test(heard)) return true
  const words = heard.toLowerCase().match(/[a-z]+/g) ?? []
  return new Set(words.filter((word) => HINDI_WORDS.has(word))).size >= 2
}

/** Short enough and long enough to be worth sending to a model at all. */
export function fitsAModel(heard: string): boolean {
  const text = heard.trim()
  return text.length > 0 && text.length <= MAX_CHARACTERS
}

/**
 * 'local' is cleaned up on the device and costs nothing; 'tidy' and 'english' are worth
 * asking a model about and so are worth the wait.
 */
export type TidyMode = 'tidy' | 'english' | 'local'

/**
 * How to clean this dictation up. Never null for real speech.
 *
 * This used to be decided by matching the words against a list of cue phrases — "wait no",
 * "scratch that", "i meant", "um" — and a dictation that matched nothing was pasted with no
 * cleanup at all. So the same sentence came out tidied or raw depending on whether a keyword
 * happened to appear in it, and a correction phrased a way nobody had thought of was missed
 * entirely. "Run it once, no, thrice" matched nothing.
 *
 * There is no list now. A model is asked whenever one is available and the dictation is a
 * size worth sending; otherwise the device does it. Which words were said is not the
 * question, and could never have been.
 */
export function tidyModeFor(
  heard: string,
  language: DictationLanguagePreference,
  cloudAllowed = false
): TidyMode | null {
  const text = heard.trim()
  if (text.length === 0) return null
  // On-device cleanup is work over a string and does not care how long the string is;
  // a model round trip does.
  if (!cloudAllowed || !fitsAModel(text)) return 'local'
  if (language === 'english' && looksHinglish(text)) return 'english'
  return 'tidy'
}

/**
 * Whether a model answered the dictation instead of cleaning it up.
 *
 * Dictating "ask Claude to refactor the auth module" must paste those words, not produce a
 * refactor; "write a poem about the moon" must paste that sentence, not a poem. A model told
 * to clean text up will sometimes do as the text says instead, and the result reads perfectly
 * well, so nothing but a comparison with what was actually said will catch it.
 *
 * Judged on shape rather than content: cleaning up changes a transcript a little, and
 * answering it produces something much longer that reuses few of the speaker's own words.
 * No phrase or topic is named here, so it holds for any language and any instruction.
 */

/** Cleanup trims more often than it adds; half again as long is past tidying. */
const LONGEST_CLEANUP_RATIO = 1.5
/** Below this share of the speaker's own words, it is not their sentence any more. */
const LEAST_SHARED_WORDS = 0.5
/** Too short to measure a share of, and too short for a model to have much to say. */
const SHORTEST_MEASURABLE_WORDS = 4

export function looksLikeAnAnswer(heard: string, cleaned: string): boolean {
  const said = heard.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
  const came = cleaned.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
  if (said.length < SHORTEST_MEASURABLE_WORDS) return false
  if (came.length > said.length * LONGEST_CLEANUP_RATIO) return true
  const spoken = new Set(said)
  const shared = came.filter((word) => spoken.has(word)).length
  return came.length > 0 && shared / came.length < LEAST_SHARED_WORDS
}
