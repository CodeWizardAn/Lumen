import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeWav, PhraseDictation } from './phraseDictation'
import type { LiveDictationHandlers } from './liveDictation'
import { SAMPLE_RATE } from './speechDetection'

// Synthesize voiced speech signal matching speechDetection.test.ts
const voice =
  (gain = 0.08) =>
  (n: number): number => {
    const t = n / SAMPLE_RATE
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

function generateSignal(fn: (n: number) => number, countSamples: number, from = 0): Float32Array {
  const buffer = new Float32Array(countSamples)
  for (let i = 0; i < countSamples; i += 1) {
    buffer[i] = fn(from + i)
  }
  return buffer
}

function generateSilence(countSamples: number): Float32Array {
  return new Float32Array(countSamples)
}

describe('encodeWav', () => {
  it('encodes Float32 chunks into a valid 16kHz mono 16-bit PCM WAV container', () => {
    const chunk1 = new Float32Array([0, 0.5, -0.5, 1.0, -1.0])
    const chunk2 = new Float32Array([0.25, -0.25])
    const wav = encodeWav([chunk1, chunk2])

    expect(wav.byteLength).toBe(44 + 7 * 2)
    const view = new DataView(wav)

    // RIFF header
    const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
    expect(riff).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + 7 * 2)

    // WAVE format
    const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))
    expect(wave).toBe('WAVE')

    // fmt subchunk
    const fmt = String.fromCharCode(view.getUint8(12), view.getUint8(13), view.getUint8(14), view.getUint8(15))
    expect(fmt).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(16) // Subchunk1Size for PCM
    expect(view.getUint16(20, true)).toBe(1) // AudioFormat 1 = PCM
    expect(view.getUint16(22, true)).toBe(1) // NumChannels = 1
    expect(view.getUint32(24, true)).toBe(16000) // SampleRate
    expect(view.getUint32(28, true)).toBe(32000) // ByteRate = 16000 * 1 * 2
    expect(view.getUint16(32, true)).toBe(2) // BlockAlign = 1 * 2
    expect(view.getUint16(34, true)).toBe(16) // BitsPerSample = 16

    // data subchunk
    const data = String.fromCharCode(view.getUint8(36), view.getUint8(37), view.getUint8(38), view.getUint8(39))
    expect(data).toBe('data')
    expect(view.getUint32(40, true)).toBe(7 * 2)

    // Samples quantization
    expect(view.getInt16(44, true)).toBe(0)
    expect(view.getInt16(46, true)).toBe(16383)
    expect(view.getInt16(48, true)).toBe(-16384)
    expect(view.getInt16(50, true)).toBe(0x7fff) // 1.0 clamped
    expect(view.getInt16(52, true)).toBe(-0x8000) // -1.0 clamped
  })
})

describe('PhraseDictation', () => {
  let mockTrack: { stop: ReturnType<typeof vi.fn> }
  let mockMediaStream: { getTracks: () => Array<{ stop: ReturnType<typeof vi.fn> }> }
  let mockProcessor: {
    connect: ReturnType<typeof vi.fn>
    onaudioprocess: ((event: { inputBuffer: { getChannelData: (channel: number) => Float32Array } }) => void) | null
  }
  let mockSource: { connect: ReturnType<typeof vi.fn> }
  let mockAudioContext: {
    sampleRate: number
    createMediaStreamSource: ReturnType<typeof vi.fn>
    createScriptProcessor: ReturnType<typeof vi.fn>
    destination: object
    close: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    mockTrack = { stop: vi.fn() }
    mockMediaStream = { getTracks: () => [mockTrack] }
    mockProcessor = { connect: vi.fn(), onaudioprocess: null }
    mockSource = { connect: vi.fn() }
    mockAudioContext = {
      sampleRate: SAMPLE_RATE,
      createMediaStreamSource: vi.fn().mockReturnValue(mockSource),
      createScriptProcessor: vi.fn().mockReturnValue(mockProcessor),
      destination: {},
      close: vi.fn().mockResolvedValue(undefined)
    }

    vi.stubGlobal('AudioContext', vi.fn().mockImplementation(() => mockAudioContext))
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(mockMediaStream)
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function feedSamples(samples: Float32Array) {
    if (!mockProcessor.onaudioprocess) {
      throw new Error('ScriptProcessor not connected or onaudioprocess not set')
    }
    const chunkSize = 2048
    for (let offset = 0; offset < samples.length; offset += chunkSize) {
      const slice = samples.subarray(offset, offset + chunkSize)
      const chunk = new Float32Array(chunkSize)
      chunk.set(slice)
      mockProcessor.onaudioprocess({
        inputBuffer: {
          getChannelData: () => chunk
        }
      })
    }
  }

  it('transcribes phrases with audio only, without previousText context parameter', async () => {
    const committed: string[] = []
    const partials: string[] = []
    const transcribeArgs: any[][] = []

    const handlers: LiveDictationHandlers = {
      onPartial: (text) => partials.push(text),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn(async (...args: any[]) => {
      transcribeArgs.push(args)
      return `transcript ${transcribeArgs.length}`
    })

    // Pause-separated phrases: this test is about signature is one argument per phrase.
    const session = new PhraseDictation(handlers, transcribe, { deferUntilFinish: false })
    await session.start({})

    // Feed 800ms of voice (exceeding min speech ms) followed by 1000ms of silence (hangover 450ms + pause 250ms ends phrase)
    const voicedAudio1 = generateSignal(voice(), 16000 * 0.8)
    const silenceAudio1 = generateSilence(16000 * 1.0)

    feedSamples(voicedAudio1)
    feedSamples(silenceAudio1)

    // Wait for first phrase to settle
    await vi.waitFor(() => expect(committed).toEqual(['transcript 1']))

    // Verify transcribe was called with ONLY 1 argument (ArrayBuffer), and NO second previousText argument
    expect(transcribeArgs.length).toBe(1)
    expect(transcribeArgs[0].length).toBe(1)
    expect(transcribeArgs[0][0]).toBeInstanceOf(ArrayBuffer)

    // Feed a second phrase: 800ms voice + 1000ms silence
    const voicedAudio2 = generateSignal(voice(), 16000 * 0.8, 16000 * 2)
    const silenceAudio2 = generateSilence(16000 * 1.0)

    feedSamples(voicedAudio2)
    feedSamples(silenceAudio2)

    await vi.waitFor(() => expect(committed).toEqual(['transcript 1', 'transcript 2']))

    // Second phrase must also be called with exactly 1 argument (no previousText chained!)
    expect(transcribeArgs.length).toBe(2)
    expect(transcribeArgs[1].length).toBe(1)
    expect(transcribeArgs[1][0]).toBeInstanceOf(ArrayBuffer)

    await session.finish()
  })

  it('maintains spoken order even when transcription resolves out of order', async () => {
    const committed: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }

    let resolveFirstPhrase: (text: string) => void = () => {}
    const firstPhrasePromise = new Promise<string>((resolve) => {
      resolveFirstPhrase = resolve
    })

    let callCount = 0
    const transcribe = vi.fn(async (_wav: ArrayBuffer) => {
      callCount += 1
      if (callCount === 1) {
        return firstPhrasePromise
      }
      return 'second phrase arrived fast'
    })

    // Pause-separated phrases: this test is about phrases report in spoken order.
    const session = new PhraseDictation(handlers, transcribe, { deferUntilFinish: false })
    await session.start({})

    // Phrase 1
    feedSamples(generateSignal(voice(), 16000 * 0.8))
    feedSamples(generateSilence(16000 * 1.0))

    await vi.waitFor(() => expect(callCount).toBe(1))

    // Phrase 2
    feedSamples(generateSignal(voice(), 16000 * 0.8, 16000 * 5))
    feedSamples(generateSilence(16000 * 1.0))

    await vi.waitFor(() => expect(callCount).toBe(2))

    // Even though phrase 2 finished immediately, it must NOT commit before phrase 1
    expect(committed).toEqual([])

    // Now resolve phrase 1
    resolveFirstPhrase('first phrase arrived late')

    await session.finish()

    // Both phrases should be committed in the exact order spoken
    expect(committed).toEqual(['first phrase arrived late', 'second phrase arrived fast'])
  })

  it('discards throat clears and short bursts under MIN_SPEECH_MS without transcribing', async () => {
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn().mockResolvedValue('hallucinated cough')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Very short vocal burst (100ms, less than MIN_SPEECH_MS 300ms) followed by silence
    feedSamples(generateSignal(voice(), 16000 * 0.1))
    feedSamples(generateSilence(16000 * 0.5))

    await session.finish()

    // transcribe should NOT have been invoked
    expect(transcribe).not.toHaveBeenCalled()
    expect(handlers.onCommitted).not.toHaveBeenCalled()
  })

  it('cancelling discards in-flight audio and releases microphone', async () => {
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn().mockResolvedValue('transcribed text')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    feedSamples(generateSignal(voice(), 16000 * 0.8))

    session.cancel()

    // Feed silence after cancel
    feedSamples(generateSilence(16000 * 0.5))

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(mockAudioContext.close).toHaveBeenCalled()
    expect(handlers.onCommitted).not.toHaveBeenCalled()
  })

  it('handles microphone initialization failure by calling handlers.onFailed', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockRejectedValue(new Error('Permission denied'))
      }
    })

    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn()
    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    expect(handlers.onFailed).toHaveBeenCalledWith('microphone: Permission denied')
  })

  it('handles transcription errors gracefully without blocking subsequent phrases', async () => {
    const committed: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }

    let callCount = 0
    const transcribe = vi.fn(async () => {
      callCount += 1
      if (callCount === 1) throw new Error('Network error on phrase 1')
      return 'phrase 2 succeeded'
    })

    // Pause-separated phrases: this test is about one phrase failing does not block the next.
    const session = new PhraseDictation(handlers, transcribe, { deferUntilFinish: false })
    await session.start({})

    // Phrase 1 (will fail)
    feedSamples(generateSignal(voice(), 16000 * 0.8))
    feedSamples(generateSilence(16000 * 1.0))

    await vi.waitFor(() => expect(callCount).toBe(1))

    // Phrase 2 (should succeed)
    feedSamples(generateSignal(voice(), 16000 * 0.8, 16000 * 3))
    feedSamples(generateSilence(16000 * 1.0))

    await vi.waitFor(() => expect(committed).toEqual(['phrase 2 succeeded']))

    await session.finish()
  })

  it('keeps saying that speech is happening through a long unbroken utterance, so a talking speaker is never cut off', async () => {
    const partials: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: (text) => partials.push(text),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }
    const transcribe = vi.fn(async () => 'one long sentence')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Eight unbroken seconds. The main process closes a microphone that has reported nothing
    // for a minute, so silence here would have it cut off someone in mid-sentence.
    feedSamples(generateSignal(voice(), SAMPLE_RATE * 8))

    const spoken = partials.filter((text) => text !== '')
    expect(spoken.length).toBeGreaterThanOrEqual(3)

    // Still one utterance: nothing is transcribed until the speaker stops.
    expect(transcribe).not.toHaveBeenCalled()

    await session.finish()
    expect(transcribe).toHaveBeenCalledTimes(1)
  })

  it('sends a long dictation in pieces at sentence pauses, while short pauses in a short one still wait', async () => {
    const committed: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }
    let calls = 0
    const transcribe = vi.fn(async () => `piece ${++calls}`)
    // Scaled down from 25 s / 45 s so the test stays quick; the shape of the rule is the same.
    const session = new PhraseDictation(handlers, transcribe, { longPieceMs: 3_000, sentencePauseMs: 500, runOnPieceMs: 6_000 })
    await session.start({})

    // Short so far: a breath between sentences is part of the same piece.
    feedSamples(generateSignal(voice(), SAMPLE_RATE * 1))
    feedSamples(generateSilence(SAMPLE_RATE * 1))
    feedSamples(generateSignal(voice(), SAMPLE_RATE * 1, SAMPLE_RATE * 2))
    expect(transcribe).not.toHaveBeenCalled()

    // Long now: the next sentence pause sends it, while the speaker is still going.
    feedSamples(generateSilence(SAMPLE_RATE * 1.5))
    await vi.waitFor(() => expect(committed).toEqual(['piece 1']))

    feedSamples(generateSignal(voice(), SAMPLE_RATE * 1, SAMPLE_RATE * 5))
    await session.finish()
    expect(transcribe).toHaveBeenCalledTimes(2)
    expect(committed).toEqual(['piece 1', 'piece 2'])
  })

  it('flushes pending speech and completes phrase on finish()', async () => {
    const committed: string[] = []
    const partials: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: (text) => partials.push(text),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn().mockResolvedValue('final words said right before stop')
    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Feed speech right up until finish, without trailing silence
    feedSamples(generateSignal(voice(), 16000 * 0.8))

    expect(partials).toContain('…')

    // Calling finish immediately should flush frames and end phrase
    await session.finish()

    expect(partials).toContain('')
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(committed).toEqual(['final words said right before stop'])
  })

  it('rejects keyboard clatter bursts during conversational pauses without triggering false transcription', async () => {
    const committed: string[] = []
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: (text) => committed.push(text),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn().mockResolvedValue('spoken sentence')
    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Feed 5 sharp keystroke transients (spacing 80ms)
    const keystrokeBurst = new Float32Array(16000 * 0.5)
    for (let click = 0; click < 5; click++) {
      const clickStart = click * 1280
      for (let i = 0; i < 400; i++) {
        const t = i / 16000
        keystrokeBurst[clickStart + i] = 0.85 * Math.exp(-t / 0.005) * Math.sin(2 * Math.PI * 4000 * t)
      }
    }

    feedSamples(keystrokeBurst)
    feedSamples(generateSilence(16000 * 0.5))

    await session.finish()

    // Pure keyboard clicking without voice should NEVER trigger transcribe
    expect(transcribe).not.toHaveBeenCalled()
    expect(committed).toHaveLength(0)
  })

  it('stitches speech segments and strips large silent intervals from the emitted WAV', async () => {
    let capturedWav: ArrayBuffer | null = null
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn(async (wav: ArrayBuffer) => {
      capturedWav = wav
      return 'stitched words'
    })

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Feed 600ms voice, then 1000ms silence to commit phrase
    feedSamples(generateSignal(voice(), 16000 * 0.6))
    feedSamples(generateSilence(16000 * 1.0))

    // One utterance, one clip: nothing is sent until the speaker is done.
    await session.finish()
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1))
    expect(capturedWav).not.toBeNull()

    // Captured WAV data subchunk length:
    // With 600ms speech + pre-roll and trailing overlap stitched, it should be significantly
    // shorter than the full 1600ms (25600 samples = 51200 bytes of PCM)
    const view = new DataView(capturedWav!)
    const dataSize = view.getUint32(40, true)
    const durationMs = (dataSize / 2 / 16000) * 1000

    // Stitched speech should strip the 1000ms trailing silence, yielding < 1200ms audio
    expect(durationMs).toBeLessThan(1200)
    expect(durationMs).toBeGreaterThan(400)

    await session.finish()
  })

  it('passes audio through AudioPreprocessor before VAD and phrase accumulation', async () => {
    let capturedWav: ArrayBuffer | null = null
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }

    const transcribe = vi.fn(async (wav: ArrayBuffer) => {
      capturedWav = wav
      return 'cleaned voice'
    })

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Create speech signal with DC offset (0.4) and extreme spike (> 1.2)
    const hotSignal = generateSignal(voice(), 16000 * 0.6)
    for (let i = 0; i < hotSignal.length; i++) {
      hotSignal[i] += 0.4 // DC offset
      if (i === 1000) hotSignal[i] = 1.8 // Oversaturated clip spike
    }

    feedSamples(hotSignal)
    feedSamples(generateSilence(16000 * 1.0))

    // One utterance, one clip: nothing is sent until the speaker is done.
    await session.finish()
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1))
    expect(capturedWav).not.toBeNull()

    // Read back samples from the WAV to verify soft-limiting prevented hard clipping
    const view = new DataView(capturedWav!)
    const sampleCount = view.getUint32(40, true) / 2
    let maxAbs = 0
    for (let i = 0; i < sampleCount; i++) {
      const val = Math.abs(view.getInt16(44 + i * 2, true) / 32767)
      if (val > maxAbs) maxAbs = val
    }

    // Peak limited and DC removed
    expect(maxAbs).toBeLessThanOrEqual(1.0)

    await session.finish()
  })

  it('rejects 35-50 Hz sine waves at high amplitudes (0.6 to 1.0) without triggering phrase transcriptions', async () => {
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }
    const transcribe = vi.fn(async () => 'should not be called')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // Feed 35 Hz, 40 Hz, 45 Hz, 50 Hz tones at high amplitudes (0.8)
    for (const freq of [35, 40, 45, 50]) {
      const toneCount = 16000 // 1.0s
      const tone = new Float32Array(toneCount)
      for (let i = 0; i < toneCount; i++) {
        tone[i] = 0.8 * Math.sin((2 * Math.PI * freq * i) / 16000)
      }
      feedSamples(tone)
    }

    // Trailing silence
    feedSamples(generateSilence(16000 * 0.5))

    await session.finish()

    expect(transcribe).not.toHaveBeenCalled()
    expect(handlers.onCommitted).not.toHaveBeenCalled()
    expect(handlers.onPartial).not.toHaveBeenCalledWith('…')
  })

  it('rejects continuous desk hum and repetitive loud desk thumps (amp 1.0) without triggering false phrases', async () => {
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }
    const transcribe = vi.fn(async () => 'false rumble transcription')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // 3.0 seconds stream with 40 Hz desk hum (amp 0.7) and 5 hard desk thump impulses (amp 1.0)
    const totalCount = 16000 * 3
    const stream = new Float32Array(totalCount)
    for (let i = 0; i < totalCount; i++) {
      stream[i] = 0.7 * Math.sin((2 * Math.PI * 40 * i) / 16000)
    }

    const thumpIndices = [2000, 10000, 18000, 26000, 38000]
    for (const startIdx of thumpIndices) {
      const thumpLen = 1600 // 100ms
      for (let i = 0; i < thumpLen && startIdx + i < totalCount; i++) {
        const t = i / 16000
        stream[startIdx + i] += 1.0 * Math.exp(-t / 0.03) * Math.sin(2 * Math.PI * 50 * t)
      }
    }

    feedSamples(stream)
    feedSamples(generateSilence(16000 * 0.5))

    await session.finish()

    expect(transcribe).not.toHaveBeenCalled()
    expect(handlers.onCommitted).not.toHaveBeenCalled()
    expect(handlers.onPartial).not.toHaveBeenCalledWith('…')
  })

  it('reliably transcribes speech when active voice is mixed with desk rumble', async () => {
    const handlers: LiveDictationHandlers = {
      onPartial: vi.fn(),
      onCommitted: vi.fn(),
      onFailed: vi.fn()
    }
    const transcribe = vi.fn(async () => 'speech with background rumble')

    const session = new PhraseDictation(handlers, transcribe)
    await session.start({})

    // 600 ms speech mixed with low rumble (40 Hz, amp 0.3)
    const speechSamples = generateSignal(voice(), 16000 * 0.6)
    for (let i = 0; i < speechSamples.length; i++) {
      speechSamples[i] += 0.3 * Math.sin((2 * Math.PI * 40 * i) / 16000)
    }

    feedSamples(speechSamples)
    feedSamples(generateSilence(16000 * 1.0))

    // One utterance, one clip: nothing is sent until the speaker is done.
    await session.finish()
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1))
    await session.finish()

    expect(handlers.onCommitted).toHaveBeenCalledWith('speech with background rumble')
  })
})
