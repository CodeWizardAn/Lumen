/**
 * The languages someone can say they speak (Settings → General → "Languages I speak"). The first is the one they use
 * most: it is what a clip Whisper cannot place is heard as. The server reads the same ids (server/src/languages.ts) and
 * must carry the same list.
 */

export interface SpokenLanguageOption {
  id: string
  /** In English, as shown. */
  name: string
  /** In its own script, shown as the pill's hint. */
  native: string
}

/** Hinglish is Hindi written in Roman letters, as people text it. */
export const SPOKEN_LANGUAGE_OPTIONS: readonly SpokenLanguageOption[] = [
  { id: 'en', name: 'English', native: 'English' },
  { id: 'hinglish', name: 'Hinglish', native: 'Hinglish' },
  { id: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { id: 'bn', name: 'Bengali', native: 'বাংলা' },
  { id: 'ta', name: 'Tamil', native: 'தமிழ்' },
  { id: 'te', name: 'Telugu', native: 'తెలుగు' },
  { id: 'mr', name: 'Marathi', native: 'मराठी' },
  { id: 'gu', name: 'Gujarati', native: 'ગુજરાતી' },
  { id: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { id: 'ml', name: 'Malayalam', native: 'മലയാളം' },
  { id: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { id: 'ur', name: 'Urdu', native: 'اردو' },
  { id: 'es', name: 'Spanish', native: 'Español' },
  { id: 'fr', name: 'French', native: 'Français' },
  { id: 'de', name: 'German', native: 'Deutsch' },
  { id: 'pt', name: 'Portuguese', native: 'Português' },
  { id: 'it', name: 'Italian', native: 'Italiano' },
  { id: 'nl', name: 'Dutch', native: 'Nederlands' },
  { id: 'ru', name: 'Russian', native: 'Русский' },
  { id: 'tr', name: 'Turkish', native: 'Türkçe' },
  { id: 'ar', name: 'Arabic', native: 'العربية' },
  { id: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { id: 'ja', name: 'Japanese', native: '日本語' },
  { id: 'ko', name: 'Korean', native: '한국어' },
  { id: 'zh', name: 'Chinese', native: '中文' }
]

/** Three is what a prompt for Whisper has room for, and nobody needs more in one sentence. */
export const MAX_SPOKEN_LANGUAGES = 3

/** What it was before there was a choice, and what everyone who never opens the setting still has. */
export const DEFAULT_SPOKEN_LANGUAGES: readonly string[] = ['en', 'hinglish']

const KNOWN_IDS = new Set(SPOKEN_LANGUAGE_OPTIONS.map((option) => option.id))

/** Known ids, once each, in the order given, at most three; the default when nothing usable is left. */
export function normalizeSpokenLanguages(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : []
  const chosen: string[] = []
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim().toLowerCase() : ''
    if (KNOWN_IDS.has(id) && !chosen.includes(id)) chosen.push(id)
  }
  return chosen.length > 0 ? chosen.slice(0, MAX_SPOKEN_LANGUAGES) : [...DEFAULT_SPOKEN_LANGUAGES]
}

/** English and Hinglish, in either order: heard exactly as before the setting existed. */
export function isDefaultSpokenLanguages(languages: readonly string[]): boolean {
  return languages.length === DEFAULT_SPOKEN_LANGUAGES.length && DEFAULT_SPOKEN_LANGUAGES.every((id) => languages.includes(id))
}

/** The header the server reads, or null when they never changed it (nothing is sent, and nothing about them with it). */
export function spokenLanguagesHeader(languages: readonly string[]): string | null {
  const normalized = normalizeSpokenLanguages(languages)
  return isDefaultSpokenLanguages(normalized) ? null : normalized.join(',')
}

/** One pill pressed: added at the end, or removed (never the last one left). A fourth is not added. */
export function toggleSpokenLanguage(current: readonly string[], id: string): string[] {
  if (!KNOWN_IDS.has(id)) return [...current]
  if (current.includes(id)) return current.length > 1 ? current.filter((existing) => existing !== id) : [...current]
  return current.length >= MAX_SPOKEN_LANGUAGES ? [...current] : [...current, id]
}
