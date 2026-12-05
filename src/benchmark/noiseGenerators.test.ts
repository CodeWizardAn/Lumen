import { describe, it, expect } from 'vitest'
import {
  Mulberry32,
  generateCrowdBabble,
  generateOfficeChatter,
  generateHvacHum,
  generateKeyboardClicks,
  generateDistortedSignal,
  mixWithSnr,
  generateNoiseProfile,
  calculateRms,
  calculateDbfs,
  calculateSnrDb,
  float32ToWav,
  wavToFloat32,
  DEFAULT_SAMPLE_RATE
} from './noiseGenerators'
import { SileroVadDetector } from '../renderer/speechDetection'

describe('Feature F12: Synthetic Noise Generators & SNR Mixer', () => {
  // ==========================================================================
  // TIER 1: Feature Coverage (Core Functional Contracts)
  // ==========================================================================
  describe('Tier 1: Feature Coverage', () => {
    it('Test 1.1: Mulberry32 PRNG provides deterministic Gaussian and exponential distributions', () => {
      const prng1 = new Mulberry32(12345)
      const prng2 = new Mulberry32(12345)

      // Identical seeds yield identical sequences
      for (let i = 0; i < 100; i++) {
        expect(prng1.next()).toBe(prng2.next())
      }

      // Gaussian transform distribution ~ N(0, 1)
      const prngGauss = new Mulberry32(999)
      const n = 10000
      let sum = 0
      let sumSq = 0
      for (let i = 0; i < n; i++) {
        const val = prngGauss.nextGaussian(0, 1)
        sum += val
        sumSq += val * val
      }
      const mean = sum / n
      const stdDev = Math.sqrt(sumSq / n - mean * mean)
      expect(mean).toBeGreaterThan(-0.1)
      expect(mean).toBeLessThan(0.1)
      expect(stdDev).toBeGreaterThan(0.9)
      expect(stdDev).toBeLessThan(1.1)

      // Exponential inter-arrival times
      const prngExp = new Mulberry32(777)
      let expSum = 0
      const lambda = 5.0
      for (let i = 0; i < n; i++) {
        expSum += prngExp.nextExponential(lambda)
      }
      const expMean = expSum / n
      expect(expMean).toBeGreaterThan(1 / lambda - 0.05)
      expect(expMean).toBeLessThan(1 / lambda + 0.05)
    })

    it('Test 1.2: generateCrowdBabble satisfies cocktail party acoustic model and bounds', () => {
      const duration = 2.5
      const babble = generateCrowdBabble(duration, DEFAULT_SAMPLE_RATE, 42)

      expect(babble.length).toBe(Math.round(duration * DEFAULT_SAMPLE_RATE))
      // Sample values bounded in [-1.0, 1.0]
      let minVal = Infinity
      let maxVal = -Infinity
      for (let i = 0; i < babble.length; i++) {
        const s = babble[i]!
        if (s < minVal) minVal = s
        if (s > maxVal) maxVal = s
      }
      expect(minVal).toBeGreaterThanOrEqual(-1.0)
      expect(maxVal).toBeLessThanOrEqual(1.0)

      // Calibrated RMS within [-24, -16] dBFS
      const dbfs = calculateDbfs(babble)
      expect(dbfs).toBeGreaterThan(-24)
      expect(dbfs).toBeLessThan(-16)

      // Pitch autocorrelation across vocal lag range [45, 180] is suppressed (< 0.35)
      let maxAutocorr = 0
      let energy = 0
      for (let i = 0; i < 512; i++) energy += babble[i]! * babble[i]!
      for (let lag = 45; lag <= 180; lag++) {
        let corr = 0
        for (let i = 0; i < 512; i++) {
          corr += babble[i]! * babble[i + lag]!
        }
        const normCorr = energy > 1e-6 ? corr / energy : 0
        if (normCorr > maxAutocorr) maxAutocorr = normCorr
      }
      expect(maxAutocorr).toBeLessThan(0.35)
    })

    it('Test 1.3: generateOfficeChatter exhibits Markov talk-spurts and band-pass filtering', () => {
      const duration = 3.0
      const chatter = generateOfficeChatter(duration, DEFAULT_SAMPLE_RATE, 101)

      expect(chatter.length).toBe(Math.round(duration * DEFAULT_SAMPLE_RATE))
      const rms = calculateRms(chatter)
      expect(rms).toBeGreaterThan(0.001)

      // Check for variation between burst frames and pause frames
      const frameSize = 512
      const numFrames = Math.floor(chatter.length / frameSize)
      const frameRms: number[] = []
      for (let f = 0; f < numFrames; f++) {
        const frame = chatter.subarray(f * frameSize, (f + 1) * frameSize)
        frameRms.push(calculateRms(frame))
      }
      const minRms = Math.min(...frameRms)
      const maxRms = Math.max(...frameRms)
      expect(maxRms).toBeGreaterThan(minRms * 1.5)
    })

    it('Test 1.4: generateHvacHum exhibits low-frequency mains dominance and low ZCR', () => {
      const duration = 2.0
      const hum = generateHvacHum(duration, DEFAULT_SAMPLE_RATE, 202)

      expect(hum.length).toBe(Math.round(duration * DEFAULT_SAMPLE_RATE))

      // Measure Zero-Crossing Rate
      let zeroCrossings = 0
      for (let i = 1; i < hum.length; i++) {
        if ((hum[i]! >= 0 && hum[i - 1]! < 0) || (hum[i]! < 0 && hum[i - 1]! >= 0)) {
          zeroCrossings++
        }
      }
      const zcr = zeroCrossings / hum.length
      // Low-frequency rumble produces very low ZCR (< 0.035)
      expect(zcr).toBeLessThan(0.035)

      // RMS in calibrated range
      const dbfs = calculateDbfs(hum)
      expect(dbfs).toBeGreaterThan(-25)
      expect(dbfs).toBeLessThan(-15)
    })

    it('Test 1.5: generateKeyboardClicks exhibits high crest factor Poisson transients', () => {
      const duration = 2.0
      const clicks = generateKeyboardClicks(duration, DEFAULT_SAMPLE_RATE, 303)

      expect(clicks.length).toBe(Math.round(duration * DEFAULT_SAMPLE_RATE))

      let peak = 0
      for (let i = 0; i < clicks.length; i++) {
        const abs = Math.abs(clicks[i]!)
        if (abs > peak) peak = abs
      }
      const rms = calculateRms(clicks)
      const crestFactor = rms > 0 ? peak / rms : 0

      // Transient impulses have crest factor >= 4.0
      expect(crestFactor).toBeGreaterThanOrEqual(4.0)
    })

    it('Test 1.6: generateDistortedSignal applies hard clipping, soft saturation, and rail spikes', () => {
      const n = 1000
      const clean = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        clean[i] = Math.sin((2 * Math.PI * 5 * i) / n) * 0.95
      }

      // Hard clipping at T = 0.50
      const hard = generateDistortedSignal(clean, 0.50, { mode: 'hard' })
      for (let i = 0; i < n; i++) {
        expect(Math.abs(hard[i]!)).toBeLessThanOrEqual(0.5001)
      }

      // Soft tanh saturation
      const soft = generateDistortedSignal(clean, 0.70, { mode: 'soft' })
      expect(calculateRms(soft)).toBeGreaterThan(0.2)
      for (let i = 0; i < n; i++) {
        expect(Math.abs(soft[i]!)).toBeLessThanOrEqual(1.0001)
      }

      // Digital rail spike injection
      const spike = generateDistortedSignal(clean, 0.70, { mode: 'spike', seed: 404 })
      let hasRailSample = false
      for (let i = 0; i < n; i++) {
        if (Math.abs(spike[i]!) >= 0.9999) hasRailSample = true
      }
      expect(hasRailSample).toBe(true)
    })

    it('Test 1.7: mixWithSnr achieves calibrated target SNR on unclipped signals', () => {
      const durationSec = 1.0
      const n = Math.round(durationSec * DEFAULT_SAMPLE_RATE)
      const speech = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        speech[i] = 0.20 * Math.sin((2 * Math.PI * 220 * i) / DEFAULT_SAMPLE_RATE)
      }
      const noise = generateCrowdBabble(durationSec, DEFAULT_SAMPLE_RATE, 555)

      for (const targetSnr of [20, 10, 5, 0]) {
        const mixed = mixWithSnr(speech, noise, targetSnr)
        const measuredSnr = calculateSnrDb(speech, mixed)
        expect(measuredSnr).toBeGreaterThan(targetSnr - 0.5)
        expect(measuredSnr).toBeLessThan(targetSnr + 0.5)
      }
    })

    it('Test 1.8: float32ToWav and wavToFloat32 round-trip preserves audio fidelity', () => {
      const n = 8000
      const original = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        original[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 16000)
      }

      const wavBuffer = float32ToWav(original, 16000)
      expect(wavBuffer.length).toBe(44 + n * 2)

      const decoded = wavToFloat32(wavBuffer)
      expect(decoded.sampleRate).toBe(16000)
      expect(decoded.channels).toBe(1)
      expect(decoded.samples.length).toBe(n)

      for (let i = 0; i < n; i++) {
        expect(Math.abs(original[i]! - decoded.samples[i]!)).toBeLessThan(0.0001)
      }
    })
  })

  // ==========================================================================
  // TIER 2: Boundary & Corner Cases
  // ==========================================================================
  describe('Tier 2: Boundary & Corner Cases', () => {
    it('Test 2.1: Handles zero and sub-sample durations gracefully', () => {
      const empty = generateCrowdBabble(0)
      expect(empty.length).toBe(0)

      const tiny = generateCrowdBabble(0.001, 16000)
      expect(tiny.length).toBe(16)
    })

    it('Test 2.2: Generates long 30-second audio buffers without memory leaks or stack overflow', () => {
      const t0 = performance.now()
      const longAudio = generateHvacHum(30.0, 16000, 42)
      const durationMs = performance.now() - t0

      expect(longAudio.length).toBe(480000)
      expect(durationMs).toBeLessThan(500)
    })

    it('Test 2.3: mixWithSnr boundary cases: silent speech, silent noise, length mismatch', () => {
      const silentSpeech = new Float32Array(1000)
      const noise = generateCrowdBabble(0.1, 16000, 1)

      // Silent speech returns noise
      const res1 = mixWithSnr(silentSpeech, noise, 10)
      expect(res1.length).toBe(1000)
      expect(calculateRms(res1)).toBeGreaterThan(0)

      // Silent noise returns speech unchanged
      const speech = new Float32Array(1000).fill(0.3)
      const silentNoise = new Float32Array(1000)
      const res2 = mixWithSnr(speech, silentNoise, 10)
      expect(res2[0]).toBeCloseTo(0.3)

      // Noise shorter than speech loops seamlessly
      const shortNoise = new Float32Array(100).fill(0.1)
      const res3 = mixWithSnr(speech, shortNoise, 20)
      expect(res3.length).toBe(1000)
    })

    it('Test 2.4: Extreme SNR values (+100 dB and -100 dB)', () => {
      const speech = new Float32Array(500).fill(0.5)
      const noise = new Float32Array(500).fill(0.5)

      const cleanMix = mixWithSnr(speech, noise, 100)
      expect(cleanMix[0]).toBeCloseTo(0.5, 4)

      const noisyMix = mixWithSnr(speech, noise, -100)
      expect(noisyMix.length).toBe(500)
    })

    it('Test 2.5: Non-standard sample rates (8 kHz and 48 kHz)', () => {
      const babble8k = generateCrowdBabble(1.0, 8000)
      expect(babble8k.length).toBe(8000)

      const hum48k = generateHvacHum(1.0, 48000)
      expect(hum48k.length).toBe(48000)
    })
  })

  // ==========================================================================
  // TIER 3: Cross-Feature Interactions (Silero VAD Integration)
  // ==========================================================================
  describe('Tier 3: Cross-Feature Interactions', () => {
    it('Test 3.1: Pure Crowd Babble produces 0% false positive speech detections in Silero VAD', () => {
      const babble = generateCrowdBabble(3.0, 16000, 888)
      const vad = new SileroVadDetector()
      const res = vad.processAudio(babble)

      expect(res.segments.length).toBe(0)
      expect(res.voicedDurationMs).toBeLessThan(250)
    })

    it('Test 3.2: Pure HVAC Hum triggers low-frequency rumble penalty and yields 0% false detections', () => {
      const hum = generateHvacHum(3.0, 16000, 999)
      const vad = new SileroVadDetector()
      const res = vad.processAudio(hum)

      expect(res.segments.length).toBe(0)
      expect(res.voicedDurationMs).toBe(0)
    })

    it('Test 3.3: Pure Keyboard Clicks trigger transient penalty and yield 0% false detections', () => {
      const clicks = generateKeyboardClicks(3.0, 16000, 111)
      const vad = new SileroVadDetector()
      const res = vad.processAudio(clicks)

      expect(res.segments.length).toBe(0)
      expect(res.voicedDurationMs).toBe(0)
    })

    it('Test 3.4: Voiced speech mixed with +10 dB babble reliably triggers VAD speech onset', () => {
      const duration = 2.0
      const numSamples = duration * 16000
      const speech = new Float32Array(numSamples)
      // Synthesize clean voiced vowel (130 Hz fundamental with harmonics)
      for (let i = 0; i < numSamples; i++) {
        const t = i / 16000
        const envelope = i < 800 ? i / 800 : i > numSamples - 800 ? (numSamples - i) / 800 : 1.0
        const voice =
          Math.sin(2 * Math.PI * 130 * t) +
          0.7 * Math.sin(2 * Math.PI * 260 * t) +
          0.4 * Math.sin(2 * Math.PI * 390 * t)
        speech[i] = 0.25 * envelope * voice
      }

      const babble = generateCrowdBabble(duration, 16000, 42)
      const mixed = mixWithSnr(speech, babble, 10)

      const vad = new SileroVadDetector()
      const res = vad.processAudio(mixed)

      expect(res.segments.length).toBeGreaterThan(0)
      expect(res.voicedDurationMs).toBeGreaterThan(500)
    })
  })

  // ==========================================================================
  // TIER 4: Real-World Scenarios & Determinism
  // ==========================================================================
  describe('Tier 4: Real-World Scenarios', () => {
    it('Test 4.1: Unified dispatcher generateNoiseProfile generates all 6 profiles conforming to schema', () => {
      const profiles: Array<Parameters<typeof generateNoiseProfile>[0]> = [
        'none',
        'crowd_babble',
        'office_chatter',
        'hvac_hum',
        'keyboard_clicks',
        'distortion'
      ]

      for (const p of profiles) {
        const buf = generateNoiseProfile(p, 1.0, { sampleRate: 16000 })
        expect(buf.length).toBe(16000)
        expect(buf instanceof Float32Array).toBe(true)
      }
    })

    it('Test 4.2: Bit-for-bit determinism across repeated invocations with identical seed', () => {
      const run1 = generateCrowdBabble(1.5, 16000, 12345)
      const run2 = generateCrowdBabble(1.5, 16000, 12345)

      expect(run1.length).toBe(run2.length)
      for (let i = 0; i < run1.length; i++) {
        expect(run1[i]).toBe(run2[i])
      }
    })
  })
})
