import { describe, expect, it } from 'vitest'
import { isInTheirLanguages, languageIdHeardAs, MAX_SPOKEN_LANGUAGES, parseSpokenLanguages, replyLanguageFor, SPOKEN_LANGUAGES, speechSetupFor } from './languages'

const DEFAULT_PROMPT = 'default prompt for English and Hinglish'
const languages = (header: string) => parseSpokenLanguages(header)

describe('the language table', () => {
  it('has each id once, and a name Whisper reports', () => {
    expect(new Set(SPOKEN_LANGUAGES.map((language) => language.id)).size).toBe(SPOKEN_LANGUAGES.length)
    for (const language of SPOKEN_LANGUAGES) expect(language.heardAs).toBe(language.heardAs.toLowerCase())
  })

  it('has a sample for every language written with spaces, and none for Japanese, Korean and Chinese', () => {
    for (const language of SPOKEN_LANGUAGES) {
      const hasNoSpaces = ['ja', 'ko', 'zh'].includes(language.id)
      expect(language.sample === '').toBe(hasNoSpaces)
      // Whisper reads only the last 224 tokens of a prompt; three of these must fit with room to spare.
      expect(language.sample.length).toBeLessThan(90)
    }
  })
})

describe('parseSpokenLanguages', () => {
  it('reads known ids in the order sent, once each', () => {
    expect(languages('ta,en,ta').map((language) => language.id)).toEqual(['ta', 'en'])
    expect(languages(' ES , hinglish ').map((language) => language.id)).toEqual(['es', 'hinglish'])
  })

  it('ignores what it does not know, and an absent header', () => {
    expect(languages('klingon,,fr').map((language) => language.id)).toEqual(['fr'])
    expect(parseSpokenLanguages(null)).toEqual([])
    expect(parseSpokenLanguages(undefined)).toEqual([])
  })

  it('stops at three', () => {
    expect(languages('en,hi,ta,te,bn')).toHaveLength(MAX_SPOKEN_LANGUAGES)
  })
})

describe('speechSetupFor', () => {
  it('keeps the old prompt for everyone who never chose, and watches for their Hindi heard as English', () => {
    // The default is English and Hinglish: the prompt is the one the route always used, so speech is heard
    // as before, but a clip Whisper calls neither, or calls English while unsure of the words, is heard again.
    const theDefault = { prompt: DEFAULT_PROMPT, allowed: new Set(['english', 'hindi']), fallback: 'en', unsureEnglishFallback: 'hi' }
    expect(speechSetupFor([], DEFAULT_PROMPT)).toEqual(theDefault)
    expect(speechSetupFor(languages('en,hinglish'), DEFAULT_PROMPT)).toEqual(theDefault)
    expect(speechSetupFor(languages('hinglish,en'), DEFAULT_PROMPT)).toEqual(theDefault)
  })

  it('asks for a second hearing as Hindi only for people who speak it', () => {
    // English is a language they speak, so "english" passes the check above: only how sure Whisper was of
    // the words can tell their Hindi, written down as English, from the Hinglish that must be left alone.
    expect(speechSetupFor(languages('hinglish'), DEFAULT_PROMPT).unsureEnglishFallback).toBe('hi')
    expect(speechSetupFor(languages('en,hi'), DEFAULT_PROMPT).unsureEnglishFallback).toBe('hi')
    expect(speechSetupFor(languages('hi,en,ta'), DEFAULT_PROMPT).unsureEnglishFallback).toBe('hi')
    // No Hindi spoken, or Hindi alone (which is told to Whisper outright): nothing to second-guess.
    expect(speechSetupFor(languages('en,ta'), DEFAULT_PROMPT).unsureEnglishFallback).toBeUndefined()
    expect(speechSetupFor(languages('hi'), DEFAULT_PROMPT).unsureEnglishFallback).toBeUndefined()
    expect(speechSetupFor(languages('ta,te'), DEFAULT_PROMPT).unsureEnglishFallback).toBeUndefined()
  })

  it('tells Whisper the language when there is only one', () => {
    const setup = speechSetupFor(languages('ta'), DEFAULT_PROMPT)
    expect(setup.language).toBe('ta')
    expect(setup.prompt).toContain('வணக்கம்')
    expect(setup.allowed).toBeUndefined()
    expect(speechSetupFor(languages('en'), DEFAULT_PROMPT)).toEqual({ language: 'en', prompt: DEFAULT_PROMPT })
  })

  it('does not force Hinglish, which would come back in Devanagari', () => {
    const setup = speechSetupFor(languages('hinglish'), DEFAULT_PROMPT)
    expect(setup.language).toBeUndefined()
    // Whisper calls Roman-letter Hinglish English as often as Hindi; both are fine.
    expect(setup.allowed).toEqual(new Set(['hindi', 'english']))
  })

  it('lets Whisper guess among several, within the chosen ones, and falls back to the first', () => {
    const setup = speechSetupFor(languages('ta,en'), DEFAULT_PROMPT)
    expect(setup.language).toBeUndefined()
    expect(setup.allowed).toEqual(new Set(['tamil', 'english']))
    expect(setup.fallback).toBe('ta')
    // English and Hinglish share one prompt (the tuned one), and the other language adds its sample.
    expect(setup.prompt.startsWith('வணக்கம்')).toBe(true)
    expect(setup.prompt).toContain(DEFAULT_PROMPT)
    expect(setup.prompt.split(DEFAULT_PROMPT)).toHaveLength(2)
  })

  it('has no prompt at all for Japanese alone, rather than one Whisper could copy back', () => {
    expect(speechSetupFor(languages('ja'), DEFAULT_PROMPT)).toEqual({ language: 'ja', prompt: '' })
  })
})

describe('what Whisper heard', () => {
  it('becomes an id, and a language outside the list becomes null', () => {
    expect(languageIdHeardAs('English')).toBe('en')
    expect(languageIdHeardAs('tamil')).toBe('ta')
    expect(languageIdHeardAs('hindi')).toBe('hi')
    expect(languageIdHeardAs('klingon')).toBeNull()
    expect(languageIdHeardAs(null)).toBeNull()
  })

  it('is a reply in that language only for one they chose beyond English, Hindi and Hinglish', () => {
    expect(replyLanguageFor('tamil', languages('en,hinglish,ta'))).toBe('Tamil')
    expect(replyLanguageFor('english', languages('en,hinglish,ta'))).toBeNull()
    expect(replyLanguageFor('hindi', languages('en,hinglish,ta'))).toBeNull()
    // Heard, but not chosen: the reply stays as it was.
    expect(replyLanguageFor('french', languages('en,ta'))).toBeNull()
    expect(replyLanguageFor('tamil', [])).toBeNull()
  })
})

describe('a question heard in a language they do not speak', () => {
  const setup = speechSetupFor(languages('en,hi,hinglish'), DEFAULT_PROMPT)

  it('is not believed: Hindi misheard as Urdu script, or named as another language', () => {
    expect(isInTheirLanguages({ text: 'بی درد کرهه', language: null }, setup)).toBe(false)
    expect(isInTheirLanguages({ text: 'bee dard', language: 'persian' }, setup)).toBe(false)
  })

  it('is believed in English, Roman-letter Hinglish, Hindi script, or a mix', () => {
    expect(isInTheirLanguages({ text: 'What can you see on my screen?', language: 'english' }, setup)).toBe(true)
    expect(isInTheirLanguages({ text: 'tumhe screen pe kya dikh raha', language: 'hindi' }, setup)).toBe(true)
    expect(isInTheirLanguages({ text: 'तुम्हें screen पे अभी क्या दिख रहा?', language: 'hindi' }, setup)).toBe(true)
    expect(isInTheirLanguages({ text: 'Open the café menu', language: null }, setup)).toBe(true)
  })

  it('lets anything through for one language told to the recogniser up front', () => {
    expect(isInTheirLanguages({ text: 'بی درد', language: 'urdu' }, speechSetupFor(languages('en'), DEFAULT_PROMPT))).toBe(true)
  })
})
