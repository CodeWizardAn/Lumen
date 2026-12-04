/**
 * Audio Preprocessor Filter Stack.
 *
 * Implements:
 * 1. 4th-order Cascaded Butterworth High-Pass Filter (85 Hz cutoff, cascaded dual biquad Direct Form II Transposed)
 *    to strip low-frequency desk bumps, HVAC hum, and mechanical vibrations with >= 24 dB/octave attenuation.
 * 2. Transient / De-Click Limiter to detect and attenuate sharp transients
 *    (mechanical keyboard clatter, mic pops) with crest factor > 3.5.
 * 3. Soft-Knee Peak Limiter & Clipping Detector with cubic/tanh soft curve limiting
 *    above clippingThreshold (0.95 / -0.45 dBFS).
 * 4. Dynamic SNR Floor Tracker using asymmetric exponential moving average.
 */

export interface AudioPreprocessorConfig {
  sampleRate: number            // Default: 16000
  highPassCutoffHz: number      // Default: 85 Hz
  clippingThreshold: number     // Default: 0.95 (-0.45 dBFS)
  transientThreshold: number    // Default: 3.5 crest factor
  softKneeRatio: number         // Default: 4.0
}

export interface PreprocessMetrics {
  peakRms: number
  clippedSamplesCount: number
  hasClipping: boolean
  noiseFloorEstimate: number
  transientSuppressedCount: number
}

export const DEFAULT_AUDIO_PREPROCESSOR_CONFIG: AudioPreprocessorConfig = {
  sampleRate: 16000,
  highPassCutoffHz: 85,
  clippingThreshold: 0.95,
  transientThreshold: 3.5,
  softKneeRatio: 4.0
}

export class AudioPreprocessor {
  readonly config: AudioPreprocessorConfig

  // 4th-order Cascaded Butterworth HPF normalized coefficients (Stage 1 and Stage 2)
  private readonly b0_1: number
  private readonly b1_1: number
  private readonly b2_1: number
  private readonly a1_1: number
  private readonly a2_1: number

  private readonly b0_2: number
  private readonly b1_2: number
  private readonly b2_2: number
  private readonly a1_2: number
  private readonly a2_2: number

  // Biquad filter states (Direct Form II Transposed) for Stage 1 and Stage 2
  private z1_1 = 0
  private z2_1 = 0
  private z1_2 = 0
  private z2_2 = 0

  // Dynamic noise floor estimate
  private noiseFloor = 0.005
  private initialized = false

  constructor(config?: Partial<AudioPreprocessorConfig>) {
    this.config = {
      ...DEFAULT_AUDIO_PREPROCESSOR_CONFIG,
      ...config
    }

    // Robert Bristow-Johnson Audio EQ Cookbook 4th-order Butterworth High-Pass Filter
    // Realized as two cascaded 2nd-order biquad stages with Q factors:
    // Stage 1: Q1 = 1 / (2 * cos(pi/8)) ~ 0.54119610
    // Stage 2: Q2 = 1 / (2 * sin(pi/8)) ~ 1.30656296
    // Cascaded rolloff is 24 dB/octave with maximally flat Butterworth passband.
    const w0 = (2 * Math.PI * this.config.highPassCutoffHz) / this.config.sampleRate
    const cosW0 = Math.cos(w0)
    const sinW0 = Math.sin(w0)

    const Q1 = 1 / (2 * Math.cos(Math.PI / 8))
    const alpha1 = sinW0 / (2 * Q1)
    const a0_1 = 1 + alpha1
    this.b0_1 = (1 + cosW0) / (2 * a0_1)
    this.b1_1 = -(1 + cosW0) / a0_1
    this.b2_1 = (1 + cosW0) / (2 * a0_1)
    this.a1_1 = (-2 * cosW0) / a0_1
    this.a2_1 = (1 - alpha1) / a0_1

    const Q2 = 1 / (2 * Math.sin(Math.PI / 8))
    const alpha2 = sinW0 / (2 * Q2)
    const a0_2 = 1 + alpha2
    this.b0_2 = (1 + cosW0) / (2 * a0_2)
    this.b1_2 = -(1 + cosW0) / a0_2
    this.b2_2 = (1 + cosW0) / (2 * a0_2)
    this.a1_2 = (-2 * cosW0) / a0_2
    this.a2_2 = (1 - alpha2) / a0_2
  }

  process(samples: Float32Array): {
    filteredSamples: Float32Array
    metrics: PreprocessMetrics
  } {
    if (!samples || samples.length === 0) {
      return {
        filteredSamples: new Float32Array(0),
        metrics: {
          peakRms: 0,
          clippedSamplesCount: 0,
          hasClipping: false,
          noiseFloorEstimate: this.noiseFloor,
          transientSuppressedCount: 0
        }
      }
    }

    const length = samples.length
    const filtered = new Float32Array(length)

    // Stage 1: 4th-order Cascaded Butterworth High-Pass Filter (Direct Form II Transposed)
    for (let i = 0; i < length; i++) {
      let x = samples[i] ?? 0
      if (!Number.isFinite(x)) x = 0

      // Stage 1 Biquad
      const y1 = this.b0_1 * x + this.z1_1
      this.z1_1 = this.b1_1 * x - this.a1_1 * y1 + this.z2_1
      this.z2_1 = this.b2_1 * x - this.a2_1 * y1

      // Stage 2 Biquad
      const y2 = this.b0_2 * y1 + this.z1_2
      this.z1_2 = this.b1_2 * y1 - this.a1_2 * y2 + this.z2_2
      this.z2_2 = this.b2_2 * y1 - this.a2_2 * y2

      filtered[i] = y2
    }

    // Stage 2: Transient / De-Click Limiter
    // Evaluates in 128-sample (8 ms) sub-blocks to localize short impulse clicks
    const subBlockSize = 128
    let transientSuppressedCount = 0
    let peakRms = 0

    for (let start = 0; start < length; start += subBlockSize) {
      const end = Math.min(length, start + subBlockSize)
      const count = end - start
      if (count <= 0) continue

      let blockEnergy = 0
      let blockPeak = 0
      for (let i = start; i < end; i++) {
        const absVal = Math.abs(filtered[i]!)
        blockEnergy += absVal * absVal
        if (absVal > blockPeak) blockPeak = absVal
      }

      const blockRms = Math.sqrt(blockEnergy / count)
      if (blockRms > peakRms) peakRms = blockRms

      const crestFactor = blockRms > 1e-5 ? blockPeak / blockRms : 0

      // Transient threshold check: sharp impulses exceeding crest factor threshold
      if (crestFactor > this.config.transientThreshold && blockRms > 0.002) {
        const maxAllowedPeak = this.config.transientThreshold * blockRms
        for (let i = start; i < end; i++) {
          const val = filtered[i]!
          const absVal = Math.abs(val)
          if (absVal > maxAllowedPeak) {
            transientSuppressedCount++
            const excess = absVal - maxAllowedPeak
            const attenuated = maxAllowedPeak + excess / 4.0
            filtered[i] = Math.sign(val) * Math.min(absVal, attenuated)
          }
        }
      }
    }

    // Stage 3: Soft-Knee Peak Limiter & Clipping Detector
    let clippedSamplesCount = 0
    const clipThresh = this.config.clippingThreshold
    const ratio = this.config.softKneeRatio
    const headroom = Math.max(0.01, 1.0 - clipThresh)

    for (let i = 0; i < length; i++) {
      const val = filtered[i]!
      const absVal = Math.abs(val)
      if (absVal > clipThresh) {
        clippedSamplesCount++
        const excess = absVal - clipThresh
        // Smooth hyperbolic soft curve limiting strictly bounded below 1.0
        const compressedExcess = headroom * Math.tanh(excess / (headroom * ratio))
        const limitedAbs = Math.min(1.0, clipThresh + compressedExcess)
        filtered[i] = Math.sign(val) * limitedAbs
      }
    }

    // Stage 4: Dynamic SNR Floor Tracker (asymmetric EMA)
    let totalEnergy = 0
    for (let i = 0; i < length; i++) {
      const s = filtered[i]!
      totalEnergy += s * s
    }
    const bufRms = Math.sqrt(totalEnergy / length)

    if (!this.initialized) {
      this.noiseFloor = Math.max(0.001, Math.min(0.05, bufRms || 0.005))
      this.initialized = true
    } else if (bufRms < this.noiseFloor) {
      // Faster downward tracking when room is quiet
      this.noiseFloor = this.noiseFloor * 0.92 + bufRms * 0.08
    } else if (bufRms < this.noiseFloor * 2.5) {
      // Slow upward tracking for ambient noise elevation (HVAC, babble)
      this.noiseFloor = this.noiseFloor * 0.98 + bufRms * 0.02
    } else {
      // Active speech or loud burst: freeze or minimal creep
      this.noiseFloor = this.noiseFloor * 0.999 + bufRms * 0.001
    }

    return {
      filteredSamples: filtered,
      metrics: {
        peakRms,
        clippedSamplesCount,
        hasClipping: clippedSamplesCount > 0,
        noiseFloorEstimate: this.noiseFloor,
        transientSuppressedCount
      }
    }
  }

  reset(): void {
    this.z1_1 = 0
    this.z2_1 = 0
    this.z1_2 = 0
    this.z2_2 = 0
    this.noiseFloor = 0.005
    this.initialized = false
  }
}
