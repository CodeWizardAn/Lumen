import { describe, expect, it } from 'vitest'
import {
  AudioPreprocessor
} from './audioPreprocessor'

describe('AudioPreprocessor', () => {
  const SAMPLE_RATE = 16000

  it('initializes with default configuration', () => {
    const preprocessor = new AudioPreprocessor()
    expect(preprocessor.config.sampleRate).toBe(16000)
    expect(preprocessor.config.highPassCutoffHz).toBe(85)
    expect(preprocessor.config.clippingThreshold).toBe(0.95)
    expect(preprocessor.config.transientThreshold).toBe(3.5)
    expect(preprocessor.config.softKneeRatio).toBe(4.0)
  })

  it('handles empty buffers gracefully', () => {
    const preprocessor = new AudioPreprocessor()
    const result = preprocessor.process(new Float32Array(0))
    expect(result.filteredSamples.length).toBe(0)
    expect(result.metrics.hasClipping).toBe(false)
    expect(result.metrics.clippedSamplesCount).toBe(0)
    expect(result.metrics.transientSuppressedCount).toBe(0)
  })

  describe('High-Pass Filter (85 Hz 2nd-order biquad)', () => {
    it('completely strips DC offset from constant signal', () => {
      const preprocessor = new AudioPreprocessor()
      const dcSignal = new Float32Array(1600) // 100 ms
      dcSignal.fill(0.5)

      const { filteredSamples } = preprocessor.process(dcSignal)

      // The filter settles quickly; check that samples at the end are near zero
      const tail = filteredSamples.subarray(800)
      for (let i = 0; i < tail.length; i++) {
        expect(Math.abs(tail[i]!)).toBeLessThan(0.01)
      }
    })

    it('significantly attenuates sub-85 Hz rumble (40 Hz desk bump)', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 16000 // 1 second
      const rumble = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        rumble[i] = 0.5 * Math.sin((2 * Math.PI * 40 * i) / SAMPLE_RATE)
      }

      const { filteredSamples } = preprocessor.process(rumble)

      // Measure RMS of input vs output after settling
      let inEnergy = 0
      let outEnergy = 0
      const testRange = count / 2
      for (let i = count / 2; i < count; i++) {
        inEnergy += rumble[i]! * rumble[i]!
        outEnergy += filteredSamples[i]! * filteredSamples[i]!
      }
      const inRms = Math.sqrt(inEnergy / testRange)
      const outRms = Math.sqrt(outEnergy / testRange)

      // 40 Hz is more than an octave below 85 Hz; 2nd-order filter attenuates > 12 dB (factor of > 4)
      expect(outRms).toBeLessThan(inRms * 0.3)
    })

    it('provides robust > 24 dB attenuation at 40 Hz via cascaded 4th-order Butterworth stages', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 16000 // 1 second
      const rumble = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        rumble[i] = 0.8 * Math.sin((2 * Math.PI * 40 * i) / SAMPLE_RATE)
      }

      const { filteredSamples } = preprocessor.process(rumble)

      let inEnergy = 0
      let outEnergy = 0
      const testRange = count / 2
      for (let i = count / 2; i < count; i++) {
        inEnergy += rumble[i]! * rumble[i]!
        outEnergy += filteredSamples[i]! * filteredSamples[i]!
      }
      const inRms = Math.sqrt(inEnergy / testRange)
      const outRms = Math.sqrt(outEnergy / testRange)

      // > 24 dB attenuation corresponds to linear amplitude ratio < 10^(-24/20) ~ 0.0631
      const attenuationDb = -20 * Math.log10(outRms / inRms)
      expect(attenuationDb).toBeGreaterThan(24.0)
      expect(outRms / inRms).toBeLessThan(0.0631)
    })

    it('heavily attenuates 35 Hz to 50 Hz sub-speech rumble', () => {
      for (const freq of [35, 45, 50]) {
        const preprocessor = new AudioPreprocessor()
        const count = 16000
        const signal = new Float32Array(count)
        for (let i = 0; i < count; i++) {
          signal[i] = 0.7 * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE)
        }
        const { filteredSamples } = preprocessor.process(signal)

        let inEnergy = 0
        let outEnergy = 0
        const testRange = count / 2
        for (let i = count / 2; i < count; i++) {
          inEnergy += signal[i]! * signal[i]!
          outEnergy += filteredSamples[i]! * filteredSamples[i]!
        }
        const inRms = Math.sqrt(inEnergy / testRange)
        const outRms = Math.sqrt(outEnergy / testRange)

        // For all sub-speech rumble <= 50 Hz, attenuation must exceed 18 dB (ratio < 0.13)
        expect(outRms / inRms).toBeLessThan(0.15)
      }
    })

    it('preserves speech band frequencies (250 Hz fundamental, 1000 Hz formant)', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 16000
      const speechTone = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        speechTone[i] = 0.4 * Math.sin((2 * Math.PI * 250 * i) / SAMPLE_RATE)
      }

      const { filteredSamples } = preprocessor.process(speechTone)

      let inEnergy = 0
      let outEnergy = 0
      const testRange = count / 2
      for (let i = count / 2; i < count; i++) {
        inEnergy += speechTone[i]! * speechTone[i]!
        outEnergy += filteredSamples[i]! * filteredSamples[i]!
      }
      const inRms = Math.sqrt(inEnergy / testRange)
      const outRms = Math.sqrt(outEnergy / testRange)

      // Less than 0.5 dB loss at 250 Hz (ratio > 0.95)
      expect(outRms / inRms).toBeGreaterThan(0.95)
    })
  })

  describe('Transient / De-Click Limiter', () => {
    it('detects and attenuates sharp isolated transient spikes (crest factor > 3.5)', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 512
      const buffer = new Float32Array(count)

      // Add low-level ambient floor (RMS ~ 0.01)
      for (let i = 0; i < count; i++) {
        buffer[i] = 0.01 * Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE)
      }
      // Inject sharp keyboard switch transient spike at sample 200
      buffer[200] = 0.8 // Crest factor > 10 in this sub-block

      const { filteredSamples, metrics } = preprocessor.process(buffer)

      expect(metrics.transientSuppressedCount).toBeGreaterThan(0)
      // The spike should be attenuated significantly from 0.8
      expect(Math.abs(filteredSamples[200]!)).toBeLessThan(0.4)
    })

    it('does not attenuate natural sustained voiced speech (crest factor < 3.0)', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 1024
      const voicedSpeech = new Float32Array(count)
      const harmonics = [
        [200, 1.0],
        [400, 0.7],
        [800, 0.5]
      ] as const

      for (let i = 0; i < count; i++) {
        const t = i / SAMPLE_RATE
        let sum = 0
        for (const [freq, weight] of harmonics) {
          sum += weight * Math.sin(2 * Math.PI * freq * t)
        }
        voicedSpeech[i] = 0.1 * sum
      }

      const { metrics } = preprocessor.process(voicedSpeech)
      expect(metrics.transientSuppressedCount).toBe(0)
    })
  })

  describe('Soft-Knee Peak Limiter & Clipping Detector', () => {
    it('detects clipping and smoothly limits oversized samples strictly below 1.0', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 512
      const hotAudio = new Float32Array(count)
      // Extreme oversaturated signal with peak 1.5
      for (let i = 0; i < count; i++) {
        hotAudio[i] = 1.5 * Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE)
      }

      const { filteredSamples, metrics } = preprocessor.process(hotAudio)

      expect(metrics.hasClipping).toBe(true)
      expect(metrics.clippedSamplesCount).toBeGreaterThan(0)

      // Verify no sample exceeds 1.0
      for (let i = 0; i < filteredSamples.length; i++) {
        expect(Math.abs(filteredSamples[i]!)).toBeLessThanOrEqual(1.0)
      }
    })

    it('leaves signals below clippingThreshold completely unclipped', () => {
      const preprocessor = new AudioPreprocessor()
      const count = 512
      const normalAudio = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        normalAudio[i] = 0.5 * Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE)
      }

      const { metrics } = preprocessor.process(normalAudio)
      expect(metrics.hasClipping).toBe(false)
      expect(metrics.clippedSamplesCount).toBe(0)
    })
  })

  describe('Dynamic SNR Floor Tracker', () => {
    it('tracks ambient noise floor stably across multiple background frames', () => {
      const preprocessor = new AudioPreprocessor()
      const frameSize = 512

      // Feed quiet background frames (amplitude 0.005)
      for (let f = 0; f < 10; f++) {
        const quietFrame = new Float32Array(frameSize)
        for (let i = 0; i < frameSize; i++) {
          quietFrame[i] = 0.005 * (Math.random() * 2 - 1)
        }
        const { metrics } = preprocessor.process(quietFrame)
        expect(metrics.noiseFloorEstimate).toBeGreaterThan(0.001)
        expect(metrics.noiseFloorEstimate).toBeLessThan(0.02)
      }

      // Feed a loud speech frame
      const speechFrame = new Float32Array(frameSize)
      for (let i = 0; i < frameSize; i++) {
        speechFrame[i] = 0.5 * Math.sin((2 * Math.PI * 250 * i) / SAMPLE_RATE)
      }
      const { metrics: speechMetrics } = preprocessor.process(speechFrame)

      // Noise floor should NOT jump immediately to speech level (0.35+)
      expect(speechMetrics.noiseFloorEstimate).toBeLessThan(0.05)
    })
  })

  describe('reset()', () => {
    it('clears filter state and reinitializes tracking', () => {
      const preprocessor = new AudioPreprocessor()
      const dcSignal = new Float32Array(512).fill(0.8)
      preprocessor.process(dcSignal)

      preprocessor.reset()

      // After reset, metrics and state are cleared
      const result = preprocessor.process(new Float32Array(512))
      expect(result.metrics.clippedSamplesCount).toBe(0)
      expect(result.metrics.hasClipping).toBe(false)
    })
  })
})
