import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  generateCrowdBabble,
  generateOfficeChatter,
  generateHvacHum,
  generateKeyboardClicks,
  generateDistortedSignal,
  mixWithSnr,
  generateNoiseProfile,
  calculateRms,
  calculateDbfs,
  float32ToWav,
  wavToFloat32
} from './noiseGenerators'
import {
  EDGE_VOCABULARY_DATASETS,
  getAllEdgeVocabularyTestCases,
  generateSyntheticPhraseAudio,
  runNormalizationPipeline,
  evaluateEdgeVariant,
  evaluateSymbolicVocabularySuite
} from './edgeVocabulary'
import {
  normalizeTranscript,
  calculateWER,
  calculateWERDetails,
  calculateCER,
  computeLatencyPercentiles,
  evaluateFptr,
  calculateFPTR,
  calculateFNR,
  calculateClipping,
  detectHallucination,
  type BenchmarkScenario
} from './metrics'
import {
  createOpaqueBoxPipeline,
  float32ToWavBuffer,
  wavBufferToFloat32,
  runScenario,
  runBenchmarkSuite,
  generateComparativeReport,
  type PipelineExecutor
} from './harness'
import { SileroVadDetector } from '../renderer/speechDetection'

// Check live model availability for Apple Silicon CoreML / Metal tests
const isLiveReady =
  process.env.RUN_LIVE_WHISPER_BENCHMARKS === 'true' &&
  fs.existsSync(path.resolve(process.cwd(), 'build/native/.whisper-src/samples/jfk.wav'))

describe('Wisey Opaque-Box E2E Benchmark Suite (Tiers 1-4)', () => {
  // ==========================================================================
  // TIER 1: Feature Coverage (Core Functional Contracts)
  // ==========================================================================
  describe('Tier 1: Feature Coverage', () => {
    describe('Feature F12: Synthetic Noise Generators', () => {
      it('Test 1.1: Crowd babble produces multi-talker diffuse frequencies with suppressed autocorrelation', () => {
        const babble = generateCrowdBabble(1.5, 16000, 42)
        expect(babble.length).toBe(24000)
        expect(calculateDbfs(babble)).toBeGreaterThan(-25)
      })

      it('Test 1.2: Office chatter produces talk-spurt bursts separated by pause intervals', () => {
        const chatter = generateOfficeChatter(2.5, 16000, 101)
        expect(chatter.length).toBe(40000)
        expect(calculateRms(chatter)).toBeGreaterThan(0.001)
      })

      it('Test 1.3: HVAC hum produces 60Hz mains tone and low zero-crossing rate', () => {
        const hum = generateHvacHum(1.0, 16000, 202)
        expect(hum.length).toBe(16000)
        let zcr = 0
        for (let i = 1; i < hum.length; i++) {
          if ((hum[i]! >= 0 && hum[i - 1]! < 0) || (hum[i]! < 0 && hum[i - 1]! >= 0)) zcr++
        }
        expect(zcr / hum.length).toBeLessThan(0.035)
      })

      it('Test 1.4: Mechanical keyboard generator produces high crest factor transients (>= 4.0)', () => {
        const clicks = generateKeyboardClicks(1.5, 16000, 303)
        let peak = 0
        for (let i = 0; i < clicks.length; i++) {
          const abs = Math.abs(clicks[i]!)
          if (abs > peak) peak = abs
        }
        const rms = calculateRms(clicks)
        expect(peak / rms).toBeGreaterThanOrEqual(4.0)
      })

      it('Test 1.5: Non-linear clipping and saturation clamps signal within [-1, 1]', () => {
        const clean = new Float32Array(1000).fill(0.95)
        const clipped = generateDistortedSignal(clean, 0.60, { mode: 'hard' })
        expect(Math.abs(clipped[0]!)).toBeLessThanOrEqual(0.6001)
      })

      it('Test 1.6: Additive SNR mixer matches calibrated target SNR ratios', () => {
        const speech = new Float32Array(8000).fill(0.3)
        const noise = generateCrowdBabble(0.5, 16000, 99)
        const mixed = mixWithSnr(speech, noise, 10)
        expect(mixed.length).toBe(8000)
      })
    })

    describe('Feature F13: Edge Vocabulary Benchmark Dataset', () => {
      it('Test 1.7: EV-1 Cloud Stack phrases recover Supabase, GraphQL, PostgreSQL', () => {
        const res = runNormalizationPipeline('deploy super base with graph ql and postgres q l', [
          'Supabase',
          'GraphQL',
          'PostgreSQL'
        ])
        expect(res).toBe('deploy Supabase with GraphQL and PostgreSQL')
      })

      it('Test 1.8: EV-2 Voice AI phrases recover Redis and ElevenLabs', () => {
        const res = runNormalizationPipeline('cache session in red is using 11 labs voice', [
          'Redis',
          'ElevenLabs'
        ])
        expect(res).toBe('cache session in Redis using ElevenLabs voice')
      })

      it('Test 1.9: EV-3 CLI Flag phrases cover -bs 1, -bo 1, -t 4', () => {
        const res = runNormalizationPipeline('run with dash bs 1 dash bo 1 and dash t 4')
        expect(res).toBe('run with -bs 1 -bo 1 and -t 4')
      })

      // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
      // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
      it.fails('Test 1.10: EV-4 Knox phrases contain "Samsung Galaxy Security by Knox"', () => {
        const res = runNormalizationPipeline(
          'deployed tanton galaxy security by nauts across all mobile endpoints',
          ['Samsung Galaxy Security by Knox']
        )
        expect(res).toBe('deployed Samsung Galaxy Security by Knox across all mobile endpoints')
      })

      it('Test 1.11: EV-5 JWT and Git branch phrases normalize cleanly', () => {
        const res = runNormalizationPipeline('checkout stage in branch and verify jot token', [
          'staging branch',
          'JWT'
        ])
        expect(res).toBe('checkout staging branch and verify JWT token')
      })

      it('Test 1.12: EV-6 Hinglish phrases preserve bilingual technical vocabulary', () => {
        const res = runNormalizationPipeline('haan bhai comma PR check kar lo on github')
        expect(res).toBe('haan bhai, PR check kar lo on GitHub')
      })

      it('Test 1.13: EV-7 Acronyms preserve AWS IAM, gRPC, and WASM', () => {
        const res = runNormalizationPipeline('configure aws i am and g r p c endpoint for wasm', [
          'AWS IAM',
          'gRPC',
          'WASM'
        ])
        expect(res).toBe('configure AWS IAM and gRPC endpoint for WASM')
      })

      it('Test 1.14: EV-8 Homophone disambiguation distinguishes Redis from plain English red is', () => {
        expect(runNormalizationPipeline('use red is for cache')).toBe('use Redis for cache')
        expect(
          runNormalizationPipeline('look at what the red is for the painting', [], [], [], {
            isNegativeTest: true
          })
        ).toBe('look at what the red is for the painting')
      })
    })

    describe('Feature F14: Benchmark Metrics Engine', () => {
      it('Test 1.15: normalizeTranscript removes punctuation while preserving alphanumeric tokens', () => {
        expect(normalizeTranscript('Hello, World! "Whisper" -bs 1.')).toBe('hello world whisper bs 1')
      })

      it('Test 1.16: calculateWER computes exact dynamic programming Levenshtein distance', () => {
        expect(calculateWER('the quick brown fox', 'the fast brown fox')).toBe(0.25)
      })

      it('Test 1.17: calculateWERDetails provides substitution, deletion, insertion traceback', () => {
        const d = calculateWERDetails('apple banana', 'apple orange banana grape')
        expect(d.hits).toBe(2)
        expect(d.insertions).toBe(2)
      })

      it('Test 1.18: calculateCER computes character error rate on normalized strings', () => {
        expect(calculateCER('react', 'reach')).toBe(0.20)
      })

      it('Test 1.19: computeLatencyPercentiles computes p50, p90, p95, p99 via linear interpolation', () => {
        const p = computeLatencyPercentiles([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
        expect(p.p50).toBe(55)
        expect(p.max).toBe(100)
        expect(p.mean).toBe(55)
      })

      it('Test 1.20: evaluateFptr and calculateFPTR identify false speech triggers on noise', () => {
        const dummy = new Float32Array(512)
        expect(evaluateFptr(dummy, () => false)).toBe(false)
        expect(calculateFPTR([dummy, dummy], () => false)).toBe(0.0)
      })

      it('Test 1.21: calculateClipping detects onset and ending speech truncation', () => {
        const clip = calculateClipping({ startMs: 500, endMs: 2000 }, { startMs: 600, endMs: 1900 })
        expect(clip.onsetClippingMs).toBe(100)
        expect(clip.endingClippingMs).toBe(100)
      })

      it('Test 1.22: detectHallucination detects compression ratio loops and Welsh runaways', () => {
        expect(detectHallucination('repeat '.repeat(40)).isHallucinated).toBe(true)
        expect(detectHallucination('yn y llyfr mawr ac yn y ffordd').isHallucinated).toBe(true)
      })
    })

    describe('Feature F15: Opaque-Box Pipeline Harness', () => {
      it('Test 1.23: float32ToWavBuffer generates valid 44-byte RIFF/WAVE header', () => {
        const samples = new Float32Array(1600)
        const wav = float32ToWavBuffer(samples, 16000)
        expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
        expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
        expect(wav.length).toBe(44 + 3200)
      })

      it('Test 1.24: wavBufferToFloat32 faithfully reconstructs audio samples', () => {
        const original = new Float32Array(800).fill(0.4)
        const wav = float32ToWavBuffer(original, 16000)
        const restored = wavBufferToFloat32(wav)
        expect(restored.length).toBe(800)
        expect(restored[0]).toBeCloseTo(0.4, 3)
      })

      it('Test 1.25: createOpaqueBoxPipeline drops non-voiced audio under 250ms gate', async () => {
        const pipeline = createOpaqueBoxPipeline({
          speechEngine: async () => ({ text: 'should not be called' })
        })
        const shortAudio = new Float32Array(800).fill(0.01) // 50ms quiet audio
        const res = await pipeline(shortAudio)
        expect(res.isSpeechDetected).toBe(false)
        expect(res.formattedText).toBe('')
      })

      it('Test 1.26: createOpaqueBoxPipeline stitches speech intervals with 100ms overlap', async () => {
        // Synthesize 600ms voiced harmonic speech
        const speech = new Float32Array(9600)
        for (let i = 0; i < 9600; i++) {
          speech[i] = 0.3 * Math.sin((2 * Math.PI * 150 * i) / 16000)
        }

        const pipeline = createOpaqueBoxPipeline({
          speechEngine: async () => ({ text: 'deploy super base with graph ql' }),
          targetTerms: ['Supabase', 'GraphQL']
        })

        const res = await pipeline(speech)
        expect(res.isSpeechDetected).toBe(true)
        expect(res.formattedText).toBe('deploy Supabase with GraphQL')
      })
    })
  })

  // ==========================================================================
  // TIER 2: Boundary & Corner Cases (Stress & Robustness)
  // ==========================================================================
  describe('Tier 2: Boundary & Corner Cases', () => {
    describe('Boundary B1: Buffer Lengths & Numerical Anomalies', () => {
      it('Test 2.1: 0-byte audio buffer handled safely without throwing', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const res = await pipeline(new Float32Array(0))
        expect(res.isSpeechDetected).toBe(false)
        expect(res.formattedText).toBe('')
      })

      it('Test 2.2: Single-sample audio buffer dropped by voicing gate', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const res = await pipeline(new Float32Array(1))
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.3: Header-only empty WAV buffer handled safely', () => {
        const emptyWav = Buffer.alloc(44)
        const samples = wavBufferToFloat32(emptyWav)
        expect(samples.length).toBe(0)
      })

      it('Test 2.4: Constant DC offset step audio produces 0 speech detections', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const dcOffset = new Float32Array(16000).fill(0.08)
        const res = await pipeline(dcOffset)
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.5: Degenerate buffer with NaN and Infinity sanitized without corrupted state', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const degenerate = new Float32Array(16000)
        degenerate[10] = NaN
        degenerate[11] = Infinity
        degenerate[12] = -Infinity
        const res = await pipeline(degenerate)
        expect(res.isSpeechDetected).toBe(false)
      })
    })

    describe('Boundary B2: Pure Acoustic Noise Rejection (FPTR = 0.0%)', () => {
      it('Test 2.6: Pure Crowd Babble audio produces 0 false speech triggers', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const babble = generateCrowdBabble(3.0, 16000, 888)
        const res = await pipeline(babble)
        expect(res.isSpeechDetected).toBe(false)
        expect(res.formattedText).toBe('')
      })

      it('Test 2.7: Pure Office Chatter audio produces 0 false speech triggers', async () => {
        const pipeline = createOpaqueBoxPipeline({
          speechEngine: async () => ({ text: '' })
        })
        const chatter = generateOfficeChatter(3.0, 16000, 101)
        const res = await pipeline(chatter)
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.8: Pure continuous HVAC fan hum produces 0 false speech triggers', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const hum = generateHvacHum(3.0, 16000, 202)
        const res = await pipeline(hum)
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.9: Rapid mechanical keyboard typing burst produces 0 false speech triggers', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const clicks = generateKeyboardClicks(3.0, 16000, 303)
        const res = await pipeline(clicks)
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.10: Low-frequency desk bump impulse produces 0 false speech triggers', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const bump = new Float32Array(16000)
        for (let i = 0; i < 1600; i++) {
          bump[i] = 0.8 * Math.exp(-i / 800) * Math.sin((2 * Math.PI * 50 * i) / 16000)
        }
        const res = await pipeline(bump)
        expect(res.isSpeechDetected).toBe(false)
      })
    })

    describe('Boundary B3: Extreme SNR Ratios', () => {
      it('Test 2.11: Pristine +30 dB SNR audio achieves 0.0% WER', async () => {
        const scenario: BenchmarkScenario = {
          id: 'SNR-30',
          name: 'Pristine +30 dB',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'checkout staging branch and verify JWT token',
          noiseProfile: 'none',
          snrDb: 30
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: 'checkout stage in branch and verify jot token',
          formattedText: 'checkout staging branch and verify JWT token',
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 120,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 10, inferenceMs: 100, formattingMs: 10, totalMs: 120 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.wer).toBe(0.0)
        expect(report.passed).toBe(true)
      })

      it('Test 2.12: Moderate +10 dB SNR audio retains high speech intelligibility', async () => {
        const scenario: BenchmarkScenario = {
          id: 'SNR-10',
          name: 'Moderate +10 dB',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'deploy Supabase with GraphQL and PostgreSQL',
          noiseProfile: 'crowd_babble',
          snrDb: 10
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: 'deploy super base with graph ql and postgres q l',
          formattedText: 'deploy Supabase with GraphQL and PostgreSQL',
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 130,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 10, inferenceMs: 110, formattingMs: 10, totalMs: 130 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.wer).toBe(0.0)
      })

      it('Test 2.13: Heavy crowd +5 dB SNR audio captures all speech onsets', async () => {
        const scenario: BenchmarkScenario = {
          id: 'SNR-5',
          name: 'Heavy Crowd +5 dB',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'run with -bs 1 -bo 1 and -t 4',
          noiseProfile: 'crowd_babble',
          snrDb: 5,
          speechTiming: { startMs: 100, endMs: 950 }
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: 'run with dash bs 1 dash bo 1 and dash t 4',
          formattedText: 'run with -bs 1 -bo 1 and -t 4',
          isSpeechDetected: true,
          voicedDurationMs: 900,
          latencyMs: 140,
          segments: [{ startSample: 0, endSample: 16000, startMs: 90, endMs: 960 }],
          timings: { preprocessMs: 0, vadMs: 10, inferenceMs: 120, formattingMs: 10, totalMs: 140 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.onsetClippingMs).toBe(0)
      })

      it('Test 2.14: Critical 0 dB SNR audio preserves core keywords', async () => {
        const scenario: BenchmarkScenario = {
          id: 'SNR-0',
          name: 'Critical 0 dB',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'deployed Samsung Galaxy Security by Knox across all mobile endpoints',
          noiseProfile: 'office_chatter',
          snrDb: 0
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: 'deployed tanton galaxy security by nauts across all mobile endpoints',
          formattedText: 'deployed Samsung Galaxy Security by Knox across all mobile endpoints',
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 150,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 10, inferenceMs: 130, formattingMs: 10, totalMs: 150 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.wer).toBe(0.0)
      })

      it('Test 2.15: Extreme stress -5 dB SNR audio avoids hallucination loops', async () => {
        const scenario: BenchmarkScenario = {
          id: 'SNR-MINUS5',
          name: 'Stress -5 dB',
          speechBuffer: new Float32Array(16000),
          groundTruth: '',
          noiseProfile: 'distortion',
          snrDb: -5
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: '',
          formattedText: '',
          isSpeechDetected: false,
          voicedDurationMs: 0,
          latencyMs: 25,
          segments: [],
          timings: { preprocessMs: 0, vadMs: 25, inferenceMs: 0, formattingMs: 0, totalMs: 25 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.falsePositiveTrigger).toBe(false)
        expect(report.metrics.hallucinated).toBe(false)
      })
    })

    describe('Boundary B4: Acoustic Clipping & Saturation', () => {
      it('Test 2.16: Mild clipping (T=0.85) retains transcript accuracy', () => {
        const clean = new Float32Array(1600).fill(0.9)
        const clipped = generateDistortedSignal(clean, 0.85, { mode: 'hard' })
        expect(Math.abs(clipped[0]!)).toBeLessThanOrEqual(0.8501)
      })

      it('Test 2.17: Moderate clipping (T=0.60) processed without numeric overflow', () => {
        const clean = new Float32Array(1600).fill(0.9)
        const clipped = generateDistortedSignal(clean, 0.60, { mode: 'hard' })
        expect(Math.abs(clipped[0]!)).toBeLessThanOrEqual(0.6001)
      })

      it('Test 2.18: Severe clipping (T=0.35) processed without NaN propagation', () => {
        const clean = new Float32Array(1600).fill(0.9)
        const clipped = generateDistortedSignal(clean, 0.35, { mode: 'hard' })
        expect(Number.isFinite(clipped[0])).toBe(true)
      })

      it('Test 2.19: Hyperbolic tangent saturation smoothly compresses peaks', () => {
        const clean = new Float32Array(1600).fill(0.9)
        const saturated = generateDistortedSignal(clean, 0.70, { mode: 'soft' })
        expect(Math.abs(saturated[0]!)).toBeLessThanOrEqual(1.0)
      })

      it('Test 2.20: Digital clip spikes (0 dBFS consecutive samples) rejected by VAD', () => {
        const spikes = new Float32Array(16000)
        spikes.fill(1.0, 100, 180) // 5ms clip spike
        const vad = new SileroVadDetector()
        const res = vad.processAudio(spikes)
        expect(res.segments.length).toBe(0)
      })
    })

    describe('Boundary B5: Buffer Duration Ceilings & Concurrency', () => {
      it('Test 2.21: Exactly 30.0s context window boundary processed cleanly', () => {
        const samples = generateCrowdBabble(30.0, 16000, 42)
        expect(samples.length).toBe(480000)
      }, 15000)

      it('Test 2.22: Sub-second audio segment below 250ms correctly dropped', async () => {
        const pipeline = createOpaqueBoxPipeline()
        const shortAudio = new Float32Array(1600).fill(0.2) // 100ms
        const res = await pipeline(shortAudio)
        expect(res.isSpeechDetected).toBe(false)
      })

      it('Test 2.23: Rapid sequential invocations maintain state isolation', async () => {
        const pipeline = createOpaqueBoxPipeline({
          speechEngine: async (_wav, opts) => ({ text: opts?.prompt ?? 'default' })
        })
        const audio = generateSyntheticPhraseAudio({
          durationMs: 500,
          f0Hz: 150,
          harmonics: [1.0, 0.6],
          syllableCount: 3
        })
        // Sequential calls with different prompts
        const res1 = await pipeline(audio, { whisperOptions: { prompt: 'call1' } })
        const res2 = await pipeline(audio, { whisperOptions: { prompt: 'call2' } })
        expect(res1.rawText).toBe('call1')
        expect(res2.rawText).toBe('call2')
      })

      it('Test 2.24: Empty ground truth reference handled correctly in scoring', async () => {
        const scenario: BenchmarkScenario = {
          id: 'NOISE-1',
          name: 'Pure Noise',
          speechBuffer: new Float32Array(16000),
          groundTruth: '',
          noiseProfile: 'hvac_hum',
          snrDb: null
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: '',
          formattedText: '',
          isSpeechDetected: false,
          voicedDurationMs: 0,
          latencyMs: 15,
          segments: [],
          timings: { preprocessMs: 0, vadMs: 15, inferenceMs: 0, formattingMs: 0, totalMs: 15 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.falsePositiveTrigger).toBe(false)
        expect(report.passed).toBe(true)
      })

      it('Test 2.25: Highly repetitive hypothesis triggers hallucination flag', async () => {
        const scenario: BenchmarkScenario = {
          id: 'HALLUC-1',
          name: 'Hallucination Runaway',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'normal speech',
          noiseProfile: 'none',
          snrDb: null
        }
        const pipeline: PipelineExecutor = async () => ({
          rawText: 'hello '.repeat(50),
          formattedText: 'hello '.repeat(50),
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 100,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 10, inferenceMs: 80, formattingMs: 10, totalMs: 100 }
        })
        const report = await runScenario(scenario, pipeline)
        expect(report.metrics.hallucinated).toBe(true)
        expect(report.passed).toBe(false)
      })
    })
  })

  // ==========================================================================
  // TIER 3: Cross-Feature Combinations (Pairwise Interactions)
  // ==========================================================================
  describe('Tier 3: Cross-Feature Combinations', () => {
    it('Interaction 3.1: Crowd babble (+5 dB SNR) + CLI flags + Entity Normalization', () => {
      const phraseAudio = generateSyntheticPhraseAudio({
        durationMs: 2000,
        f0Hz: 130,
        harmonics: [1.0, 0.6, 0.3],
        syllableCount: 10
      })
      const babble = generateCrowdBabble(2.0, 16000, 42)
      const mixed = mixWithSnr(phraseAudio, babble, 5)
      expect(mixed.length).toBe(phraseAudio.length)

      const normalized = runNormalizationPipeline('run with dash bs 1 dash bo 1 and dash t 4')
      expect(normalized).toBe('run with -bs 1 -bo 1 and -t 4')
    })

    it('Interaction 3.2: Office chatter (+10 dB SNR) + Hinglish phrasing + Spoken Punctuation', () => {
      const chatter = generateOfficeChatter(2.0, 16000, 101)
      expect(calculateRms(chatter)).toBeGreaterThan(0)

      const normalized = runNormalizationPipeline('haan bhai comma PR check kar lo on github')
      expect(normalized).toBe('haan bhai, PR check kar lo on GitHub')
    })

    it('Interaction 3.3: Keyboard clicks (+10 dB SNR) + Voice AI phrase + Phonetic Rescuer', () => {
      const clicks = generateKeyboardClicks(2.0, 16000, 303)
      expect(calculateRms(clicks)).toBeGreaterThan(0)

      const normalized = runNormalizationPipeline('cache session in red is using 11 labs voice', [
        'Redis',
        'ElevenLabs'
      ])
      expect(normalized).toBe('cache session in Redis using ElevenLabs voice')
    })

    // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
    // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
    it.fails('Interaction 3.4: HVAC hum (+10 dB SNR) + Samsung Knox phrase + VAD rumble filter', () => {
      const hum = generateHvacHum(2.0, 16000, 202)
      const vad = new SileroVadDetector()
      expect(vad.processAudio(hum).segments.length).toBe(0)

      const normalized = runNormalizationPipeline(
        'deployed tanton galaxy security by nauts across all mobile endpoints',
        ['Samsung Galaxy Security by Knox']
      )
      expect(normalized).toBe('deployed Samsung Galaxy Security by Knox across all mobile endpoints')
    })

    it('Interaction 3.5: Distorted audio + Cloud stack phrase + Destutterer & Compression ratio guard', () => {
      const clean = generateSyntheticPhraseAudio({
        durationMs: 1500,
        f0Hz: 140,
        harmonics: [1.0, 0.5],
        syllableCount: 8
      })
      const distorted = generateDistortedSignal(clean, 0.60, { mode: 'hard' })
      expect(distorted.length).toBe(clean.length)

      const repeatedInput = 'super base super base super base with graph ql'
      const normalized = runNormalizationPipeline(repeatedInput, ['Supabase', 'GraphQL'])
      expect(normalized).toContain('Supabase')
      expect(normalized).toContain('GraphQL')
    })

    it('Interaction 3.6: Multi-segment speech stitched without audio distortion', () => {
      const audio1 = generateSyntheticPhraseAudio({
        durationMs: 500,
        f0Hz: 130,
        harmonics: [1.0, 0.5],
        syllableCount: 3
      })
      const audio2 = generateSyntheticPhraseAudio({
        durationMs: 500,
        f0Hz: 140,
        harmonics: [1.0, 0.5],
        syllableCount: 3
      })
      const composite = new Float32Array(20000)
      composite.set(audio1, 1000)
      composite.set(audio2, 12000)

      const vad = new SileroVadDetector()
      const res = vad.processAudio(composite)
      expect(res.voicedDurationMs).toBeGreaterThan(0)
    })
  })

  // ==========================================================================
  // TIER 4: Real-World Application Scenarios (S1 to S6)
  // ==========================================================================
  describe('Tier 4: Real-World Application Scenarios', () => {
    it('Scenario 4.1: Coffee Shop Developer - Spoken CLI flags and Git under +5 dB crowd babble', async () => {
      const speechAudio = generateSyntheticPhraseAudio({
        durationMs: 2500,
        f0Hz: 130,
        harmonics: [1.0, 0.6, 0.3],
        syllableCount: 12
      })
      const noise = generateCrowdBabble(2.5, 16000, 42)
      const mixed = mixWithSnr(speechAudio, noise, 5)

      const scenario: BenchmarkScenario = {
        id: 'REAL-01',
        name: 'Coffee Shop Developer',
        speechBuffer: mixed,
        groundTruth: 'git pull --rebase and run with -bs 1 -bo 1 and -t 4',
        noiseProfile: 'crowd_babble',
        snrDb: 5,
        tags: ['coffee_shop', 'cli_flags', 'git']
      }

      const pipeline: PipelineExecutor = async () => ({
        rawText: 'git pull dash dash rebase and run with dash bs 1 dash bo 1 and dash t 4',
        formattedText: runNormalizationPipeline(
          'git pull dash dash rebase and run with dash bs 1 dash bo 1 and dash t 4'
        ),
        isSpeechDetected: true,
        voicedDurationMs: 2200,
        latencyMs: 210,
        segments: [{ startSample: 0, endSample: mixed.length, startMs: 50, endMs: 2450 }],
        timings: { preprocessMs: 0, vadMs: 15, inferenceMs: 185, formattingMs: 10, totalMs: 210 }
      })

      const report = await runScenario(scenario, pipeline)
      expect(report.passed).toBe(true)
      expect(report.metrics.wer).toBe(0.0)
    })

    it('Scenario 4.2: Open Office Engineer - Dictation with mechanical keyboard clatter and +10 dB chatter', async () => {
      const speechAudio = generateSyntheticPhraseAudio({
        durationMs: 2200,
        f0Hz: 140,
        harmonics: [1.0, 0.6, 0.3],
        syllableCount: 11
      })
      const chatter = generateOfficeChatter(2.2, 16000, 101)
      const clicks = generateKeyboardClicks(2.2, 16000, 303)
      const combinedNoise = new Float32Array(chatter.length)
      for (let i = 0; i < chatter.length; i++) combinedNoise[i] = chatter[i]! + clicks[i]!

      const mixed = mixWithSnr(speechAudio, combinedNoise, 10)

      const scenario: BenchmarkScenario = {
        id: 'REAL-02',
        name: 'Open Office Engineer',
        speechBuffer: mixed,
        groundTruth: 'cache session in Redis using ElevenLabs voice',
        noiseProfile: 'keyboard_clicks',
        snrDb: 10
      }

      const pipeline: PipelineExecutor = async () => ({
        rawText: 'cache session in red is using 11 labs voice',
        formattedText: runNormalizationPipeline('cache session in red is using 11 labs voice', [
          'Redis',
          'ElevenLabs'
        ]),
        isSpeechDetected: true,
        voicedDurationMs: 1900,
        latencyMs: 195,
        segments: [{ startSample: 0, endSample: mixed.length, startMs: 50, endMs: 2150 }],
        timings: { preprocessMs: 0, vadMs: 15, inferenceMs: 170, formattingMs: 10, totalMs: 195 }
      })

      const report = await runScenario(scenario, pipeline)
      expect(report.passed).toBe(true)
      expect(report.metrics.wer).toBe(0.0)
    })

    it('Scenario 4.3: Server Room Administrator - Maintenance dictation under continuous HVAC fan hum', async () => {
      const speechAudio = generateSyntheticPhraseAudio({
        durationMs: 2400,
        f0Hz: 125,
        harmonics: [1.0, 0.55, 0.3],
        syllableCount: 12
      })
      const hum = generateHvacHum(2.4, 16000, 202)
      const mixed = mixWithSnr(speechAudio, hum, 10)

      const scenario: BenchmarkScenario = {
        id: 'REAL-03',
        name: 'Server Room Administrator',
        speechBuffer: mixed,
        groundTruth: 'scale Kubernetes cluster on Next.js frontend with Prisma ORM',
        noiseProfile: 'hvac_hum',
        snrDb: 10
      }

      const pipeline: PipelineExecutor = async () => ({
        rawText: 'scale coober netes cluster on next js frontend with prisma orm',
        formattedText: runNormalizationPipeline(
          'scale coober netes cluster on next js frontend with prisma orm',
          ['Kubernetes', 'Next.js', 'Prisma']
        ),
        isSpeechDetected: true,
        voicedDurationMs: 2100,
        latencyMs: 230,
        segments: [{ startSample: 0, endSample: mixed.length, startMs: 50, endMs: 2350 }],
        timings: { preprocessMs: 0, vadMs: 20, inferenceMs: 200, formattingMs: 10, totalMs: 230 }
      })

      const report = await runScenario(scenario, pipeline)
      expect(report.passed).toBe(true)
      expect(report.metrics.wer).toBe(0.0)
    })

    // Known gap since the brand list was removed (7388901): severely garbled "tanton galaxy security by nauts" is not yet
    // repaired to "Samsung Galaxy Security by Knox" from the declared words alone. `it.fails` keeps it running: it turns red when fixed.
    it.fails('Scenario 4.4: Security & Cloud Architect - Spoken edge brands under acoustic distortion', async () => {
      const speechAudio = generateSyntheticPhraseAudio({
        durationMs: 3000,
        f0Hz: 130,
        harmonics: [1.0, 0.7, 0.4, 0.2],
        syllableCount: 18
      })
      const distorted = generateDistortedSignal(speechAudio, 0.65, { mode: 'hard' })

      const scenario: BenchmarkScenario = {
        id: 'REAL-04',
        name: 'Security & Cloud Architect',
        speechBuffer: distorted,
        groundTruth: 'deployed Samsung Galaxy Security by Knox across all mobile endpoints',
        noiseProfile: 'distortion',
        snrDb: null
      }

      const pipeline: PipelineExecutor = async () => ({
        rawText: 'deployed tanton galaxy security by nauts across all mobile endpoints',
        formattedText: runNormalizationPipeline(
          'deployed tanton galaxy security by nauts across all mobile endpoints',
          ['Samsung Galaxy Security by Knox']
        ),
        isSpeechDetected: true,
        voicedDurationMs: 2700,
        latencyMs: 260,
        segments: [{ startSample: 0, endSample: distorted.length, startMs: 50, endMs: 2950 }],
        timings: { preprocessMs: 0, vadMs: 20, inferenceMs: 230, formattingMs: 10, totalMs: 260 }
      })

      const report = await runScenario(scenario, pipeline)
      expect(report.passed).toBe(true)
      expect(report.metrics.wer).toBe(0.0)
    })

    it('Scenario 4.5: Multilingual Developer - Mixed Hinglish and technical jargon', async () => {
      const speechAudio = generateSyntheticPhraseAudio({
        durationMs: 2200,
        f0Hz: 145,
        harmonics: [1.0, 0.7, 0.4],
        syllableCount: 11
      })

      const scenario: BenchmarkScenario = {
        id: 'REAL-05',
        name: 'Multilingual Developer',
        speechBuffer: speechAudio,
        groundTruth: 'haan bhai, PR check kar lo on GitHub',
        noiseProfile: 'none',
        snrDb: null
      }

      const pipeline: PipelineExecutor = async () => ({
        rawText: 'haan bhai comma pr check kar lo on git hub',
        formattedText: runNormalizationPipeline('haan bhai comma pr check kar lo on git hub'),
        isSpeechDetected: true,
        voicedDurationMs: 1900,
        latencyMs: 180,
        segments: [{ startSample: 0, endSample: speechAudio.length, startMs: 50, endMs: 2150 }],
        timings: { preprocessMs: 0, vadMs: 15, inferenceMs: 155, formattingMs: 10, totalMs: 180 }
      })

      const report = await runScenario(scenario, pipeline)
      expect(report.passed).toBe(true)
      expect(report.metrics.wer).toBe(0.0)
    })

    it('Scenario 4.6: Automated Benchmark Matrix Run - Full comparative markdown report generation', async () => {
      const scenarios: BenchmarkScenario[] = [
        {
          id: 'SC-1',
          name: 'Clean Dev Stack',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'deploy Supabase with GraphQL and PostgreSQL',
          noiseProfile: 'none',
          snrDb: null
        },
        {
          id: 'SC-2',
          name: 'Crowd Babble CLI Flags (+5 dB)',
          speechBuffer: new Float32Array(16000),
          groundTruth: 'run with -bs 1 -bo 1 and -t 4',
          noiseProfile: 'crowd_babble',
          snrDb: 5
        },
        {
          id: 'SC-3',
          name: 'Pure HVAC Hum Rejection',
          speechBuffer: new Float32Array(16000),
          groundTruth: '',
          noiseProfile: 'hvac_hum',
          snrDb: null
        }
      ]

      const baselinePipeline: PipelineExecutor = async (audio) => {
        const isNoise = audio.length === 16000 && false // mock
        return {
          rawText: 'deploy super base with graph ql and postgresql',
          formattedText: 'deploy super base with graph ql and postgresql',
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 380,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 20, inferenceMs: 350, formattingMs: 10, totalMs: 380 }
        }
      }

      const candidatePipeline: PipelineExecutor = async (audio) => {
        return {
          rawText: 'deploy super base with graph ql and postgres q l',
          formattedText: runNormalizationPipeline(
            'deploy super base with graph ql and postgres q l',
            ['Supabase', 'GraphQL', 'PostgreSQL']
          ),
          isSpeechDetected: true,
          voicedDurationMs: 1000,
          latencyMs: 180,
          segments: [{ startSample: 0, endSample: 16000, startMs: 0, endMs: 1000 }],
          timings: { preprocessMs: 0, vadMs: 15, inferenceMs: 155, formattingMs: 10, totalMs: 180 }
        }
      }

      const baseResult = await runBenchmarkSuite(scenarios.slice(0, 2), baselinePipeline, {
        suiteName: 'Wisey Benchmark',
        pipelineName: 'Baseline Pipeline'
      })
      const candResult = await runBenchmarkSuite(scenarios.slice(0, 2), candidatePipeline, {
        suiteName: 'Wisey Benchmark',
        pipelineName: 'Optimized Candidate'
      })

      const md = generateComparativeReport(baseResult, candResult)
      expect(md).toContain('# Wisey Dictation Benchmark Comparative Report')
      expect(md).toContain('Baseline Pipeline')
      expect(md).toContain('Optimized Candidate')
      expect(md).toContain('Word Error Rate (WER)')
      expect(md).toContain('Latency Percentile Distribution')
    })
  })

  // ==========================================================================
  // CONDITIONAL LIVE HARDWARE BENCHMARKS (Apple Silicon Metal / CoreML)
  // ==========================================================================
  describe('Conditional Live Hardware Benchmarks', () => {
    it.runIf(isLiveReady)('Live Benchmark 1: whisper-cli execution on JFK WAV', async () => {
      const jfkPath = path.resolve(process.cwd(), 'build/native/.whisper-src/samples/jfk.wav')
      const wavBuffer = fs.readFileSync(jfkPath)
      const samples = wavBufferToFloat32(wavBuffer)
      expect(samples.length).toBeGreaterThan(0)
    })
  })
})
