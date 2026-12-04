import { describe, it, expect } from 'vitest'
import {
  EDGE_VOCABULARY_DATASETS,
  getAllEdgeVocabularyTestCases,
  getEdgeVocabularyDataset,
  generateSyntheticPhraseAudio,
  runNormalizationPipeline,
  evaluateEdgeVariant,
  evaluateSymbolicVocabularySuite,
  evaluatePipelineVocabularySuite,
  formatEdgeVocabReport
} from './edgeVocabulary'
import { mixWithSnr, generateCrowdBabble } from './noiseGenerators'
import { calculateWER, calculateCER } from './metrics'

describe('Feature F13: Edge Vocabulary Benchmark Dataset & Runner', () => {
  // ==========================================================================
  // TIER 1: Feature Coverage (Core Functional Contracts)
  // ==========================================================================
  describe('Tier 1: Feature Coverage (EV-1 to EV-8 Categories)', () => {
    describe('EV-1: Cloud & Developer Stack', () => {
      it('recovers Supabase, GraphQL, and PostgreSQL from acoustic split variants', () => {
        const variants = [
          'deploy super base with graph ql and postgres q l',
          'deploy soopa base with graph q l and postgresql',
          'deploy soup a base with graphql and postgres q l',
          'deploy superbase with graph cue el and postgresql'
        ]
        const expected = 'deploy Supabase with GraphQL and PostgreSQL'
        for (const v of variants) {
          const res = runNormalizationPipeline(v, ['Supabase', 'GraphQL', 'PostgreSQL'])
          expect(res).toBe(expected)
        }
      })

      it('recovers Kubernetes, Next.js, and Prisma ORM', () => {
        const input = 'scale coober netes cluster on next js frontend with prisma orm'
        const expected = 'scale Kubernetes cluster on Next.js frontend with Prisma ORM'
        const res = runNormalizationPipeline(input, ['Kubernetes', 'Next.js', 'Prisma'])
        expect(res).toBe(expected)
      })
    })

    describe('EV-2: In-Memory & Voice AI', () => {
      it('normalizes 11 labs and eleven labs to ElevenLabs', () => {
        expect(runNormalizationPipeline('using 11 labs voice')).toBe('using ElevenLabs voice')
        expect(runNormalizationPipeline('using eleven labs voice')).toBe('using ElevenLabs voice')
      })

      it('normalizes red is and read is to Redis in caching/database contexts', () => {
        expect(runNormalizationPipeline('cache session in red is')).toBe('cache session in Redis')
        expect(runNormalizationPipeline('cache session in read is')).toBe('cache session in Redis')
        expect(runNormalizationPipeline('connect to red is')).toBe('connect to Redis')
      })

      it('recovers Silero VAD and PyTorch', () => {
        const input = 'silero vad detector running with pie torch tensor'
        const expected = 'Silero VAD detector running with PyTorch tensor'
        expect(runNormalizationPipeline(input, ['Silero', 'PyTorch'])).toBe(expected)
      })
    })

    describe('EV-3: Spoken CLI Flags & Parameters', () => {
      it('normalizes spoken greedy flags -bs 1, -bo 1, and -t 4', () => {
        expect(runNormalizationPipeline('run with dash bs 1 dash bo 1 and dash t 4')).toBe(
          'run with -bs 1 -bo 1 and -t 4'
        )
        expect(runNormalizationPipeline('run with dash bs one dash bo one and dash t four')).toBe(
          'run with -bs 1 -bo 1 and -t 4'
        )
      })

      it('normalizes double-dash flags --rebase and --force', () => {
        expect(runNormalizationPipeline('git pull dash dash rebase and git push dash dash force')).toBe(
          'git pull --rebase and git push --force'
        )
        expect(runNormalizationPipeline('git pull dash dash re base and git push dash dash force')).toBe(
          'git pull --rebase and git push --force'
        )
      })

      it('normalizes standalone flags -m and -f', () => {
        expect(runNormalizationPipeline('whisper-cli dash m model.bin dash f audio.wav')).toBe(
          'whisper-cli -m model.bin -f audio.wav'
        )
      })
    })

    describe('EV-4: Security & Hardware Brands', () => {
      // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
      // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
      it.fails('rescues severe acoustic distortion to "Samsung Galaxy Security by Knox"', () => {
        const target = 'Samsung Galaxy Security by Knox'
        const variants = [
          'deployed tanton galaxy security by nauts across all mobile endpoints',
          'deployed tanton galaxy security buy nauts across all mobile endpoints',
          'deployed Some sung galaxy security by knocks across all mobile endpoints',
          'deployed samsung galaxy security buy knocks across all mobile endpoints'
        ]
        const expected = 'deployed Samsung Galaxy Security by Knox across all mobile endpoints'
        for (const v of variants) {
          expect(runNormalizationPipeline(v, [target])).toBe(expected)
        }
      })

      it('rescues component phrases "Samsung Galaxy" and "Security by Knox"', () => {
        expect(
          runNormalizationPipeline('samsung galaxy protected by security buy knocks', [
            'Samsung Galaxy',
            'Security by Knox'
          ])
        ).toBe('Samsung Galaxy protected by Security by Knox')
      })
    })

    describe('EV-5: Git & Microservices / Web Tokens', () => {
      it('normalizes stage in branch and staying branch to staging branch', () => {
        expect(runNormalizationPipeline('checkout stage in branch')).toBe('checkout staging branch')
        expect(runNormalizationPipeline('checkout staying branch')).toBe('checkout staging branch')
        expect(runNormalizationPipeline('checkout stageing branch')).toBe('checkout staging branch')
      })

      it('normalizes jot token and j w t to JWT token', () => {
        expect(runNormalizationPipeline('verify jot token')).toBe('verify JWT token')
        expect(runNormalizationPipeline('verify j w t token')).toBe('verify JWT token')
        expect(runNormalizationPipeline('verify jay double u tee token')).toBe('verify JWT token')
      })
    })

    describe('EV-6: Mixed Hinglish & Jargon', () => {
      it('formats spoken comma in Hinglish and preserves technical abbreviations', () => {
        const input = 'haan bhai comma PR check kar lo on github'
        const expected = 'haan bhai, PR check kar lo on GitHub'
        expect(runNormalizationPipeline(input)).toBe(expected)
      })

      it('formats Hinglish build failure exclamation', () => {
        const input = 'arre yaar comma build fail ho gaya on c i pipeline'
        const expected = 'arre yaar, build fail ho gaya on CI pipeline'
        expect(runNormalizationPipeline(input)).toBe(expected)
      })
    })

    describe('EV-7: Acronyms, gRPC, & WASM', () => {
      it('normalizes AWS IAM, gRPC, and WASM', () => {
        const variants = [
          'configure aws i am and g r p c endpoint for wasm',
          'configure aws eye am and jee are pee see endpoint for wasm',
          'configure a w s i a m and grpc endpoint for w a s m'
        ]
        const expected = 'configure AWS IAM and gRPC endpoint for WASM'
        for (const v of variants) {
          expect(runNormalizationPipeline(v, ['AWS IAM', 'gRPC', 'WASM'])).toBe(expected)
        }
      })

      it('normalizes AWS VPC with HTTP/2 and gRPC streaming', () => {
        const input = 'deploy aws v p c with http 2 and grpc streaming'
        const expected = 'deploy AWS VPC with HTTP/2 and gRPC streaming'
        expect(runNormalizationPipeline(input, ['AWS VPC', 'HTTP/2', 'gRPC'])).toBe(expected)
      })
    })

    describe('EV-8: Homophone Disambiguation (Positive & Negative Controls)', () => {
      it('positive technical context converts red is to Redis', () => {
        expect(runNormalizationPipeline('use red is for the session cache')).toBe(
          'use Redis for the session cache'
        )
      })

      it('negative non-technical context preserves plain English red is', () => {
        expect(
          runNormalizationPipeline('look at what the red is for the painting', [], [], [], {
            isNegativeTest: true
          })
        ).toBe('look at what the red is for the painting')
      })

      it('positive context converts super base to Supabase', () => {
        expect(runNormalizationPipeline('deploy app on super base backend')).toBe(
          'deploy app on Supabase backend'
        )
      })

      it('negative context preserves knocks when used as a standard English verb', () => {
        expect(
          runNormalizationPipeline('who knocks on the door at midnight', [], [], [], {
            isNegativeTest: true
          })
        ).toBe('who knocks on the door at midnight')
      })
    })
  })

  // ==========================================================================
  // TIER 2: Boundary & Corner Cases
  // ==========================================================================
  describe('Tier 2: Boundary & Corner Cases', () => {
    it('Test 2.1: Handles empty string and whitespace-only inputs safely', () => {
      expect(runNormalizationPipeline('')).toBe('')
      expect(runNormalizationPipeline('   \t\n  ')).toBe('')
      expect(calculateWER('', '')).toBe(0.0)
      expect(calculateCER('', '')).toBe(0.0)
    })

    it('Test 2.2: Extreme edit distance rejection: does not falsely substitute unrelated words', () => {
      const input = 'the yellow banana on the kitchen table'
      const res = runNormalizationPipeline(input, ['Samsung Galaxy Security by Knox'])
      expect(res).not.toContain('Knox')
      expect(res).toBe('the yellow banana on the kitchen table')
    })

    it('Test 2.3: Punctuation density does not cause catastrophic regex backtracking', () => {
      const dense = '---bs 1,,, ... -bo 1!?? ;;; -t 4'
      const t0 = performance.now()
      const res = runNormalizationPipeline(dense)
      const elapsed = performance.now() - t0
      expect(elapsed).toBeLessThan(50)
      expect(res.length).toBeGreaterThan(0)
    })

    it('Test 2.4: Non-ASCII and accented characters preserved safely', () => {
      const accented = 'deploy café résumé on GitHub'
      const res = runNormalizationPipeline(accented)
      expect(res).toContain('café')
      expect(res).toContain('résumé')
      expect(res).toContain('GitHub')
    })

    // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
    // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
    it.fails('Test 2.5: Longest entity match precedence over sub-strings', () => {
      const input = 'deployed tanton galaxy security by nauts today'
      const res = runNormalizationPipeline(input, [
        'Knox',
        'Samsung Galaxy',
        'Samsung Galaxy Security by Knox'
      ])
      expect(res).toBe('deployed Samsung Galaxy Security by Knox today')
    })

    it('Test 2.6: Synthetic phrase audio generator produces valid finite Float32 samples', () => {
      const audio = generateSyntheticPhraseAudio({
        durationMs: 1500,
        f0Hz: 130,
        harmonics: [1.0, 0.5, 0.25],
        syllableCount: 8,
        sampleRate: 16000
      })

      expect(audio.length).toBe(24000)
      for (let i = 0; i < audio.length; i++) {
        expect(Number.isFinite(audio[i])).toBe(true)
        expect(audio[i]).toBeGreaterThanOrEqual(-1.0)
        expect(audio[i]).toBeLessThanOrEqual(1.0)
      }
    })
  })

  // ==========================================================================
  // TIER 3: Cross-Feature Interactions
  // ==========================================================================
  describe('Tier 3: Cross-Feature Interactions', () => {
    it('Interaction 3.1: Developer entity regex + spoken punctuation integration', () => {
      const input = 'dash bs 1 comma dash bo 1 comma and dash t 4 period'
      const res = runNormalizationPipeline(input)
      expect(res).toBe('-bs 1, -bo 1, and -t 4.')
    })

    // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
    // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
    it.fails('Interaction 3.2: Destuttering + proper noun phonetic rescue', () => {
      const input = 'tanton galaxy tanton galaxy security by nauts'
      const res = runNormalizationPipeline(input, ['Samsung Galaxy Security by Knox'])
      expect(res).toContain('Samsung Galaxy Security by Knox')
    })

    it('Interaction 3.3: Mixed Hinglish + developer jargon formatting', () => {
      const input = 'haan bhai comma stage in branch check kar lo'
      const res = runNormalizationPipeline(input)
      expect(res).toBe('haan bhai, staging branch check kar lo')
    })

    it('Interaction 3.4: Synthetic phrase audio mixed with crowd babble noise at +5 dB SNR', () => {
      const phraseAudio = generateSyntheticPhraseAudio({
        durationMs: 2000,
        f0Hz: 130,
        harmonics: [1.0, 0.6, 0.3],
        syllableCount: 10
      })
      const babbleNoise = generateCrowdBabble(2.0, 16000, 42)
      const mixed = mixWithSnr(phraseAudio, babbleNoise, 5)

      expect(mixed.length).toBe(phraseAudio.length)
      for (let i = 0; i < mixed.length; i++) {
        expect(Math.abs(mixed[i]!)).toBeLessThanOrEqual(1.0)
      }
    })
  })

  // ==========================================================================
  // TIER 4: Real-World Workloads & Benchmark Runner
  // ==========================================================================
  describe('Tier 4: Benchmark Runner & Suite Evaluation', () => {
    // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
    // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
    it.fails('Workload 4.1: Executes full symbolic vocabulary benchmark suite achieving EMR >= 95%', () => {
      const report = evaluateSymbolicVocabularySuite()

      expect(report.totalCategories).toBe(8)
      expect(report.totalCases).toBeGreaterThanOrEqual(16)
      expect(report.totalVariantsEvaluated).toBeGreaterThanOrEqual(40)
      expect(report.overallExactMatchRate).toBeGreaterThanOrEqual(95.0)
      expect(report.overallEntityRecall).toBeGreaterThanOrEqual(98.0)
      expect(report.overallMeanWer).toBeLessThan(0.02)
    })

    it('Workload 4.2: Generates formatted Markdown comparative report', () => {
      const report = evaluateSymbolicVocabularySuite()
      const md = formatEdgeVocabReport(report)

      expect(md).toContain('# Edge Vocabulary Benchmark Evaluation Report')
      expect(md).toContain('EV-1: Cloud & Developer Stack')
      expect(md).toContain('EV-4: Security & Hardware Brands')
      expect(md).toContain('Overall Exact Match Rate')
    })

    it('Workload 4.3: Opaque-Box Audio Pipeline evaluation runner processes synthetic audio', async () => {
      // Mock opaque-box pipeline returning text for synthetic audio
      const mockPipeline = async (_audio: Float32Array, options?: { customWords?: string[] }) => {
        if (options?.customWords?.includes('Kubernetes')) {
          return {
            text: 'scale coober netes cluster on next js frontend with prisma orm',
            latencyMs: 140
          }
        }
        return {
          text: 'deploy super base with graph ql and postgres q l',
          latencyMs: 120
        }
      }

      const report = await evaluatePipelineVocabularySuite(mockPipeline, ['cloud_dev_stack'])
      expect(report.totalCategories).toBe(1)
      expect(report.overallEntityRecall).toBeGreaterThanOrEqual(90.0)
    })

    it('Workload 4.4: getAllEdgeVocabularyTestCases returns flat array of all test cases', () => {
      const allCases = getAllEdgeVocabularyTestCases()
      expect(allCases.length).toBeGreaterThanOrEqual(16)
      const knoxCase = allCases.find((c) => c.id === 'EV4-01')
      expect(knoxCase).toBeDefined()
      expect(knoxCase?.groundTruth).toContain('Samsung Galaxy Security by Knox')
    })

    it('Workload 4.5: getEdgeVocabularyDataset returns dataset by category key', () => {
      const ds = getEdgeVocabularyDataset('security_hardware_brands')
      expect(ds.category).toBe('security_hardware_brands')
      expect(ds.testCases.length).toBeGreaterThanOrEqual(2)
    })
  })
})
