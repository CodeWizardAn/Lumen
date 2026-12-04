import { describe, expect, it } from 'vitest'
import { MAX_CUSTOM_WORD_LENGTH as SERVER_MAX_LENGTH, MAX_CUSTOM_WORDS as SERVER_MAX_WORDS, parseCustomWords } from '../../server/src/customWords'
import { customWordsHeader, MAX_CUSTOM_WORD_LENGTH, MAX_CUSTOM_WORDS, normalizeCustomWords } from './customWords'

describe('normalizeCustomWords', () => {
  it('reads one word or name per line, or separated by commas or semicolons', () => {
    expect(normalizeCustomWords('Supabase\nKubernetes, Zsh; Aarav Mehta')).toEqual(['Supabase', 'Kubernetes', 'Zsh', 'Aarav Mehta'])
    expect(normalizeCustomWords('a\r\nb\r\n\r\nc')).toEqual(['a', 'b', 'c'])
  })

  it('trims and collapses spaces, and keeps the first spelling when two differ only in capitals', () => {
    expect(normalizeCustomWords('  Aarav   Mehta  \nsupabase\nSupaBase\nSUPABASE')).toEqual(['Aarav Mehta', 'supabase'])
  })

  it('reads a list too, ignoring what is not text, empty, or too long', () => {
    const tooLong = 'x'.repeat(MAX_CUSTOM_WORD_LENGTH + 1)
    expect(normalizeCustomWords(['Kubernetes', 42, null, '', '  ', tooLong, 'x'.repeat(MAX_CUSTOM_WORD_LENGTH)])).toEqual(['Kubernetes', 'x'.repeat(MAX_CUSTOM_WORD_LENGTH)])
  })

  it('turns control characters into spaces, so a word never carries a line break into a prompt', () => {
    expect(normalizeCustomWords(['Aarav\u0000Mehta', 'two\tparts'])).toEqual(['Aarav Mehta', 'two parts'])
  })

  it('keeps at most MAX_CUSTOM_WORDS, the first ones', () => {
    const many = Array.from({ length: MAX_CUSTOM_WORDS + 10 }, (_, index) => `word${index}`)
    const kept = normalizeCustomWords(many)
    expect(kept).toHaveLength(MAX_CUSTOM_WORDS)
    expect(kept[0]).toBe('word0')
  })

  it('gives an empty list for anything else, and never throws', () => {
    expect(normalizeCustomWords(undefined)).toEqual([])
    expect(normalizeCustomWords(7)).toEqual([])
    expect(normalizeCustomWords({ words: ['a'] })).toEqual([])
  })
})

describe('customWordsHeader', () => {
  it('is null with no words, so nothing is sent', () => {
    expect(customWordsHeader([])).toBeNull()
    expect(customWordsHeader(['', '  '])).toBeNull()
  })

  it('encodes every word so any script fits in a header, and the server reads back what was sent', () => {
    const words = ['Supabase', 'Aarav Mehta', 'Zoë', 'क्यूबरनेट्स', '東京タワー']
    const header = customWordsHeader(words)
    expect(header).not.toBeNull()
    // A header value is plain ASCII.
    expect(/^[\x20-\x7e]+$/.test(header!)).toBe(true)
    expect(parseCustomWords(header)).toEqual(words)
  })

  it('does not let a comma inside a word split it', () => {
    expect(parseCustomWords(customWordsHeader(['Smith, Jones & Co', 'Wiser']))).toEqual(['Smith, Jones & Co', 'Wiser'])
  })
})

describe('the app and the server', () => {
  it('keep the same limits, so a list the app accepts is the list the server reads', () => {
    expect(SERVER_MAX_WORDS).toBe(MAX_CUSTOM_WORDS)
    expect(SERVER_MAX_LENGTH).toBe(MAX_CUSTOM_WORD_LENGTH)
    const sent = normalizeCustomWords('Supabase, supabase, Kubernetes\n' + 'w'.repeat(MAX_CUSTOM_WORD_LENGTH + 1))
    expect(parseCustomWords(customWordsHeader(sent))).toEqual(sent)
  })
})
