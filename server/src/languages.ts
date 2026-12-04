/**
 * The languages someone can say they speak (Settings → General → "Languages I speak"), and what each one changes about
 * how their speech is heard. The app sends the choice as a short list of ids in `x-wiser-languages` ("en,hinglish,ta"),
 * most-used first, at most three. The list in the app (src/shared/spokenLanguages.ts) must carry the same ids.
 *
 * Whisper hears about a hundred languages, but it guesses the language from each clip, and a one-second clip is often
 * guessed wrong. Knowing the few languages somebody speaks fixes most of that: one language is simply told to Whisper;
 * several are used to catch a guess outside them and hear the clip again as the first one.
 */

export interface SpokenLanguage {
  /** What the app sends: the language's two-letter code, or "hinglish". */
  id: string
  /** In English, for the model ("They are speaking Tamil"). */
  name: string
  /** The code Whisper is told to listen for. Hinglish is Hindi that people write in Roman letters. */
  whisper: string
  /** What Whisper calls the language when it reports what it heard. */
  heardAs: string
  /** A sentence in it for Whisper's prompt, which Whisper copies the spelling and punctuation of. Empty for scripts written without spaces. */
  sample: string
}

export const MAX_SPOKEN_LANGUAGES = 3

export const SPOKEN_LANGUAGES: readonly SpokenLanguage[] = [
  { id: 'en', name: 'English', whisper: 'en', heardAs: 'english', sample: "Hi, I'll ask Wiser to send the report by Friday, thanks!" },
  { id: 'hinglish', name: 'Hinglish', whisper: 'hi', heardAs: 'hindi', sample: 'Haan, main kal tak bhej dunga, thanks!' },
  { id: 'hi', name: 'Hindi', whisper: 'hi', heardAs: 'hindi', sample: 'नमस्ते, मैं कल तक रिपोर्ट भेज दूँगा, धन्यवाद।' },
  { id: 'bn', name: 'Bengali', whisper: 'bn', heardAs: 'bengali', sample: 'নমস্কার, আমি শুক্রবারের মধ্যে প্রতিবেদনটি পাঠিয়ে দেব, ধন্যবাদ।' },
  { id: 'ta', name: 'Tamil', whisper: 'ta', heardAs: 'tamil', sample: 'வணக்கம், வெள்ளிக்கிழமைக்குள் அறிக்கையை அனுப்புகிறேன், நன்றி.' },
  { id: 'te', name: 'Telugu', whisper: 'te', heardAs: 'telugu', sample: 'నమస్కారం, శుక్రవారంలోగా నివేదికను పంపిస్తాను, ధన్యవాదాలు.' },
  { id: 'mr', name: 'Marathi', whisper: 'mr', heardAs: 'marathi', sample: 'नमस्कार, मी शुक्रवारपर्यंत अहवाल पाठवतो, धन्यवाद.' },
  { id: 'gu', name: 'Gujarati', whisper: 'gu', heardAs: 'gujarati', sample: 'નમસ્તે, હું શુક્રવાર સુધીમાં અહેવાલ મોકલી દઈશ, આભાર.' },
  { id: 'kn', name: 'Kannada', whisper: 'kn', heardAs: 'kannada', sample: 'ನಮಸ್ಕಾರ, ನಾನು ಶುಕ್ರವಾರದೊಳಗೆ ವರದಿಯನ್ನು ಕಳುಹಿಸುತ್ತೇನೆ, ಧನ್ಯವಾದಗಳು.' },
  { id: 'ml', name: 'Malayalam', whisper: 'ml', heardAs: 'malayalam', sample: 'നമസ്കാരം, വെള്ളിയാഴ്ചയ്ക്കുള്ളിൽ റിപ്പോർട്ട് അയക്കാം, നന്ദി.' },
  { id: 'pa', name: 'Punjabi', whisper: 'pa', heardAs: 'punjabi', sample: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਂ ਸ਼ੁੱਕਰਵਾਰ ਤੱਕ ਰਿਪੋਰਟ ਭੇਜ ਦਿਆਂਗਾ, ਧੰਨਵਾਦ।' },
  { id: 'ur', name: 'Urdu', whisper: 'ur', heardAs: 'urdu', sample: 'السلام علیکم، میں جمعہ تک رپورٹ بھیج دوں گا، شکریہ۔' },
  { id: 'es', name: 'Spanish', whisper: 'es', heardAs: 'spanish', sample: 'Hola, te envío el informe antes del viernes, gracias.' },
  { id: 'fr', name: 'French', whisper: 'fr', heardAs: 'french', sample: 'Bonjour, je vous envoie le rapport avant vendredi, merci.' },
  { id: 'de', name: 'German', whisper: 'de', heardAs: 'german', sample: 'Hallo, ich schicke Ihnen den Bericht bis Freitag, danke.' },
  { id: 'pt', name: 'Portuguese', whisper: 'pt', heardAs: 'portuguese', sample: 'Olá, envio o relatório até sexta-feira, obrigado.' },
  { id: 'it', name: 'Italian', whisper: 'it', heardAs: 'italian', sample: 'Ciao, ti mando il rapporto entro venerdì, grazie.' },
  { id: 'nl', name: 'Dutch', whisper: 'nl', heardAs: 'dutch', sample: 'Hallo, ik stuur het rapport vrijdag door, bedankt.' },
  { id: 'ru', name: 'Russian', whisper: 'ru', heardAs: 'russian', sample: 'Привет, я отправлю отчёт до пятницы, спасибо.' },
  { id: 'tr', name: 'Turkish', whisper: 'tr', heardAs: 'turkish', sample: 'Merhaba, raporu cuma gününe kadar göndereceğim, teşekkürler.' },
  { id: 'ar', name: 'Arabic', whisper: 'ar', heardAs: 'arabic', sample: 'مرحباً، سأرسل التقرير قبل يوم الجمعة، شكراً.' },
  { id: 'id', name: 'Indonesian', whisper: 'id', heardAs: 'indonesian', sample: 'Halo, saya akan kirim laporannya sebelum hari Jumat, terima kasih.' },
  // No sample for these three: a sentence has nothing to anchor on without spaces, and a prompt Whisper copies back cannot be told from speech.
  { id: 'ja', name: 'Japanese', whisper: 'ja', heardAs: 'japanese', sample: '' },
  { id: 'ko', name: 'Korean', whisper: 'ko', heardAs: 'korean', sample: '' },
  { id: 'zh', name: 'Chinese', whisper: 'zh', heardAs: 'chinese', sample: '' }
]

const BY_ID = new Map(SPOKEN_LANGUAGES.map((language) => [language.id, language]))

/** The header's ids as languages: known ones only, once each, in the order sent, at most three. Empty when there is nothing usable. */
export function parseSpokenLanguages(header: string | null | undefined): SpokenLanguage[] {
  const chosen: SpokenLanguage[] = []
  for (const id of (header ?? '').toLowerCase().split(',')) {
    const language = BY_ID.get(id.trim())
    if (language && !chosen.includes(language)) chosen.push(language)
  }
  return chosen.slice(0, MAX_SPOKEN_LANGUAGES)
}

/** How Whisper is asked to hear one clip. */
export interface SpeechSetup {
  /** Told to Whisper, when only one language can be spoken. Left out, Whisper guesses. */
  language?: string
  prompt: string
  /** What Whisper may say it heard (its names for the languages). Anything else is heard again as `fallback`. Unset: anything goes. */
  allowed?: ReadonlySet<string>
  fallback?: string
  /**
   * For a speaker of Hindi or Hinglish: what to hear a clip as when Whisper calls it English but was
   * unsure of the words. Hindi misheard as English is written as English words that sound like it, and
   * `allowed` cannot catch it, because English is a language they really do speak. See directQuestions.ts.
   */
  unsureEnglishFallback?: string
  /** Evaluation only: another Groq Whisper model to hear with (the app never asks for one). */
  whisperModel?: string
  /** The speaker's own names and terms, for a recogniser that takes them as a list (Deepgram) rather than in a prompt. */
  keyTerms?: readonly string[]
}

/**
 * English first (decided 23 Nov 2026): someone who chose no language, or English alone, is heard as English. Hindi and
 * Hinglish are theirs to opt into. Heard as "every language at once" instead, Deepgram is less sure of English words.
 */
export function isEnglishFirst(languages: readonly SpokenLanguage[]): boolean {
  return languages.length === 0 || (languages.length === 1 && languages[0]?.id === 'en')
}

/** Someone who speaks one of these has Hindi speech that Whisper is liable to write down as English. */
const HINDI_IDS = ['hi', 'hinglish']

/**
 * How to hear speech from these languages. `defaultPrompt` is the prompt the route already used, tuned for English and
 * Hinglish: it stands in for those two, so someone who speaks only English and Hinglish (everyone who never opened this
 * setting) is heard exactly as before.
 */
export function speechSetupFor(languages: readonly SpokenLanguage[], defaultPrompt: string): SpeechSetup {
  const ids = new Set(languages.map((language) => language.id))
  const isDefault = languages.length === 0 || (ids.size === 2 && ids.has('en') && ids.has('hinglish'))
  // The default is English and Hinglish, so Hindi heard as English is exactly the case to watch for; a
  // language neither of them could be is heard again as English, which before this went through as written.
  if (isDefault) return { prompt: defaultPrompt, allowed: new Set(['english', 'hindi']), fallback: 'en', unsureEnglishFallback: 'hi' }

  const parts: string[] = []
  let usedDefaultPrompt = false
  for (const language of languages) {
    if (language.id === 'en' || language.id === 'hinglish') {
      if (!usedDefaultPrompt) parts.push(defaultPrompt)
      usedDefaultPrompt = true
    } else if (language.sample) {
      parts.push(language.sample)
    }
  }
  const prompt = parts.filter(Boolean).join(' ')

  const [first] = languages
  // A single language is told to Whisper, except Hinglish: forcing Hindi would write it in Devanagari, and Roman letters are the point.
  if (languages.length === 1 && first && first.id !== 'hinglish') return { language: first.whisper, prompt }
  // Whisper often takes Roman-letter Hinglish for English, so that is as good as Hindi to it.
  const allowed = new Set(languages.map((language) => language.heardAs))
  if (ids.has('hinglish')) allowed.add('english')
  // They speak Hindi (or Hinglish) and English: letting "english" through above is what lets Hindi written
  // down as English through with it, so a doubtful English clip gets a second hearing as Hindi.
  const hearsHindi = HINDI_IDS.some((id) => ids.has(id)) && allowed.has('english')
  return { prompt, allowed, ...(first ? { fallback: first.whisper } : {}), ...(hearsHindi ? { unsureEnglishFallback: 'hi' } : {}) }
}

/** What Whisper reports ("english") as an id the app uses ("en"), or null for a language outside the list. */
export function languageIdHeardAs(heardAs: string | null | undefined): string | null {
  const name = (heardAs ?? '').toLowerCase()
  return SPOKEN_LANGUAGES.find((language) => language.heardAs === name && language.id !== 'hinglish')?.id ?? null
}

/**
 * The language Wiser should answer in, when it is one the existing rules do not already handle: the one they spoke,
 * if they chose it. English stays the default, and Hindi and Hinglish keep their own rule (Roman letters).
 */
export function replyLanguageFor(heardAs: string | null | undefined, languages: readonly SpokenLanguage[]): string | null {
  const name = (heardAs ?? '').toLowerCase()
  const spoken = languages.find((language) => language.heardAs === name)
  if (!spoken || spoken.id === 'en' || spoken.id === 'hinglish' || spoken.id === 'hi') return null
  return spoken.name
}

/**
 * Whether what a recogniser heard can be in the languages they chose: the language it named is one of them, and
 * every letter is from a script they write (learnt from each language's own sample sentence, so nothing here
 * lists scripts). Deepgram, unlike Whisper, has no second hearing: Hindi it mishears comes back as confident
 * words in Urdu or Persian script, which were answered, and once acted on. Unset `allowed` (one language, told
 * to the recogniser up front): anything goes.
 */
export function isInTheirLanguages(heard: { text: string; language: string | null }, setup: SpeechSetup): boolean {
  if (!setup.allowed) return true
  if (heard.language && !setup.allowed.has(heard.language)) return false
  const theirs = SPOKEN_LANGUAGES.filter((language) => setup.allowed?.has(language.heardAs))
  const theirScripts = new Set(theirs.flatMap((language) => [...language.sample].filter(isLetter).map(scriptBlock)))
  // Their own names and terms may be in Roman letters whatever they speak.
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') theirScripts.add(scriptBlock(letter))
  return [...heard.text].filter(isLetter).every((letter) => theirScripts.has(scriptBlock(letter)))
}

function isLetter(character: string): boolean {
  return /\p{L}/u.test(character)
}

/** Unicode lays each script out in its own 256-character stretch (Latin with its accents, Devanagari, Arabic, ...). */
function scriptBlock(letter: string): number {
  return (letter.codePointAt(0) ?? 0) >> 8
}
