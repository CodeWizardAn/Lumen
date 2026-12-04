import { destutterText } from './dictationDestutter'
import { rescueProperNouns } from './dictationPhonetics'

export interface SanitizedPhraseResult {
  text: string | null // null indicates phrase is dropped (zero-emission)
  reason: 'valid' | 'empty' | 'blacklisted' | 'foreign_runaway'
}

/**
 * Common Whisper acoustic silence / noise hallucination phrases.
 */
const FULL_PHRASE_BLACKLIST = [
  /^thanks?\s+you(\s+(?:very|so)\s+much)?(\s+for\s+(?:watching|listening))?[.!?:;]*$/i,
  /^thanks?\s+for\s+(?:watching|listening)[.!?:;]*$/i,
  /^thank\s+you(\s+(?:very|so)\s+much)?[.!?:;]*$/i,
  /^thank\s+you\s+all[.!?:;]*$/i,
  /^(?:https?:\/\/)?(?:www\.)?amara\.org[.!?:;]*$/i,
  /^subtitles?\s+by\s+amara\.org[.!?:;]*$/i,
  /^subtitles?\s+by.*$/i,
  /^subtitles?\s+created\s+by.*$/i,
  /^please\s+subscribe[.!?:;]*$/i,
  /^subscribe\s+to\s+(?:our|the)\s+channel[.!?:;]*$/i,
  /^like\s+and\s+subscribe[.!?:;]*$/i,
  /^translated\s+by.*$/i,
  /^closed\s+captions\s+by.*$/i,
  /^see\s+you(\s+again)?(\s+(?:next\s+time|soon|in\s+the\s+next\s+video))[.!?:;]*$/i,
  /^see\s+you\s+next\s+time[.!?:;]*$/i,
  /^see\s+you\s+soon[.!?:;]*$/i,
  /^all\s+rights\s+reserved[.!?:;]*$/i,
  /^watching[.!?:;]*$/i,
  /^peace[.!?:;]*$/i,
  /^good\s*bye[.!?:;]*$/i,
  /^bye\s*[- ]\s*bye[.!?:;]*$/i,
  /^you[.!?:;]*$/i,
  /^MBC\s+뉴스.*$/i,
  /^ご視聴ありがとうございました[.!?:;]*$/i,
  /^[谢謝][观觀]看[.!?:;]*$/i
]

/**
 * Trailing subtitle and outro artifacts appended by Whisper to genuine speech.
 */
const OUTRO_BLACKLIST_PATTERNS = [
  /\bthanks?\s+you(\s+(?:very|so)\s+much)?(\s+for\s+(?:watching|listening))?[.!?:;]*$/i,
  /\bthanks?\s+for\s+(?:watching|listening)[.!?:;]*$/i,
  /\bthank\s+you\s+(?:very|so)\s+much[.!?:;]*$/i,
  /\bsubtitles?\s+by.*$/i,
  /\bsubtitles?\s+created\s+by.*$/i,
  /\b(?:https?:\/\/)?(?:www\.)?amara\.org[.!?:;]*$/i,
  /\bplease\s+subscribe[.!?:;]*$/i,
  /\blike\s+and\s+subscribe[.!?:;]*$/i,
  /\bsee\s+you(\s+again)?(\s+(?:next\s+time|soon|in\s+the\s+next\s+video))[.!?:;]*$/i,
  /\ball\s+rights\s+reserved[.!?:;]*$/i,
  /\bご視聴ありがとうございました[.!?:;]*$/i,
  /\b[谢謝][观觀]看[.!?:;]*$/i
]

/**
 * Welsh / Celtic hallucination loop tokens common in Whisper quiet-room runaway.
 */
const WELSH_RUNAWAY_REGEX =
  /\b(?:yn\s+y|a['’]r|i['’]r|o['’]r|sy['’]n|ac\s+yn|fel\s+y|ar\s+y|gyda['’]r|wedi['’]i|ddim\s+yn|mae['’]r|i\s+gyd|am\s+y|gan\s+y|neu['’]r)\b/i

/**
 * Checks if text is a foreign language runaway hallucination when English is requested.
 */
function isForeignLanguageRunaway(text: string, targetLanguage: string): boolean {
  if (!targetLanguage.toLowerCase().startsWith('en')) {
    return false
  }

  // Detect Welsh runaway loops
  if (WELSH_RUNAWAY_REGEX.test(text)) {
    return true
  }

  const letters = text.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return false

  let nonLatinCount = 0
  for (const char of letters) {
    // Latin letters live in ASCII and Latin-1 / Extended Latin
    if (/[^\u0000-\u024F\u1E00-\u1EFF]/.test(char)) {
      nonLatinCount++
    }
  }

  // Short 1-2 char words in English dictation containing non-Latin characters are foreign runaway
  if (letters.length < 3) {
    return nonLatinCount > 0
  }

  // Flag if >= 20% non-Latin or if there is a sequence of >= 2 consecutive CJK/Cyrillic/Arabic chars
  if (nonLatinCount / letters.length >= 0.2) {
    return true
  }

  return /[\p{Script=Han}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/u.test(text)
}

function isBlacklisted(text: string): boolean {
  const trimmed = text.trim()
  return FULL_PHRASE_BLACKLIST.some((pattern) => pattern.test(trimmed))
}

/**
 * 6-Stage Streaming Phrase Sanitizer Pipeline:
 * Stage 1: Empty / whitespace check
 * Stage 2: Hallucination blacklist filter & outro stripping
 * Stage 3: Foreign language runaway detection
 * Stage 4: Destuttering & loop elimination (dictationDestutter.ts)
 * Stage 5: Phonetic proper noun rescue (dictationPhonetics.ts)
 * Stage 6: Zero-emission gate
 */
export function sanitizeCommittedPhrase(
  rawText: string,
  targetLanguage = 'en',
  customTerms: string[] = []
): SanitizedPhraseResult {
  // Stage 1: Empty check & invisible formatting character strip
  if (!rawText) {
    return { text: null, reason: 'empty' }
  }

  // Strip zero-width and invisible format characters (\u200B-\u200D, \u2060, \uFEFF)
  const cleaned = rawText.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
  if (!cleaned.trim()) {
    return { text: null, reason: 'empty' }
  }

  let text = cleaned.trim()

  // Stage 2: Hallucination Blacklist
  if (isBlacklisted(text)) {
    return { text: null, reason: 'blacklisted' }
  }

  // Strip trailing outro artifacts if attached to a valid phrase
  for (const pattern of OUTRO_BLACKLIST_PATTERNS) {
    text = text.replace(pattern, '').trim()
  }

  if (!text || isBlacklisted(text)) {
    return { text: null, reason: 'blacklisted' }
  }

  // Stage 3: Foreign Language Runaway Detector
  if (isForeignLanguageRunaway(text, targetLanguage)) {
    return { text: null, reason: 'foreign_runaway' }
  }

  // Stage 4: Destutterer
  const destutterResult = destutterText(text)
  text = destutterResult.cleanText

  // Check again if destuttering collapsed a repetitive loop into a blacklisted phrase
  if (!text || isBlacklisted(text)) {
    return { text: null, reason: 'blacklisted' }
  }

  // Stage 5: Phonetic Rescuer
  text = rescueProperNouns(text, customTerms)

  // Stage 6: Zero-Emission Gate
  if (!text || !text.trim()) {
    return { text: null, reason: 'empty' }
  }

  // If text contains no letters or digits (e.g. only punctuation or stripped symbols)
  const alphanumCount = (text.match(/[\p{L}\p{N}]/gu) ?? []).length
  if (alphanumCount === 0) {
    return { text: null, reason: 'empty' }
  }

  return {
    text: text.trim(),
    reason: 'valid'
  }
}

/**
 * Filters out hallucinated phrases, foreign runaway loops, and autoregressive stutter
 * from live streaming phrases before emission.
 */
export const sanitizeStreamingPhrase = sanitizeCommittedPhrase

