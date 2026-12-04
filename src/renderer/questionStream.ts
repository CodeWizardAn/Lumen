import type { HeardQuestion, QuestionListen } from '../shared/ipc'
import { resampleFloat32 } from './phraseDictation'

/**
 * A spoken question, written out while it is still being asked. The microphone streams to Deepgram's live
 * speech-to-text for as long as the keys are held, so when they're let go the words are already known and only
 * the last fraction of a second is left to hear. Uploading the recording after the release and transcribing it
 * then was the slowest part of every answer.
 *
 * Audio from before the socket opens (the address takes a moment to arrive) is held and sent once it does, so the
 * first words aren't lost. Anything going wrong ends in `finish` resolving to null, and the recording that is
 * made alongside is asked with instead: a question is never lost to the stream.
 */

const SAMPLE_RATE = 16_000
/** 2048 samples at 16 kHz: a chunk every 128 ms. */
const CHUNK_SAMPLES = 2048
/** After the keys are let go, how long to wait for the socket if it is still opening. */
const OPEN_TIMEOUT_MS = 2_500
/** After the last audio, how long to wait for the final words. Past this, the recording is asked with instead. */
const FINAL_WORDS_TIMEOUT_MS = 1_500

interface DeepgramMessage {
  type?: string
  is_final?: boolean
  from_finalize?: boolean
  channel?: { alternatives?: Array<{ transcript?: string; confidence?: number; languages?: string[] }> }
}

export class QuestionStream {
  private socket: WebSocket | null = null
  private microphoneStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private unsentAudio: ArrayBuffer[] = []
  private hasFailed = false
  private isClosed = false
  private socketOpened: Promise<boolean> = Promise.resolve(false)
  /** Each finished stretch of speech, in order, with how sure Deepgram was of it. */
  private finals: Array<{ text: string; confidence: number | null; language: string | null }> = []
  private onFinalized: (() => void) | null = null

  constructor(
    /** The real microphone (see PhraseDictationOptions.openMicrophone for why not the page's getUserMedia). */
    private readonly openMicrophone: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  ) {}

  /** Starts listening at once; `listen` arrives when it can (null: there is no live stream, and finish gives null). */
  async start(listen: Promise<QuestionListen | null>, constraints: MediaTrackConstraints): Promise<void> {
    this.socketOpened = listen
      .then((where) => (where ? this.connect(where) : this.fail()))
      .catch(() => this.fail())
    try {
      this.microphoneStream = await this.openMicrophone({ audio: constraints, video: false })
      if (this.isClosed) return this.releaseMicrophone()
      const audioTracks = this.microphoneStream?.getAudioTracks?.() ?? this.microphoneStream?.getTracks?.() ?? []
      const trackRate = audioTracks[0]?.getSettings?.()?.sampleRate
      this.audioContext = new AudioContext(trackRate ? { sampleRate: trackRate } : {})
      if (typeof this.audioContext.resume === 'function') {
        void this.audioContext.resume().catch(() => undefined)
      }
      const source = this.audioContext.createMediaStreamSource(this.microphoneStream)
      // ScriptProcessor rather than an AudioWorklet: the page's security policy doesn't allow the worklet's blob module.
      const processor = this.audioContext.createScriptProcessor(CHUNK_SAMPLES, 1, 1)
      processor.onaudioprocess = (event) => {
        const raw = event.inputBuffer.getChannelData(0)
        const currentRate = this.audioContext?.sampleRate ?? SAMPLE_RATE
        const resampled = currentRate !== SAMPLE_RATE ? resampleFloat32(raw, currentRate, SAMPLE_RATE) : raw
        this.sendAudio(toPcm16(resampled))
      }
      source.connect(processor)
      // A processor only runs when connected onward; it outputs silence.
      processor.connect(this.audioContext.destination)
    } catch {
      this.fail()
    }
  }

  /** The keys were let go: the words as heard, or null when the stream couldn't hear them (ask with the recording). */
  async finish(): Promise<HeardQuestion | null> {
    this.releaseMicrophone()
    const isOpen = await Promise.race([this.socketOpened, sleep(OPEN_TIMEOUT_MS).then(() => false)])
    if (!isOpen || this.hasFailed || !this.socket) {
      this.close()
      return null
    }
    // Finalize makes Deepgram hear whatever is left right away rather than waiting for a pause.
    const finalized = new Promise<boolean>((resolve) => (this.onFinalized = () => resolve(true)))
    this.socket.send(JSON.stringify({ type: 'Finalize' }))
    const isComplete = await Promise.race([finalized, sleep(FINAL_WORDS_TIMEOUT_MS).then(() => false)])
    this.socket?.send(JSON.stringify({ type: 'CloseStream' }))
    this.close()
    // Part of the question may still be on its way: better the recording than half the words.
    if (!isComplete || this.hasFailed) return null
    const text = this.finals.map((final) => final.text).join(' ').replace(/\s+/g, ' ').trim()
    if (!text) return null
    const confidences = this.finals.map((final) => final.confidence).filter((confidence): confidence is number => confidence !== null)
    return {
      text,
      language: this.finals.find((final) => final.language)?.language ?? null,
      // The least sure stretch, like the upload path judges a whole question by its least sure segment.
      confidence: confidences.length ? Math.min(...confidences) : null
    }
  }

  /** A newer press, or the question was abandoned: nothing more is heard or reported. */
  cancel(): void {
    this.releaseMicrophone()
    this.close()
  }

  private connect(where: QuestionListen): Promise<boolean> {
    if (this.isClosed) return Promise.resolve(false)
    // A browser socket can't set headers: Deepgram takes the short-lived token as the socket's protocol instead.
    const socket = new WebSocket(where.url, ['bearer', where.token])
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.addEventListener('message', (event) => this.handleMessage(event.data))
    socket.addEventListener('close', () => {
      if (!this.isClosed) this.fail()
    })
    return new Promise((resolve) => {
      socket.addEventListener('open', () => {
        for (const audio of this.unsentAudio) socket.send(audio)
        this.unsentAudio = []
        resolve(true)
      })
      socket.addEventListener('error', () => resolve(this.fail()))
    })
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== 'string') return
    let message: DeepgramMessage
    try {
      message = JSON.parse(data) as DeepgramMessage
    } catch {
      return
    }
    if (message.type !== 'Results') return
    const best = message.channel?.alternatives?.[0]
    if (message.is_final) {
      const text = (best?.transcript ?? '').trim()
      if (text) this.finals.push({ text, confidence: typeof best?.confidence === 'number' ? best.confidence : null, language: best?.languages?.[0] ?? null })
    }
    if (message.from_finalize) {
      this.onFinalized?.()
      this.onFinalized = null
    }
  }

  private sendAudio(audio: ArrayBuffer): void {
    if (this.hasFailed || this.isClosed) return
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(audio)
    else this.unsentAudio.push(audio)
  }

  private fail(): false {
    this.hasFailed = true
    this.unsentAudio = []
    this.onFinalized?.()
    this.onFinalized = null
    this.releaseMicrophone()
    return false
  }

  private releaseMicrophone(): void {
    for (const track of this.microphoneStream?.getTracks() ?? []) track.stop()
    this.microphoneStream = null
    void this.audioContext?.close()
    this.audioContext = null
  }

  private close(): void {
    this.isClosed = true
    this.unsentAudio = []
    this.socket?.close()
    this.socket = null
  }
}

/** Float samples (-1..1) as 16-bit little-endian PCM, the encoding the stream is opened with. */
export function toPcm16(samples: Float32Array): ArrayBuffer {
  const pcm = new Int16Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]!))
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return pcm.buffer
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
