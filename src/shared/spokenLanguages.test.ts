import { describe, expect, it } from 'vitest'
import { MAX_SPOKEN_LANGUAGES as SERVER_MAX, SPOKEN_LANGUAGES as SERVER_LANGUAGES } from '../../server/src/languages'
import { DEFAULT_SPOKEN_LANGUAGES, isDefaultSpokenLanguages, MAX_SPOKEN_LANGUAGES, normalizeSpokenLanguages, SPOKEN_LANGUAGE_OPTIONS, spokenLanguagesHeader, toggleSpokenLanguage } from './spokenLanguages'

describe('the languages someone can speak', () => {
  it('are the ones the server knows, in the same order, with the same limit', () => {
    expect(SPOKEN_LANGUAGE_OPTIONS.map((option) => [option.id, option.name])).toEqual(SERVER_LANGUAGES.map((language) => [language.id, language.name]))
    expect(MAX_SPOKEN_LANGUAGES).toBe(SERVER_MAX)
  })

  it('lists each once', () => {
    expect(new Set(SPOKEN_LANGUAGE_OPTIONS.map((option) => option.id)).size).toBe(SPOKEN_LANGUAGE_OPTIONS.length)
  })

  it('starts as English and Hinglish, as before the choice existed', () => {
    expect(normalizeSpokenLanguages(undefined)).toEqual([...DEFAULT_SPOKEN_LANGUAGES])
    expect(normalizeSpokenLanguages([])).toEqual(['en', 'hinglish'])
    expect(normalizeSpokenLanguages('klingon')).toEqual(['en', 'hinglish'])
  })

  it('keeps known ids once each, in order, at most three', () => {
    expect(normalizeSpokenLanguages(['ta', 'en', 'ta', 'xx'])).toEqual(['ta', 'en'])
    expect(normalizeSpokenLanguages('TA, es')).toEqual(['ta', 'es'])
    expect(normalizeSpokenLanguages(['en', 'hi', 'ta', 'te'])).toHaveLength(MAX_SPOKEN_LANGUAGES)
    expect(normalizeSpokenLanguages([42, null, 'fr'])).toEqual(['fr'])
  })
})

describe('what is sent to the server', () => {
  it('is nothing for English and Hinglish, in either order', () => {
    expect(isDefaultSpokenLanguages(['en', 'hinglish'])).toBe(true)
    expect(isDefaultSpokenLanguages(['hinglish', 'en'])).toBe(true)
    expect(spokenLanguagesHeader(['hinglish', 'en'])).toBeNull()
    expect(spokenLanguagesHeader([])).toBeNull()
  })

  it('is the ids, most used first, for anything else', () => {
    expect(spokenLanguagesHeader(['ta', 'en'])).toBe('ta,en')
    expect(spokenLanguagesHeader(['en'])).toBe('en')
    expect(spokenLanguagesHeader(['en', 'hinglish', 'ta'])).toBe('en,hinglish,ta')
  })
})

describe('pressing a pill', () => {
  it('adds it after the others, and takes it away on a second press', () => {
    expect(toggleSpokenLanguage(['en'], 'ta')).toEqual(['en', 'ta'])
    expect(toggleSpokenLanguage(['en', 'ta'], 'en')).toEqual(['ta'])
  })

  it('never leaves them with none', () => {
    expect(toggleSpokenLanguage(['en'], 'en')).toEqual(['en'])
  })

  it('does not add a fourth, or something that is not a language', () => {
    expect(toggleSpokenLanguage(['en', 'hi', 'ta'], 'te')).toEqual(['en', 'hi', 'ta'])
    expect(toggleSpokenLanguage(['en'], 'klingon')).toEqual(['en'])
  })
})
