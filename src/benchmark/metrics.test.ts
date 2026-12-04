import { describe, it, expect } from 'vitest'
import {
  normalizeTranscript,
  calculateWER,
  calculateWERDetails,
  calculateCER,
  calculateCERDetails,
  computeLatencyPercentiles,
  evaluateFptr,
  calculateFPTR,
  calculateFNR,
  calculateClipping,
  detectHallucination
} from './metrics'

describe('Feature F14: Benchmark Metrics & Scoring Engine', () => {
  // ==========================================================================
  // TIER 1: Feature Coverage (Core Mathematical Contracts)
  // ==========================================================================
  describe('Tier 1: Feature Coverage', () => {
    it('Test 1.1: normalizeTranscript standardizes casing, numbers, punctuation, and non-speech tags', () => {
      const input = ' [BLANK_AUDIO] Run with Dash BS ONE and dash t four... "Don\'t" stop! [MUSIC]'
      const normalized = normalizeTranscript(input)
      expect(normalized).toBe('run with dash bs 1 and dash t 4 dont stop')
    })

    it('Test 1.2: calculateWER computes exact dynamic programming Levenshtein distance on words', () => {
      // Identical
      expect(calculateWER('the quick brown fox', 'the quick brown fox')).toBe(0.0)

      // 1 Substitution: "dog" instead of "fox" -> 1 / 4 = 0.25
      expect(calculateWER('the quick brown fox', 'the quick brown dog')).toBe(0.25)

      // 1 Deletion: missing "brown" -> 1 / 4 = 0.25
      expect(calculateWER('the quick brown fox', 'the quick fox')).toBe(0.25)

      // 1 Insertion: extra "very" -> 1 / 4 = 0.25
      expect(calculateWER('the quick brown fox', 'the very quick brown fox')).toBe(0.25)

      // Total mismatch: 4 substitutions / 4 words = 1.0
      expect(calculateWER('the quick brown fox', 'a lazy white dog')).toBe(1.0)
    })

    it('Test 1.3: calculateWERDetails provides full alignment traceback with hits, subs, dels, ins', () => {
      const ref = 'deploy Supabase with GraphQL'
      const hyp = 'deploy super base with GraphQL and PostgreSQL'

      const details = calculateWERDetails(ref, hyp)
      expect(details.referenceWordCount).toBe(4)
      expect(details.hypothesisWordCount).toBe(7)
      expect(details.alignments.length).toBeGreaterThanOrEqual(4)

      let recomputedSubs = 0
      let recomputedDels = 0
      let recomputedIns = 0
      let recomputedHits = 0
      for (const a of details.alignments) {
        if (a.type === 'sub') recomputedSubs++
        if (a.type === 'del') recomputedDels++
        if (a.type === 'ins') recomputedIns++
        if (a.type === 'hit') recomputedHits++
      }

      expect(details.substitutions).toBe(recomputedSubs)
      expect(details.deletions).toBe(recomputedDels)
      expect(details.insertions).toBe(recomputedIns)
      expect(details.hits).toBe(recomputedHits)
    })

    it('Test 1.4: calculateCER computes edit distance on normalized characters', () => {
      expect(calculateCER('hello', 'hello')).toBe(0.0)
      // 1 char sub in 5 chars = 0.20
      expect(calculateCER('hello', 'hallo')).toBe(0.20)
      // 1 char del in 5 chars = 0.20
      expect(calculateCER('hello', 'hell')).toBe(0.20)
      // 1 char ins in 5 chars = 0.20
      expect(calculateCER('hello', 'hellos')).toBe(0.20)
    })

    it('Test 1.5: computeLatencyPercentiles computes p50, p90, p95, p99, max, mean via linear interpolation', () => {
      // 100 samples from 1ms to 100ms
      const latencies = Array.from({ length: 100 }, (_, i) => i + 1)
      const percentiles = computeLatencyPercentiles(latencies)

      expect(percentiles.p50).toBeCloseTo(50.5, 0)
      expect(percentiles.p90).toBeCloseTo(90.1, 0)
      expect(percentiles.p95).toBeCloseTo(95.1, 0)
      expect(percentiles.p99).toBeCloseTo(99.0, 0)
      expect(percentiles.max).toBe(100)
      expect(percentiles.mean).toBe(50.5)
    })

    it('Test 1.6: evaluateFptr and calculateFPTR measure false trigger rate on acoustic noise', () => {
      const mockVadTrue = (_buf: Float32Array) => true
      const mockVadFalse = (_buf: Float32Array) => false

      const dummyBuf = new Float32Array(512)
      expect(evaluateFptr(dummyBuf, mockVadTrue)).toBe(true)
      expect(evaluateFptr(dummyBuf, mockVadFalse)).toBe(false)

      const noiseScenarios = [dummyBuf, dummyBuf, dummyBuf, dummyBuf]
      expect(calculateFPTR(noiseScenarios, mockVadFalse)).toBe(0.0)
      expect(calculateFPTR(noiseScenarios, mockVadTrue)).toBe(100.0)

      let counter = 0
      const mockAlternating = (_buf: Float32Array) => {
        counter++
        return counter % 2 === 0
      }
      expect(calculateFPTR(noiseScenarios, mockAlternating)).toBe(50.0)
    })

    it('Test 1.7: calculateClipping and calculateFNR measure speech onset/ending truncation and missed speech', () => {
      const groundTruth = { startMs: 500, endMs: 2500 }

      // Preserved boundaries (detected started earlier and ended later)
      const detected1 = { startMs: 400, endMs: 2600 }
      const clip1 = calculateClipping(groundTruth, detected1)
      expect(clip1.onsetClippingMs).toBe(0)
      expect(clip1.endingClippingMs).toBe(0)
      expect(clip1.isOnsetPreserved).toBe(true)
      expect(clip1.isEndingPreserved).toBe(true)

      // Clipped boundaries (detected started 150ms late and ended 200ms early)
      const detected2 = { startMs: 650, endMs: 2300 }
      const clip2 = calculateClipping(groundTruth, detected2)
      expect(clip2.onsetClippingMs).toBe(150)
      expect(clip2.endingClippingMs).toBe(200)
      expect(clip2.isOnsetPreserved).toBe(false)
      expect(clip2.isEndingPreserved).toBe(false)

      // False negative rate
      const scenarios = [
        { hasSpeech: true, detectedSpeech: true },
        { hasSpeech: true, detectedSpeech: true },
        { hasSpeech: true, detectedSpeech: false },
        { hasSpeech: true, detectedSpeech: true }
      ]
      expect(calculateFNR(scenarios)).toBe(25.0)
    })

    it('Test 1.8: detectHallucination detects compression ratio loops, n-gram repetitions, and blacklists', () => {
      // Normal text: not hallucinated
      const normal = detectHallucination('This is a normal dictated developer sentence about React.')
      expect(normal.isHallucinated).toBe(false)

      // Runaway repetition loop (high compression ratio > 2.4 and length > 30)
      const loop = 'thank you '.repeat(30)
      const resLoop = detectHallucination(loop)
      expect(resLoop.isHallucinated).toBe(true)
      expect(resLoop.reason).toBe('compression_ratio_loop')

      // N-gram loop
      const ngram = 'and then and then and then and then'
      const resNgram = detectHallucination(ngram)
      expect(resNgram.isHallucinated).toBe(true)
      expect(resNgram.reason).toBe('ngram_repetition')

      // Blacklist pattern
      const blacklisted = 'Thank you for watching! Please subscribe.'
      const resBlacklist = detectHallucination(blacklisted)
      expect(resBlacklist.isHallucinated).toBe(true)
      expect(resBlacklist.reason).toBe('blacklist_artifact')

      // Welsh runaway loop
      const welsh = 'yn y a\'r i\'r ac yn y llyfr mawr'
      const resWelsh = detectHallucination(welsh)
      expect(resWelsh.isHallucinated).toBe(true)
      expect(resWelsh.reason).toBe('foreign_language_runaway')
    })
  })

  // ==========================================================================
  // TIER 2: Boundary & Corner Cases
  // ==========================================================================
  describe('Tier 2: Boundary & Corner Cases', () => {
    it('Test 2.1: Empty and degenerate reference and hypothesis handling', () => {
      // Both empty
      expect(calculateWER('', '')).toBe(0.0)
      expect(calculateCER('', '')).toBe(0.0)

      // Empty reference with non-empty hypothesis
      expect(calculateWER('', 'unexpected output text')).toBe(1.0)
      expect(calculateCER('', 'unexpected output text')).toBe(1.0)

      // Non-empty reference with empty hypothesis
      expect(calculateWER('expected speech words', '')).toBe(1.0)
      expect(calculateCER('expected speech words', '')).toBe(1.0)
    })

    it('Test 2.2: computeLatencyPercentiles on empty array and single element', () => {
      const empty = computeLatencyPercentiles([])
      expect(empty.p50).toBe(0)
      expect(empty.p90).toBe(0)
      expect(empty.max).toBe(0)
      expect(empty.mean).toBe(0)

      const single = computeLatencyPercentiles([250])
      expect(single.p50).toBe(250)
      expect(single.p90).toBe(250)
      expect(single.max).toBe(250)
      expect(single.mean).toBe(250)
    })

    it('Test 2.3: Repeated identical latency values produce exact quantile matching', () => {
      const identical = [100, 100, 100, 100, 100]
      const p = computeLatencyPercentiles(identical)
      expect(p.p50).toBe(100)
      expect(p.p90).toBe(100)
      expect(p.p95).toBe(100)
      expect(p.p99).toBe(100)
      expect(p.max).toBe(100)
      expect(p.mean).toBe(100)
    })

    it('Test 2.4: Empty scenarios array to calculateFPTR and calculateFNR', () => {
      expect(calculateFPTR([], () => true)).toBe(0.0)
      expect(calculateFNR([])).toBe(0.0)
    })

    it('Test 2.5: Zero length text to detectHallucination', () => {
      const res = detectHallucination('')
      expect(res.isHallucinated).toBe(false)
      expect(res.compressionRatio).toBe(0)
    })
  })

  // ==========================================================================
  // TIER 3: Cross-Feature Interactions
  // ==========================================================================
  describe('Tier 3: Cross-Feature Interactions', () => {
    it('Interaction 3.1: WER and CER mathematical consistency on insertions vs deletions', () => {
      const ref = 'apple banana cherry'
      const hypIns = 'apple banana cherry date'
      const hypDel = 'apple banana'

      const werIns = calculateWER(ref, hypIns)
      const werDel = calculateWER(ref, hypDel)

      // Both are 1 word error on a 3-word reference -> 1 / 3
      expect(werIns).toBeCloseTo(1 / 3, 3)
      expect(werDel).toBeCloseTo(1 / 3, 3)
    })

    it('Interaction 3.2: Alignment details sum invariant: S + D + H === refWordCount', () => {
      const ref = 'the quick brown fox jumped over the lazy dog'
      const hyp = 'a quick brown cat jumped high over the dog'

      const details = calculateWERDetails(ref, hyp)
      expect(details.substitutions + details.deletions + details.hits).toBe(details.referenceWordCount)
    })

    it('Interaction 3.3: Normalization pipeline + WER scoring pipeline integration', () => {
      const groundTruth = 'deploy Supabase with GraphQL and PostgreSQL'
      const hypothesisWithPunct = 'deploy Supabase, with GraphQL, and PostgreSQL.'

      // Both should normalize to identical word streams
      const wer = calculateWER(groundTruth, hypothesisWithPunct)
      expect(wer).toBe(0.0)
    })
  })
})
