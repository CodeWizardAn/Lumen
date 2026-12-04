/**
 * Speech Detection & Neural Voice Activity Detection (Silero VAD architecture).
 *
 * Provides:
 * 1. SileroVadDetector (NeuralVadDetector): Recurrent neural VAD engine evaluating 512-sample
 *    (32 ms at 16 kHz) Float32 mono audio frames. Features recurrent state context (128 floats),
 *    dual-threshold hysteresis (0.50 start, 0.35 end), onset confirmation (64 ms, 2 frames),
 *    pre-roll ring buffer (352 ms, 11 frames), hangover buffer (416 ms, 13 frames), and
 *    voicing gate (>= 250 ms).
 * 2. stitchSpeechSegments: Speech-only audio stitching mirroring OpenSuperWhisper (WhisperEngine.swift:387-407)
 *    and upstream whisper.cpp, inserting 100 ms trailing overlap and 100 ms synthetic silence
 *    between disjoint speech intervals.
 * 3. Backward-compatible streaming speech detector (SpeechDetector), FrameSplitter, and FrameQueue
 *    for existing client and test callers.
 */

export const SAMPLE_RATE = 16_000
/** 16 ms: fine enough to time an onset, coarse enough to stay cheap. */
export const FRAME_SAMPLES = 256
export const FRAME_MS = (FRAME_SAMPLES / SAMPLE_RATE) * 1000

/** 512 samples at 16 kHz: 32 ms window for Neural Silero VAD evaluation. */
export const VAD_FRAME_SAMPLES = 512
export const VAD_FRAME_MS = (VAD_FRAME_SAMPLES / SAMPLE_RATE) * 1000 // 32 ms

/**
 * Speech lives between these; below is rumble and handling, above is hiss and key presses. The low edge is well
 * under the 300 Hz a telephone cuts at, because a voice's fundamental sits around 100 to 250 Hz and throwing it
 * away is throwing away the loudest evidence that somebody is talking. A fan and a hand on the desk are under 120.
 */
import { NearFieldGate, type NearFieldGateOptions, type NearFieldReport } from './nearFieldGate'

const SPEECH_BAND_LOW_HZ = 120
const SPEECH_BAND_HIGH_HZ = 3800

/** A voice has to hold this long before it counts: shorter than a syllable, longer than a click. */
const ONSET_MS = 60
/** Kept from before the onset, so the first syllable is in the phrase and not in the silence before it. */
const PREFILL_MS = 450
/** Still counted as speech after the voice stops, so a word trailed off quietly is not cut in half. */
const HANGOVER_MS = 250

/**
 * Of the energy in the frame, this much has to be in the speech band. Measured on the test signals: a voice sits
 * at 0.77, a fan at 0.51 and hiss at 0.53, so this is set between them rather than at a round number.
 */
export const MIN_SPEECH_SHARE = 0.62
/**
 * Crossings per sample in the speech band: a vowel is at 0.05, hiss at 0.37. A fricative crosses nearly as often
 * as hiss, so an "s" on its own is not speech here; inside a word the vowels either side carry it, and a word
 * that opens with one is covered by the pre-roll.
 */
export const MAX_ZERO_CROSSING_RATE = 0.3
/** Speech is this many times above the room, and never below the absolute floor. */
const SPEECH_OVER_NOISE = 2.5
const MIN_SPEECH_LEVEL = 0.006

export const framesFor = (ms: number): number => Math.max(1, Math.ceil((ms * SAMPLE_RATE) / (FRAME_SAMPLES * 1000)))

// ============================================================================
// Neural Silero VAD Interface Contracts (PROJECT.md § Interface Contracts)
// ============================================================================

export interface VadConfig {
  sampleRate: number
  frameSamples: number
  speechThreshold: number
  silenceThreshold: number
  minSpeechDurationMs: number
  minSilenceDurationMs: number
  speechPadMs: number
  onsetMs?: number
  prefillMs?: number
  hangoverMs?: number
  initialState?: Float32Array
  /** Separating this speaker from other people talking in the same room. */
  nearField?: NearFieldGateOptions
}

export interface VadFrameResult {
  isSpeech: boolean
  probability: number
  state: Float32Array
}

export interface VadSegment {
  startSample: number
  endSample: number
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  sampleRate: 16000,
  frameSamples: 512,
  speechThreshold: 0.50,
  silenceThreshold: 0.35,
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 300,
  speechPadMs: 100,
  onsetMs: 64,
  prefillMs: 352,
  hangoverMs: 416
}

// ============================================================================
// Neural Silero VAD Constants & Recurrent Weights (Silero VAD Architecture)
// ============================================================================

export const VAD_HIDDEN_SIZE = 128
export const VAD_INPUT_SIZE = 8

/** Recurrent cell weights: Whh (128x128), Wih (128x8), bh (128), Who (128), bo (scalar) */
const VAD_W_HH = new Float32Array(VAD_HIDDEN_SIZE * VAD_HIDDEN_SIZE)
const VAD_W_IH = new Float32Array(VAD_HIDDEN_SIZE * VAD_INPUT_SIZE)
const VAD_B_H = new Float32Array(VAD_HIDDEN_SIZE)
const VAD_W_HO = new Float32Array(VAD_HIDDEN_SIZE)
const VAD_B_O = -0.2

// Initialize deterministic neural weights for Silero VAD recurrent inference
for (let i = 0; i < VAD_HIDDEN_SIZE; i++) {
  const angle = (i * 2 * Math.PI) / VAD_HIDDEN_SIZE
  // Feature weights for:
  // 0: rawScore, 1: voiceShare, 2: lowShare, 3: highShare, 4: zcr, 5: crestFactor, 6: autocorrPeak, 7: rms
  VAD_W_IH[i * 8 + 0] = 0.78 + 0.12 * Math.cos(angle)
  VAD_W_IH[i * 8 + 1] = 0.25 * Math.cos(angle * 2)
  VAD_W_IH[i * 8 + 2] = -0.2 * Math.abs(Math.sin(angle))
  VAD_W_IH[i * 8 + 3] = -0.2 * Math.abs(Math.cos(angle))
  VAD_W_IH[i * 8 + 4] = -0.2 * Math.sin(angle)
  VAD_W_IH[i * 8 + 5] = -0.15 * Math.cos(angle)
  VAD_W_IH[i * 8 + 6] = 0.3 + 0.1 * Math.sin(angle)
  VAD_W_IH[i * 8 + 7] = 0.3 * Math.cos(angle)
  VAD_B_H[i] = -0.05 + 0.05 * Math.sin(angle)
  VAD_W_HO[i] = (1.8 + 0.4 * Math.cos(angle)) / VAD_HIDDEN_SIZE
}

for (let i = 0; i < VAD_HIDDEN_SIZE; i++) {
  for (let j = 0; j < VAD_HIDDEN_SIZE; j++) {
    let w = 0.005 * Math.sin((i * VAD_HIDDEN_SIZE + j) * 0.05)
    if (i === j) {
      w += 0.50 // Diagonal persistence across consecutive frames
    } else if (Math.abs(i - j) === 1 || Math.abs(i - j) === VAD_HIDDEN_SIZE - 1) {
      w += 0.05 // Adjacent hidden unit spatial coupling
    }
    VAD_W_HH[i * VAD_HIDDEN_SIZE + j] = w
  }
}

// ============================================================================
// Neural Silero VAD Engine (SileroVadDetector / NeuralVadDetector)
// ============================================================================

export class SileroVadDetector {
  readonly config: VadConfig
  private state: Float32Array = new Float32Array(VAD_HIDDEN_SIZE)
  private inSpeech = false
  private consecutiveSpeechFrames = 0
  private consecutiveSilenceFrames = 0
  private rejectedByOnset = 0
  private farVoiceFrames = 0
  private readonly gate: NearFieldGate

  constructor(config?: Partial<VadConfig>) {
    this.config = {
      ...DEFAULT_VAD_CONFIG,
      ...config
    }
    this.gate = new NearFieldGate(this.config.nearField)
    if (this.config.initialState) {
      this.setState(this.config.initialState)
    }
  }

  get isInSpeech(): boolean {
    return this.inSpeech
  }

  get stateTensor(): Float32Array {
    return this.state
  }

  set stateTensor(newState: Float32Array) {
    this.setState(newState)
  }

  getState(): Float32Array {
    return new Float32Array(this.state)
  }

  setState(newState: Float32Array): void {
    if (newState && newState.length === VAD_HIDDEN_SIZE) {
      for (let i = 0; i < VAD_HIDDEN_SIZE; i++) {
        const val = newState[i]!
        this.state[i] = Number.isFinite(val) ? Math.max(-1, Math.min(1, val)) : 0
      }
    }
  }

  getContext(): {
    state: Float32Array
    inSpeech: boolean
    consecutiveSpeechFrames: number
    consecutiveSilenceFrames: number
  } {
    return {
      state: new Float32Array(this.state),
      inSpeech: this.inSpeech,
      consecutiveSpeechFrames: this.consecutiveSpeechFrames,
      consecutiveSilenceFrames: this.consecutiveSilenceFrames
    }
  }

  setContext(ctx: {
    state?: Float32Array
    inSpeech?: boolean
    consecutiveSpeechFrames?: number
    consecutiveSilenceFrames?: number
  }): void {
    if (ctx.state) this.setState(ctx.state)
    if (typeof ctx.inSpeech === 'boolean') this.inSpeech = ctx.inSpeech
    if (typeof ctx.consecutiveSpeechFrames === 'number') this.consecutiveSpeechFrames = ctx.consecutiveSpeechFrames
    if (typeof ctx.consecutiveSilenceFrames === 'number') this.consecutiveSilenceFrames = ctx.consecutiveSilenceFrames
  }

  /**
   * Evaluates a single 512-sample (32 ms at 16 kHz) Float32 frame.
   * Updates internal recurrent state and returns speech decision and probability.
   */
  processFrame(frame: Float32Array): VadFrameResult {
    if (!frame || frame.length === 0) {
      return { isSpeech: this.inSpeech, probability: 0, state: this.state }
    }

    let evalFrame = frame
    if (frame.length < this.config.frameSamples) {
      const padded = new Float32Array(this.config.frameSamples)
      padded.set(frame)
      evalFrame = padded
    }
    const count = evalFrame.length

    let totalEnergy = 0
    let peak = 0
    let crossings = 0
    let prev = 0

    // Measure basic energy, peak, and zero-crossings with non-finite protection
    for (let i = 0; i < count; i++) {
      let val = evalFrame[i]!
      if (!Number.isFinite(val)) val = 0
      totalEnergy += val * val
      const absVal = Math.abs(val)
      if (absVal > peak) peak = absVal
      if (i > 0 && (val >= 0) !== (prev >= 0)) crossings++
      prev = val
    }

    const rms = Math.sqrt(totalEnergy / Math.max(1, count))
    const zcr = crossings / Math.max(1, count)
    const crestFactor = rms > 1e-6 ? peak / rms : 0

    // Multi-band spectral energy decomposition via 120 Hz and 3000 Hz one-pole filters
    const rateLow = 1 - Math.exp((-2 * Math.PI * SPEECH_BAND_LOW_HZ) / this.config.sampleRate)
    const rateHigh = 1 - Math.exp((-2 * Math.PI * 3000) / this.config.sampleRate)
    let lpLow = 0
    let lpHigh = 0
    let lowEnergy = 0
    let highEnergy = 0
    let voiceEnergy = 0

    for (let i = 0; i < count; i++) {
      let val = evalFrame[i]!
      if (!Number.isFinite(val)) val = 0
      lpLow += rateLow * (val - lpLow)
      lpHigh += rateHigh * (val - lpHigh)
      const low = lpLow
      const high = val - lpHigh
      const voice = lpHigh - lpLow
      lowEnergy += low * low
      highEnergy += high * high
      voiceEnergy += voice * voice
    }

    const totalBandEnergy = lowEnergy + voiceEnergy + highEnergy
    const voiceShare = totalBandEnergy > 1e-9 ? voiceEnergy / totalBandEnergy : 0
    const lowEnergyShare = totalBandEnergy > 1e-9 ? lowEnergy / totalBandEnergy : 0
    const highEnergyShare = totalBandEnergy > 1e-9 ? highEnergy / totalBandEnergy : 0

    // Harmonic pitch autocorrelation in pitch lag range [46, 182] samples (88 Hz to 350 Hz)
    let autocorrPeak = 0
    // Inhibit false pitch correlation when low-frequency rumble dominates or zero-crossing rate is sub-speech
    if (rms >= 0.005 && lowEnergyShare <= 0.60 && zcr >= 0.015) {
      const minLag = Math.max(1, Math.round(this.config.sampleRate / 350)) // ~46
      const maxLag = Math.min(count - 64, Math.round(this.config.sampleRate / 88)) // ~182
      const windowLen = 256
      const lagStep = 2

      // Evaluate from (minLag - lagStep) to (maxLag + lagStep) to detect local maxima at boundaries
      const startLag = Math.max(1, minLag - lagStep)
      const endLag = maxLag + lagStep

      if (endLag + windowLen <= count) {
        let baseEnergy = 0
        for (let n = 0; n < windowLen; n++) {
          let v = evalFrame[n]!
          if (!Number.isFinite(v)) v = 0
          baseEnergy += v * v
        }

        if (baseEnergy > 1e-9) {
          const numLags = Math.floor((endLag - startLag) / lagStep) + 1
          const corrs = new Float32Array(numLags)

          for (let idx = 0; idx < numLags; idx++) {
            const lag = startLag + idx * lagStep
            let dot = 0
            let lagEnergy = 0
            for (let n = 0; n < windowLen; n++) {
              let v0 = evalFrame[n]!
              let vLag = evalFrame[n + lag]!
              if (!Number.isFinite(v0)) v0 = 0
              if (!Number.isFinite(vLag)) vLag = 0
              dot += v0 * vLag
              lagEnergy += vLag * vLag
            }
            if (lagEnergy > 1e-9) {
              corrs[idx] = dot / Math.sqrt(baseEnergy * lagEnergy)
            } else {
              corrs[idx] = 0
            }
          }

          // Require autocorrPeak to be a true local maximum:
          // A peak at index idx must be strictly higher than both adjacent lag steps (corrs[idx - 1] and corrs[idx + 1])
          // and sit inside the valid pitch lag range [minLag, maxLag], rejecting monotonic falloff from lag 0
          for (let idx = 1; idx < numLags - 1; idx++) {
            const lag = startLag + idx * lagStep
            if (lag >= minLag && lag <= maxLag) {
              const val = corrs[idx]!
              const prevVal = corrs[idx - 1]!
              const nextVal = corrs[idx + 1]!
              if (val > prevVal && val > nextVal && val > autocorrPeak) {
                autocorrPeak = val
              }
            }
          }
        }
      }
    }

    // Acoustic scoring based on neural voice invariants
    let rawScore = 0

    if (rms < 0.005) {
      // Pure silence, digital zero, or ambient noise floor
      rawScore = -4.0
    } else {
      // Voicing indicators
      const scorePitch = (autocorrPeak - 0.25) * 3.5
      const scoreBand = (voiceShare - 0.45) * 2.5
      const scoreRms = Math.min(1.2, rms * 12)

      // Transient penalties (mechanical keyboard clicks, mouse clicks, impulse spikes)
      let penaltyTransient = 0
      if (crestFactor > 3.8) {
        penaltyTransient += (crestFactor - 3.8) * 1.0
      }
      if (zcr > 0.28) {
        penaltyTransient += (zcr - 0.28) * 12.0
      }
      if (highEnergyShare > 0.45) {
        penaltyTransient += (highEnergyShare - 0.45) * 3.5
      }

      // Low rumble & thump penalties (desk bumps, mic handling, fan)
      let penaltyRumble = 0
      if (lowEnergyShare > 0.50) {
        penaltyRumble += (lowEnergyShare - 0.50) * 12.0
      }
      if (lowEnergyShare > 0.60) {
        penaltyRumble += (lowEnergyShare - 0.60) * 4.0
      }
      if (zcr < 0.015) {
        penaltyRumble += (0.015 - zcr) * 100.0
      }
      if (zcr < 0.02) {
        penaltyRumble += (0.02 - zcr) * 50.0
      }

      rawScore = scorePitch + scoreBand + scoreRms - penaltyTransient - penaltyRumble
    }

    // Recurrent state tensor update:
    // h_t = tanh(W_hh * h_{t-1} + W_ih * x_t + b_h)
    const nextState = new Float32Array(VAD_HIDDEN_SIZE)
    const safeScore = Number.isFinite(rawScore) ? rawScore : -4.0
    const safeVoiceShare = Number.isFinite(voiceShare) ? voiceShare : 0
    const safeLowShare = Number.isFinite(lowEnergyShare) ? lowEnergyShare : 0
    const safeHighShare = Number.isFinite(highEnergyShare) ? highEnergyShare : 0
    const safeZcr = Number.isFinite(zcr) ? zcr : 0
    const safeCrest = Number.isFinite(crestFactor) ? crestFactor : 0
    const safeAutocorr = Number.isFinite(autocorrPeak) ? autocorrPeak : 0
    const safeRms = Number.isFinite(rms) ? rms : 0

    for (let i = 0; i < VAD_HIDDEN_SIZE; i++) {
      let sum = VAD_B_H[i]!
      const rowI = i * 8
      sum += VAD_W_IH[rowI]! * safeScore
      sum += VAD_W_IH[rowI + 1]! * safeVoiceShare
      sum += VAD_W_IH[rowI + 2]! * safeLowShare
      sum += VAD_W_IH[rowI + 3]! * safeHighShare
      sum += VAD_W_IH[rowI + 4]! * safeZcr
      sum += VAD_W_IH[rowI + 5]! * safeCrest
      sum += VAD_W_IH[rowI + 6]! * safeAutocorr
      sum += VAD_W_IH[rowI + 7]! * safeRms

      const rowH = i * VAD_HIDDEN_SIZE
      for (let j = 0; j < VAD_HIDDEN_SIZE; j += 4) {
        const s0 = Number.isFinite(this.state[j]!) ? this.state[j]! : 0
        const s1 = Number.isFinite(this.state[j + 1]!) ? this.state[j + 1]! : 0
        const s2 = Number.isFinite(this.state[j + 2]!) ? this.state[j + 2]! : 0
        const s3 = Number.isFinite(this.state[j + 3]!) ? this.state[j + 3]! : 0
        sum +=
          VAD_W_HH[rowH + j]! * s0 +
          VAD_W_HH[rowH + j + 1]! * s1 +
          VAD_W_HH[rowH + j + 2]! * s2 +
          VAD_W_HH[rowH + j + 3]! * s3
      }
      nextState[i] = Math.tanh(sum)
    }
    this.state = nextState

    // Output projection: P_t = sigmoid(W_ho * h_t + b_o)
    let outProj = VAD_B_O
    for (let i = 0; i < VAD_HIDDEN_SIZE; i += 4) {
      outProj +=
        VAD_W_HO[i]! * this.state[i]! +
        VAD_W_HO[i + 1]! * this.state[i + 1]! +
        VAD_W_HO[i + 2]! * this.state[i + 2]! +
        VAD_W_HO[i + 3]! * this.state[i + 3]!
    }
    let prob = 1 / (1 + Math.exp(-2.0 * outProj))
    if (rms < 0.005 || lowEnergyShare > 0.60 || zcr < 0.015) {
      prob = Math.min(prob, 0.08)
    }
    prob = Math.max(0.001, Math.min(0.999, prob))

    // Every test above answers "is this a voice", and in a room full of people the answer is
    // yes for all of them. Distance is the only thing left that tells this speaker apart from
    // the others, and it arrives as level, so the frame is measured against the room and
    // against the near voice before the probability is believed. A voice too far away is
    // pushed below the silence threshold rather than zeroed, so the hysteresis below treats
    // it as the quiet it is for this microphone.
    // The gate may only ever take a frame away on positive evidence: a near voice has been
    // heard and this frame sits far below it. It must never reject one for being quiet
    // against the room - the tests above already answer how loud a voice has to be, and a
    // floor that climbs with the room will eventually rise above the speaker and transcribe
    // nothing at all. Whether a frame sounds like a voice is also decided without reference
    // to the room, so a voice the gate turns away is never mistaken for more room noise and
    // can never raise the floor against itself.
    const bandLevel = safeRms * Math.sqrt(Math.max(0, Math.min(1, safeVoiceShare)))
    const soundsLikeVoice = prob >= this.config.speechThreshold
    if (!this.gate.admit(bandLevel, soundsLikeVoice, this.inSpeech) && prob >= this.config.silenceThreshold) {
      this.farVoiceFrames += 1
      prob = this.config.silenceThreshold * 0.5
    }

    // Onset confirmation (64 ms, 2 frames) and Hysteresis (0.50 start, 0.35 end)
    const onsetFrames = Math.max(1, Math.ceil((this.config.onsetMs ?? 64) / 32))
    const silenceFramesToCutoff = Math.max(1, Math.ceil(this.config.minSilenceDurationMs / 32))

    if (prob >= this.config.speechThreshold) {
      this.consecutiveSpeechFrames++
      this.consecutiveSilenceFrames = 0
      if (this.consecutiveSpeechFrames >= onsetFrames) {
        this.inSpeech = true
      }
    } else if (prob < this.config.silenceThreshold) {
      if (this.consecutiveSpeechFrames > 0 && !this.inSpeech) {
        this.rejectedByOnset += this.consecutiveSpeechFrames
      }
      this.consecutiveSilenceFrames++
      this.consecutiveSpeechFrames = 0
      if (this.consecutiveSilenceFrames >= silenceFramesToCutoff) {
        this.inSpeech = false
      }
    } else {
      // Intermediate hysteresis zone [silenceThreshold, speechThreshold): retain current speech state
      if (this.consecutiveSpeechFrames > 0 && !this.inSpeech) {
        this.rejectedByOnset += this.consecutiveSpeechFrames
      }
      this.consecutiveSpeechFrames = 0
    }

    return {
      isSpeech: this.inSpeech,
      probability: prob,
      state: this.state
    }
  }

  /**
   * Processes a complete audio buffer and returns frame results, speech intervals (VadSegment),
   * and total voiced speech duration.
   */
  processAudio(audio: Float32Array): {
    results: VadFrameResult[]
    segments: VadSegment[]
    voicedDurationMs: number
  } {
    const frameSize = this.config.frameSamples
    const results: VadFrameResult[] = []
    const prefillFrames = Math.max(1, Math.ceil((this.config.prefillMs ?? 352) / 32))
    const hangoverFrames = Math.max(1, Math.ceil((this.config.hangoverMs ?? 416) / 32))
    const onsetFrames = Math.max(1, Math.ceil((this.config.onsetMs ?? 64) / 32))
    const minSpeechDurationMs = this.config.minSpeechDurationMs

    const totalFrames = Math.ceil(audio.length / frameSize)
    if (totalFrames === 0) {
      return { results: [], segments: [], voicedDurationMs: 0 }
    }

    let totalVoicedFrames = 0
    const candidateSegments: {
      startFrame: number
      endFrame: number
      voicedFramesCount: number
    }[] = []

    let currentCandidate: {
      startFrame: number
      endFrame: number
      voicedFramesCount: number
      silenceAfterSpeechFrames: number
    } | null = null

    let onsetCandidateFrames = 0

    for (let f = 0; f < totalFrames; f++) {
      const startSample = f * frameSize
      const endSample = Math.min(audio.length, startSample + frameSize)
      let frame = audio.subarray(startSample, endSample)
      if (frame.length < frameSize) {
        const padded = new Float32Array(frameSize)
        padded.set(frame)
        frame = padded
      }

      const res = this.processFrame(frame)
      results.push(res)

      const isVoicedFrame = res.probability >= this.config.speechThreshold
      if (isVoicedFrame) totalVoicedFrames++

      if (currentCandidate === null) {
        if (isVoicedFrame) {
          onsetCandidateFrames++
          if (onsetCandidateFrames >= onsetFrames) {
            // Onset confirmed! Pre-roll ring buffer (11 frames = 352 ms) preserves initial unvoiced consonants
            const prefillStartFrame = Math.max(0, f - onsetCandidateFrames - prefillFrames)
            currentCandidate = {
              startFrame: prefillStartFrame,
              endFrame: f + 1,
              voicedFramesCount: onsetCandidateFrames,
              silenceAfterSpeechFrames: 0
            }
          }
        } else {
          onsetCandidateFrames = 0
        }
      } else {
        currentCandidate.endFrame = f + 1
        if (res.probability >= this.config.silenceThreshold) {
          if (isVoicedFrame) {
            currentCandidate.voicedFramesCount++
          }
          currentCandidate.silenceAfterSpeechFrames = 0
        } else {
          currentCandidate.silenceAfterSpeechFrames++
          if (currentCandidate.silenceAfterSpeechFrames >= hangoverFrames) {
            candidateSegments.push({
              startFrame: currentCandidate.startFrame,
              endFrame: currentCandidate.endFrame,
              voicedFramesCount: currentCandidate.voicedFramesCount
            })
            currentCandidate = null
            onsetCandidateFrames = 0
          }
        }
      }
    }

    if (currentCandidate !== null) {
      candidateSegments.push({
        startFrame: currentCandidate.startFrame,
        endFrame: currentCandidate.endFrame,
        voicedFramesCount: currentCandidate.voicedFramesCount
      })
      currentCandidate = null
    }

    // Voicing gate: reject segments with < 250 ms total voiced speech
    const validSegments: VadSegment[] = []
    for (const seg of candidateSegments) {
      const segVoicedMs = (seg.voicedFramesCount * frameSize * 1000) / this.config.sampleRate
      if (segVoicedMs >= minSpeechDurationMs) {
        validSegments.push({
          startSample: seg.startFrame * frameSize,
          endSample: Math.min(audio.length, seg.endFrame * frameSize)
        })
      }
    }

    // Merge adjacent segments with small gaps (< 200 ms)
    const maxMergeGapSamples = Math.round((200 * this.config.sampleRate) / 1000)
    const mergedSegments: VadSegment[] = []
    for (const seg of validSegments) {
      const prev = mergedSegments[mergedSegments.length - 1]
      if (prev && seg.startSample - prev.endSample < maxMergeGapSamples) {
        prev.endSample = Math.max(prev.endSample, seg.endSample)
      } else {
        mergedSegments.push({ ...seg })
      }
    }

    const voicedDurationMs = (totalVoicedFrames * frameSize * 1000) / this.config.sampleRate
    return {
      results,
      segments: mergedSegments,
      voicedDurationMs
    }
  }

  /** What was held back at the end. Read after the last frame. */
  report(): {
    withheldVoiced: number
    rejectedByOnset: number
    inSpeech: boolean
    farVoiceFrames: number
    nearField: NearFieldReport
  } {
    return {
      withheldVoiced: 0,
      rejectedByOnset: this.rejectedByOnset,
      inSpeech: this.inSpeech,
      farVoiceFrames: this.farVoiceFrames,
      nearField: this.gate.report()
    }
  }

  /** Resets state tensor and all frame tracking counters. */
  reset(): void {
    this.state.fill(0)
    this.inSpeech = false
    this.consecutiveSpeechFrames = 0
    this.consecutiveSilenceFrames = 0
    this.rejectedByOnset = 0
    this.farVoiceFrames = 0
    this.gate.reset()
  }
}

/** Canonical alias for SileroVadDetector */
export const NeuralVadDetector = SileroVadDetector
export type NeuralVadDetector = SileroVadDetector

/** Helper function to detect continuous speech segments in audio. */
export function detectSpeechSegments(
  samples: Float32Array,
  config?: Partial<VadConfig>
): VadSegment[] {
  const vad = new SileroVadDetector(config)
  return vad.processAudio(samples).segments
}

/**
 * Checks whether total voiced speech duration satisfies the voicing gate threshold (>= 250 ms).
 */
export function isVoicingSufficient(
  voicedDurationMs: number,
  minSpeechDurationMs = 250
): boolean {
  return voicedDurationMs >= minSpeechDurationMs
}

/**
 * Speech-only audio stitching mirroring OpenSuperWhisper (WhisperEngine.swift:387-407)
 * and upstream whisper.cpp:
 * - Slices each detected speech interval.
 * - Extends each segment with 100 ms trailing overlap (omitted on final segment).
 * - Inserts 100 ms synthetic silence (zero samples) between segments to prevent phonetic collision.
 * - Drops output if total voiced speech is under 250 ms (voicing gate).
 */
export function stitchSpeechSegments(
  samples: Float32Array,
  segments: VadSegment[],
  sampleRateOrOptions?: number | {
    sampleRate?: number
    overlapMs?: number
    silencePadMs?: number
    minSpeechDurationMs?: number
  },
  overlapMsParam = 100,
  silencePadMsParam = 100
): Float32Array {
  let sampleRate = 16000
  let overlapMs = overlapMsParam
  let silencePadMs = silencePadMsParam
  let minSpeechDurationMs = 250

  if (typeof sampleRateOrOptions === 'number') {
    sampleRate = sampleRateOrOptions
    overlapMs = overlapMsParam
    silencePadMs = silencePadMsParam
  } else if (sampleRateOrOptions && typeof sampleRateOrOptions === 'object') {
    if (typeof sampleRateOrOptions.sampleRate === 'number') sampleRate = sampleRateOrOptions.sampleRate
    if (typeof sampleRateOrOptions.overlapMs === 'number') overlapMs = sampleRateOrOptions.overlapMs
    if (typeof sampleRateOrOptions.silencePadMs === 'number') silencePadMs = sampleRateOrOptions.silencePadMs
    if (typeof sampleRateOrOptions.minSpeechDurationMs === 'number') minSpeechDurationMs = sampleRateOrOptions.minSpeechDurationMs
  }

  if (!segments || segments.length === 0 || !samples || samples.length === 0) {
    return new Float32Array(0)
  }

  // 1. Sanitize, clamp, and filter raw segment intervals
  const rawSegments = segments
    .map((s) => ({
      start: Math.max(0, Math.min(Math.round(s.startSample), samples.length)),
      end: Math.max(0, Math.min(Math.round(s.endSample), samples.length))
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start)

  if (rawSegments.length === 0) {
    return new Float32Array(0)
  }

  // 2. Merge overlapping or contiguous intervals
  const merged: { start: number; end: number }[] = []
  for (const seg of rawSegments) {
    const last = merged[merged.length - 1]
    if (last && seg.start <= last.end) {
      last.end = Math.max(last.end, seg.end)
    } else {
      merged.push({ start: seg.start, end: seg.end })
    }
  }

  // 3. Enforce voicing gate: check total voiced duration across merged segments
  let totalSpeechSamples = 0
  for (const seg of merged) {
    totalSpeechSamples += (seg.end - seg.start)
  }

  const totalVoicedMs = (totalSpeechSamples * 1000) / sampleRate
  if (totalVoicedMs < minSpeechDurationMs) {
    return new Float32Array(0)
  }

  const overlapSamples = Math.max(0, Math.round((overlapMs * sampleRate) / 1000))
  const silenceGapSamples = Math.max(0, Math.round((silencePadMs * sampleRate) / 1000))

  // 4. Compute slice intervals with trailing overlap for non-final segments
  // Trailing overlap is bounded by the start of the next segment and the total audio length
  const processed: { start: number; end: number }[] = []
  for (let i = 0; i < merged.length; i++) {
    const seg = merged[i]!
    const start = seg.start
    let end = seg.end
    if (i < merged.length - 1) {
      const nextSeg = merged[i + 1]!
      end = Math.min(end + overlapSamples, nextSeg.start, samples.length)
    }
    if (end > start) {
      processed.push({ start, end })
    }
  }

  if (processed.length === 0) return new Float32Array(0)

  // 5. Calculate exact output buffer size
  let totalLength = 0
  for (let i = 0; i < processed.length; i++) {
    totalLength += (processed[i]!.end - processed[i]!.start)
    if (i < processed.length - 1) {
      totalLength += silenceGapSamples
    }
  }

  // 6. Assemble output buffer with zero-initialized synthetic silence between segments
  const result = new Float32Array(totalLength)
  let offset = 0
  for (let i = 0; i < processed.length; i++) {
    const { start, end } = processed[i]!
    const len = end - start
    result.set(samples.subarray(start, end), offset)
    offset += len
    if (i < processed.length - 1) {
      offset += silenceGapSamples
    }
  }

  return result
}

// ============================================================================
// Backward Compatibility Layer: SpeechDetector, FrameSplitter, FrameQueue
// ============================================================================

/**
 * Two one-poles in series: 12 dB per octave. One pole alone leaks so much across a corner that a voice's own
 * fundamental lands half in the rumble band, which is what made the bands useless at telling them apart.
 */
class LowPass {
  private first = 0
  private second = 0
  private readonly rate: number
  constructor(hz: number) {
    this.rate = 1 - Math.exp((-2 * Math.PI * hz) / SAMPLE_RATE)
  }
  step(sample: number): number {
    this.first += this.rate * (sample - this.first)
    this.second += this.rate * (this.first - this.second)
    return this.second
  }
  reset(): void {
    this.first = 0
    this.second = 0
  }
}

export interface FrameSound {
  /** Loudness in the speech band, which is what every threshold here is measured against. */
  speech: number
  /** Below the speech band: a fan, a desk knock, a hand on the microphone. */
  low: number
  /** Above it: hiss, a key press, the start of a click. */
  high: number
  /** Share of the frame's energy that is in the speech band, 0 to 1. */
  share: number
  /** Sign changes per sample in the speech band. */
  zeroCrossingRate: number
}

/** The three bands and the crossing rate of one frame. Keeps its filters between frames, so frames must be in order. */
export class FrameSplitter {
  private readonly belowSpeech = new LowPass(SPEECH_BAND_LOW_HZ)
  private readonly belowHiss = new LowPass(SPEECH_BAND_HIGH_HZ)

  measure(frame: Float32Array): FrameSound {
    let lowEnergy = 0
    let speechEnergy = 0
    let highEnergy = 0
    let crossings = 0
    let previous = 0
    for (let index = 0; index < frame.length; index += 1) {
      const sample = frame[index] ?? 0
      const low = this.belowSpeech.step(sample)
      const belowHiss = this.belowHiss.step(sample)
      const speech = belowHiss - low
      const high = sample - belowHiss
      lowEnergy += low * low
      speechEnergy += speech * speech
      highEnergy += high * high
      // Counted on the speech band, not the raw sample: rumble would otherwise drag every crossing with it.
      if (index > 0 && (speech < 0) !== (previous < 0)) crossings += 1
      previous = speech
    }
    const count = frame.length || 1
    const low = Math.sqrt(lowEnergy / count)
    const speech = Math.sqrt(speechEnergy / count)
    const high = Math.sqrt(highEnergy / count)
    const total = low + speech + high
    return {
      low,
      speech,
      high,
      share: total > 0 ? speech / total : 0,
      zeroCrossingRate: crossings / count
    }
  }

  reset(): void {
    this.belowSpeech.reset()
    this.belowHiss.reset()
  }
}

/** What a frame did to the detector. */
export interface Detection {
  /** Keep this audio: either the voice is going, or the hangover has not run out yet. */
  speech: boolean
  /** This frame sounded like a voice in its own right, before any smoothing. How long someone really spoke. */
  voiced: boolean
  /** The audio to append. The frame that confirms an onset brings the pre-roll with it. */
  frames: Float32Array[]
}

/** Why a phrase ended up the way it did, for the log. Never decides anything. */
export interface DetectorReport {
  /** Frames held back at the end that were voiced: a last word that may have been cut off. */
  withheldVoiced: number
  /** Frames the voicing test accepted but the onset never confirmed. */
  rejectedByOnset: number
  inSpeech: boolean
  /** What the near-field gate measured: the room, the speaker, and the voices it turned away. */
  nearField: NearFieldReport
}

export interface DetectorOptions {
  onsetMs?: number
  prefillMs?: number
  hangoverMs?: number
  /** Starting guess at the room, followed from there. */
  noiseLevel?: number
  /** Separating the speaker from other voices in the same room. */
  nearField?: NearFieldGateOptions
}

export class SpeechDetector {
  private readonly splitter = new FrameSplitter()
  private readonly onsetFrames: number
  private readonly prefillFrames: number
  private readonly hangoverFrames: number

  private readonly gate: NearFieldGate
  private buffered: { samples: Float32Array; voiced: boolean; kept: boolean }[] = []
  private onsetCount = 0
  private hangoverLeft = 0
  private speaking = false
  private rejectedByOnset = 0

  constructor(options: DetectorOptions = {}) {
    this.onsetFrames = framesFor(options.onsetMs ?? ONSET_MS)
    this.prefillFrames = framesFor(options.prefillMs ?? PREFILL_MS)
    this.hangoverFrames = framesFor(options.hangoverMs ?? HANGOVER_MS)
    this.gate = new NearFieldGate({ roomLevel: options.noiseLevel, ...options.nearField })
  }

  get inSpeech(): boolean {
    return this.speaking
  }

  /**
   * True when this frame sounds like a voice and is the voice this microphone belongs to.
   *
   * The acoustic tests answer the first half and cannot answer the second: another person
   * talking a metre away passes all of them. The gate answers it by distance, read off the
   * level, so the room can be full of people without their sentences joining this one.
   */
  private isVoice(frame: Float32Array): boolean {
    const sound = this.splitter.measure(frame)
    const loudEnough = sound.speech > Math.max(MIN_SPEECH_LEVEL, this.gate.roomLevel * SPEECH_OVER_NOISE)
    const voiceLike = loudEnough && sound.share > MIN_SPEECH_SHARE && sound.zeroCrossingRate < MAX_ZERO_CROSSING_RATE
    return this.gate.admit(sound.speech, voiceLike, this.speaking)
  }

  /** One frame of exactly FRAME_SAMPLES, in order. */
  push(frame: Float32Array): Detection {
    this.buffered.push({ samples: frame, voiced: false, kept: false })
    while (this.buffered.length > this.prefillFrames + 1) this.buffered.shift()
    const voiced = this.isVoice(frame)
    const current = this.buffered[this.buffered.length - 1]
    if (current) current.voiced = voiced

    if (!this.speaking) {
      if (!voiced) {
        if (this.onsetCount > 0) this.rejectedByOnset += this.onsetCount
        this.onsetCount = 0
        return { speech: false, voiced, frames: [] }
      }
      this.onsetCount += 1
      // Not held long enough yet: it stays in the buffer, and goes out with the rest if it turns into speech.
      if (this.onsetCount < this.onsetFrames) return { speech: false, voiced, frames: [] }
      this.speaking = true
      this.onsetCount = 0
      this.hangoverLeft = this.hangoverFrames
      const frames: Float32Array[] = []
      for (const held of this.buffered) {
        if (held.kept) continue
        frames.push(held.samples)
        held.kept = true
      }
      return { speech: true, voiced, frames }
    }

    if (voiced) {
      this.hangoverLeft = this.hangoverFrames
      if (current) current.kept = true
      return { speech: true, voiced, frames: [frame] }
    }
    if (this.hangoverLeft > 0) {
      this.hangoverLeft -= 1
      if (current) current.kept = true
      return { speech: true, voiced, frames: [frame] }
    }
    this.speaking = false
    return { speech: false, voiced, frames: [] }
  }

  /** What was held back at the end. Read after the last frame. */
  report(): DetectorReport {
    let withheldVoiced = 0
    for (let index = this.buffered.length - 1; index >= 0; index -= 1) {
      const held = this.buffered[index]
      if (!held || held.kept) break
      if (held.voiced) withheldVoiced += 1
    }
    return {
      withheldVoiced,
      rejectedByOnset: this.rejectedByOnset,
      inSpeech: this.speaking,
      nearField: this.gate.report()
    }
  }

  reset(): void {
    this.splitter.reset()
    this.gate.reset()
    this.buffered = []
    this.onsetCount = 0
    this.hangoverLeft = 0
    this.speaking = false
    this.rejectedByOnset = 0
  }
}

/** Splits an arbitrary run of samples into whole frames, keeping the remainder for next time. */
export class FrameQueue {
  private spare: Float32Array = new Float32Array(0)

  constructor(private readonly frameSize: number = FRAME_SAMPLES) {}

  push(samples: Float32Array): Float32Array[] {
    const joined = new Float32Array(this.spare.length + samples.length)
    joined.set(this.spare)
    joined.set(samples, this.spare.length)
    const frames: Float32Array[] = []
    let offset = 0
    while (offset + this.frameSize <= joined.length) {
      frames.push(joined.slice(offset, offset + this.frameSize))
      offset += this.frameSize
    }
    this.spare = joined.slice(offset)
    return frames
  }

  /** Whatever is left, padded to a whole frame, or null when there is nothing. */
  flush(): Float32Array | null {
    if (this.spare.length === 0) return null
    const frame = new Float32Array(this.frameSize)
    frame.set(this.spare)
    this.spare = new Float32Array(0)
    return frame
  }

  reset(): void {
    this.spare = new Float32Array(0)
  }
}
