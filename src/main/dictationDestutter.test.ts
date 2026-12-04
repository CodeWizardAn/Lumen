import { describe, expect, it } from 'vitest'
import { collapseRepetitions, destutterText, destutterTranscript, getCompressionRatio } from './dictationDestutter'

describe('dictationDestutter', () => {
  describe('Tier 1: Subword Stutter Collapse', () => {
    it('collapses single-letter hyphenated stutter (w-wait -> wait)', () => {
      const res = destutterText('w-wait a second')
      expect(res.cleanText).toBe('wait a second')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses multi-step hyphenated stutter (w-w-wait -> wait)', () => {
      const res = destutterText('w-w-what did you say')
      expect(res.cleanText).toBe('what did you say')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses consonant cluster stutter (th-the -> the)', () => {
      const res = destutterText('th-the report is ready')
      expect(res.cleanText).toBe('the report is ready')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses stutters with em-dash (th—the -> the)', () => {
      const res = destutterText('th—the report is ready')
      expect(res.cleanText).toBe('the report is ready')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses stutters with en-dash (th–the -> the)', () => {
      const res = destutterText('th–the report is ready')
      expect(res.cleanText).toBe('the report is ready')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses stutters with spaces around dashes (w- wait -> wait)', () => {
      const res = destutterText('w- wait a moment')
      expect(res.cleanText).toBe('wait a moment')
      expect(res.strippedLoop).toBe(true)
    })

    it('preserves capitalization on collapsed words (W-wait -> Wait)', () => {
      const res = destutterText('W-wait for me')
      expect(res.cleanText).toBe('Wait for me')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses repeated whole words like I-I-I -> I', () => {
      const res = destutterText('I-I-I know the answer')
      expect(res.cleanText).toBe('I know the answer')
      expect(res.strippedLoop).toBe(true)
    })

    it('preserves valid English hyphenated words with prefixes (re-read, pre-process)', () => {
      expect(destutterText('Please re-read this document').cleanText).toBe('Please re-read this document')
      expect(destutterText('We need to pre-process the data').cleanText).toBe('We need to pre-process the data')
      expect(destutterText('She is the co-coordinator').cleanText).toBe('She is the co-coordinator')
    })
  })

  describe('Tier 2: Unigram Repetition Collapse', () => {
    it('collapses 3+ unigram repetitions unconditionally (hello hello hello -> hello)', () => {
      const res = destutterText('hello hello hello world')
      expect(res.cleanText).toBe('hello world')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses 4+ unigrams (no no no no -> no)', () => {
      const res = destutterText('no no no no please')
      expect(res.cleanText).toBe('no please')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses 2-repetition function words (the the -> the)', () => {
      const res = destutterText('we went to the the store')
      expect(res.cleanText).toBe('we went to the store')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses 2-repetition conjunctions (and and -> and)', () => {
      const res = destutterText('and and then we saw it')
      expect(res.cleanText).toBe('and then we saw it')
      expect(res.strippedLoop).toBe(true)
    })

    it('preserves legitimate grammatical double words (that that, had had)', () => {
      expect(destutterText('I know that that is true').cleanText).toBe('I know that that is true')
      expect(destutterText('He had had enough').cleanText).toBe('He had had enough')
    })

    it('preserves intentional emphatic doubles (very very, really really)', () => {
      expect(destutterText('It is very very cold outside').cleanText).toBe('It is very very cold outside')
      expect(destutterText('I really really hope so').cleanText).toBe('I really really hope so')
      expect(destutterText('You should never never give up').cleanText).toBe('You should never never give up')
    })

    it('preserves common reduplicatives (bye bye, knock knock)', () => {
      expect(destutterText('bye bye everyone').cleanText).toBe('bye bye everyone')
      expect(destutterText('knock knock who is there').cleanText).toBe('knock knock who is there')
    })
  })

  describe('Tier 3: Sliding Window Cycle Elimination (k in [2..8])', () => {
    it('strips bigram repetition loops (thank you thank you)', () => {
      const res = destutterText('thank you thank you thank you')
      expect(res.cleanText).toBe('thank you')
      expect(res.strippedLoop).toBe(true)
    })

    it('strips trigram repetition loops (in the morning in the morning)', () => {
      const res = destutterText('meet me in the morning in the morning please')
      expect(res.cleanText).toBe('meet me in the morning please')
      expect(res.strippedLoop).toBe(true)
    })

    it('strips 4-gram repetition loops (and then we go and then we go)', () => {
      const res = destutterText('and then we go and then we go')
      expect(res.cleanText).toBe('and then we go')
      expect(res.strippedLoop).toBe(true)
    })

    it('strips maximum 8-gram cycle repetitions', () => {
      const eightGram = 'one two three four five six seven eight'
      const res = destutterText(`${eightGram} ${eightGram}`)
      expect(res.cleanText).toBe(eightGram)
      expect(res.strippedLoop).toBe(true)
    })

    it('correctly handles punctuation transfer on eliminated cycles', () => {
      const res = destutterText('and then we go, and then we go.')
      expect(res.cleanText).toBe('and then we go.')
      expect(res.strippedLoop).toBe(true)
    })
  })

  describe('Tier 4: Gzip Compression Ratio Guard', () => {
    it('computes gzip compression ratio accurately', () => {
      expect(getCompressionRatio('')).toBe(0)
      expect(getCompressionRatio('short')).toBeLessThan(1.0)
      const normalProse = 'The quick brown fox jumps over the lazy dog while a clock ticks.'
      expect(getCompressionRatio(normalProse)).toBeLessThanOrEqual(2.4)
    })

    it('detects high Cr (> 2.4) on repetitive runaway transcripts', () => {
      const loop = 'this is a repetitive loop '.repeat(40)
      expect(getCompressionRatio(loop)).toBeGreaterThan(2.4)
      const res = destutterText(loop)
      expect(res.strippedLoop).toBe(true)
      expect(res.cleanText).toBe('this is a repetitive loop')
    })

    it('eliminates cycles larger than 8 words when Cr > 2.4', () => {
      const p10 = 'one two three four five six seven eight nine ten '
      const loop = 'intro prefix ' + p10.repeat(15) + 'outro'
      const res = destutterText(loop)
      expect(res.cleanText).toBe('intro prefix one two three four five six seven eight nine ten outro')
      expect(res.strippedLoop).toBe(true)
    })

    it('does not prune or alter dense non-repetitive prose with Cr <= 2.4', () => {
      const dense =
        'The quick brown fox jumps over the lazy dog while an intricate clockwork mechanism silently turns inside the old wooden tower.'
      const res = destutterText(dense)
      expect(res.cleanText).toBe(dense)
      expect(res.strippedLoop).toBe(false)
    })
  })

  describe('Disfluencies, Brackets & Script Handling', () => {
    it('strips non-speech brackets and parenthesized audio cues', () => {
      const res = destutterText('[Music] hello world [Applause]')
      expect(res.cleanText).toBe('hello world')
      expect(res.strippedLoop).toBe(true)
    })

    it('cleans conversational hesitation fillers (um, uh)', () => {
      const res = destutterText('uh uh uh I think that um we should begin')
      expect(res.cleanText).toBe('I think that we should begin')
      expect(res.strippedLoop).toBe(true)
    })

    it('collapses single character runaways (aaaaaaaa...)', () => {
      const res = destutterText('what aaaaaaaaaaaaaaaa nightmare')
      expect(res.cleanText).toBe('what a nightmare')
      expect(res.strippedLoop).toBe(true)
    })

    it('suppresses foreign script repetition loops (Cyrillic)', () => {
      const res = destutterText('да '.repeat(20))
      expect(res.cleanText).toBe('да')
      expect(res.strippedLoop).toBe(true)
    })

    it('handles empty and whitespace strings gracefully', () => {
      expect(destutterText('')).toEqual({ cleanText: '', strippedLoop: false })
      expect(destutterText('   \n\t  ')).toEqual({ cleanText: '', strippedLoop: false })
    })

    it('destutters 10,000 repetitive words in under 50 ms', () => {
      const input = 'hello '.repeat(10000)
      const t0 = performance.now()
      const res = destutterText(input)
      const duration = performance.now() - t0
      expect(duration).toBeLessThan(50)
      expect(res.cleanText).toBe('hello')
      expect(res.strippedLoop).toBe(true)
    })

    it('wipes out autoregressive loops like "kumpit, kumpit..." via collapseRepetitions and destutterTranscript', () => {
      const loop = 'kumpit, kumpit, kumpit, kumpit'
      const res1 = collapseRepetitions(loop)
      expect(res1.cleanText).toBe('kumpit,')
      expect(res1.strippedLoop).toBe(true)

      const res2 = destutterTranscript(loop)
      expect(res2.cleanText).toBe('kumpit,')
      expect(res2.strippedLoop).toBe(true)
    })
  })
})

describe('contractions are words, not stutters', () => {
  it('keeps the letter after an apostrophe and the space after it', () => {
    expect(destutterText("So why didn't the dictation work?").cleanText).toBe("So why didn't the dictation work?")
    expect(destutterText("So let's see if it works.").cleanText).toBe("So let's see if it works.")
    expect(destutterText('It’s so good.').cleanText).toBe('It’s so good.')
  })

  it('still collapses a real stutter', () => {
    expect(destutterText('w what is this').cleanText).toBe('what is this')
  })
})
