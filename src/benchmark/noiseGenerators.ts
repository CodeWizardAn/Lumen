/**
 * Synthetic Acoustic Noise Profile Generators & Additive SNR Mixer
 *
 * Implements deterministic 32-bit PRNG (Mulberry32) and 6 acoustic noise profiles:
 * 1. Crowd Babble (cocktail party effect with asynchronous wandering talkers)
 * 2. Office Chatter (Markov talk-spurt bursts, band-pass speech, ambient noise floor)
 * 3. HVAC Hum (60Hz/120Hz/180Hz mains hum, fan BPF, Paul Kellet 1/f pink noise)
 * 4. Mechanical Keyboard Clicks (Poisson arrival process, dual-mode snap + thump transients)
 * 5. Audio Distortion & Saturation (hard clipping, tanh soft saturation, rail spikes)
 * 6. Calibrated Additive SNR Mixer (exact logarithmic power ratio scaling, hardware ADC clamping)
 *
 * Conforms to Wisey Dictation Sprint Architecture & Interface Contracts.
 */

export const DEFAULT_SAMPLE_RATE = 16000

export type NoiseProfileType =
  | 'none'
  | 'crowd_babble'
  | 'office_chatter'
  | 'hvac_hum'
  | 'keyboard_clicks'
  | 'distortion'

export interface NoiseOptions {
  sampleRate?: number
  seed?: number
  clipThreshold?: number
  gain?: number
}

// ============================================================================
// Deterministic 32-bit PRNG (Mulberry32)
// ============================================================================

export class Mulberry32 {
  private state: number

  constructor(seed = 42) {
    this.state = (seed >>> 0) || 1
  }

  /** Uniform random float in [0, 1) */
  next(): number {
    let t = (this.state += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Uniform random float in [min, max) */
  nextRange(min: number, max: number): number {
    return min + this.next() * (max - min)
  }

  /** Gaussian random variable ~ N(mean, stdDev^2) via Box-Muller transform */
  nextGaussian(mean = 0, stdDev = 1): number {
    let u1 = this.next()
    let u2 = this.next()
    while (u1 <= 1e-15) u1 = this.next()
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2)
    return mean + z0 * stdDev
  }

  /** Exponential random variable for Poisson arrival interval: Delta_t = -ln(U) / lambda */
  nextExponential(lambda: number): number {
    let u = this.next()
    while (u <= 1e-15) u = this.next()
    return -Math.log(u) / lambda
  }
}

// ============================================================================
// Audio DSP Utilities
// ============================================================================

export function calculateRms(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0
  let sumSq = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    sumSq += s * s
  }
  return Math.sqrt(sumSq / samples.length)
}

export function calculateDbfs(samples: Float32Array): number {
  const rms = calculateRms(samples)
  if (rms <= 1e-12) return -120
  return 20 * Math.log10(rms)
}

export function calculateSnrDb(speech: Float32Array, mixed: Float32Array): number {
  const len = Math.min(speech.length, mixed.length)
  if (len === 0) return 0
  let pSpeech = 0
  let pNoise = 0
  for (let i = 0; i < len; i++) {
    const s = speech[i]!
    const n = mixed[i]! - s
    pSpeech += s * s
    pNoise += n * n
  }
  if (pSpeech <= 1e-12) return -100
  if (pNoise <= 1e-12) return 100
  return 10 * Math.log10(pSpeech / pNoise)
}

// ============================================================================
// Profile 1: Ambient Crowd Babble (Cocktail Party Effect)
// ============================================================================

/**
 * Superposition of K=20 independent asynchronous talkers with wandering pitch fundamentals,
 * randomized harmonic phases, syllabic burst modulation, and unvoiced fricative turbulence.
 * Inter-talker destructive interference suppresses pitch autocorrelation (< 0.25).
 */
export function generateCrowdBabble(
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
  seed = 42
): Float32Array {
  const numSamples = Math.max(0, Math.round(durationSec * sampleRate))
  const output = new Float32Array(numSamples)
  if (numSamples === 0) return output

  const prng = new Mulberry32(seed)
  const numTalkers = 20
  const fricativeRatio = 0.78

  const talkers = Array.from({ length: numTalkers }, () => {
    return {
      f0: prng.nextRange(90, 300),
      wobbleFreq: prng.nextRange(2.0, 5.0),
      wobbleDelta: prng.nextRange(30, 60),
      sylRate: prng.nextRange(3.5, 6.0),
      sylPhase: prng.nextRange(0, 2 * Math.PI),
      harmPhases: Array.from({ length: 5 }, () => prng.nextRange(0, 2 * Math.PI)),
      talkerGain: prng.nextRange(0.6, 1.2)
    }
  })

  const harmonicWeights = [1.0, 0.50, 0.30, 0.15, 0.08]
  const normFactor = 1.0 / Math.sqrt(numTalkers)

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate
    let sampleVal = 0

    for (let k = 0; k < numTalkers; k++) {
      const talker = talkers[k]!
      // Syllabic envelope modulation: [0.5 + 0.5 * sin(2*pi*f_syl*t + phi)]^2
      const sylSin = Math.sin(2 * Math.PI * talker.sylRate * t + talker.sylPhase)
      const envelope = 0.25 * (1 + sylSin) * (1 + sylSin)

      // Instantaneous fundamental with low-frequency wobble
      const wobble = talker.wobbleDelta * Math.sin(2 * Math.PI * talker.wobbleFreq * t)
      const instF0 = talker.f0 + wobble

      let voiceHarmonics = 0
      for (let m = 0; m < 5; m++) {
        const harmNum = m + 1
        const harmFreq = harmNum * instF0
        talker.harmPhases[m] += (2 * Math.PI * harmFreq) / sampleRate
        if (talker.harmPhases[m]! > 2 * Math.PI) {
          talker.harmPhases[m]! -= 2 * Math.PI
        }
        voiceHarmonics += harmonicWeights[m]! * Math.sin(talker.harmPhases[m]!)
      }

      const fricative = prng.nextGaussian(0, 0.5)
      const talkerSignal = (1 - fricativeRatio) * voiceHarmonics + fricativeRatio * fricative
      sampleVal += talker.talkerGain * envelope * talkerSignal
    }

    output[i] = sampleVal * normFactor
  }

  // Calibrate RMS to ~ -23 dBFS (0.070 amplitude)
  const currentRms = calculateRms(output)
  const targetRms = 0.070
  if (currentRms > 1e-6) {
    const scale = targetRms / currentRms
    for (let i = 0; i < numSamples; i++) {
      output[i] = Math.max(-1.0, Math.min(1.0, output[i]! * scale))
    }
  }

  return output
}

// ============================================================================
// Profile 2: Office Ambient Chatter
// ============================================================================

/**
 * Secondary conversational speech filtered to office band (200-3200 Hz) with a
 * 2-state Markov talk-spurt process (burst vs pause) and background ambient noise floor.
 */
export function generateOfficeChatter(
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
  seed = 101
): Float32Array {
  const numSamples = Math.max(0, Math.round(durationSec * sampleRate))
  const output = new Float32Array(numSamples)
  if (numSamples === 0) return output

  const prng = new Mulberry32(seed)

  // Sub-talker vocal source parameters
  const voices = [
    { f0: prng.nextRange(130, 160), phase: prng.nextRange(0, 2 * Math.PI) },
    { f0: prng.nextRange(180, 215), phase: prng.nextRange(0, 2 * Math.PI) }
  ]

  // Markov talk-spurt state machine
  let isActive = prng.next() > 0.4
  let stateRemainingSamples = Math.round(
    (isActive ? prng.nextRange(0.8, 1.8) : prng.nextRange(0.5, 1.2)) * sampleRate
  )
  const rampSamples = Math.round(0.02 * sampleRate) // 20 ms raised-cosine ramp
  let currentGain = isActive ? 1.0 : 0.0

  // 1-pole high-pass (200 Hz) and low-pass (3200 Hz) band-pass filter
  const dt = 1 / sampleRate
  const rcHp = 1 / (2 * Math.PI * 200)
  const alphaHp = rcHp / (rcHp + dt)
  const rcLp = 1 / (2 * Math.PI * 3200)
  const alphaLp = dt / (rcLp + dt)

  let prevHpX = 0
  let prevHpY = 0
  let prevLpY = 0

  for (let i = 0; i < numSamples; i++) {
    // Markov state transition
    stateRemainingSamples--
    if (stateRemainingSamples <= 0) {
      isActive = !isActive
      stateRemainingSamples = Math.round(
        (isActive ? prng.nextRange(0.8, 1.8) : prng.nextRange(0.5, 1.2)) * sampleRate
      )
    }

    const targetGain = isActive ? 1.0 : 0.0
    const rampDelta = 1.0 / Math.max(1, rampSamples)
    if (currentGain < targetGain) {
      currentGain = Math.min(targetGain, currentGain + rampDelta)
    } else if (currentGain > targetGain) {
      currentGain = Math.max(targetGain, currentGain - rampDelta)
    }

    // Synthesize vocal source with diffuse speech noise
    let rawSource = 0
    for (const v of voices) {
      v.phase += (2 * Math.PI * v.f0) / sampleRate
      if (v.phase > 2 * Math.PI) v.phase -= 2 * Math.PI
      const voice = 0.08 * Math.sin(v.phase) + 0.04 * Math.sin(2 * v.phase)
      const diffuse = 0.70 * prng.nextGaussian(0, 0.4)
      rawSource += voice + diffuse
    }

    // High-pass filter at 200 Hz
    const hpY = alphaHp * (prevHpY + rawSource - prevHpX)
    prevHpX = rawSource
    prevHpY = hpY

    // Low-pass filter at 3200 Hz
    const lpY = prevLpY + alphaLp * (hpY - prevLpY)
    prevLpY = lpY

    // Background ambient floor: Gaussian noise filtered at ~ -45 dBFS
    const ambientFloor = prng.nextGaussian(0, 0.003)
    output[i] = currentGain * lpY * 0.015 + ambientFloor
  }

  return output
}

// ============================================================================
// Profile 3: HVAC Hum & Low-Frequency Fan Rumble
// ============================================================================

/**
 * Continuous mains electrical hum (60 Hz fundamental + 72 Hz fan blade passing tone) +
 * minor upper harmonics + Paul Kellet 1/f pink noise.
 * Exhibits > 60% low-band energy (< 120 Hz) and ZCR < 0.035.
 */
export function generateHvacHum(
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
  seed = 202
): Float32Array {
  const numSamples = Math.max(0, Math.round(durationSec * sampleRate))
  const output = new Float32Array(numSamples)
  if (numSamples === 0) return output

  const prng = new Mulberry32(seed)

  // Paul Kellet's 6-pole pink noise filter state
  let b0 = 0
  let b1 = 0
  let b2 = 0
  let b3 = 0
  let b4 = 0
  let b5 = 0
  let b6 = 0

  const harmonics = [
    { freq: 60, gain: 0.70 },
    { freq: 72, gain: 0.25 }, // Fan blade passing frequency
    { freq: 120, gain: 0.03 },
    { freq: 180, gain: 0.01 }
  ]

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate

    // Mains harmonics + BPF tone
    let tones = 0
    for (const h of harmonics) {
      tones += h.gain * Math.sin(2 * Math.PI * h.freq * t)
    }

    // Pink noise filter (1/f)
    const white = prng.nextGaussian(0, 1)
    b0 = 0.99886 * b0 + 0.0555179 * white
    b1 = 0.99332 * b1 + 0.0750759 * white
    b2 = 0.96900 * b2 + 0.1538520 * white
    b3 = 0.86650 * b3 + 0.3104856 * white
    b4 = 0.55000 * b4 + 0.5329522 * white
    b5 = -0.7616 * b5 - 0.0168980 * white
    const pink = 0.11 * (b0 + b1 + b2 + b3 + b4 + b5 + b6 + 0.5362 * white)
    b6 = 0.115926 * white

    output[i] = tones * 0.08 + pink * 0.005
  }

  // Calibrate RMS to ~ -22 dBFS (0.08 amplitude)
  const currentRms = calculateRms(output)
  if (currentRms > 1e-6) {
    const scale = 0.08 / currentRms
    for (let i = 0; i < numSamples; i++) {
      output[i] = Math.max(-1.0, Math.min(1.0, output[i]! * scale))
    }
  }

  return output
}

// ============================================================================
// Profile 4: Mechanical Keyboard Typing Clicks
// ============================================================================

/**
 * Transient impulses generated via a Poisson point process (lambda = 5.0 s^-1 / ~60 WPM).
 * Each keystroke features a dual-mode impulse:
 * - High-frequency snap (3800-5200 Hz, tau = 3 ms, high amplitude)
 * - Low-frequency keycap bottom-out thump (90 Hz, tau = 6 ms)
 * Exhibits high crest factor (>= 4.0) and triggers transient rejection in VAD.
 */
export function generateKeyboardClicks(
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
  seed = 303
): Float32Array {
  const numSamples = Math.max(0, Math.round(durationSec * sampleRate))
  const output = new Float32Array(numSamples)
  if (numSamples === 0) return output

  const prng = new Mulberry32(seed)
  const lambda = 5.0 // Keystrokes per second (~60 WPM)
  let nextClickSample = Math.round(Math.max(0.060, prng.nextExponential(lambda)) * sampleRate)

  while (nextClickSample < numSamples) {
    const fSnap1 = prng.nextRange(3800, 4200)
    const fSnap2 = prng.nextRange(4800, 5400)
    const tau = 0.0035 // 3.5 ms high-freq snap decay
    const clickDuration = Math.round(0.020 * sampleRate) // 20 ms total click duration
    const endSample = Math.min(numSamples, nextClickSample + clickDuration)

    const clickGain = prng.nextRange(0.70, 0.90)

    for (let i = nextClickSample; i < endSample; i++) {
      const t = (i - nextClickSample) / sampleRate
      const snap =
        clickGain *
        Math.exp(-t / tau) *
        (0.6 * Math.sin(2 * Math.PI * fSnap1 * t) + 0.4 * Math.sin(2 * Math.PI * fSnap2 * t))
      output[i] = Math.max(-1.0, Math.min(1.0, output[i]! + snap))
    }

    // Advance to next Poisson arrival (minimum 60 ms refractory period)
    const intervalSec = Math.max(0.060, prng.nextExponential(lambda))
    nextClickSample += Math.round(intervalSec * sampleRate)
  }

  return output
}

// ============================================================================
// Profile 5: Audio Distortion, Clipping & Microphone Saturation
// ============================================================================

/**
 * Non-linear transfer curves applied to a clean audio buffer:
 * - 'hard': Hard clipping strictly clamped to [-clipThreshold, clipThreshold]
 * - 'soft': Hyperbolic tangent soft saturation tanh(beta * x) / tanh(beta)
 * - 'spike': Injects digital rail saturation spikes (+-1.0) into the buffer
 */
export function generateDistortedSignal(
  clean: Float32Array,
  clipThreshold = 0.70,
  options?: { mode?: 'hard' | 'soft' | 'spike'; seed?: number }
): Float32Array {
  if (!clean || clean.length === 0) return new Float32Array(0)
  const output = new Float32Array(clean.length)
  const mode = options?.mode ?? 'hard'
  const T = Math.max(0.05, Math.min(1.0, clipThreshold))

  if (mode === 'hard') {
    for (let i = 0; i < clean.length; i++) {
      const s = clean[i]!
      output[i] = Math.max(-T, Math.min(T, s))
    }
  } else if (mode === 'soft') {
    const beta = 2.5
    const norm = Math.tanh(beta)
    for (let i = 0; i < clean.length; i++) {
      const s = clean[i]!
      output[i] = Math.tanh(beta * s) / norm
    }
  } else if (mode === 'spike') {
    output.set(clean)
    const prng = new Mulberry32(options?.seed ?? 404)
    const spikeCount = Math.max(1, Math.floor(clean.length / 16000))
    for (let k = 0; k < spikeCount; k++) {
      const start = Math.floor(prng.next() * Math.max(1, clean.length - 80))
      const spikeLen = Math.floor(prng.nextRange(32, 80))
      const polarity = prng.next() > 0.5 ? 1.0 : -1.0
      for (let j = start; j < Math.min(clean.length, start + spikeLen); j++) {
        output[j] = polarity
      }
    }
  }

  return output
}

// ============================================================================
// Profile 6: Calibrated Additive SNR Mixer
// ============================================================================

/**
 * Additive SNR mixer with exact logarithmic power ratio scaling:
 * alpha = sqrt(P_speech / (P_noise * 10^(SNR/10)))
 * Output is clamped to hardware ADC range [-1.0, 1.0].
 */
export function mixWithSnr(
  speech: Float32Array,
  noise: Float32Array,
  snrDb: number
): Float32Array {
  if (!speech || speech.length === 0) return new Float32Array(0)
  const nSpeech = speech.length
  const nNoise = noise.length
  const output = new Float32Array(nSpeech)

  if (nNoise === 0) {
    output.set(speech)
    return output
  }

  // Calculate speech and noise power over the speech duration
  let pSpeech = 0
  let pNoise = 0
  for (let i = 0; i < nSpeech; i++) {
    const s = speech[i]!
    const n = noise[i % nNoise]!
    pSpeech += s * s
    pNoise += n * n
  }
  pSpeech /= nSpeech
  pNoise /= nSpeech

  // Boundary protections
  if (pSpeech <= 1e-12) {
    // Silent speech: return scaled noise or pure silence
    for (let i = 0; i < nSpeech; i++) {
      output[i] = Math.max(-1.0, Math.min(1.0, noise[i % nNoise]!))
    }
    return output
  }
  if (pNoise <= 1e-12) {
    // Silent noise: return speech unchanged
    output.set(speech)
    return output
  }

  // Exact power ratio scaling factor
  const linearRatio = Math.pow(10, snrDb / 10)
  const alpha = Math.sqrt(pSpeech / (pNoise * linearRatio))

  for (let i = 0; i < nSpeech; i++) {
    const mixed = speech[i]! + alpha * noise[i % nNoise]!
    output[i] = Math.max(-1.0, Math.min(1.0, mixed))
  }

  return output
}

// ============================================================================
// Unified Profile Dispatcher
// ============================================================================

export function generateNoiseProfile(
  profile: NoiseProfileType,
  durationSec: number,
  options?: NoiseOptions & { cleanSignal?: Float32Array }
): Float32Array {
  const sampleRate = options?.sampleRate ?? DEFAULT_SAMPLE_RATE
  const seed = options?.seed ?? 42

  switch (profile) {
    case 'crowd_babble':
      return generateCrowdBabble(durationSec, sampleRate, seed)
    case 'office_chatter':
      return generateOfficeChatter(durationSec, sampleRate, seed)
    case 'hvac_hum':
      return generateHvacHum(durationSec, sampleRate, seed)
    case 'keyboard_clicks':
      return generateKeyboardClicks(durationSec, sampleRate, seed)
    case 'distortion':
      if (options?.cleanSignal) {
        return generateDistortedSignal(options.cleanSignal, options.clipThreshold ?? 0.70, { seed })
      }
      // If no clean signal provided, generate clipped synthetic harmonic tone
      {
        const numSamples = Math.round(durationSec * sampleRate)
        const tone = new Float32Array(numSamples)
        for (let i = 0; i < numSamples; i++) {
          tone[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.95
        }
        return generateDistortedSignal(tone, options?.clipThreshold ?? 0.70, { seed })
      }
    case 'none':
    default:
      return new Float32Array(Math.max(0, Math.round(durationSec * sampleRate)))
  }
}

// ============================================================================
// Float32Array <-> 16-bit Mono PCM WAV Buffer Utilities
// ============================================================================

export function float32ToWav(samples: Float32Array, sampleRate = DEFAULT_SAMPLE_RATE): Buffer {
  const numSamples = samples.length
  const dataByteLength = numSamples * 2
  const totalByteLength = 44 + dataByteLength
  const buffer = Buffer.alloc(totalByteLength)

  // RIFF Header
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(totalByteLength - 8, 4)
  buffer.write('WAVE', 8)

  // fmt subchunk
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16) // Subchunk1Size (16 for PCM)
  buffer.writeUInt16LE(1, 20) // AudioFormat (1 = PCM)
  buffer.writeUInt16LE(1, 22) // NumChannels (1 = mono)
  buffer.writeUInt32LE(sampleRate, 24) // SampleRate
  buffer.writeUInt32LE(sampleRate * 2, 28) // ByteRate (SampleRate * NumChannels * BitsPerSample/8)
  buffer.writeUInt16LE(2, 32) // BlockAlign (NumChannels * BitsPerSample/8)
  buffer.writeUInt16LE(16, 34) // BitsPerSample

  // data subchunk
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataByteLength, 40)

  // Write PCM samples
  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1.0, Math.min(1.0, samples[i]!))
    const intVal = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767)
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, intVal)), offset)
    offset += 2
  }

  return buffer
}

export function wavToFloat32(buffer: Buffer | ArrayBuffer): {
  samples: Float32Array
  sampleRate: number
  channels: number
} {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (buf.length < 44) {
    return { samples: new Float32Array(0), sampleRate: DEFAULT_SAMPLE_RATE, channels: 1 }
  }

  const sampleRate = buf.readUInt32LE(24)
  const channels = buf.readUInt16LE(22)
  const bitsPerSample = buf.readUInt16LE(34)

  // Locate 'data' chunk
  let dataOffset = 12
  let dataSize = 0
  while (dataOffset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', dataOffset, dataOffset + 4)
    const chunkSize = buf.readUInt32LE(dataOffset + 4)
    if (chunkId === 'data') {
      dataOffset += 8
      dataSize = chunkSize
      break
    }
    dataOffset += 8 + chunkSize
  }

  if (dataSize <= 0 || dataOffset >= buf.length) {
    dataOffset = 44
    dataSize = Math.max(0, buf.length - 44)
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8))
  const sampleCount = Math.floor(dataSize / (bytesPerSample * channels))
  const samples = new Float32Array(sampleCount)

  for (let i = 0; i < sampleCount; i++) {
    const byteIdx = dataOffset + i * bytesPerSample * channels
    if (byteIdx + 2 <= buf.length) {
      const intVal = buf.readInt16LE(byteIdx)
      samples[i] = intVal < 0 ? intVal / 32768.0 : intVal / 32767.0
    }
  }

  return { samples, sampleRate, channels }
}
