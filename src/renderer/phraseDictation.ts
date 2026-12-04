import type { LiveDictationHandlers } from './liveDictation'
import {
  SAMPLE_RATE,
  VAD_FRAME_MS,
  VAD_FRAME_SAMPLES,
  DEFAULT_VAD_CONFIG,
  SileroVadDetector,
  FrameQueue,
  detectSpeechSegments,
  stitchSpeechSegments,
  isVoicingSufficient,
  type VadConfig
} from './speechDetection'
import { AudioPreprocessor, type AudioPreprocessorConfig } from './audioPreprocessor'

/**
 * Dictation on a budget: finds the speech on the device and sends it to Whisper
 * (via the Wiser server) once the speaker is done, as one clip. Silence is never
 * sent, so a long pause costs nothing to transcribe. Whisper reads punctuation and
 * word boundaries from the surrounding sentence, so it is given the whole sentence;
 * text arrives after the speaker stops rather than during, which is the price of
 * not guessing at fragments. Set deferUntilFinish to false for the older
 * pause-separated behaviour, which reports sooner and hears worse.
 */

/** 2048 samples at 16 kHz: 128 ms per buffer from the microphone, cut into 512-sample (32 ms) detector frames. */
const CHUNK_SAMPLES = 2048
/**
 * Quiet for this long after the detector gives up on the voice, and the phrase goes.
 */
const PAUSE_ENDS_PHRASE_MS = 200
/** A phrase that runs on without a pause is cut here, so text keeps arriving. */
const MAX_PHRASE_MS = 20_000
/** Less real speech than this is a throat clear, not words, and Whisper would make something up from it. */
const MIN_SPEECH_MS = 250
/**
 * One utterance, one transcription. A pause inside speech no longer ends a phrase:
 * everything said between the key going down and coming up is held here and sent to
 * Whisper as a single clip, so the decoder sees whole sentences rather than fragments
 * it has to guess at. A 200 ms pause is a breath, and cutting there split words in
 * half ("improved" arriving as "impr" + "oved") and invented text from clips too
 * short to carry meaning. Silence is still stripped before sending, so the longer
 * buffer costs no extra decode time.
 */
const DEFER_UNTIL_FINISH = true
/**
 * A memory guard, not a time limit. Speaking for two or three minutes is normal and must
 * not be cut off, so this sits far beyond any real utterance; at 16 kHz mono that is about
 * 38 MB held. Reaching it sends what is buffered and keeps listening, so nothing is lost -
 * it only means one very long dictation arrives as two transcriptions.
 */
const MAX_UTTERANCE_MS = 600_000
/**
 * A long dictation is still sent in sentence-sized pieces. Holding two minutes of speech as one clip
 * made the Mac's model take longer than any reasonable wait, and the whole thing was lost. Past this
 * length, the next real pause (a breath between sentences, never a gap inside a word) ends the piece, and it is
 * transcribed while the person keeps talking, so stopping leaves only the last few seconds to hear.
 * Anything shorter is still one clip, as accurate as before.
 */
const LONG_PIECE_MS = 25_000
const SENTENCE_PAUSE_MS = 500
/** Someone who never pauses for half a second: past this, an ordinary short pause ends the piece instead. */
const RUN_ON_PIECE_MS = 45_000
/**
 * While someone is still speaking, say so this often. The main process closes a forgotten
 * microphone when no partial has arrived for a minute, and it used to learn that speech was
 * still happening from each pause-separated phrase starting. Holding one phrase for the whole
 * utterance removed that signal and the session was being cut off mid-sentence, so the signal
 * is now sent on its own schedule rather than as a side effect of chopping the audio up.
 */
const SPEAKING_HEARTBEAT_FRAMES = Math.round(2_000 / VAD_FRAME_MS)

export interface PhraseDictationOptions {
  /**
   * Opens the microphone. The voice window passes the real one: its page-wide getUserMedia hands out a shared stream
   * (the call's catch-up mic) that stays on whatever device it first opened and that this engine would then stop on
   * finishing, leaving every later dictation silent.
   */
  openMicrophone?: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  vadConfig?: Partial<VadConfig>
  preprocessorConfig?: Partial<AudioPreprocessorConfig>
  pauseEndsPhraseMs?: number
  maxPhraseMs?: number
  minSpeechMs?: number
  stitchSpeech?: boolean
  /** False restores pause-separated phrases, which transcribe sooner but far less accurately. */
  deferUntilFinish?: boolean
  /** Deferred only: how long a piece grows before a sentence pause sends it (see LONG_PIECE_MS). */
  longPieceMs?: number
  sentencePauseMs?: number
  runOnPieceMs?: number
  /**
   * Send the microphone's own audio, as it was recorded: no filter, no pauses cut out. Voice detection still runs (on
   * the filtered copy) to tell speech from silence. For the cloud, whose Whisper is made for raw microphone audio:
   * measured on the user's recordings, the filter turned "it's urgent" into "it's sergeant" and Nikhil into Nicole,
   * and trimming lost the first and last words ("I went through…", "…come through").
   */
  sendUnprocessed?: boolean
  /** Called once audio is actually being captured: anything said before this is not heard. */
  onLive?: () => void
}

/** Resamples audio samples from input sample rate to target sample rate using linear interpolation. */
export function resampleFloat32(source: Float32Array, inRate: number, outRate: number): Float32Array {
  if (inRate === outRate || source.length === 0) return source
  const ratio = inRate / outRate
  const outLength = Math.round(source.length / ratio)
  const result = new Float32Array(outLength)
  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio
    const srcIndex = Math.floor(srcPos)
    const frac = srcPos - srcIndex
    const s0 = source[srcIndex] ?? 0
    const s1 = source[srcIndex + 1] ?? s0
    result[i] = s0 + frac * (s1 - s0)
  }
  return result
}

/** With unprocessed audio, how much before the first detected speech is kept, so a soft first word is never cut. */
const UNPROCESSED_PREFILL_MS = 1_000

export class PhraseDictation {
  private microphoneStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private processor: ScriptProcessorNode | null = null
  private isCancelled = false

  private readonly vadConfig: VadConfig
  private readonly pauseEndsPhraseMs: number
  private readonly maxPhraseMs: number
  private readonly minSpeechMs: number
  private readonly stitchSpeech: boolean
  private readonly deferUntilFinish: boolean
  private readonly longPieceMs: number
  private readonly sentencePauseMs: number
  private readonly runOnPieceMs: number
  private readonly maxPrefillFrames: number

  private readonly preprocessor: AudioPreprocessor
  private readonly detector: SileroVadDetector
  private readonly frames: FrameQueue
  /** The same frames before the filter, kept in step with `frames`, when the audio is sent unprocessed. */
  private readonly rawFrames: FrameQueue
  private readonly sendUnprocessed: boolean
  private readonly onLive: (() => void) | undefined

  private prefillBuffer: Float32Array[] = []
  private phrase: Float32Array[] | null = null
  private voicedFrames = 0
  private quietFrames = 0
  private framesSinceHeartbeat = 0
  /** Phrases report in spoken order, each after the one before it. */
  private reported: Promise<void> = Promise.resolve()
  private readonly openMicrophone: (constraints: MediaStreamConstraints) => Promise<MediaStream>

  constructor(
    private readonly handlers: LiveDictationHandlers,
    private readonly transcribe: (wav: ArrayBuffer) => Promise<string | null>,
    options?: PhraseDictationOptions
  ) {
    this.vadConfig = {
      ...DEFAULT_VAD_CONFIG,
      ...options?.vadConfig
    }
    this.pauseEndsPhraseMs = options?.pauseEndsPhraseMs ?? PAUSE_ENDS_PHRASE_MS
    this.deferUntilFinish = options?.deferUntilFinish ?? DEFER_UNTIL_FINISH
    this.maxPhraseMs = options?.maxPhraseMs ?? (this.deferUntilFinish ? MAX_UTTERANCE_MS : MAX_PHRASE_MS)
    this.minSpeechMs = options?.minSpeechMs ?? MIN_SPEECH_MS
    this.longPieceMs = options?.longPieceMs ?? LONG_PIECE_MS
    this.sentencePauseMs = options?.sentencePauseMs ?? SENTENCE_PAUSE_MS
    this.runOnPieceMs = options?.runOnPieceMs ?? RUN_ON_PIECE_MS
    this.stitchSpeech = options?.stitchSpeech ?? true
    this.openMicrophone = options?.openMicrophone ?? ((wanted) => navigator.mediaDevices.getUserMedia(wanted))

    this.sendUnprocessed = options?.sendUnprocessed ?? false
    this.onLive = options?.onLive
    const prefillMs = this.sendUnprocessed ? UNPROCESSED_PREFILL_MS : (this.vadConfig.prefillMs ?? 352)
    this.maxPrefillFrames = Math.max(1, Math.ceil(prefillMs / VAD_FRAME_MS))
    this.frames = new FrameQueue(VAD_FRAME_SAMPLES)
    this.rawFrames = new FrameQueue(VAD_FRAME_SAMPLES)
    this.detector = new SileroVadDetector(this.vadConfig)
    this.preprocessor = new AudioPreprocessor(options?.preprocessorConfig)
  }

  getStream(): MediaStream | null {
    return this.microphoneStream
  }

  async start(constraints: MediaTrackConstraints): Promise<void> {
    try {
      // Its own stream from the device in use now, so a headset taken off between dictations is never still listened to.
      this.microphoneStream = await this.openMicrophone({ audio: constraints, video: false })
      if (this.isCancelled) return this.releaseMicrophone()
      const audioTracks = this.microphoneStream?.getAudioTracks?.() ?? this.microphoneStream?.getTracks?.() ?? []
      const trackRate = audioTracks[0]?.getSettings?.()?.sampleRate
      this.audioContext = new AudioContext(trackRate ? { sampleRate: trackRate } : {})
      if (typeof this.audioContext.addEventListener === 'function') {
        this.audioContext.addEventListener('statechange', () => {
          if (this.audioContext?.state === 'suspended') void this.audioContext.resume?.()
        })
      }
      if (typeof this.audioContext.resume === 'function') {
        void this.audioContext.resume().catch(() => undefined)
      }
      const source = this.audioContext.createMediaStreamSource(this.microphoneStream)
      this.processor = this.audioContext.createScriptProcessor(CHUNK_SAMPLES, 1, 1)
      // The buffer is reused between calls, so each chunk is copied.
      this.processor.onaudioprocess = (event) => this.handleChunk(event.inputBuffer.getChannelData(0).slice())
      source.connect(this.processor)
      this.processor.connect(this.audioContext.destination)
      this.onLive?.()
    } catch (error) {
      this.handlers.onFailed(`microphone: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Stops listening, sends the phrase in progress, and resolves once every phrase is reported. */
  async finish(): Promise<void> {
    this.releaseMicrophone()
    // Whatever is left over from the last buffer, so the final frame is not dropped on the floor.
    const last = this.frames.flush()
    const lastRaw = this.rawFrames.flush()
    if (last) this.handleFrame(last, lastRaw ?? last)
    const tail = this.detector.report()
    if (tail.withheldVoiced > 0) {
      console.log(`dictation: stopped with ${tail.withheldVoiced} voiced frames unsent; a last word may be missing`)
    }
    const room = tail.nearField
    if (tail.farVoiceFrames > 0) {
      const seconds = ((tail.farVoiceFrames * VAD_FRAME_MS) / 1000).toFixed(1)
      console.log(
        `dictation: left out ${seconds}s of other people talking` +
          ` (this voice ${room.nearLevel.toFixed(4)}, the room ${room.roomLevel.toFixed(4)})`
      )
    }
    this.endPhrase()
    await this.reported
  }

  cancel(): void {
    this.isCancelled = true
    this.releaseMicrophone()
    this.phrase = null
    this.prefillBuffer = []
    this.voicedFrames = 0
    this.quietFrames = 0
    this.framesSinceHeartbeat = 0
    this.frames.reset()
    this.rawFrames.reset()
    this.detector.reset()
    this.preprocessor.reset()
  }

  private handleChunk(samples: Float32Array): void {
    const currentRate = this.audioContext?.sampleRate ?? SAMPLE_RATE
    const resampled = currentRate !== SAMPLE_RATE ? resampleFloat32(samples, currentRate, SAMPLE_RATE) : samples
    // Stage 1: Pass raw mic audio through AudioPreprocessor (HPF, de-clicker, soft peak limiter)
    const { filteredSamples } = this.preprocessor.process(resampled)
    // Stage 2: Slice into 512-sample (32 ms) frames for Silero VAD evaluation; the raw audio in step, when it is what is sent.
    const rawFrames = this.sendUnprocessed ? this.rawFrames.push(resampled) : []
    this.frames.push(filteredSamples).forEach((frame, index) => this.handleFrame(frame, rawFrames[index] ?? frame))
  }

  /** One 32 ms frame (512 samples). The neural VAD decides what is speech; this decides where a phrase begins and ends. */
  private handleFrame(frame: Float32Array, kept: Float32Array = frame): void {
    const heard = this.detector.processFrame(frame)

    if (heard.isSpeech) {
      if (!this.phrase) {
        // Speech onset confirmed: preserve pre-roll ring buffer before onset
        this.phrase = [...this.prefillBuffer]
        this.voicedFrames = 0
        this.framesSinceHeartbeat = 0
        this.handlers.onPartial('…')
      }
      this.phrase.push(kept)
      this.quietFrames = 0
      this.framesSinceHeartbeat += 1
      if (this.framesSinceHeartbeat >= SPEAKING_HEARTBEAT_FRAMES) {
        this.framesSinceHeartbeat = 0
        this.handlers.onPartial('…')
      }
      if (heard.probability >= this.vadConfig.speechThreshold) {
        this.voicedFrames += 1
      }
      if (this.phrase.length * VAD_FRAME_MS >= this.maxPhraseMs) {
        this.endPhrase()
      }
      return
    }

    if (!this.phrase) {
      // Maintain prefill ring buffer while waiting for voice onset
      this.prefillBuffer.push(kept)
      while (this.prefillBuffer.length > this.maxPrefillFrames) {
        this.prefillBuffer.shift()
      }
      return
    }

    // Inside an active phrase, but voice is currently quiet
    this.phrase.push(kept)
    this.quietFrames += 1
    if (this.phrase.length * VAD_FRAME_MS >= this.maxPhraseMs) {
      this.endPhrase()
      return
    }
    const quietMs = this.quietFrames * VAD_FRAME_MS
    if (!this.deferUntilFinish) {
      if (quietMs >= this.pauseEndsPhraseMs) this.endPhrase()
      return
    }
    // Deferred: a pause is part of the sentence, not the end of it, until the piece is long (see LONG_PIECE_MS).
    const pieceMs = this.phrase.length * VAD_FRAME_MS
    const isLongEnoughToSend = pieceMs >= this.longPieceMs && quietMs >= this.sentencePauseMs
    const hasRunOn = pieceMs >= this.runOnPieceMs && quietMs >= this.pauseEndsPhraseMs
    if (isLongEnoughToSend || hasRunOn) this.endPhrase()
  }

  private endPhrase(): void {
    const phrase = this.phrase
    const speechMs = this.voicedFrames * VAD_FRAME_MS
    this.phrase = null
    this.voicedFrames = 0
    this.quietFrames = 0
    this.framesSinceHeartbeat = 0
    this.prefillBuffer = []
    this.detector.reset()

    if (!phrase || phrase.length === 0 || this.isCancelled) return
    this.handlers.onPartial('')

    // Voicing gate: reject short coughs / throat clears
    if (speechMs < this.minSpeechMs) return

    // Concatenate phrase frames into contiguous Float32 buffer
    const totalSamples = phrase.reduce((total, frame) => total + frame.length, 0)
    const phraseAudio = new Float32Array(totalSamples)
    let offset = 0
    for (const frame of phrase) {
      phraseAudio.set(frame, offset)
      offset += frame.length
    }

    let audioToSend: Float32Array = phraseAudio

    // Feature F3: Speech-only audio stitching with 100ms overlap and 100ms silence padding
    // Unprocessed audio goes as recorded, pauses and all (see sendUnprocessed); the voicing gate below still applies.
    if (this.stitchSpeech && !this.sendUnprocessed) {
      const segments = detectSpeechSegments(phraseAudio, this.vadConfig)
      if (segments.length > 0) {
        audioToSend = stitchSpeechSegments(phraseAudio, segments, {
          sampleRate: SAMPLE_RATE,
          overlapMs: 100,
          silencePadMs: 100,
          minSpeechDurationMs: this.minSpeechMs
        })
      } else {
        if (!isVoicingSufficient(speechMs, this.minSpeechMs)) return
      }
    }

    if (audioToSend.length === 0) return

    // Sent now, so phrases are transcribed side by side; reported in order below.
    const text = this.transcribe(encodeWav([audioToSend])).catch((error: unknown) => {
      console.error('a dictation phrase could not be transcribed:', error)
      return null
    })

    this.reported = this.reported.then(async () => {
      const phraseText = (await text)?.trim()
      if (!phraseText || this.isCancelled) return
      this.handlers.onCommitted(phraseText)
    })
  }

  private releaseMicrophone(): void {
    for (const track of this.microphoneStream?.getTracks() ?? []) track.stop()
    this.microphoneStream = null
    this.processor?.disconnect?.()
    void this.audioContext?.close()
    this.audioContext = null
  }
}

/** 16-bit mono PCM in a WAV container, which Whisper reads directly. */
export function encodeWav(chunks: Float32Array[]): ArrayBuffer {
  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const buffer = new ArrayBuffer(44 + sampleCount * 2)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index))
  }
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + sampleCount * 2, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, sampleCount * 2, true)
  let offset = 44
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const clamped = Math.max(-1, Math.min(1, sample))
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
      offset += 2
    }
  }
  return buffer
}
