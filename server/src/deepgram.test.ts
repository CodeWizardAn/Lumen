import { describe, expect, it } from 'vitest'
import { deepgramDictationUrl, deepgramListenUrl, deepgramUrl, heardFromStream, speakUrlFor } from './deepgram'

describe('the live stream a question is heard on while the keys are held', () => {
  const setup = { prompt: '', keyTerms: ['Supabase', 'LeetCode'] }

  it('asks for the same model, languages and key terms as a recording sent after, over a socket', () => {
    const live = new URL(deepgramListenUrl(setup))
    const sent = new URL(deepgramUrl(setup))
    expect(live.protocol).toBe('wss:')
    expect(live.host).toBe(sent.host)
    expect(live.searchParams.get('model')).toBe(sent.searchParams.get('model'))
    expect(live.searchParams.get('language')).toBe('multi')
    expect(live.searchParams.getAll('keyterm')).toEqual(['Supabase', 'LeetCode'])
  })

  it('is told the raw audio the app sends and asked only for finished words', () => {
    const live = new URL(deepgramListenUrl({ prompt: '', language: 'en' }))
    expect(live.searchParams.get('encoding')).toBe('linear16')
    expect(live.searchParams.get('sample_rate')).toBe('16000')
    expect(live.searchParams.get('channels')).toBe('1')
    expect(live.searchParams.get('interim_results')).toBe('false')
    expect(live.searchParams.get('language')).toBe('en')
  })
})

describe('a question the app heard live', () => {
  it('reads like one heard from a recording: language named, confidence on the same scale', () => {
    const heard = heardFromStream({ text: '  what is   this ', language: 'hi', confidence: Math.exp(-0.5) }, { prompt: '' })
    expect(heard.text).toBe('what is this')
    expect(heard.language).toBe('hindi')
    expect(heard.confidence).toBeCloseTo(-0.5)
  })

  it('falls back to the speaker’s one language, and has no confidence when the stream gave none', () => {
    const heard = heardFromStream({ text: 'hello', language: null, confidence: null }, { prompt: '', language: 'en' })
    expect(heard.language).toBe('english')
    expect(heard.confidence).toBeNull()
  })
})

describe('where a Deepgram voice is asked to speak', () => {
  it('sends Flux voices (Nikhil, Anjali, Naveen) to the newer endpoint and Aura voices to the older one', () => {
    expect(speakUrlFor('flux-nikhil-hi')).toBe('https://api.deepgram.com/v2/speak')
    expect(speakUrlFor('flux-naveen-en')).toBe('https://api.deepgram.com/v2/speak')
    expect(speakUrlFor('aura-2-orion-en')).toBe('https://api.deepgram.com/v1/speak')
  })
})

describe('the live stream dictation is typed from', () => {
  it('sends words while they are still being said, ends a phrase at a short pause, and keeps the speaker’s own words', () => {
    const live = new URL(deepgramDictationUrl({ prompt: '', keyTerms: ['Wiser'] }))
    expect(live.protocol).toBe('wss:')
    expect(live.searchParams.get('interim_results')).toBe('true')
    expect(Number(live.searchParams.get('endpointing'))).toBeGreaterThan(0)
    expect(live.searchParams.get('encoding')).toBe('linear16')
    expect(live.searchParams.getAll('keyterm')).toEqual(['Wiser'])
  })
})
