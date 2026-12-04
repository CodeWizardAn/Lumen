import { describe, expect, it } from 'vitest'
import { estimatePromptTokens, MAX_CUSTOM_WORD_LENGTH, MAX_CUSTOM_WORDS, parseCustomWords, spellingRule, vocabularySentence, withCustomWords } from './customWords'
import { parseSpokenLanguages, speechSetupFor } from './languages'
import { withoutEchoedPrompt } from './promptEcho'

const enc = (...words: string[]) => words.map(encodeURIComponent).join(',')

describe('parseCustomWords', () => {
  it('decodes each word, once each, in the order sent', () => {
    expect(parseCustomWords(enc('Supabase', 'Aarav Mehta', 'Zoë', 'supabase'))).toEqual(['Supabase', 'Aarav Mehta', 'Zoë'])
  })

  it('skips what cannot be read, is empty, or is too long, and an absent header', () => {
    expect(parseCustomWords('%E0%A4%A,Kubernetes,,' + encodeURIComponent('x'.repeat(MAX_CUSTOM_WORD_LENGTH + 1)))).toEqual(['Kubernetes'])
    expect(parseCustomWords(null)).toEqual([])
    expect(parseCustomWords(undefined)).toEqual([])
    expect(parseCustomWords('')).toEqual([])
  })

  it('turns control characters into spaces and keeps at most MAX_CUSTOM_WORDS', () => {
    expect(parseCustomWords(enc('line\nbreak'))).toEqual(['line break'])
    const header = enc(...Array.from({ length: MAX_CUSTOM_WORDS + 5 }, (_, index) => `w${index}`))
    expect(parseCustomWords(header)).toHaveLength(MAX_CUSTOM_WORDS)
  })
})

describe('estimatePromptTokens', () => {
  it('counts English cheaply and scripts like Devanagari at about a token a letter', () => {
    expect(estimatePromptTokens('Supabase Kubernetes')).toBeLessThan(10)
    expect(estimatePromptTokens('क्यूबरनेट्स')).toBeGreaterThanOrEqual(10)
  })
})

describe('vocabularySentence', () => {
  it('is a sentence Whisper can copy the spelling of', () => {
    expect(vocabularySentence(['Supabase', 'Kubernetes', 'Zsh'], 100)).toBe('Names and terms: Supabase, Kubernetes, Zsh.')
  })

  it('keeps the first words that fit and drops the rest', () => {
    const sentence = vocabularySentence(['Supabase', 'Kubernetes', 'Zsh', 'Terraform'], 12)
    expect(sentence.startsWith('Names and terms: Supabase')).toBe(true)
    expect(sentence).not.toContain('Terraform')
    expect(estimatePromptTokens(sentence)).toBeLessThanOrEqual(12)
  })

  it('is empty when not even one word fits, and without words', () => {
    expect(vocabularySentence(['Supabase'], 3)).toBe('')
    expect(vocabularySentence([], 100)).toBe('')
  })
})

describe('withCustomWords', () => {
  const base = speechSetupFor([], 'default prompt for English and Hinglish')

  it('is the very same setup without words, so what worked before still works', () => {
    expect(withCustomWords(base, [])).toBe(base)
  })

  it('adds the words after the prompt and keeps the rest of the setup', () => {
    const setup = speechSetupFor(parseSpokenLanguages('ta'), 'default prompt')
    const withWords = withCustomWords(setup, ['Supabase', 'Kubernetes'])
    expect(withWords.prompt.startsWith(setup.prompt)).toBe(true)
    expect(withWords.prompt.endsWith(' Names and terms: Supabase, Kubernetes.')).toBe(true)
    expect(withWords.language).toBe(setup.language)
  })

  it('gives the words only the room the rest of the prompt leaves, and never more than Whisper reads', () => {
    const crowded = { prompt: 'वह'.repeat(100) }
    // No room in Whisper's prompt, which is left as it was; the words still go to Deepgram as key terms.
    expect(withCustomWords(crowded, ['Supabase'])).toEqual({ ...crowded, keyTerms: ['Supabase'] })
    // The phrase before is part of the prompt too, so it takes room from the words.
    const roomy = { prompt: 'Hi there.' }
    const many = Array.from({ length: 30 }, (_, index) => `Term${index}`.padEnd(38, 'x'))
    const alone = withCustomWords(roomy, many).prompt
    const afterLongPhrase = withCustomWords(roomy, many, 'a'.repeat(200)).prompt
    expect(afterLongPhrase.length).toBeLessThan(alone.length)
    expect(estimatePromptTokens(`${afterLongPhrase} ${'a'.repeat(200)}`)).toBeLessThanOrEqual(200)
  })

  it('starts the words as a sentence of their own, even after a prompt that has no full stop', () => {
    expect(withCustomWords({ prompt: 'no full stop here' }, ['Supabase']).prompt).toBe('no full stop here. Names and terms: Supabase.')
    expect(withCustomWords({ prompt: 'Already ends well!' }, ['Supabase']).prompt).toBe('Already ends well! Names and terms: Supabase.')
    expect(withCustomWords({ prompt: '' }, ['Supabase']).prompt).toBe('Names and terms: Supabase.')
  })

  it('makes an echo of the words something to drop, like the rest of the prompt', () => {
    const withWords = withCustomWords(base, ['Supabase', 'Kubernetes'])
    expect(withoutEchoedPrompt('Names and terms: Supabase, Kubernetes.', withWords.prompt)).toBe('')
    // What was really said after an echo is kept.
    expect(withoutEchoedPrompt('Names and terms: Supabase, Kubernetes. Deploy it tonight', withWords.prompt)).toBe('Deploy it tonight')
  })
})

describe('spellingRule', () => {
  it('is empty without words, and otherwise names them for the tidy model', () => {
    expect(spellingRule([])).toBe('')
    expect(spellingRule(['Supabase', 'Aarav Mehta'])).toContain('Supabase, Aarav Mehta')
    expect(spellingRule(['Supabase'])).toContain('SPELLINGS')
  })
})
