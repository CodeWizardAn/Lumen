import { describe, expect, it } from 'vitest'
import { collectVocabulary } from './dictationVocabulary'

describe('where dictation gets its spellings', () => {
  it('knows no words of its own', () => {
    // The guard on the rule this module exists to keep: no list of terms lives in the
    // source, so with no source of terms there is nothing to offer.
    expect(collectVocabulary({})).toEqual([])
    expect(collectVocabulary({ customWords: [], screenWords: [], contextWords: [] })).toEqual([])
  })

  it("puts the user's own words ahead of whatever was on screen behind them", () => {
    const terms = collectVocabulary({
      customWords: ['Wiser'],
      screenWords: ['Postgres'],
      contextWords: ['Figma']
    })
    expect(terms).toEqual(['Wiser', 'Postgres', 'Figma'])
  })

  it('keeps one spelling of a term, the most deliberate one', () => {
    const terms = collectVocabulary({ customWords: ['GitHub'], screenWords: ['github', 'GITHUB'] })
    expect(terms).toEqual(['GitHub'])
  })

  it('leaves out what cannot be matched against speech', () => {
    const terms = collectVocabulary({
      screenWords: [
        'a',
        '   ',
        '42',
        '-->',
        'a whole sentence that was caught off the screen by mistake and is not a term',
        'whisperServerDaemon'
      ]
    })
    expect(terms).toEqual(['whisperServerDaemon'])
  })

  it('survives a source handing it something that is not a word', () => {
    const terms = collectVocabulary({
      screenWords: [undefined as unknown as string, null as unknown as string, 'Kubernetes']
    })
    expect(terms).toEqual(['Kubernetes'])
  })
})
