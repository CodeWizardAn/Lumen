import type { LiveDictationHandlers } from './liveDictation'
import { resampleFloat32 } from './phraseDictation'
import { toPcm16 } from './questionStream'

/**
 * Live dictation on Deepgram: the microphone streams to it and words come back while they're still being said.
 * `partial` is the phrase in progress (it may still change); `committed` is a finished phrase that won't, sent when
 * Deepgram hears a pause (see the server's endpointing). Same handlers as the ElevenLabs engine (liveDictation.ts),
 * so the rest of dictation doesn't know which one is listening.
 *
 * The microphone opens at once; audio from before the socket is up is held and sent when it opens, so the first
 * words aren't lost. If the connection fails, `onFailed` says so and the recording made alongside is sent instead.
 */

const SAMPLE_RATE = 16_000
/** 2048 samples at 16 kHz: a chunk every 128 ms. */
const CHUNK_SAMPLES = 2048
/** After the last audio, how long to wait for the final words before giving up on them. */
const FINAL_WORDS_TIMEOUT_MS = 2_500
/** How long to wait for the socket to open at the end, if it's still connecting. */
const OPEN_TIMEOUT_MS = 4_000
/** Keeps Deepgram's socket alive across long pauses (Deepgram closes idle streams after ~10 s). */
const KEEP_ALIVE_MS = 5_000

interface DeepgramMessage {
  type?: string
  is_final?: boolean
  speech_final?: boolean
  from_finalize?: boolean
  channel?: { alternatives?: Array<{ transcript?: string }> }
}

export class DeepgramDictation {
  private socket: WebSocket | null = null
  private microphoneStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private ownsAudioContext = true
  private processor: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null
  private unsentAudio: ArrayBuffer[] = []
  private hasFailed = false
  private isClosed = false
  private socketOpened: Promise<boolean> = Promise.resolve(false)
  /** Finished stretches of the phrase in progress, not yet committed (a phrase ends at a pause). */
  private phraseSoFar = ''
  private onFinalized: (() => void) | null = null
  /** Held until release (see `finishWith`): every finished phrase so far. */
  private heldText = ''

  constructor(
    private readonly handlers: LiveDictationHandlers,
    /** The real microphone (see PhraseDictationOptions.openMicrophone for why not the page's getUserMedia). */
    private readonly openMicrophone: (constraints: MediaStreamConstraints) => Promise<MediaStream> = (wanted) => navigator.mediaDevices.getUserMedia(wanted),
    /**
     * Given, nothing is typed while they speak: the caption shows the words, and on release the whole dictation is
     * cleaned once (this resolves to the cleaned words, or null to type them as heard) and committed as one. Typed
     * phrase by phrase, the words skipped the cleanup that reads the whole dictation and its context.
     */
    private readonly finishWith?: (text: string) => Promise<string | null>,
    /** Optional shared warm 16 kHz AudioContext to avoid CoreAudio cold-start lag on every press. */
    private readonly getAudioContext?: () => AudioContext
  ) {}

  async start(where: Promise<{ url: string; token: string }>, constraints: MediaTrackConstraints): Promise<void> {
    this.socketOpened = where
      .then((address) => this.connect(address))
      .catch((error: unknown) => this.fail(`no address: ${error instanceof Error ? error.message : String(error)}`))
    try {
      this.microphoneStream = await this.openMicrophone({ audio: constraints, video: false })
      if (this.isClosed) return this.releaseMicrophone()
      if (this.getAudioContext) {
        this.audioContext = this.getAudioContext()
        this.ownsAudioContext = false
      } else {
        const audioTracks = this.microphoneStream?.getAudioTracks?.() ?? this.microphoneStream?.getTracks?.() ?? []
        const trackRate = audioTracks[0]?.getSettings?.()?.sampleRate
        this.audioContext = new AudioContext(trackRate ? { sampleRate: trackRate } : {})
        this.ownsAudioContext = true
      }
      if (typeof this.audioContext.addEventListener === 'function') {
        this.audioContext.addEventListener('statechange', () => {
          if (this.audioContext?.state === 'suspended') void this.audioContext.resume?.()
        })
      }
      if (this.audioContext.state === 'suspended' && typeof this.audioContext.resume === 'function') {
        void this.audioContext.resume().catch(() => undefined)
      }
      this.source = this.audioContext.createMediaStreamSource(this.microphoneStream)
      // ScriptProcessor rather than an AudioWorklet: the page's security policy doesn't allow the worklet's blob module.
      this.processor = this.audioContext.createScriptProcessor(CHUNK_SAMPLES, 1, 1)
      this.processor.onaudioprocess = (event) => {
        const raw = event.inputBuffer.getChannelData(0)
        const currentRate = this.audioContext?.sampleRate ?? SAMPLE_RATE
        const resampled = currentRate !== SAMPLE_RATE ? resampleFloat32(raw, currentRate, SAMPLE_RATE) : raw
        this.sendAudio(toPcm16(resampled))
      }
      this.source.connect(this.processor)
      // A processor only runs when connected onward; it outputs silence.
      this.processor.connect(this.audioContext.destination)
    } catch (error) {
      this.fail(`microphone: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Stops listening, waits for the last words, commits them, and closes. Resolves once nothing more will arrive. */
  async finish(): Promise<void> {
    this.releaseMicrophone()
    const isOpen = await Promise.race([this.socketOpened, sleep(OPEN_TIMEOUT_MS).then(() => false)])
    if (!isOpen || this.hasFailed || !this.socket) return this.close()
    // Finalize makes Deepgram hear whatever is left right away rather than waiting for a pause.
    const finalized = new Promise<void>((resolve) => (this.onFinalized = resolve))
    this.socket.send(JSON.stringify({ type: 'Finalize' }))
    await Promise.race([finalized, sleep(FINAL_WORDS_TIMEOUT_MS)])
    this.commitPhrase()
    this.socket?.send(JSON.stringify({ type: 'CloseStream' }))
    this.close()
    if (this.finishWith && this.heldText) {
      const heard = this.heldText
      this.heldText = ''
      const cleaned = await this.finishWith(heard).catch(() => null)
      this.handlers.onCommitted(cleaned?.trim() || heard)
    }
  }

  /** Stops without reporting anything more. */
  cancel(): void {
    this.isClosed = true
    this.releaseMicrophone()
    this.close()
  }

  private connect(address: { url: string; token: string }): Promise<boolean> {
    if (this.isClosed) return Promise.resolve(false)
    // A browser socket can't set headers: Deepgram takes the short-lived token as the socket's protocol instead.
    const socket = new WebSocket(address.url, ['bearer', address.token])
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.addEventListener('message', (event) => this.handleMessage(event.data))
    socket.addEventListener('close', (event) => {
      if (!this.isClosed) this.fail(`connection closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`)
    })
    return new Promise((resolve) => {
      socket.addEventListener('open', () => {
        for (const audio of this.unsentAudio) socket.send(audio)
        this.unsentAudio = []
        this.keepAliveTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'KeepAlive' }))
        }, KEEP_ALIVE_MS)
        resolve(true)
      })
      socket.addEventListener('error', () => resolve(this.fail('connection error')))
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
    const words = (message.channel?.alternatives?.[0]?.transcript ?? '').trim()
    if (message.is_final) {
      this.phraseSoFar = join(this.phraseSoFar, words)
      // A pause ended the phrase: it's typed now. Otherwise it's shown, and more of it is on its way.
      if (message.speech_final) this.commitPhrase()
      else this.handlers.onPartial(join(this.heldText, this.phraseSoFar))
    } else if (words) {
      this.handlers.onPartial(join(this.heldText, join(this.phraseSoFar, words)))
    }
    if (message.from_finalize) {
      this.onFinalized?.()
      this.onFinalized = null
    }
  }

  private commitPhrase(): void {
    const phrase = this.phraseSoFar
    this.phraseSoFar = ''
    if (!phrase) return
    if (this.finishWith) {
      // Held for the release; the caption keeps showing everything said so far.
      this.heldText = join(this.heldText, phrase)
      this.handlers.onPartial(this.heldText)
    } else this.handlers.onCommitted(phrase)
  }

  private sendAudio(audio: ArrayBuffer): void {
    if (this.hasFailed || this.isClosed) return
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(audio)
    else this.unsentAudio.push(audio)
  }

  private fail(reason: string): false {
    if (this.hasFailed || this.isClosed) return false
    this.hasFailed = true
    this.unsentAudio = []
    this.handlers.onFailed(reason)
    this.onFinalized?.()
    this.onFinalized = null
    return false
  }

  private releaseMicrophone(): void {
    if (this.processor) {
      this.processor.onaudioprocess = null
      this.processor.disconnect()
      this.processor = null
    }
    if (this.source) {
      this.source.disconnect()
      this.source = null
    }
    for (const track of this.microphoneStream?.getTracks() ?? []) track.stop()
    this.microphoneStream = null
    if (this.ownsAudioContext) void this.audioContext?.close()
    this.audioContext = null
  }

  private close(): void {
    this.isClosed = true
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
    this.unsentAudio = []
    this.socket?.close()
    this.socket = null
  }
}

function join(before: string, after: string): string {
  return [before, after].filter(Boolean).join(' ')
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
