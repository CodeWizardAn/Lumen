import { ElevenLabsSpeaker, SENTENCE_BOUNDARY, type ElevenLabsSpeechEnv, type SpeechEventBody } from './elevenLabsSpeech'

/**
 * Wiser's voice, streamed: one ElevenLabs WebSocket per answer. Words go in as
 * the model writes them and raw audio comes back in small chunks, which are
 * passed to the app as they arrive, so Wiser starts talking before a whole
 * sentence exists. Each sentence end is flushed so it's voiced straight away.
 *
 * Two ElevenLabs protocols, picked by ELEVENLABS_MODEL: Eleven v3/v4 models
 * (v4 Turbo: the most natural real-time voice) stream over the Text to Dialogue
 * socket; Flash and older over the Text to Speech one.
 *
 * If the socket can't open, or drops before any audio came back, everything
 * said so far is handed to the sentence-at-a-time speaker instead.
 */

/** The app appends these to one media stream, so MP3 plays gaplessly; raw audio was 8x the size and lagged on slow links. */
export const STREAM_OUTPUT_FORMAT = 'mp3_44100_64'
/** Characters ElevenLabs collects before voicing mid-sentence; lower is sooner, too low sounds choppy (50–500). */
const CHUNK_LENGTH_SCHEDULE = [70, 110, 150, 190]
/** The model can take a while to start answering (a problem to work out, a tool step). */
const INACTIVITY_TIMEOUT_SECONDS = 60
const DEFAULT_VOICE_ID = 'iP95p4xoKVk53GoZ742B'
const CONNECT_TIMEOUT_MS = 5_000
/** The dialogue socket closes after a fixed 20 s without a message; the model can be slow to start answering. */
const DIALOGUE_KEEP_ALIVE_MS = 10_000
/** v4 is expressive; middling stability keeps it natural without drifting into performance. */
const DIALOGUE_STABILITY = 0.5

type StreamMessage = Record<string, unknown>

export class ElevenLabsStreamingSpeaker {
  /** Text not yet sent: the end of the current word. */
  private pendingText = ''
  /** Everything voiced so far, for the fallback. */
  private allText = ''
  private audioChunkCount = 0
  private hasFinished = false
  private isSettled = false
  private fallback: ElevenLabsSpeaker | null = null
  private socket: WebSocket | null = null
  /** Sends and publishes each go out in order. */
  private sendQueue: Promise<WebSocket | null>
  private publishQueue: Promise<void> = Promise.resolve()
  private readonly startedAt = Date.now()
  private firstAudioLogged = false
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null
  private readonly model: string
  private readonly voiceId: string
  /** Eleven v3/v4: the Text to Dialogue socket. */
  private readonly isDialogueModel: boolean
  private resolveDone: () => void = () => {}
  /** Settles once all audio is sent (or the answer was dropped); hand it to waitUntil. */
  readonly done = new Promise<void>((resolve) => {
    this.resolveDone = resolve
  })

  constructor(
    private readonly env: ElevenLabsSpeechEnv & { ELEVENLABS_API_KEY: string },
    private readonly publish: (event: SpeechEventBody) => Promise<void>
  ) {
    this.model = env.ELEVENLABS_MODEL ?? 'eleven_flash_v2_5'
    this.voiceId = env.ELEVENLABS_VOICE_ID ?? DEFAULT_VOICE_ID
    this.isDialogueModel = /^eleven_v[34]/.test(this.model)
    // Connect now: the handshake overlaps with the model's first words being written.
    this.sendQueue = this.connect().catch((error: unknown) => {
      console.error('voice: ElevenLabs stream unavailable, voicing sentence by sentence', error instanceof Error ? error.message : error)
      this.switchToFallback()
      return null
    })
  }

  push(text: string): void {
    if (this.hasFinished || !text) return
    this.allText += text
    if (this.fallback) {
      this.fallback.push(text)
      return
    }
    this.pendingText += text
    // Whole sentences are flushed so each is voiced the moment it ends.
    let boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    while (boundary) {
      const sentenceEnd = boundary.index + boundary[0].length
      this.sendText(this.pendingText.slice(0, sentenceEnd), true)
      this.pendingText = this.pendingText.slice(sentenceEnd)
      boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    }
    // Then every complete word; the half-written one waits.
    const lastSpace = this.pendingText.search(/\s\S*$/)
    if (lastSpace > 0) {
      this.sendText(this.pendingText.slice(0, lastSpace + 1), false)
      this.pendingText = this.pendingText.slice(lastSpace + 1)
    }
  }

  finish(): void {
    if (this.hasFinished) return
    this.hasFinished = true
    if (this.fallback) {
      this.fallback.finish()
      return
    }
    this.sendText(this.pendingText, true)
    this.pendingText = ''
    // Closes the stream once the rest is voiced; a final message follows.
    this.enqueueSend(this.isDialogueModel ? { close_socket: true } : { text: '' })
  }

  cancel(): void {
    this.hasFinished = true
    this.fallback?.cancel()
    this.closeSocket()
    this.settle()
  }

  private async connect(): Promise<WebSocket> {
    const voiceId = this.voiceId
    const query = new URLSearchParams({ model_id: this.model, output_format: STREAM_OUTPUT_FORMAT })
    if (!this.isDialogueModel) query.set('inactivity_timeout', String(INACTIVITY_TIMEOUT_SECONDS))
    const streamUrl = this.isDialogueModel
      ? `https://api.elevenlabs.io/v1/text-to-dialogue/stream-input?${query}`
      : `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream-input?${query}`
    // Workers open outgoing WebSockets with an upgrade fetch over https.
    // A timeout signal on the fetch would stay tied to the socket and cut it off mid-answer, so race a timer instead.
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    const response = await Promise.race([
      fetch(streamUrl, {
        headers: { Upgrade: 'websocket', 'xi-api-key': this.env.ELEVENLABS_API_KEY }
      }),
      new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => reject(new Error(`no answer from ElevenLabs in ${CONNECT_TIMEOUT_MS} ms`)), CONNECT_TIMEOUT_MS)
      })
    ]).finally(() => clearTimeout(connectTimer))
    const socket = response.webSocket
    if (!socket) throw new Error(`no WebSocket (${response.status} ${(await response.text()).slice(0, 200)})`)
    socket.accept()
    this.socket = socket
    socket.addEventListener('message', (event) => this.handleMessage(event.data))
    socket.addEventListener('close', (event) => this.handleClose(event.code, event.reason))
    socket.addEventListener('error', () => this.handleClose(1006, 'socket error'))
    socket.send(
      JSON.stringify(
        this.isDialogueModel
          ? { voices: [voiceId], voice_settings: { stability: DIALOGUE_STABILITY } }
          : {
              text: ' ',
              // Steady and calm: the "Siri-like" delivery, not a salesy one.
              voice_settings: { stability: 0.6, similarity_boost: 0.75, style: 0 },
              generation_config: { chunk_length_schedule: CHUNK_LENGTH_SCHEDULE }
            }
      )
    )
    if (this.isDialogueModel) {
      this.keepAliveTimer = setInterval(() => {
        if (socket.readyState === WebSocket.READY_STATE_OPEN) socket.send(JSON.stringify({ keep_alive: true }))
      }, DIALOGUE_KEEP_ALIVE_MS)
    }
    console.log(`voice: stream open (${this.model}, voice ${voiceId}) after ${Date.now() - this.startedAt} ms`)
    return socket
  }

  private sendText(rawText: string, flush: boolean): void {
    // Collapses the line breaks left where tags were cut out.
    // Also drops markdown and stray tags the model slips in (`i`, **this**, <x>); the voice would read them out.
    const text = rawText.replace(/<\/?[^<>\s]{1,30}>/g, '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim()
    if (!text) {
      if (flush) this.enqueueSend(this.isDialogueModel ? { flush: true } : { text: ' ', flush: true })
      return
    }
    // ElevenLabs wants every piece to end with a space.
    const textMessage = this.isDialogueModel ? { inputs: [{ text: `${text} `, voice_id: this.voiceId, new_turn: false }] } : { text: `${text} ` }
    this.enqueueSend(flush ? { ...textMessage, flush: true } : textMessage)
  }

  private enqueueSend(message: StreamMessage): void {
    this.sendQueue = this.sendQueue.then((socket) => {
      if (socket && !this.fallback && socket.readyState === WebSocket.READY_STATE_OPEN) socket.send(JSON.stringify(message))
      return socket
    })
  }

  private handleMessage(data: string | ArrayBuffer): void {
    if (typeof data !== 'string' || this.isSettled) return
    // The speech socket says isFinal, the dialogue socket is_final.
    let message: { audio?: string | null; isFinal?: boolean | null; is_final?: boolean | null; error?: unknown; message?: string }
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    if (message.audio) {
      if (!this.firstAudioLogged) {
        console.log(`voice: first streamed audio after ${Date.now() - this.startedAt} ms`)
        this.firstAudioLogged = true
      }
      const index = this.audioChunkCount
      this.audioChunkCount += 1
      const audio = message.audio
      this.publishQueue = this.publishQueue.then(() => this.publish({ type: 'speech', index, audio, format: STREAM_OUTPUT_FORMAT }))
    }
    if (message.isFinal || message.is_final) this.endStream()
    else if (message.error) console.error(`voice: ElevenLabs stream error: ${JSON.stringify(message.error).slice(0, 300)} ${message.message ?? ''}`)
  }

  private handleClose(code: number, reason: string): void {
    if (this.isSettled || this.fallback) return
    if (this.hasFinished && code === 1000 && (this.audioChunkCount > 0 || !this.allText.trim())) {
      this.endStream()
      return
    }
    console.error(`voice: ElevenLabs stream closed early (${code} ${reason.slice(0, 200)})`)
    if (this.audioChunkCount === 0 && !this.isSettled) this.switchToFallback()
    else this.endStream()
  }

  /** All audio is in: tell the app how many chunks to expect. */
  private endStream(): void {
    if (this.isSettled) return
    this.isSettled = true
    const count = this.audioChunkCount
    console.log(`voice: streamed ${count} chunks, ${this.allText.replace(/\s+/g, ' ').trim().length} characters, in ${Date.now() - this.startedAt} ms`)
    this.publishQueue = this.publishQueue.then(() => this.publish({ type: 'speech-end', count }))
    this.closeSocket()
    void this.publishQueue.catch(() => {}).finally(this.resolveDone)
  }

  private switchToFallback(): void {
    if (this.fallback || this.isSettled) return
    this.closeSocket()
    const fallback = new ElevenLabsSpeaker(this.env, this.publish)
    this.fallback = fallback
    fallback.push(this.allText)
    if (this.hasFinished) fallback.finish()
    void fallback.done.finally(() => this.settle())
  }

  private settle(): void {
    this.isSettled = true
    this.resolveDone()
  }

  private closeSocket(): void {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer)
    this.keepAliveTimer = null
    const socket = this.socket
    this.socket = null
    try {
      socket?.close(1000, 'done')
    } catch {
      // Already closed.
    }
  }
}
