import { bytesToBase64 } from './base64'
import type { SpokenTextFilter } from './typedText'

/**
 * Wiser's voice: ElevenLabs speaks each answer and the app plays it.
 *
 * The spoken text is cut into sentences as the answer streams, each one is
 * voiced by ElevenLabs as soon as it is complete, and the audio is pushed to
 * the app over the device's event socket, in order.
 */

export interface ElevenLabsSpeechEnv {
  ELEVENLABS_API_KEY?: string
  ELEVENLABS_MODEL?: string
  ELEVENLABS_VOICE_ID?: string
  /** Voice for answers in Hindi or Hinglish; ELEVENLABS_VOICE_ID otherwise. */
  ELEVENLABS_HINGLISH_VOICE_ID?: string
  /** "off" voices one sentence per request instead of streaming. */
  ELEVENLABS_STREAMING?: string
}

/**
 * Whole MP3 sentences (no `format`), or streamed chunks (`format` names the encoding: an MP3 stream, or raw
 * 16-bit PCM, "pcm_s16le_<rate>"). The first piece of an answer says how long its voice took (`timing`).
 */
export type SpeechEventBody =
  | { type: 'speech'; index: number; audio: string; format?: string; timing?: SpeechTiming }
  | { type: 'speech-end'; count: number }

/** From the speaker being made (just before the model is asked) to its first sentence's text, and to its first sound. */
export interface SpeechTiming {
  voice: string
  firstSentenceMs: number
  firstSoundMs: number
}

/** What voices an answer: fed its spoken text as it streams. */
export interface Speaker {
  push(spokenText: string): void
  finish(): void
  cancel(): void
  readonly done: Promise<void>
}

/** A sentence ends at . ! ? । (with closing quotes or brackets) before a space, or at a line break. */
export const SENTENCE_BOUNDARY = /[.!?।]+["')\]]*\s+|\n+/
/** Ranbir M - Calm, Conversational. */
const DEFAULT_VOICE_ID = 'iP95p4xoKVk53GoZ742B'
/** Small MP3s keep each socket message well under the limit; plenty for a voice. */
const OUTPUT_FORMAT = 'mp3_44100_64'
/** One sentence can't hold up the rest of the answer for longer than this. */
export const SENTENCE_TIMEOUT_MS = 10_000

/**
 * An answer voiced a sentence at a time, each sentence sent to the app as soon as it's ready and in order.
 * What turns a sentence into sound is the provider's part (`synthesize`); the rest is shared.
 */
export abstract class SentenceSpeaker implements Speaker {
  private pendingText = ''
  /** Pieces sent so far: a sentence voiced whole is one, a streamed one is as many as arrived. */
  private pieceCount = 0
  /** Sentences are voiced and sent one after another, so they arrive in order. */
  private queue: Promise<void> = Promise.resolve()
  protected readonly abortController = new AbortController()
  private hasFinished = false
  private resolveDone: () => void = () => {}
  private readonly createdAt = Date.now()
  private firstSentenceAt: number | null = null
  /**
   * Raw PCM (its format name, e.g. "pcm_s16le_24000") is sent on as it is made, a few tenths of a second at a time:
   * unlike MP3 it can be cut anywhere. Null: each sentence is sent whole.
   */
  protected readonly streamFormat: string | null = null
  /** Names the voice in the timing the first piece carries. */
  protected get voiceName(): string {
    return 'voice'
  }
  /** Settles once every sentence is sent (or the answer was dropped); hand it to waitUntil. */
  readonly done = new Promise<void>((resolve) => {
    this.resolveDone = resolve
  })

  constructor(private readonly publish: (event: SpeechEventBody) => Promise<void>) {}

  /**
   * One sentence as MP3, whole or as a stream of its bytes as they're made; null if it couldn't be voiced
   * (the answer goes on without it). A stream is read at once, even while an earlier sentence is still being sent.
   */
  protected abstract synthesize(sentence: string): Promise<Uint8Array | ReadableStream<Uint8Array> | null>

  /** The answer's spoken text, as it streams. */
  push(spokenText: string): void {
    if (this.hasFinished || !spokenText) return
    this.pendingText += spokenText
    let boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    while (boundary) {
      const sentenceEnd = boundary.index + boundary[0].length
      this.speak(this.pendingText.slice(0, sentenceEnd))
      this.pendingText = this.pendingText.slice(sentenceEnd)
      boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    }
  }

  /** The answer is complete: voice what's left, then tell the app there's no more. */
  finish(): void {
    if (this.hasFinished) return
    this.speak(this.pendingText)
    this.pendingText = ''
    this.hasFinished = true
    this.queue = this.queue.then(async () => {
      if (!this.abortController.signal.aborted) await this.publish({ type: 'speech-end', count: this.pieceCount })
    })
    void this.queue.finally(this.resolveDone)
  }

  /** This answer was abandoned: stop voicing it. */
  cancel(): void {
    this.hasFinished = true
    this.abortController.abort()
    this.resolveDone()
  }

  private speak(text: string): void {
    // Collapses the line breaks left where tags were cut out.
    // Also drops markdown and stray tags the model slips in (`i`, **this**, <x>); the voice would read them out.
    const sentence = text.replace(/<\/?[^<>\s]{1,30}>/g, '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim()
    if (!/[\p{L}\p{N}]/u.test(sentence)) return
    this.firstSentenceAt ??= Date.now()
    // Voiced at once, while the sentence before it is still being voiced or played: only the sending waits its
    // turn. One after the other, each sentence's wait for sound became a gap in the middle of the answer.
    const audio = this.synthesize(sentence).then((voiced) => (voiced instanceof ReadableStream ? readingAhead(voiced) : voiced))
    this.queue = this.queue.then(async () => {
      if (this.abortController.signal.aborted) return
      const voiced = await audio
      if (!voiced) return
      if (this.streamFormat && !(voiced instanceof Uint8Array)) {
        await this.sendAsItComes(voiced())
        return
      }
      // A streamed sentence has been arriving since it was asked for; it is sent whole, because the app's player
      // cut off when one sentence's MP3 came in fragments.
      const whole = voiced instanceof Uint8Array ? voiced : await joined(voiced())
      if (whole.byteLength === 0 || this.abortController.signal.aborted) return
      await this.send(whole)
    })
  }

  /** PCM as it is made: the first tenth of a second at once, then about 0.4 s a piece, never splitting a sample. */
  private async sendAsItComes(pieces: AsyncIterable<Uint8Array>): Promise<void> {
    const bytesPerSecond = pcmBytesPerSecond(this.streamFormat)
    let held: Uint8Array = new Uint8Array(0)
    for await (const piece of pieces) {
      if (this.abortController.signal.aborted) return
      held = concatenated(held, piece)
      const wanted = Math.round(bytesPerSecond * (this.pieceCount === 0 ? 0.1 : 0.4))
      if (held.byteLength < wanted) continue
      const whole = held.byteLength - (held.byteLength % 2)
      await this.send(held.subarray(0, whole))
      held = held.slice(whole)
    }
    const rest = held.byteLength - (held.byteLength % 2)
    if (rest > 0 && !this.abortController.signal.aborted) await this.send(held.subarray(0, rest))
  }

  private async send(audio: Uint8Array): Promise<void> {
    const index = this.pieceCount
    this.pieceCount += 1
    const timing: SpeechTiming | undefined =
      index === 0 ? { voice: this.voiceName, firstSentenceMs: (this.firstSentenceAt ?? Date.now()) - this.createdAt, firstSoundMs: Date.now() - this.createdAt } : undefined
    await this.publish({ type: 'speech', index, audio: bytesToBase64(audio), ...(this.streamFormat ? { format: this.streamFormat } : {}), ...(timing ? { timing } : {}) })
  }

}

/** Bytes a second of "pcm_s16le_<rate>" mono audio (24 kHz if the name doesn't say). */
function pcmBytesPerSecond(format: string | null): number {
  const rate = Number(/_(\d+)$/.exec(format ?? '')?.[1])
  return (Number.isFinite(rate) && rate > 0 ? rate : 24_000) * 2
}

function concatenated(first: Uint8Array, second: Uint8Array): Uint8Array {
  if (first.byteLength === 0) return second
  const both = new Uint8Array(first.byteLength + second.byteLength)
  both.set(first)
  both.set(second, first.byteLength)
  return both
}

/** Every piece, as one. */
async function joined(pieces: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const piece of pieces) parts.push(piece)
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    whole.set(part, offset)
    offset += part.byteLength
  }
  return whole
}

/**
 * Reads a stream now, keeping what has come so far, and hands it on later at the reader's own pace: the next
 * sentence keeps arriving while the one before it is still being sent. Ends early, without throwing, if the stream fails.
 */
export function readingAhead(stream: ReadableStream<Uint8Array>): () => AsyncGenerator<Uint8Array> {
  const pieces: Uint8Array[] = []
  let ended = false
  const waiting: { wake?: () => void } = {}
  void (async () => {
    const reader = stream.getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (value.byteLength > 0) pieces.push(value)
        waiting.wake?.()
      }
    } catch {
      // Cut off (timed out or dropped): what came is still played.
    } finally {
      ended = true
      waiting.wake?.()
    }
  })()
  return async function* () {
    for (let next = 0; ; ) {
      if (next < pieces.length) {
        yield pieces[next]!
        next += 1
      } else if (ended) {
        return
      } else {
        await new Promise<void>((resolve) => {
          waiting.wake = resolve
        })
        delete waiting.wake
      }
    }
  }
}

/** ElevenLabs, one request per sentence (the fallback to its streaming socket). */
export class ElevenLabsSpeaker extends SentenceSpeaker {
  constructor(
    private readonly env: ElevenLabsSpeechEnv & { ELEVENLABS_API_KEY: string },
    publish: (event: SpeechEventBody) => Promise<void>
  ) {
    super(publish)
  }

  protected async synthesize(sentence: string): Promise<Uint8Array | null> {
    const startedAt = Date.now()
    const voiceId = this.env.ELEVENLABS_VOICE_ID ?? DEFAULT_VOICE_ID
    try {
      const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=${OUTPUT_FORMAT}`, {
        method: 'POST',
        headers: { 'xi-api-key': this.env.ELEVENLABS_API_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({
          text: sentence,
          // v3/v4 only stream over the dialogue socket; this per-sentence fallback uses Flash.
          model_id: /^eleven_v[34]/.test(this.env.ELEVENLABS_MODEL ?? '') ? 'eleven_flash_v2_5' : (this.env.ELEVENLABS_MODEL ?? 'eleven_flash_v2_5'),
          // Steady and calm: the "Siri-like" delivery, not a salesy one.
          voice_settings: { stability: 0.6, similarity_boost: 0.75, style: 0 }
        }),
        signal: AbortSignal.any([this.abortController.signal, AbortSignal.timeout(SENTENCE_TIMEOUT_MS)])
      })
      if (!response.ok) {
        console.error(`voice: ElevenLabs failed: ${response.status} ${(await response.text()).slice(0, 200)}`)
        return null
      }
      const audio = new Uint8Array(await response.arrayBuffer())
      console.log(`voice: sentence of ${sentence.length} characters in ${Date.now() - startedAt} ms`)
      return audio
    } catch (error) {
      if (!this.abortController.signal.aborted) console.error('voice: ElevenLabs unreachable', error)
      return null
    }
  }
}

/** Passes spoken text through `filter` and hands what comes out to the speaker too. */
export function speakWhatIsSpoken(filter: SpokenTextFilter, speaker: Speaker): SpokenTextFilter {
  return {
    push: (text) => {
      const spokenText = filter.push(text)
      speaker.push(spokenText)
      return spokenText
    },
    flush: () => {
      const spokenText = filter.flush()
      speaker.push(spokenText)
      speaker.finish()
      return spokenText
    }
  }
}
