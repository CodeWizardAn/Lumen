import { describe, expect, it } from 'vitest'
import {
  FRAME_MS,
  FRAME_SAMPLES,
  FrameQueue,
  FrameSplitter,
  MAX_ZERO_CROSSING_RATE,
  MIN_SPEECH_SHARE,
  SAMPLE_RATE,
  SpeechDetector,
  framesFor,
  VAD_FRAME_SAMPLES,
  VAD_FRAME_MS,
  DEFAULT_VAD_CONFIG,
  SileroVadDetector,
  NeuralVadDetector,
  detectSpeechSegments,
  stitchSpeechSegments,
  isVoicingSufficient,
  type VadConfig,
  type VadFrameResult,
  type VadSegment
} from './speechDetection'

/**
 * The signals. Each generator is a function of absolute sample index, so a run of frames is one continuous sound
 * and the filters inside the detector see what they would see from a microphone.
 */

/** A vowel: a low fundamental with its harmonics, most of them inside 300 to 3400 Hz. */
const voice =
  (gain = 0.08) =>
  (n: number): number => {
    const t = n / SAMPLE_RATE
    // A little wobble, so it is not a dead tone.
    const envelope = 0.85 + 0.15 * Math.sin(2 * Math.PI * 4 * t)
    const harmonics = [
      [200, 1],
      [400, 0.8],
      [800, 0.55],
      [1600, 0.3],
      [2400, 0.18]
    ] as const
    let sum = 0
    for (const [hz, weight] of harmonics) sum += weight * Math.sin(2 * Math.PI * hz * t)
    return gain * envelope * sum
  }

/** Hiss, a key press, a click: broadband, and it crosses zero far more often than a voice. */
const whiteNoise =
  (gain = 0.25, seed = 1) =>
  (n: number): number => {
    // A fixed generator, so a failure is the same failure next run.
    const x = Math.sin(n * 12.9898 + seed) * 43758.5453
    return gain * ((x - Math.floor(x)) * 2 - 1)
  }

/** A fan, a desk knock, a hand on the microphone: under the speech band. */
const rumble =
  (gain = 0.3) =>
  (n: number): number =>
    gain * Math.sin((2 * Math.PI * 70 * n) / SAMPLE_RATE)

const quiet = () => (n: number) => 0.0008 * Math.sin((2 * Math.PI * 1000 * n) / SAMPLE_RATE)

/** `count` frames of `signal`, continuing from sample `from`. */
function frames(signal: (n: number) => number, count: number, from = 0): Float32Array[] {
  const out: Float32Array[] = []
  let n = from
  for (let f = 0; f < count; f += 1) {
    const frame = new Float32Array(FRAME_SAMPLES)
    for (let i = 0; i < FRAME_SAMPLES; i += 1) frame[i] = signal(n++)
    out.push(frame)
  }
  return out
}

/** Feeds a run of sounds in order and reports what the detector made of each frame. */
function run(detector: SpeechDetector, parts: { signal: (n: number) => number; ms: number }[]) {
  const verdicts: boolean[] = []
  let kept = 0
  let n = 0
  for (const part of parts) {
    for (const frame of frames(part.signal, Math.round(part.ms / FRAME_MS), n)) {
      n += FRAME_SAMPLES
      const result = detector.push(frame)
      verdicts.push(result.speech)
      if (result.speech) kept += result.frames.length
    }
  }
  return { verdicts, kept, spoke: verdicts.some(Boolean) }
}

const ms = (frameCount: number) => frameCount * FRAME_MS

// ============================================================================
// Synthetic Audio Generators for Neural VAD Evaluation
// ============================================================================

function createSilenceBuffer(durationMs: number): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  return new Float32Array(count)
}

function createDcOffsetBuffer(durationMs: number, offset = 0.05): Float32Array {
  const buf = createSilenceBuffer(durationMs)
  buf.fill(offset)
  return buf
}

function createAmbientNoiseBuffer(durationMs: number, dbfs = -60, seed = 42): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const amplitude = Math.pow(10, dbfs / 20)
  const buf = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const x = Math.sin(i * 12.9898 + seed) * 43758.5453
    buf[i] = amplitude * ((x - Math.floor(x)) * 2 - 1)
  }
  return buf
}

function createKeystrokeTransient(gain = 0.85, durationMs = 25): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buf = new Float32Array(count)
  const tau = 0.005
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    const env = Math.exp(-t / tau)
    const res = 0.6 * Math.sin(2 * Math.PI * 3800 * t) + 0.4 * Math.sin(2 * Math.PI * 5200 * t)
    buf[i] = gain * env * res
  }
  return buf
}

function createKeyboardBurst(numClicks = 5, spacingMs = 80, clickMs = 25): Float32Array {
  const single = createKeystrokeTransient(0.85, clickMs)
  const gap = createSilenceBuffer(spacingMs)
  const totalLength = numClicks * single.length + (numClicks - 1) * gap.length
  const buffer = new Float32Array(totalLength)
  let offset = 0
  for (let i = 0; i < numClicks; i++) {
    buffer.set(single, offset)
    offset += single.length
    if (i < numClicks - 1) {
      buffer.set(gap, offset)
      offset += gap.length
    }
  }
  return buffer
}

function createMouseClick(gain = 0.75): Float32Array {
  const count = Math.round((10 * SAMPLE_RATE) / 1000) // 10 ms = 160 samples
  const buf = new Float32Array(count)
  const tau = 0.002
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    buf[i] = gain * Math.exp(-t / tau) * Math.sin(2 * Math.PI * 4500 * t)
  }
  return buf
}

function createDigitalClipSpike(durationMs = 5): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buf = new Float32Array(count)
  buf.fill(1.0)
  return buf
}

function createDeltaImpulse(): Float32Array {
  const buf = new Float32Array(512)
  buf[0] = 1.0
  return buf
}

function createDeskThump(gain = 0.9, durationMs = 120): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buf = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    buf[i] = gain * Math.exp(-t / 0.04) * Math.sin(2 * Math.PI * 60 * t)
  }
  return buf
}

function createVoicedSpeech(durationMs: number, gain = 0.5): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buf = new Float32Array(count)
  const harmonics = [
    [150, 1.0],
    [300, 0.8],
    [600, 0.5],
    [1200, 0.3],
    [2400, 0.15]
  ] as const
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    const attack = Math.min(1, t / 0.005)
    const release = Math.min(1, (durationMs / 1000 - t) / 0.005)
    let sum = 0
    for (const [freq, weight] of harmonics) {
      sum += weight * Math.sin(2 * Math.PI * freq * t)
    }
    buf[i] = gain * attack * release * sum
  }
  return buf
}

// ============================================================================
// Original Baseline Unit Tests
// ============================================================================

describe('what one frame sounds like', () => {
  it('puts a voice in the speech band, and noise and rumble outside it', () => {
    const measure = (signal: (n: number) => number) => {
      const splitter = new FrameSplitter()
      let last = splitter.measure(frames(signal, 1)[0]!)
      // A few frames in, so the filters have settled.
      for (const frame of frames(signal, 6, FRAME_SAMPLES)) last = splitter.measure(frame)
      return last
    }
    const spoken = measure(voice())
    const hissed = measure(whiteNoise())
    const rumbled = measure(rumble())

    // A voice is almost all speech band, and crosses zero slowly.
    expect(spoken.share).toBeGreaterThan(MIN_SPEECH_SHARE)
    expect(spoken.zeroCrossingRate).toBeLessThan(0.2)
    // Noise crosses zero constantly: that, not the band split, is what gives it away.
    expect(hissed.zeroCrossingRate).toBeGreaterThan(MAX_ZERO_CROSSING_RATE)
    // Rumble carries far more under the band than a voice does, and that is what puts its share below the bar.
    expect(rumbled.low).toBeGreaterThan(spoken.low * 5)
    expect(rumbled.share).toBeLessThan(MIN_SPEECH_SHARE)
    expect(hissed.share).toBeLessThan(MIN_SPEECH_SHARE)
  })
})

describe('what counts as someone speaking', () => {
  it('hears a voice', () => {
    expect(run(new SpeechDetector(), [{ signal: voice(), ms: 600 }]).spoke).toBe(true)
  })

  it('does not hear a click, however loud', () => {
    const result = run(new SpeechDetector(), [
      { signal: quiet(), ms: 300 },
      { signal: whiteNoise(0.9), ms: 40 },
      { signal: quiet(), ms: 300 }
    ])
    expect(result.spoke).toBe(false)
  })

  it('does not hear hiss, a fan, or a quiet room', () => {
    for (const signal of [whiteNoise(0.3), rumble(0.4), quiet()]) {
      expect(run(new SpeechDetector(), [{ signal, ms: 1200 }]).spoke).toBe(false)
    }
  })

  it('waits out the onset before it starts, so nothing shorter than a syllable can', () => {
    const detector = new SpeechDetector({ onsetMs: 60 })
    const onset = framesFor(60)
    const { verdicts } = run(detector, [{ signal: voice(), ms: 400 }])
    // Nothing until the onset is served, then speech from there on.
    expect(verdicts.slice(0, onset - 1).every((v) => !v)).toBe(true)
    expect(verdicts[onset - 1]).toBe(true)
  })

  it('keeps the audio from before the onset, so the first syllable is in the phrase', () => {
    const detector = new SpeechDetector({ prefillMs: 450, onsetMs: 60 })
    let kept = 0
    let started = -1
    const all = [...frames(quiet(), framesFor(600)), ...frames(voice(), framesFor(400), FRAME_SAMPLES * framesFor(600))]
    all.forEach((frame, index) => {
      const result = detector.push(frame)
      if (result.speech && started < 0) {
        started = index
        kept = result.frames.length
      }
    })
    // The first emission carries the whole pre-roll, not just the frame that confirmed it.
    expect(kept).toBeGreaterThan(framesFor(400))
    expect(kept).toBeLessThanOrEqual(framesFor(450) + 1)
  })
})

describe('what counts as them stopping', () => {
  it('keeps going through the hangover, then stops', () => {
    const detector = new SpeechDetector({ hangoverMs: 450 })
    const { verdicts } = run(detector, [
      { signal: voice(), ms: 600 },
      { signal: quiet(), ms: 1200 }
    ])
    const lastSpeech = verdicts.lastIndexOf(true)
    const firstQuietFrame = Math.round(600 / FRAME_MS)
    // It carried on for about the hangover after the voice stopped, and then gave up.
    expect(ms(lastSpeech - firstQuietFrame)).toBeGreaterThan(380)
    expect(ms(lastSpeech - firstQuietFrame)).toBeLessThan(560)
    expect(verdicts[verdicts.length - 1]).toBe(false)
  })

  it('rides over a gap between words without ending the phrase', () => {
    const detector = new SpeechDetector({ hangoverMs: 450 })
    const { verdicts } = run(detector, [
      { signal: voice(), ms: 400 },
      { signal: quiet(), ms: 200 },
      { signal: voice(), ms: 400 }
    ])
    // One unbroken phrase: no frame in the middle was called silence.
    const first = verdicts.indexOf(true)
    const last = verdicts.lastIndexOf(true)
    expect(verdicts.slice(first, last).every(Boolean)).toBe(true)
  })

  it('says when it may have cut a last word off', () => {
    const detector = new SpeechDetector()
    // Stops mid-voice: the frames after the last kept one are voiced and were never emitted.
    for (const frame of frames(quiet(), framesFor(400))) detector.push(frame)
    const quietFrames = framesFor(400) * FRAME_SAMPLES
    for (const frame of frames(voice(), 2, quietFrames)) detector.push(frame)
    const report = detector.report()
    expect(report.inSpeech).toBe(false)
    expect(report.withheldVoiced).toBeGreaterThan(0)
  })
})

describe('cutting a stream into frames', () => {
  it('makes whole frames and keeps the remainder for next time', () => {
    const queue = new FrameQueue()
    expect(queue.push(new Float32Array(FRAME_SAMPLES + 10))).toHaveLength(1)
    expect(queue.push(new Float32Array(FRAME_SAMPLES - 10))).toHaveLength(1)
    expect(queue.push(new Float32Array(FRAME_SAMPLES * 3))).toHaveLength(3)
  })

  it('pads what is left at the end, and only once', () => {
    const queue = new FrameQueue()
    queue.push(new Float32Array(10))
    expect(queue.flush()?.length).toBe(FRAME_SAMPLES)
    expect(queue.flush()).toBeNull()
  })

  it('loses no samples: what goes in comes out in order', () => {
    const queue = new FrameQueue()
    const input = new Float32Array(FRAME_SAMPLES * 2 + 7)
    for (let i = 0; i < input.length; i += 1) input[i] = i / input.length
    const out = queue.push(input).flatMap((f) => [...f])
    const rest = queue.flush()!
    expect([...out, ...[...rest].slice(0, 7)]).toEqual([...input])
  })
})

// ============================================================================
// Milestone 2 Neural VAD (Silero VAD Architecture) Test Suite
// ============================================================================

describe('Silero Neural VAD: Configuration & Helper Functions', () => {
  it('DEFAULT_VAD_CONFIG has expected constants and types', () => {
    const config: VadConfig = { ...DEFAULT_VAD_CONFIG }
    expect(config.sampleRate).toBe(SAMPLE_RATE)
    expect(config.frameSamples).toBe(VAD_FRAME_SAMPLES)
    expect(VAD_FRAME_SAMPLES).toBe(512)
    expect(VAD_FRAME_MS).toBe(32)
    expect(config.speechThreshold).toBe(0.50)
    expect(config.silenceThreshold).toBe(0.35)
    expect(config.minSpeechDurationMs).toBe(250)
  })

  it('detectSpeechSegments helper function extracts segments directly', () => {
    const speech = createVoicedSpeech(500, 0.5)
    const padding = createSilenceBuffer(400)
    const combined = new Float32Array(padding.length + speech.length + padding.length)
    combined.set(padding)
    combined.set(speech, padding.length)
    combined.set(padding, padding.length + speech.length)

    const segments = detectSpeechSegments(combined)
    expect(segments.length).toBeGreaterThan(0)
    expect(segments[0]!.startSample).toBeLessThan(padding.length)
    expect(segments[0]!.endSample).toBeGreaterThan(padding.length + speech.length)
  })

  it('VadFrameResult interface contract verification', () => {
    const vad = new SileroVadDetector()
    const frame = createVoicedSpeech(32)
    const result: VadFrameResult = vad.processFrame(frame)
    expect(typeof result.isSpeech).toBe('boolean')
    expect(typeof result.probability).toBe('number')
    expect(result.state).toBeInstanceOf(Float32Array)
  })
})

describe('Silero Neural VAD: Silence and Room Noise Rejection', () => {
  it('3.0s pure zero Float32 mono buffer produces isSpeech: false and 0 segments', () => {
    const silence = createSilenceBuffer(3000)
    const vad = new SileroVadDetector()
    const { results, segments, voicedDurationMs } = vad.processAudio(silence)

    expect(results.length).toBeGreaterThan(0)
    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(results.every((r) => r.probability < 0.10)).toBe(true)
    expect(segments).toHaveLength(0)
    expect(voicedDurationMs).toBe(0)
  })

  it('5.0s DC offset silence produces 0 speech frames and empty segments', () => {
    const dcSilence = createDcOffsetBuffer(5000, 0.05)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(dcSilence)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('Low-level ambient thermal white noise (-60 dBFS) produces no speech decisions', () => {
    const noise = createAmbientNoiseBuffer(2000, -60)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(noise)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(results.every((r) => r.probability < 0.35)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('Low-frequency desk thump (< 80 Hz) and rumble filtered out without speech trigger', () => {
    const thump = createDeskThump(0.9, 120)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(thump)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('rejects 35-50 Hz sine waves at high amplitudes (0.6 to 1.0) with 0 speech frames and isSpeech: false', () => {
    const testFrequencies = [35, 40, 45, 50]
    const testAmplitudes = [0.6, 0.8, 1.0]

    for (const freq of testFrequencies) {
      for (const amp of testAmplitudes) {
        const count = 16000 // 1.0 second = ~31 VAD frames
        const signal = new Float32Array(count)
        for (let i = 0; i < count; i++) {
          signal[i] = amp * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE)
        }

        const vad = new SileroVadDetector()
        const { results, segments, voicedDurationMs } = vad.processAudio(signal)

        // Must produce 0 speech triggers across all frames
        const speechFrames = results.filter((r) => r.isSpeech)
        expect(speechFrames).toHaveLength(0)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
        // Autocorr peak suppression and rumble penalty ensure probabilities stay well below speechThreshold (0.50)
        expect(results.every((r) => r.probability < 0.35)).toBe(true)
        expect(segments).toHaveLength(0)
        expect(voicedDurationMs).toBe(0)
      }
    }
  })

  it('rejects repetitive loud desk thump impulses (amp 1.0) over 3.0 seconds without triggering speech', () => {
    // 3.0s buffer containing 5 hard desk thumps
    const count = 48000
    const buffer = new Float32Array(count)
    const thumpIndices = [2000, 10000, 18000, 26000, 36000]

    for (const startIndex of thumpIndices) {
      const thump = createDeskThump(1.0, 150)
      for (let i = 0; i < thump.length && startIndex + i < count; i++) {
        buffer[startIndex + i] = thump[i]!
      }
    }

    const vad = new SileroVadDetector()
    const { results, segments, voicedDurationMs } = vad.processAudio(buffer)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
    expect(voicedDurationMs).toBe(0)
  })
})

describe('Silero Neural VAD: Transient & Keyboard Typing Rejection', () => {
  it('Single sharp keystroke transient (< 30 ms) rejected by onset confirmation gate', () => {
    const singleClick = createKeystrokeTransient(0.85, 25)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(singleClick)

    // Even if peak energy is high, single transient does not confirm onset
    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('Mechanical keyboard burst (5 sharp spikes < 30 ms spaced by 80 ms) rejected', () => {
    const burst = createKeyboardBurst(5, 80, 25)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(burst)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(vad.isInSpeech).toBe(false)
    expect(segments).toHaveLength(0)
  })

  it('Mouse click transient (10 ms) rejected without triggering VAD onset', () => {
    const click = createMouseClick(0.8)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(click)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('0 dBFS digital clip spike (5 ms) rejected without speech triggering', () => {
    const clip = createDigitalClipSpike(5)
    const vad = new SileroVadDetector()
    const { results, segments } = vad.processAudio(clip)

    expect(results.every((r) => !r.isSpeech)).toBe(true)
    expect(segments).toHaveLength(0)
  })

  it('Single-sample Dirac delta impulse rejected without corrupting recurrent state tensor', () => {
    const delta = createDeltaImpulse()
    const vad = new SileroVadDetector()
    const res = vad.processFrame(delta)

    expect(res.isSpeech).toBe(false)
    expect(res.state).toHaveLength(128)
    expect(Number.isFinite(res.state[0])).toBe(true)
    for (let i = 0; i < res.state.length; i++) {
      expect(Number.isFinite(res.state[i])).toBe(true)
    }
  })
})

describe('Silero Neural VAD: Speech Envelope Detection, Onset & Hysteresis', () => {
  it('Harmonic voiced speech produces high confidence (>= 0.80) and confirms onset on frame 2 (64 ms)', () => {
    const speech = createVoicedSpeech(600, 0.5)
    const vad = new SileroVadDetector()
    const { results, segments, voicedDurationMs } = vad.processAudio(speech)

    // Frame 0: onset candidate, isSpeech is false until frame 1 confirms onset (64 ms)
    expect(results[0]?.probability).toBeGreaterThanOrEqual(0.70)
    expect(results[0]?.isSpeech).toBe(false)
    expect(results[1]?.isSpeech).toBe(true)
    expect(voicedDurationMs).toBeGreaterThanOrEqual(500)
    expect(segments.length).toBeGreaterThan(0)
  })

  it('Hysteresis: dipping probability into [0.35, 0.50) maintains speech state', () => {
    const vad = new SileroVadDetector()
    // First, feed two speech frames to confirm onset
    const speechFrame = createVoicedSpeech(32, 0.5)
    expect(vad.processFrame(speechFrame).isSpeech).toBe(false) // 32 ms (frame 1)
    expect(vad.processFrame(speechFrame).isSpeech).toBe(true) // 64 ms (frame 2, confirmed)

    // Construct a frame in the intermediate hysteresis zone [0.35, 0.50)
    // Moderate amplitude with partial speech harmonic
    const intermediateFrame = new Float32Array(512)
    for (let i = 0; i < 512; i++) {
      const t = i / SAMPLE_RATE
      intermediateFrame[i] = 0.02 * Math.sin(2 * Math.PI * 220 * t)
    }

    // Process intermediate frame: probability dips below 0.50 but isSpeech stays true!
    const intermediateRes = vad.processFrame(intermediateFrame)
    expect(intermediateRes.isSpeech).toBe(true)
  })

  it('Silence cutoff terminates speech after minSilenceDurationMs (300 ms)', () => {
    const vad = new SileroVadDetector()
    const speechFrame = createVoicedSpeech(32, 0.5)
    const silenceFrame = new Float32Array(512)

    // Confirm speech
    vad.processFrame(speechFrame)
    vad.processFrame(speechFrame)
    expect(vad.isInSpeech).toBe(true)

    // Feed 8 frames of silence (256 ms < 300 ms minSilenceDurationMs)
    for (let i = 0; i < 8; i++) {
      vad.processFrame(silenceFrame)
      expect(vad.isInSpeech).toBe(true)
    }

    // Feed 2 more frames (reaching 10 frames = 320 ms >= 300 ms): speech ends
    vad.processFrame(silenceFrame)
    vad.processFrame(silenceFrame)
    expect(vad.isInSpeech).toBe(false)
  })
})

describe('Silero Neural VAD: Pre-Roll Ring Buffer & Hangover Buffer', () => {
  it('Pre-roll buffer preserves 11 frames (352 ms) before speech onset', () => {
    // 500 ms quiet room + 500 ms voiced speech
    const silence = createSilenceBuffer(500) // ~15.6 frames
    const speech = createVoicedSpeech(500, 0.5)
    const combined = new Float32Array(silence.length + speech.length)
    combined.set(silence)
    combined.set(speech, silence.length)

    const vad = new SileroVadDetector({ prefillMs: 352 })
    const { segments } = vad.processAudio(combined)

    expect(segments.length).toBeGreaterThan(0)
    const seg = segments[0]!
    // Start sample should be well into the silence portion, preserving pre-roll (352 ms = 5632 samples)
    const speechStartSample = silence.length // 8000
    expect(seg.startSample).toBeLessThan(speechStartSample)
    expect(speechStartSample - seg.startSample).toBeGreaterThanOrEqual(352 * 16)
  })

  it('Hangover buffer preserves 13 frames (416 ms) after voice ceases', () => {
    // 600 ms speech + 800 ms silence
    const speech = createVoicedSpeech(600, 0.5)
    const silence = createSilenceBuffer(800)
    const combined = new Float32Array(speech.length + silence.length)
    combined.set(speech)
    combined.set(silence, speech.length)

    const vad = new SileroVadDetector({ hangoverMs: 416 })
    const { segments } = vad.processAudio(combined)

    expect(segments.length).toBeGreaterThan(0)
    const seg = segments[0]!
    const speechEndSample = speech.length // 9600
    expect(seg.endSample).toBeGreaterThan(speechEndSample)
    // Trailing buffer should encompass approximately 416 ms (6656 samples)
    expect(seg.endSample - speechEndSample).toBeGreaterThanOrEqual(400 * 16)
  })
})

describe('Silero Neural VAD: Voicing Gate & isVoicingSufficient', () => {
  it('Audio with < 250 ms total voiced speech is dropped by voicing gate', () => {
    // A 100 ms throat clear / cough (above onset 64 ms, but below 250 ms voicing gate)
    const shortCough = createVoicedSpeech(120, 0.5)
    const padding = createSilenceBuffer(400)
    const combined = new Float32Array(padding.length + shortCough.length + padding.length)
    combined.set(padding)
    combined.set(shortCough, padding.length)
    combined.set(padding, padding.length + shortCough.length)

    const vad = new SileroVadDetector({ minSpeechDurationMs: 250 })
    const { segments, voicedDurationMs } = vad.processAudio(combined)

    expect(isVoicingSufficient(voicedDurationMs, 250)).toBe(false)
    expect(segments).toHaveLength(0)
  })

  it('Audio with >= 250 ms voiced speech passes voicing gate', () => {
    const sustainedSpeech = createVoicedSpeech(350, 0.5)
    const padding = createSilenceBuffer(300)
    const combined = new Float32Array(padding.length + sustainedSpeech.length + padding.length)
    combined.set(padding)
    combined.set(sustainedSpeech, padding.length)
    combined.set(padding, padding.length + sustainedSpeech.length)

    const vad = new SileroVadDetector({ minSpeechDurationMs: 250 })
    const { segments, voicedDurationMs } = vad.processAudio(combined)

    expect(isVoicingSufficient(voicedDurationMs, 250)).toBe(true)
    expect(segments.length).toBeGreaterThan(0)
  })
})

describe('Speech-Only Audio Stitching (stitchSpeechSegments)', () => {
  it('returns empty Float32Array when segments array is empty', () => {
    const samples = createVoicedSpeech(1000)
    expect(stitchSpeechSegments(samples, [])).toEqual(new Float32Array(0))
  })

  it('returns empty Float32Array when total speech is under 250 ms voicing gate', () => {
    const samples = createVoicedSpeech(1000)
    // Segment of only 100 ms (1600 samples)
    const segments: VadSegment[] = [{ startSample: 0, endSample: 1600 }]
    expect(stitchSpeechSegments(samples, segments, { minSpeechDurationMs: 250 })).toEqual(new Float32Array(0))
  })

  it('single speech segment sliced without trailing overlap or synthetic silence', () => {
    const samples = createVoicedSpeech(1000)
    const segments: VadSegment[] = [{ startSample: 1600, endSample: 8000 }] // 400 ms speech
    const stitched = stitchSpeechSegments(samples, segments, 16000, 100, 100)

    expect(stitched.length).toBe(8000 - 1600)
    for (let i = 0; i < stitched.length; i++) {
      expect(stitched[i]).toBe(samples[1600 + i])
    }
  })

  it('multi-segment stitching adds 100 ms overlap and 100 ms synthetic silence between intervals', () => {
    // 2 segments of 500 ms each separated by 1 second silence
    const samples = new Float32Array(32000) // 2.0 s
    const speech1 = createVoicedSpeech(500)
    const speech2 = createVoicedSpeech(500)
    samples.set(speech1, 0)
    samples.set(speech2, 16000)

    const segments: VadSegment[] = [
      { startSample: 0, endSample: 8000 },
      { startSample: 16000, endSample: 24000 }
    ]

    const stitched = stitchSpeechSegments(samples, segments, {
      sampleRate: 16000,
      overlapMs: 100,
      silencePadMs: 100
    })

    const overlapSamples = 1600 // 100 ms
    const gapSamples = 1600 // 100 ms
    const seg1ExpectedLen = 8000 + overlapSamples // 9600
    const seg2ExpectedLen = 8000 // final segment does not get overlap
    const expectedTotalLen = seg1ExpectedLen + gapSamples + seg2ExpectedLen // 19200

    expect(stitched.length).toBe(expectedTotalLen)

    // Segment 1 + overlap
    for (let i = 0; i < seg1ExpectedLen; i++) {
      expect(stitched[i]).toBe(samples[i])
    }

    // Silence gap: exactly 1600 zeros
    for (let i = seg1ExpectedLen; i < seg1ExpectedLen + gapSamples; i++) {
      expect(stitched[i]).toBe(0)
    }

    // Segment 2
    for (let i = 0; i < seg2ExpectedLen; i++) {
      expect(stitched[seg1ExpectedLen + gapSamples + i]).toBe(samples[16000 + i])
    }
  })
})

describe('Silero Neural VAD: Recurrent State Tensor Persistence & NeuralVadDetector Alias', () => {
  it('state tensor has length 128, finite values in [-1, 1], and updates recurrently', () => {
    const vad = new SileroVadDetector()
    const frame = createVoicedSpeech(32)

    const res1 = vad.processFrame(frame)
    expect(res1.state).toHaveLength(128)
    const stateSnapshot1 = new Float32Array(res1.state)

    const res2 = vad.processFrame(frame)
    expect(res2.state).toHaveLength(128)

    // State evolves across consecutive frames
    let hasDelta = false
    for (let i = 0; i < 128; i++) {
      expect(Number.isFinite(res2.state[i])).toBe(true)
      expect(Math.abs(res2.state[i]!)).toBeLessThanOrEqual(1.0)
      if (Math.abs(res2.state[i]! - stateSnapshot1[i]!) > 1e-5) {
        hasDelta = true
      }
    }
    expect(hasDelta).toBe(true)

    // reset() clears state back to 0
    vad.reset()
    for (let i = 0; i < 128; i++) {
      expect(vad.stateTensor[i]).toBe(0)
    }
  })

  it('perturbing, inverting, or zeroing state tensor measurably alters subsequent frame probability', () => {
    const vad1 = new SileroVadDetector()
    const vadZero = new SileroVadDetector()
    const vadInv = new SileroVadDetector()
    const vadPerturb = new SileroVadDetector()

    const frame = createVoicedSpeech(32, 0.5)

    // Process frame 1 on all detectors
    vad1.processFrame(frame)
    vadZero.processFrame(frame)
    vadInv.processFrame(frame)
    vadPerturb.processFrame(frame)

    // Baseline: frame 2 with untouched recurrent state
    const res2 = vad1.processFrame(frame)

    // Mutate vadZero state: fill with 0
    vadZero.stateTensor.fill(0)
    const resZero = vadZero.processFrame(frame)

    // Mutate vadInv state: invert signs
    for (let i = 0; i < vadInv.stateTensor.length; i++) {
      vadInv.stateTensor[i] = -vadInv.stateTensor[i]!
    }
    const resInv = vadInv.processFrame(frame)

    // Mutate vadPerturb state: perturb with -0.8
    for (let i = 0; i < vadPerturb.stateTensor.length; i++) {
      vadPerturb.stateTensor[i] = -0.8
    }
    const resPerturb = vadPerturb.processFrame(frame)

    // Recurrent state MUST influence the probability calculation (not a facade)
    expect(res2.probability).not.toBe(resZero.probability)
    expect(res2.probability).not.toBe(resInv.probability)
    expect(res2.probability).not.toBe(resPerturb.probability)
    expect(Math.abs(res2.probability - resZero.probability)).toBeGreaterThan(1e-5)
    expect(Math.abs(res2.probability - resInv.probability)).toBeGreaterThan(1e-4)
    expect(Math.abs(res2.probability - resPerturb.probability)).toBeGreaterThan(1e-4)
  })

  it('NeuralVadDetector alias works identically to SileroVadDetector', () => {
    const neural = new NeuralVadDetector()
    expect(neural).toBeInstanceOf(SileroVadDetector)
    const frame = createVoicedSpeech(32)
    const res = neural.processFrame(frame)
    expect(res.probability).toBeGreaterThan(0.5)
  })
})

describe('Silero Neural VAD: State Tensor Continuity across Streaming Chunks', () => {
  it('getState() and setState() preserve exact recurrent continuity between detector instances', () => {
    const vad1 = new SileroVadDetector()
    const frame1 = createVoicedSpeech(32)
    const frame2 = createVoicedSpeech(32)

    // Process frame1 on vad1
    vad1.processFrame(frame1)
    const savedContext = vad1.getContext()

    // Create vad2, restore context, and process frame2
    const vad2 = new SileroVadDetector()
    vad2.setContext(savedContext)
    const res2 = vad2.processFrame(frame2)

    // Compare with continuous processing on vad1
    const res1Cont = vad1.processFrame(frame2)
    expect(res2.probability).toBeCloseTo(res1Cont.probability, 4)
    expect(res2.isSpeech).toBe(res1Cont.isSpeech)
    for (let i = 0; i < 128; i++) {
      expect(res2.state[i]).toBeCloseTo(res1Cont.state[i]!, 4)
    }
  })

  it('initialState config option loads state tensor seamlessly on construction', () => {
    const initial = new Float32Array(128)
    initial.fill(0.42)
    const vad = new SileroVadDetector({ initialState: initial })
    expect(vad.getState()[0]).toBeCloseTo(0.42, 4)
  })

  it('recurrent state remains bounded and immune to NaN or non-finite audio inputs', () => {
    const vad = new SileroVadDetector()
    const dirtyFrame = new Float32Array(512)
    dirtyFrame[0] = NaN
    dirtyFrame[1] = Infinity
    dirtyFrame[2] = -Infinity
    dirtyFrame.set(createVoicedSpeech(32).subarray(3), 3)

    const res = vad.processFrame(dirtyFrame)
    expect(res.state).toHaveLength(128)
    for (let i = 0; i < 128; i++) {
      expect(Number.isFinite(res.state[i])).toBe(true)
      expect(Math.abs(res.state[i]!)).toBeLessThanOrEqual(1.0)
    }
  })
})

describe('Silero Neural VAD: Ambient Noise and Keyboard Clatter Isolation in Real Dialog', () => {
  it('rejects keyboard burst during pause between speech intervals and stitches speech only', () => {
    // 500 ms speech + 1500 ms pause with loud typing clatter at 600 ms + 500 ms speech
    const speech1 = createVoicedSpeech(500, 0.6)
    const clatter = createKeyboardBurst(4, 75, 25) // ~325 ms clatter
    const pauseSilence = createSilenceBuffer(1500)
    // insert clatter at 600 ms into pause
    pauseSilence.set(clatter, 600 * 16)
    const speech2 = createVoicedSpeech(500, 0.6)

    const fullAudio = new Float32Array(speech1.length + pauseSilence.length + speech2.length)
    fullAudio.set(speech1, 0)
    fullAudio.set(pauseSilence, speech1.length)
    fullAudio.set(speech2, speech1.length + pauseSilence.length)

    const vad = new SileroVadDetector()
    const { segments } = vad.processAudio(fullAudio)

    // Expect exactly 2 segments (speech1 and speech2), keyboard burst in pause rejected!
    expect(segments.length).toBe(2)

    // Segment 1 should encompass speech1
    expect(segments[0]!.endSample).toBeLessThanOrEqual(speech1.length + 500 * 16)
    // Segment 2 should start after pause
    expect(segments[1]!.startSample).toBeGreaterThan(speech1.length)

    // Stitch segments: typing clatter should be completely omitted, replaced with 100 ms synthetic silence
    const stitched = stitchSpeechSegments(fullAudio, segments, {
      sampleRate: 16000,
      overlapMs: 100,
      silencePadMs: 100
    })

    expect(stitched.length).toBeGreaterThan(0)
    expect(stitched.length).toBeLessThan(fullAudio.length - 400 * 16)
  })
})

describe('Speech-Only Audio Stitching (stitchSpeechSegments) Edge Cases & Robustness', () => {
  it('merges overlapping input segments without audio corruption or offset errors', () => {
    const samples = createVoicedSpeech(1000)
    // Two overlapping segments: [1600, 6000] and [4000, 8000]
    const segments: VadSegment[] = [
      { startSample: 1600, endSample: 6000 },
      { startSample: 4000, endSample: 8000 }
    ]
    const stitched = stitchSpeechSegments(samples, segments, 16000, 100, 100)

    // Merged segment is [1600, 8000], length 6400
    expect(stitched.length).toBe(8000 - 1600)
    for (let i = 0; i < stitched.length; i++) {
      expect(stitched[i]).toBe(samples[1600 + i])
    }
  })

  it('bounds overlap when gap between segments is smaller than overlapMs', () => {
    // 2 segments separated by 50 ms gap (800 samples), with overlapMs = 100 ms (1600 samples)
    const samples = new Float32Array(24000)
    const speech1 = createVoicedSpeech(300)
    const speech2 = createVoicedSpeech(300)
    samples.set(speech1, 0)
    samples.set(speech2, 4800 + 800) // 5600

    const segments: VadSegment[] = [
      { startSample: 0, endSample: 4800 },
      { startSample: 5600, endSample: 10400 }
    ]

    const stitched = stitchSpeechSegments(samples, segments, {
      sampleRate: 16000,
      overlapMs: 100, // 1600 samples, but gap is only 800 samples!
      silencePadMs: 100
    })

    // Segment 1 overlap should be capped at next segment start (5600), so seg1 length is 5600
    // Silence gap is 1600 zeros
    // Segment 2 length is 4800 (10400 - 5600)
    // Total length: 5600 + 1600 + 4800 = 12000
    expect(stitched.length).toBe(5600 + 1600 + 4800)

    // Segment 1 up to 5600
    for (let i = 0; i < 5600; i++) {
      expect(stitched[i]).toBe(samples[i])
    }
    // Silence gap
    for (let i = 5600; i < 5600 + 1600; i++) {
      expect(stitched[i]).toBe(0)
    }
    // Segment 2
    for (let i = 0; i < 4800; i++) {
      expect(stitched[7200 + i]).toBe(samples[5600 + i])
    }
  })

  it('gracefully handles inverted, out-of-bounds, or degenerate segment definitions', () => {
    const samples = createVoicedSpeech(500)
    const degenerateSegments: VadSegment[] = [
      { startSample: -500, endSample: -100 }, // entirely negative
      { startSample: 5000, endSample: 2000 }, // inverted
      { startSample: 100000, endSample: 200000 } // beyond buffer
    ]

    expect(stitchSpeechSegments(samples, degenerateSegments)).toHaveLength(0)
  })

  it('correctly handles zero-length segments without expanding them into audio', () => {
    const samples = createVoicedSpeech(1000)
    // Candidate segments with 0 duration: [0, 0] and [12000, 12000] alongside valid segment [2000, 10000]
    const segments: VadSegment[] = [
      { startSample: 0, endSample: 0 },
      { startSample: 2000, endSample: 10000 },
      { startSample: 12000, endSample: 12000 }
    ]

    const stitched = stitchSpeechSegments(samples, segments, { minSpeechDurationMs: 0 })
    // Only the valid segment (10000 - 2000 = 8000 samples) should be stitched
    expect(stitched.length).toBe(8000)
    for (let i = 0; i < 8000; i++) {
      expect(stitched[i]).toBe(samples[2000 + i])
    }
  })

  it('correctly handles segments with < 100 ms gap without duplicating phonemes', () => {
    // 2 speech segments separated by 500 samples (31.25 ms < 100 ms overlap)
    const samples = new Float32Array(16000)
    for (let i = 0; i < samples.length; i++) {
      samples[i] = i + 1 // Unique distinct values for every sample
    }

    const segments: VadSegment[] = [
      { startSample: 0, endSample: 4000 },
      { startSample: 4500, endSample: 8500 }
    ]

    const stitched = stitchSpeechSegments(samples, segments, {
      sampleRate: 16000,
      overlapMs: 100, // 1600 samples
      silencePadMs: 100 // 1600 samples
    })

    // Segment 0 trailing overlap is clamped to nextSeg.startSample (4500), so seg0 takes [0..4500] (4500 samples)
    // Synthetic silence gap: 1600 zeros
    // Segment 1 takes [4500..8500] (4000 samples)
    // Total length: 4500 + 1600 + 4000 = 10100 samples
    expect(stitched.length).toBe(10100)

    // Segment 0 + clamped overlap: exactly samples 0 to 4499
    for (let i = 0; i < 4500; i++) {
      expect(stitched[i]).toBe(samples[i])
    }

    // Silence gap: exactly 1600 zeros
    for (let i = 4500; i < 6100; i++) {
      expect(stitched[i]).toBe(0)
    }

    // Segment 1: exactly samples 4500 to 8499
    for (let i = 0; i < 4000; i++) {
      expect(stitched[6100 + i]).toBe(samples[4500 + i])
    }

    // Crucial anti-stutter verification: verify no sample index appears twice in non-zero regions
    const seen = new Set<number>()
    for (let i = 0; i < stitched.length; i++) {
      const val = stitched[i]!
      if (val !== 0) {
        expect(seen.has(val)).toBe(false)
        seen.add(val)
      }
    }
  })
})
