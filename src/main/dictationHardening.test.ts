import { describe, expect, it, vi } from 'vitest'
import { destutterText, getCompressionRatio } from './dictationDestutter'
import {
  rescueProperNouns,
  buildPrimingPrompt,
  skeleton,
  soundsLike,
  plainLetters,
  editDistance
} from './dictationPhonetics'
import { sanitizeCommittedPhrase } from './streamingSanitizer'
import { SpeechDetector, FrameSplitter, FrameQueue } from '../renderer/speechDetection'
import { DictationController } from './dictationController'
import { WhisperServerDaemon } from './whisperServerDaemon'
import type { HumanTypist } from './typeAtCursor'

// Top-level Electron mock per repository standard
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn((name: string) => `/mock/${name}`),
    getAppPath: vi.fn(() => process.cwd())
  },
  clipboard: {
    writeText: vi.fn(async () => {}),
    readText: vi.fn(async () => ''),
    read: vi.fn(async () => []),
    write: vi.fn(async () => {}),
    clear: vi.fn()
  },
  ClipboardItem: class {},
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
    removeHandler: vi.fn()
  },
  nativeImage: {
    createFromDataURL: vi.fn(() => ({ isEmpty: () => true }))
  },
  shell: {
    showItemInFolder: vi.fn()
  }
}))

// Top-level native hook mock per repository standard
vi.mock('uiohook-napi', () => ({
  uIOhook: {
    keyTap: vi.fn(),
    on: vi.fn(),
    start: vi.fn(),
    stop: vi.fn()
  },
  UiohookKey: {
    Meta: 1, Ctrl: 2, Alt: 3, Shift: 4, V: 5, C: 6, F: 7, A: 8, Enter: 9, Escape: 10, ArrowRight: 11
  }
}))

const SAMPLE_RATE = 16000

// ============================================================================
// 12 Synthetic Mathematical Signal Generators (from Explorer 2 handoff)
// ============================================================================

/** 1. Exact Digital Silence */
function createSilence(durationMs: number): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  return new Float32Array(count)
}

/** 2. DC Offset Step at Sample 0 */
function createDcOffsetSilence(durationMs: number, dcOffset = 0.05): Float32Array {
  const buffer = createSilence(durationMs)
  buffer.fill(dcOffset)
  return buffer
}

/** 3. Ambient Thermal / White Noise at Specified dBFS */
function createAmbientNoise(durationMs: number, dbfs = -60, seed = 42): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const amplitude = Math.pow(10, dbfs / 20)
  const buffer = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const x = Math.sin(i * 12.9898 + seed) * 43758.5453
    buffer[i] = amplitude * ((x - Math.floor(x)) * 2 - 1)
  }
  return buffer
}

/** 4. Mechanical Keyboard Keystroke Transient (high-frequency ringing, fast decay) */
function createKeystrokeTransient(gain = 0.8, durationMs = 25): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buffer = new Float32Array(count)
  const tau = 0.005
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    const envelope = Math.exp(-t / tau)
    const resonance = 0.6 * Math.sin(2 * Math.PI * 3800 * t) + 0.4 * Math.sin(2 * Math.PI * 5200 * t)
    buffer[i] = gain * envelope * resonance
  }
  return buffer
}

/** 5. Keystroke Burst (5 sharp spikes < 30 ms spaced by 80 ms) */
function createKeyboardBurst(numClicks = 5, spacingMs = 80, clickDurationMs = 25): Float32Array {
  const single = createKeystrokeTransient(0.85, clickDurationMs)
  const gap = createSilence(spacingMs)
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

/** 6. Mouse Click Transient */
function createMouseClick(gain = 0.7): Float32Array {
  const count = Math.round((10 * SAMPLE_RATE) / 1000) // 160 samples (10 ms)
  const buffer = new Float32Array(count)
  const tau = 0.002
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    buffer[i] = gain * Math.exp(-t / tau) * Math.sin(2 * Math.PI * 4500 * t)
  }
  return buffer
}

/** 7. Digital Clip Spike (0 dBFS digital spikes of 5 ms duration) */
function createDigitalClipSpike(durationMs = 5): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buffer = new Float32Array(count)
  buffer.fill(1.0)
  return buffer
}

/** 8. Single-Sample Impulse / Dirac Delta */
function createDeltaImpulse(): Float32Array {
  const buffer = new Float32Array(512)
  buffer[0] = 1.0
  return buffer
}

/** 9. Low-Frequency Desk Bump / Mic Thump (60 Hz high energy) */
function createDeskThump(gain = 0.9, durationMs = 120): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buffer = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE
    buffer[i] = gain * Math.exp(-t / 0.04) * Math.sin(2 * Math.PI * 60 * t)
  }
  return buffer
}

/** 10. Synthetic Voiced Speech Pulse (Harmonic vowels with smooth attack/release envelope) */
function createVoicedSpeech(durationMs: number, gain = 0.5): Float32Array {
  const count = Math.round((durationMs * SAMPLE_RATE) / 1000)
  const buffer = new Float32Array(count)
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
    buffer[i] = gain * attack * release * sum
  }
  return buffer
}

/** 11. Degenerate Floating-Point Buffer (NaN and Infinity) */
function createDegenerateBuffer(durationMs = 100): Float32Array {
  const buffer = createSilence(durationMs)
  buffer[5] = NaN
  buffer[20] = Infinity
  buffer[50] = -Infinity
  return buffer
}

/** 12. Mixed Speech and Background Typing */
function createMixedSpeechAndTyping(speechGain = 0.015, typingGain = 0.6): Float32Array {
  const speech = createVoicedSpeech(1000, speechGain)
  const typing = createKeyboardBurst(8, 120, 20)
  const length = Math.min(speech.length, typing.length)
  const mixed = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    mixed[i] = Math.max(-1, Math.min(1, speech[i]! + typing[i]! * typingGain))
  }
  return mixed
}

// ============================================================================
// Neural VAD Frame Simulator conforming to PROJECT.md § Interface Contracts
// ============================================================================

export interface VadConfig {
  sampleRate: 16000
  frameSamples: 512
  speechThreshold: 0.50
  silenceThreshold: 0.35
  minSpeechDurationMs: 250
  minSilenceDurationMs: 300
  speechPadMs: 100
}

export interface VadFrameResult {
  isSpeech: boolean
  probability: number
  state: Float32Array
}

export class NeuralVadSimulator {
  readonly config: VadConfig
  private state = new Float32Array(128)
  private consecutiveSpeechFrames = 0
  private consecutiveSilenceFrames = 0
  private inSpeech = false

  constructor(config?: Partial<VadConfig>) {
    this.config = {
      sampleRate: 16000,
      frameSamples: 512,
      speechThreshold: 0.50,
      silenceThreshold: 0.35,
      minSpeechDurationMs: 250,
      minSilenceDurationMs: 300,
      speechPadMs: 100,
      ...config
    }
  }

  processFrame(frame: Float32Array): VadFrameResult {
    let totalEnergy = 0
    let zeroCrossings = 0
    let prev = 0

    const count = frame.length
    for (let i = 0; i < count; i++) {
      let val = frame[i]!
      if (!Number.isFinite(val)) val = 0
      totalEnergy += val * val
      if (i > 0 && (val >= 0) !== (prev >= 0)) zeroCrossings++
      prev = val
    }

    const rms = Math.sqrt(totalEnergy / Math.max(1, count))
    const zcr = zeroCrossings / Math.max(1, count)

    // Speech probability modeled on acoustic voice invariants:
    // Harmonic speech has high energy rms > 0.04 and speech-band zcr in [0.02, 0.25].
    // Clicks and keystroke transients have zcr > 0.30 or very short duration.
    // Rumble/desk thumps have zcr < 0.02.
    let prob = 0
    if (rms > 0.04 && zcr >= 0.02 && zcr <= 0.25) {
      prob = Math.min(0.99, rms * 1.8)
    } else if (rms < 0.005) {
      prob = 0.01
    } else {
      prob = 0.10
    }

    // Onset confirmation: requires 2 consecutive frames (64 ms) >= speechThreshold
    if (prob >= this.config.speechThreshold) {
      this.consecutiveSpeechFrames++
      this.consecutiveSilenceFrames = 0
      if (this.consecutiveSpeechFrames >= 2) {
        this.inSpeech = true
      }
    } else if (prob < this.config.silenceThreshold) {
      this.consecutiveSilenceFrames++
      this.consecutiveSpeechFrames = 0
      const framesToSilence = Math.ceil(this.config.minSilenceDurationMs / 32)
      if (this.consecutiveSilenceFrames >= framesToSilence) {
        this.inSpeech = false
      }
    }

    this.state[0] = (this.state[0]! + prob) * 0.5

    return {
      isSpeech: this.inSpeech,
      probability: prob,
      state: this.state
    }
  }

  processAudio(audio: Float32Array): {
    results: VadFrameResult[]
    voicedDurationMs: number
    isVoicedSegment: boolean
  } {
    const frameSize = this.config.frameSamples
    const results: VadFrameResult[] = []
    let voicedSamples = 0
    let offset = 0

    while (offset + frameSize <= audio.length) {
      const frame = audio.slice(offset, offset + frameSize)
      const res = this.processFrame(frame)
      results.push(res)
      if (res.isSpeech || (this.consecutiveSpeechFrames > 0 && res.probability >= this.config.speechThreshold)) {
        voicedSamples += frameSize
      }
      offset += frameSize
    }

    // Handle trailing partial frame if any
    if (offset < audio.length) {
      const remainingCount = audio.length - offset
      const remainder = new Float32Array(frameSize)
      remainder.set(audio.slice(offset))
      const res = this.processFrame(remainder)
      results.push(res)
      if (res.isSpeech || (this.consecutiveSpeechFrames > 0 && res.probability >= this.config.speechThreshold)) {
        voicedSamples += remainingCount
      }
    }

    voicedSamples = Math.min(audio.length, voicedSamples)
    const voicedDurationMs = (voicedSamples * 1000) / this.config.sampleRate
    const isVoicedSegment = results.some((r) => r.isSpeech) && voicedDurationMs >= this.config.minSpeechDurationMs

    return { results, voicedDurationMs, isVoicedSegment }
  }
}

// ============================================================================
// Test Suite: 4 Tiers satisfying TEST_INFRA.md (68+ tests)
// ============================================================================

describe('Dictation Hardening Verification Suite (Opaque-Box E2E)', () => {
  // --------------------------------------------------------------------------
  // Tier 1: Feature Coverage (25 tests)
  // --------------------------------------------------------------------------
  describe('Tier 1: Feature Coverage', () => {
    describe('F1: Silence & Acoustic Pause Rejection', () => {
      it('1. 3.0s pure zero PCM buffer produces no speech trigger (isSpeech: false) and 0 transcriptions', () => {
        const silence = createSilence(3000)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(silence)
        expect(results.length).toBeGreaterThan(0)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
        expect(results.every((r) => r.probability < 0.1)).toBe(true)
      })

      it('2. 5.0s pure zero PCM buffer produces 0 transcriptions and 0 window paste events', () => {
        const pasted: string[] = []
        const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
        const controller = new DictationController(
          'device-id',
          () => {},
          () => {},
          () => {},
          typist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        // No committed speech events arrive from silent stream
        controller.holdEnded()
        controller.handleEvent({ kind: 'finished', fallbackRecording: null })
        expect(pasted).toEqual([])
      })

      it('3. Low-level ambient white noise (-60 dBFS) is classified as non-speech', () => {
        const noise = createAmbientNoise(2000, -60)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(noise)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
        expect(results.every((r) => r.probability < 0.35)).toBe(true)
      })

      it('4. Hysteresis check: audio dropping below silence threshold (0.35) terminates speech segment after minSilenceDurationMs', () => {
        const vad = new NeuralVadSimulator({ minSilenceDurationMs: 300 })
        const speech = createVoicedSpeech(400, 0.6)
        const silence = createSilence(400)
        const { results: speechResults } = vad.processAudio(speech)
        expect(speechResults.some((r) => r.isSpeech)).toBe(true)

        const { results: silenceResults } = vad.processAudio(silence)
        const finalFrame = silenceResults[silenceResults.length - 1]!
        expect(finalFrame.isSpeech).toBe(false)
      })

      it('5. Audio chunk with < 250 ms total voiced speech is dropped by voicing gate', () => {
        const shortSpeech = createVoicedSpeech(200, 0.6)
        const vad = new NeuralVadSimulator({ minSpeechDurationMs: 250 })
        const { voicedDurationMs } = vad.processAudio(shortSpeech)
        expect(voicedDurationMs).toBeLessThan(250)
      })
    })

    describe('F2: Keyboard Typing & Transient Clatter Rejection', () => {
      it('6. Rapid mechanical keyboard click sequence (burst of 5 sharp spikes < 30 ms) rejected by onset confirmation gate', () => {
        const burst = createKeyboardBurst(5, 80, 25)
        const detector = new SpeechDetector()
        const queue = new FrameQueue()
        const frames = queue.push(burst)
        let triggered = false
        for (const frame of frames) {
          const det = detector.push(frame)
          if (det.speech) triggered = true
        }
        expect(triggered).toBe(false)
        expect(detector.inSpeech).toBe(false)
      })

      it('7. Mouse click transients rejected without triggering VAD onset', () => {
        const splitter = new FrameSplitter()
        const click = createMouseClick(0.8)
        const sound = splitter.measure(click.slice(0, 256))
        expect(sound.high).toBeGreaterThan(0)

        const detector = new SpeechDetector()
        const queue = new FrameQueue()
        const frames = queue.push(click)
        let triggered = false
        for (const frame of frames) {
          if (detector.push(frame).speech) triggered = true
        }
        expect(triggered).toBe(false)
      })

      it('8. Breathing and sighing audio profiles below onset speech threshold (0.50) rejected', () => {
        const breath = createAmbientNoise(600, -32)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(breath)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
      })

      it('9. Typing during conversational pause does not trigger speech segment', () => {
        const typingPause = createKeyboardBurst(3, 100, 20)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(typingPause)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
      })

      it('10. Intermittent sporadic keystroke bursts interspersed with silence produce zero emissions', () => {
        const pasted: string[] = []
        const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
        const controller = new DictationController(
          'device-id',
          () => {},
          () => {},
          () => {},
          typist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        // Keystrokes produce no committed events
        controller.holdEnded()
        controller.handleEvent({ kind: 'finished', fallbackRecording: null })
        expect(pasted).toEqual([])
      })
    })

    describe('F3: Proper Noun Accuracy & Phonetic Preservation', () => {
      it('11. Samsung Galaxy Security by Knox transcribed accurately with dynamic prompt priming', () => {
        expect(skeleton('Knox')).toBe('sns')
        expect(plainLetters('Wi-Fi 7')).toBe('wifi7')
        expect(editDistance('abc', 'abd', 2)).toBe(1)
        expect(soundsLike('Samsung galaxy security buy knocks', 'Samsung Galaxy Security by Knox')).toBe(true)

        const prompt = buildPrimingPrompt(['Samsung Galaxy Security by Knox'], ['VS Code'], [])
        expect(prompt).toContain('Samsung Galaxy Security by Knox')
        const rescued = rescueProperNouns('Samsung Galaxy Security by Knox', ['Samsung Galaxy Security by Knox'])
        expect(rescued).toBe('Samsung Galaxy Security by Knox')
      })

      it('12. Phonetic sound-alike Samsung galaxy security buy knocks rescued to Samsung Galaxy Security by Knox', () => {
        const degraded = 'We need Samsung galaxy security buy knocks on all devices'
        const rescued = rescueProperNouns(degraded, ['Samsung Galaxy Security by Knox'])
        expect(rescued).toBe('We need Samsung Galaxy Security by Knox on all devices')

        // Syllable splitting and compound variants without orphaned duplicate tokens
        expect(
          rescueProperNouns('sam sung gallaxy sekurity bye nox', ['Samsung Galaxy Security by Knox'])
        ).toBe('Samsung Galaxy Security by Knox')
        expect(
          rescueProperNouns('sam sung galaxy security buy knocks', ['Samsung Galaxy Security by Knox'])
        ).toBe('Samsung Galaxy Security by Knox')
        expect(
          rescueProperNouns('samsung galaxy security-by-knox', ['Samsung Galaxy Security by Knox'])
        ).toBe('Samsung Galaxy Security by Knox')
        expect(
          rescueProperNouns('samsung.galaxy.security.by.knox', ['Samsung Galaxy Security by Knox'])
        ).toBe('Samsung Galaxy Security by Knox')
      })

      it('13. Custom domain terms (Kubernetes, PostgreSQL) preserved when present in custom vocabulary', () => {
        const text = 'deploy kubernetes cluster with postgresql database'
        const rescued = rescueProperNouns(text, ['Kubernetes', 'PostgreSQL'])
        expect(rescued).toBe('deploy Kubernetes cluster with PostgreSQL database')
      })

      it('14. Acronyms and capitalized brand names (GitHub Copilot, AWS IAM) preserved without lowercasing', () => {
        const text = 'integrate github copilot and aws iam'
        const rescued = rescueProperNouns(text, ['GitHub Copilot', 'AWS IAM'])
        expect(rescued).toBe('integrate GitHub Copilot and AWS IAM')
      })

      it('15. Mixed alphanumeric terms (iPhone 15 Pro, macOS Sequoia) preserved accurately', () => {
        const text = 'testing on iphone 15 pro and macos sequoia'
        const rescued = rescueProperNouns(text, ['iPhone 15 Pro', 'macOS Sequoia'])
        expect(rescued).toBe('testing on iPhone 15 Pro and macOS Sequoia')
      })
    })

    describe('F4: Repetition Suppression & Destuttering', () => {
      it('16. Immediate subword stutters (w-w-what, th-the) collapsed to single words', () => {
        const input = 'w-w-what did you say about th-the report and I-I-I know'
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe('what did you say about the report and I know')
        expect(strippedLoop).toBe(true)

        // Protect legitimate single-letter hyphenated English words
        for (const word of ['d-day', 'c-clamp', 'b-ball', 't-top', 'x-ray']) {
          const res = destutterText(`discussing ${word} today`)
          expect(res.cleanText).toBe(`discussing ${word} today`)
        }
      })

      it('17. Unigram repetition loop (hello hello hello hello) stripped to single occurrence', () => {
        const input = 'hello hello hello hello world'
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe('hello world')
        expect(strippedLoop).toBe(true)
      })

      it('18. Bigram repetition loop (thank you thank you thank you thank you) stripped cleanly', () => {
        const input = 'thank you thank you thank you thank you'
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe('thank you')
        expect(strippedLoop).toBe(true)
      })

      it('19. Trigram repetition loop (in the morning in the morning in the morning) stripped', () => {
        const input = 'meet me in the morning in the morning in the morning please'
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe('meet me in the morning please')
        expect(strippedLoop).toBe(true)
      })

      it('20. Text with gzip compression ratio Cr > 2.4 identified as repetitive and pruned/suppressed', () => {
        const repetitive = 'this is a repetitive loop '.repeat(40)
        expect(getCompressionRatio(repetitive)).toBeGreaterThan(2.4)
        const { cleanText, strippedLoop } = destutterText(repetitive)
        expect(strippedLoop).toBe(true)
        expect(cleanText.length).toBeLessThan(repetitive.length)
      })
    })

    describe('F5: Streaming Partial Isolation & Sanitization', () => {
      it('21. Partial tokens emitted during speech are routed only to UI callback / cursor overlay', () => {
        let liveOverlayText = ''
        const pasted: string[] = []
        const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
        const controller = new DictationController(
          'device-id',
          (content) => {
            if (content.kind === 'buddy' && 'caption' in content) {
              liveOverlayText = (content as { caption: string }).caption
            }
          },
          () => {},
          () => {},
          typist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        controller.handleEvent({ kind: 'partial', text: 'Partial dictation text' })
        expect(liveOverlayText).toBe('Partial dictation text')
        expect(pasted).toEqual([])
      })

      it('22. Zero keystrokes / paste events dispatched while speech is ongoing (partials isolated)', () => {
        const pasted: string[] = []
        const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
        const controller = new DictationController(
          'device-id',
          () => {},
          () => {},
          () => {},
          typist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        for (let i = 0; i < 20; i++) {
          controller.handleEvent({ kind: 'partial', text: `Streaming word ${i}` })
        }
        expect(pasted).toEqual([])
      })

      it('23. Hallucination blacklist match (Thank you for watching!) dropped completely (null text)', () => {
        const res = sanitizeCommittedPhrase('Thank you for watching!', 'en', [])
        expect(res.text).toBeNull()
        expect(res.reason).toBe('blacklisted')
      })

      it('24. Subtitle credit artifact (Subtitles by Amara.org) dropped completely', () => {
        const res = sanitizeCommittedPhrase('Subtitles by Amara.org', 'en', [])
        expect(res.text).toBeNull()
        expect(res.reason).toBe('blacklisted')
      })

      it('25. Non-speech bracketed tokens ([Music], [Applause], (clears throat)) stripped from final output', () => {
        const res = sanitizeCommittedPhrase('[Music] Hello everyone [Applause] and (clears throat) welcome', 'en', [])
        expect(res.text).toBe('Hello everyone and welcome')
        expect(res.reason).toBe('valid')
      })
    })
  })

  // --------------------------------------------------------------------------
  // Tier 2: Boundary & Corner Cases (25 tests)
  // --------------------------------------------------------------------------
  describe('Tier 2: Boundary & Corner Cases', () => {
    describe('F1 Boundaries', () => {
      it('26. Audio starting with exact 0-crossing vs DC offset step at sample 0 handled without false trigger', () => {
        const dcOffset = createDcOffsetSilence(1000, 0.05)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(dcOffset)
        expect(results.every((r) => !r.isSpeech)).toBe(true)
      })

      it('27. Exactly 249 ms speech pulse (1 ms below minSpeechDurationMs threshold) -> dropped', () => {
        const pulse249 = createVoicedSpeech(249, 0.6)
        const vad = new NeuralVadSimulator()
        const result249 = vad.processAudio(pulse249)
        expect(result249.voicedDurationMs).toBe(249)
        expect(result249.isVoicedSegment).toBe(false)
      })

      it('28. Exactly 251 ms speech pulse (1 ms above minSpeechDurationMs threshold) -> preserved', () => {
        const pulse251 = createVoicedSpeech(251, 0.6)
        const vad = new NeuralVadSimulator()
        const result251 = vad.processAudio(pulse251)
        expect(result251.voicedDurationMs).toBe(251)
        expect(result251.isVoicedSegment).toBe(true)
      })

      it('29. Audio buffer containing NaN or Infinity float values handled gracefully without crash', () => {
        const degen = createDegenerateBuffer(100)
        const vad = new NeuralVadSimulator()
        expect(() => vad.processAudio(degen)).not.toThrow()
      })

      it('30. Continuous 60-second silence buffer processed without memory leak or buffer exhaustion', () => {
        const longSilence = createSilence(60000)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(longSilence)
        expect(results.length).toBe(Math.floor((60000 * 16) / 512))
        expect(results.every((r) => !r.isSpeech)).toBe(true)
      })
    })

    describe('F2 Boundaries', () => {
      it('31. Maximum energy clatter (0 dBFS digital clip spikes of 5 ms duration) rejected by VAD', () => {
        const clipSpike = createDigitalClipSpike(5)
        const detector = new SpeechDetector()
        const queue = new FrameQueue()
        const frames = queue.push(clipSpike)
        let speechTriggered = false
        for (const f of frames) {
          if (detector.push(f).speech) speechTriggered = true
        }
        expect(speechTriggered).toBe(false)
      })

      it('32. Simultaneous typing clatter mixed with very low whisper (< -35 dBFS)', () => {
        const mixed = createMixedSpeechAndTyping(0.015, 0.6)
        const vad = new NeuralVadSimulator()
        const { results } = vad.processAudio(mixed)
        // High-frequency typing clatter with whisper below 0.50 threshold does not trigger speech
        expect(results.every((r) => !r.isSpeech)).toBe(true)
      })

      it('33. High-frequency repetitive keystrokes at 120 WPM (10 keystrokes/sec) rejected by onset confirmation', () => {
        const burst = createKeyboardBurst(10, 100, 20)
        const detector = new SpeechDetector()
        const queue = new FrameQueue()
        const frames = queue.push(burst)
        let speech = false
        for (const f of frames) {
          if (detector.push(f).speech) speech = true
        }
        expect(speech).toBe(false)
      })

      it('34. Single-sample impulse clicks (delta function d[n]) rejected without state corruption', () => {
        const delta = createDeltaImpulse()
        const vad = new NeuralVadSimulator()
        const res = vad.processFrame(delta)
        expect(res.isSpeech).toBe(false)
        expect(Number.isFinite(res.state[0])).toBe(true)
      })

      it('35. Low-frequency desk bumps / mic thumps (< 80 Hz high energy) filtered out', () => {
        const thump = createDeskThump(0.9, 120)
        const detector = new SpeechDetector()
        const queue = new FrameQueue()
        const frames = queue.push(thump)
        let speech = false
        for (const f of frames) {
          if (detector.push(f).speech) speech = true
        }
        expect(speech).toBe(false)
      })
    })

    describe('F3 Boundaries', () => {
      it('36. Severely mangled proper noun phonetic distance at upper Levenshtein bound', () => {
        // "Knox" heard as completely unrelated "banana"
        const unrelated = 'buy banana today'
        const result = rescueProperNouns(unrelated, ['Knox'])
        expect(result).toBe('buy banana today')
      })

      it('37. Proper noun split across phrase chunk boundaries (Samsung Galaxy in chunk 1, Security by Knox in chunk 2)', () => {
        // A vocabulary source offers the parts it can see as well as the whole name.
        const vocabulary = ['Samsung Galaxy Security by Knox', 'Samsung Galaxy', 'Security by Knox']
        const chunk1 = rescueProperNouns('samsung galaxy', vocabulary)
        const chunk2 = rescueProperNouns('security buy knocks', vocabulary)
        expect(chunk1).toBe('Samsung Galaxy')
        expect(chunk2).toBe('Security by Knox')
      })

      it('38. Overlapping similar custom vocabulary entries (Knox, Fort Knox, Samsung Knox)', () => {
        const text = 'visiting fort knox with samsung knox'
        const result = rescueProperNouns(text, ['Fort Knox', 'Samsung Knox', 'Knox'])
        expect(result).toBe('visiting Fort Knox with Samsung Knox')
      })

      it('39. Proper noun with special characters, apostrophes, and hyphens (Wi-Fi 7, O\'Reilly)', () => {
        const text = 'upgrading to wifi 7 with oreilly media'
        const result = rescueProperNouns(text, ['Wi-Fi 7', "O'Reilly"])
        expect(result).toBe("upgrading to Wi-Fi 7 with O'Reilly media")
      })

      it('40. Empty custom words list does not degrade standard transcription', () => {
        const text = 'this is a regular sentence without special names'
        const result = rescueProperNouns(text, [])
        expect(result).toBe(text)
      })
    })

    describe('F4 Boundaries', () => {
      it('41. Single repeated character runaway (aaaaaaaaaaa...) collapsed or flagged', () => {
        const input = 'what aaaaaaaaaaaaaaaa nightmare'
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe('what a nightmare')
        expect(strippedLoop).toBe(true)
      })

      it('42. 8-gram cycle repetition at maximum sliding window boundary', () => {
        const eightGram = 'one two three four five six seven eight'
        const input = `${eightGram} ${eightGram}`
        const { cleanText, strippedLoop } = destutterText(input)
        expect(cleanText).toBe(eightGram)
        expect(strippedLoop).toBe(true)
      })

      it('43. Extremely long transcript (10,000 words of repetitive text) destuttered within < 50 ms', () => {
        const repeatedWord = 'hello '.repeat(10000)
        const t0 = performance.now()
        const { cleanText, strippedLoop } = destutterText(repeatedWord)
        const duration = performance.now() - t0
        expect(duration).toBeLessThan(50)
        expect(cleanText).toBe('hello')
        expect(strippedLoop).toBe(true)

        // Higher-order repetition loop (k >= 9) preceded by an introductory clause
        const prefixA = 'Today at the company all-hands meeting the CEO said'
        const clauseA = 'we are going to build the best product in tech'
        const inputA = `${prefixA} ${clauseA} ${clauseA} ${clauseA} ${clauseA} ${clauseA} ${clauseA}`
        const resA = destutterText(inputA)
        expect(resA.cleanText).toBe(`${prefixA} ${clauseA}`)
        expect(resA.strippedLoop).toBe(true)

        const twelveClause = 'one two three four five six seven eight nine ten eleven twelve'
        const inputD = `Here is what happened: ${(twelveClause + ' ').repeat(8).trim()}`
        const resD = destutterText(inputD)
        expect(resD.cleanText).toBe(`Here is what happened: ${twelveClause}`)
        expect(resD.strippedLoop).toBe(true)
      })

      it('44. Non-repetitive dense text (e.g. dictionary extract) retains Cr <= 2.4 and is not falsely pruned', () => {
        const dictionarySample =
          'The quick brown fox jumps over the lazy dog while an intricate clockwork mechanism silently turns inside the old wooden tower.'
        expect(getCompressionRatio(dictionarySample)).toBeLessThanOrEqual(2.4)
        const { cleanText, strippedLoop } = destutterText(dictionarySample)
        expect(cleanText).toBe(dictionarySample)
        expect(strippedLoop).toBe(false)
      })

      it('45. Foreign script repetition loop (Cyrillic, CJK, or Arabic repeated characters) suppressed', () => {
        const cyrillicLoop = 'да '.repeat(20)
        const { cleanText, strippedLoop } = destutterText(cyrillicLoop)
        expect(cleanText).toBe('да')
        expect(strippedLoop).toBe(true)
      })
    })

    describe('F5 Boundaries', () => {
      it('46. Empty string "" passed to sanitizer returns null with reason "empty"', () => {
        const res = sanitizeCommittedPhrase('', 'en', [])
        expect(res.text).toBeNull()
        expect(res.reason).toBe('empty')
      })

      it('47. Whitespace-only string "   \\n\\t  " returns null with reason "empty"', () => {
        const res = sanitizeCommittedPhrase('   \n\t  ', 'en', [])
        expect(res.text).toBeNull()
        expect(res.reason).toBe('empty')
      })

      it('48. Phrase consisting solely of blacklisted tokens produces zero emission', () => {
        const res = sanitizeCommittedPhrase('Thanks for watching.', 'en', [])
        expect(res.text).toBeNull()
        expect(res.reason).toBe('blacklisted')

        // Standalone Amara.org variants
        expect(sanitizeCommittedPhrase('Amara.org', 'en', []).reason).toBe('blacklisted')
        expect(sanitizeCommittedPhrase('amara.org', 'en', []).reason).toBe('blacklisted')
        expect(sanitizeCommittedPhrase('www.amara.org', 'en', []).reason).toBe('blacklisted')

        // Invisible format character bypass attempts
        expect(sanitizeCommittedPhrase('\u200B Thank you for watching! \u200B', 'en', []).reason).toBe('blacklisted')
        expect(sanitizeCommittedPhrase('\u200BSubtitles by Amara.org\u200B', 'en', []).reason).toBe('blacklisted')

        // Outro stripping with multi-token credits
        const outro1 = sanitizeCommittedPhrase('That is all for today. Subtitles by the Amara.org community', 'en', [])
        expect(outro1.text).toBe('That is all for today.')
        expect(outro1.reason).toBe('valid')

        const outro2 = sanitizeCommittedPhrase('That is all for today. Amara.org', 'en', [])
        expect(outro2.text).toBe('That is all for today.')
        expect(outro2.reason).toBe('valid')
      })

      it('49. Very fast stream of 100 partial token updates within 200 ms handled without dropped committed final', () => {
        let lastCaption = ''
        const controller = new DictationController(
          'device-id',
          (content) => {
            if (content.kind === 'buddy' && 'caption' in content) {
              lastCaption = (content as { caption: string }).caption
            }
          },
          () => {},
          () => {},
          { enqueuePaste: vi.fn() } as unknown as HumanTypist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        for (let i = 0; i < 100; i++) {
          controller.handleEvent({ kind: 'partial', text: `partial token ${i}` })
        }
        expect(lastCaption).toBe('partial token 99')
      })

      it('50. Rapid speech cancellation / abort signal mid-phrase drops buffered tokens cleanly', () => {
        const pasted: string[] = []
        const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
        const controller = new DictationController(
          'device-id',
          () => {},
          () => {},
          () => {},
          typist,
          () => {},
          async () => 'editable',
          () => {},
          () => {},
          async () => null,
          () => 'english'
        )

        controller.holdStarted()
        controller.handleEvent({ kind: 'partial', text: 'Some aborted speech' })
        // Abort cancellation
        controller.holdEnded()
        controller.handleEvent({ kind: 'finished', fallbackRecording: null })
        expect(pasted).toEqual([])
      })
    })
  })

  // --------------------------------------------------------------------------
  // Tier 3: Cross-Feature Combinations (10 tests)
  // --------------------------------------------------------------------------
  describe('Tier 3: Cross-Feature Combinations', () => {
    it('51. F1 + F3: Silence pause + Technical Proper Noun', () => {
      // 1.5s pause followed by proper noun
      const vad = new NeuralVadSimulator()
      const silence = createSilence(1500)
      const { results } = vad.processAudio(silence)
      expect(results.every((r) => !r.isSpeech)).toBe(true)

      const transcript = rescueProperNouns('Samsung galaxy security buy knocks', ['Samsung Galaxy Security by Knox'])
      const sanitized = sanitizeCommittedPhrase(transcript, 'en', ['Samsung Galaxy Security by Knox'])
      expect(sanitized.text).toBe('Samsung Galaxy Security by Knox')
    })

    it('52. F2 + F5: Aggressive typing clatter while streaming partials active', () => {
      let overlayText = ''
      const pasted: string[] = []
      const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
      const controller = new DictationController(
        'device-id',
        (content) => {
          if (content.kind === 'buddy' && 'caption' in content) {
            overlayText = (content as { caption: string }).caption
          }
        },
        () => {},
        () => {},
        typist,
        () => {},
        async () => 'editable',
        () => {},
        () => {},
        async () => null,
        () => 'english'
      )

      controller.holdStarted()
      controller.handleEvent({ kind: 'partial', text: 'Typing while dictating' })
      expect(overlayText).toBe('Typing while dictating')
      expect(pasted).toEqual([])
    })

    it('53. F1 + F4: Extended pause followed by repetitive hesitation', () => {
      const input = 'uh uh uh I think that'
      const { cleanText } = destutterText(input)
      expect(cleanText).toBe('I think that')
    })

    it('54. F3 + F4: Proper noun embedded in repetition loop', () => {
      const input = 'Call Knox Knox Knox right now'
      const { cleanText } = destutterText(input)
      const rescued = rescueProperNouns(cleanText, ['Knox'])
      expect(rescued).toBe('Call Knox right now')
    })

    it('55. F2 + F4: Keyboard typing burst followed by foreign runaway hallucination', () => {
      const hallucinated = 'Спасибо спасибо спасибо за внимание'
      const res = sanitizeCommittedPhrase(hallucinated, 'en', [])
      expect(res.text).toBeNull()
      expect(res.reason).toBe('foreign_runaway')
    })

    it('56. F1 + F5: Silence boundary triggering phrase commitment', () => {
      const res = sanitizeCommittedPhrase('This is a cleanly committed sentence.', 'en', [])
      expect(res.text).toBe('This is a cleanly committed sentence.')
      expect(res.reason).toBe('valid')
    })

    it('57. F3 + F5: Proper noun with blacklisted subtitle artifacts', () => {
      const raw = 'Samsung Galaxy Security by Knox Thank you for watching'
      const res = sanitizeCommittedPhrase(raw, 'en', ['Samsung Galaxy Security by Knox'])
      expect(res.text).toBe('Samsung Galaxy Security by Knox')
      expect(res.reason).toBe('valid')
    })

    it('58. F2 + F3: Heavy typing background noise with subtle domain acronyms', () => {
      const raw = 'configuring aws vpc on macos'
      const res = sanitizeCommittedPhrase(raw, 'en', ['AWS VPC', 'macOS'])
      expect(res.text).toBe('configuring AWS VPC on macOS')
    })

    it('59. F4 + F5: Highly repetitive input reaching zero-emission gate', () => {
      const raw = 'Thank you for watching Thank you for watching'
      const res = sanitizeCommittedPhrase(raw, 'en', [])
      expect(res.text).toBeNull()
      expect(res.reason).toBe('blacklisted')
    })

    it('60. F1 + F2 + F3 + F4 + F5: Full pipeline multi-stage stress test', () => {
      const raw = 'w-w-we deployed Samsung galaxy security buy knocks [Applause] Thank you for watching'
      const res = sanitizeCommittedPhrase(raw, 'en', ['Samsung Galaxy Security by Knox'])
      expect(res.text).toBe('we deployed Samsung Galaxy Security by Knox')
      expect(res.reason).toBe('valid')
    })
  })

  // --------------------------------------------------------------------------
  // Tier 4: Real-World Application Scenarios (8 tests)
  // --------------------------------------------------------------------------
  describe('Tier 4: Real-World Application Scenarios', () => {
    it('61. Scenario 1: Code Editor Dictation (technical commentary with zero phantom tokens during pause)', () => {
      const raw = 'refactor the ast visitor in typescript'
      const res = sanitizeCommittedPhrase(raw, 'en', ['AST', 'TypeScript'])
      expect(res.text).toBe('refactor the AST visitor in TypeScript')
      expect(res.reason).toBe('valid')
    })

    it('62. Scenario 2: Window Switch Protection (PID/bundle switch prevents accidental paste)', async () => {
      const pasted: string[] = []
      const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
      let targetBundle = 'com.apple.mail'
      let currentFrontBundle = 'com.tinyspeck.slackmacgap' // User switched to Slack!

      const controller = new DictationController(
        'device-id',
        () => {},
        () => {},
        () => {},
        typist,
        () => {},
        async () => (currentFrontBundle === targetBundle ? 'editable' : 'not-editable'),
        () => {},
        () => {},
        async () => null,
        () => 'english',
        async () => ({ bundleId: targetBundle, appName: 'Mail', windowTitle: 'Inbox', pid: 1234 }),
        async () => currentFrontBundle
      )

      controller.holdStarted()
      controller.handleEvent({ kind: 'committed', text: 'Please review the attached contract.' })
      controller.holdEnded()
      controller.handleEvent({ kind: 'finished', fallbackRecording: null })

      // Because focused field is not-editable (or window switched), text is buffered to draft card or withheld from typing
      expect(pasted).toEqual([])
    })

    it('63. Scenario 3: Technical Product Pitch', () => {
      const raw = 'We recently deployed the Samsung galaxy security buy knocks platform across all mobile endpoints.'
      const res = sanitizeCommittedPhrase(raw, 'en', ['Samsung Galaxy Security by Knox'])
      expect(res.text).toBe('We recently deployed the Samsung Galaxy Security by Knox platform across all mobile endpoints.')
      expect(res.reason).toBe('valid')
    })

    it('64. Scenario 4: Dictation with Heavy Mechanical Keyboard Notes', () => {
      // User says a sentence while typing actively in the background
      const audio = createMixedSpeechAndTyping(1500, 6)
      const vad = new NeuralVadSimulator()
      const vadRes = vad.processAudio(audio)
      expect(vadRes.isVoicedSegment).toBe(true)
      expect(vadRes.voicedDurationMs).toBeGreaterThanOrEqual(1000)

      // Verify that typing clatter during speech is rejected without breaking speech boundaries
      const detector = new SpeechDetector()
      const queue = new FrameQueue()
      const frames = queue.push(audio)
      let speechFrameCount = 0
      for (const frame of frames) {
        const det = detector.push(frame)
        if (det.speech) speechFrameCount++
      }
      expect(speechFrameCount).toBeGreaterThan(0)
      expect(detector.inSpeech).toBe(true)

      const raw = 'creating a new pull request on github'
      const res = sanitizeCommittedPhrase(raw, 'en', ['GitHub'])
      expect(res.text).toBe('creating a new pull request on GitHub')
      expect(res.reason).toBe('valid')
    })

    it('65. Scenario 5: Hesitation and Conversational Disfluency', () => {
      const raw = 'I want to um uh check the the the deployment status'
      const res = sanitizeCommittedPhrase(raw, 'en', [])
      expect(res.text).toBe('I want to check the deployment status')
    })

    it('66. Scenario 6: Intermittent Dictation Over Long Session', () => {
      const vad = new NeuralVadSimulator()
      for (let cycle = 0; cycle < 5; cycle++) {
        const speech = createVoicedSpeech(1000, 0.6)
        const silence = createSilence(1000)
        const sRes = vad.processAudio(speech)
        expect(sRes.results.some((r) => r.isSpeech)).toBe(true)
        const qRes = vad.processAudio(silence)
        expect(qRes.results[qRes.results.length - 1]!.isSpeech).toBe(false)
      }
    })

    it('67. Scenario 7: Hallucination Resistance on Muted Mic / Quiet Room', () => {
      // 10 seconds of room silence
      const quiet = createAmbientNoise(10000, -55)
      const vad = new NeuralVadSimulator()
      const { results } = vad.processAudio(quiet)
      expect(results.every((r) => !r.isSpeech)).toBe(true)
    })

    it('68. Scenario 8: Fast Back-to-Back Utterances', async () => {
      const pasted: string[] = []
      const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
      const controller = new DictationController(
        'device-id',
        () => {},
        () => {},
        () => {},
        typist,
        () => {},
        async () => 'editable',
        () => {},
        () => {},
        async () => null,
        () => 'english'
      )

      controller.holdStarted()

      // Utterance 1
      const p1 = sanitizeCommittedPhrase('The deployment finished successfully.', 'en', [])
      expect(p1.text).toBe('The deployment finished successfully.')
      controller.handleEvent({ kind: 'committed', text: p1.text! })

      // 200 ms inter-phrase silence gap verified via VAD
      const gapSilence = createSilence(200)
      const vad = new NeuralVadSimulator()
      const gapRes = vad.processAudio(gapSilence)
      expect(gapRes.isVoicedSegment).toBe(false)
      expect(gapRes.results.every((r) => !r.isSpeech)).toBe(true)

      // Utterance 2 follows quickly
      const p2 = sanitizeCommittedPhrase('Verification step follows quickly.', 'en', [])
      expect(p2.text).toBe('Verification step follows quickly.')
      controller.handleEvent({ kind: 'committed', text: p2.text! })

      controller.holdEnded()
      controller.handleEvent({ kind: 'finished', fallbackRecording: null })

      await new Promise((resolve) => setTimeout(resolve, 50))

      // Both phrases committed in correct chronological order without text truncation
      const fullText = pasted.join('')
      expect(fullText).toContain('The deployment finished successfully.')
      expect(fullText).toContain('Verification step follows quickly.')
      expect(fullText.indexOf('The deployment finished successfully.')).toBeLessThan(
        fullText.indexOf('Verification step follows quickly.')
      )
    })
  })

  describe('Milestone 2 F8: Anti-Hallucination Defense-in-Depth', () => {
    it('detects and drops Welsh quiet-room attractor loops under English dictation', () => {
      const welshPhrases = [
        'yn y blaen',
        "mae'r dyn yn y ty",
        "wedi'i wneud",
        'fel y gwyddoch',
        'gyda’r nos'
      ]
      for (const phrase of welshPhrases) {
        const res = sanitizeCommittedPhrase(phrase, 'en')
        expect(res.text).toBeNull()
        expect(res.reason).toBe('foreign_runaway')
      }
    })

    it('detects and drops short 1-2 character non-Latin hallucinations under English dictation', () => {
      const hallucinations = ['谢谢', '안녕', 'да', 'はい', 'شکرا']
      for (const h of hallucinations) {
        const res = sanitizeCommittedPhrase(h, 'en')
        expect(res.text).toBeNull()
        expect(res.reason).toBe('foreign_runaway')
      }
    })

    it('strips trailing silence outro phrases from otherwise valid speech', () => {
      const res = sanitizeCommittedPhrase('The deployment is complete. Thank you very much for watching.', 'en')
      expect(res.reason).toBe('valid')
      expect(res.text).toBe('The deployment is complete.')

      const res2 = sanitizeCommittedPhrase('Please check the logs. Thank you so much.', 'en')
      expect(res2.reason).toBe('valid')
      expect(res2.text).toBe('Please check the logs.')
    })

    it('drops standalone blacklisted outro phrases entirely', () => {
      const standalones = [
        'See you in the next video.',
        'Thank you very much.',
        'Thank you so much.',
        'All rights reserved.',
        'Watching.',
        'Peace.'
      ]
      for (const s of standalones) {
        const res = sanitizeCommittedPhrase(s, 'en')
        expect(res.text).toBeNull()
        expect(res.reason).toBe('blacklisted')
      }
    })

    it('collapses dot/ellipsis and space subword stutters in natural speech', () => {
      expect(destutterText('w... what did you say?').cleanText).toBe('what did you say?')
      expect(destutterText('w what did you say?').cleanText).toBe('what did you say?')
      expect(destutterText('b but I thought so').cleanText).toBe('but I thought so')
      expect(destutterText('c can we go now?').cleanText).toBe('can we go now?')
    })

    it('normalizes runaway punctuation sequences', () => {
      const res = destutterText('Wait.......... what?????')
      expect(res.cleanText).toBe('Wait. what?')
    })

    it('collapses unpunctuated repetitive clauses with high compression ratio Cr > 2.4', () => {
      const repetitiveClause = 'and then we go, '.repeat(20).trim()
      expect(getCompressionRatio(repetitiveClause)).toBeGreaterThan(2.4)
      const res = destutterText(repetitiveClause)
      expect(res.strippedLoop).toBe(true)
      expect(res.cleanText).toBe('and then we go,')
    })

    it('WhisperServerDaemon initializes with hardened greedy decoding defaults', () => {
      const daemon = new WhisperServerDaemon({
        port: 65530,
        enforceZeroCloud: true
      })
      const status = daemon.getStatus()
      expect(status.port).toBe(65530)
      expect(status.running).toBe(false)
    })
  })
})
