import { DeepgramSpeaker } from './deepgram'
import { SENTENCE_BOUNDARY, type Speaker, type SpeechEventBody, type SpeechTiming } from './elevenLabsSpeech'
import { bytesToBase64 } from './base64'

/**
 * Wiser's voice on one Deepgram WebSocket per answer (Aura-2 voices,
 * https://developers.deepgram.com/reference/text-to-speech/speak-streaming). The socket opens when the answer starts,
 * so its handshake overlaps the model's thinking: a request per sentence (DeepgramSpeaker) paid a new connection
 * for every sentence, about a second to the first sound (measured 2 Dec 2026). Each sentence is sent and flushed
 * as soon as it ends, and the raw audio that comes back is passed to the app as it arrives.
 *
 * If the socket can't open, or closes before any audio came back, everything said so far goes to the
 * sentence-at-a-time speaker instead, so the answer is still voiced.
 */

const SAMPLE_RATE = 24_000
export const DEEPGRAM_STREAM_FORMAT = `pcm_s16le_${SAMPLE_RATE}`
const BYTES_PER_SECOND = SAMPLE_RATE * 2
const CONNECT_TIMEOUT_MS = 3_000
/** Deepgram takes at most 20 flushes a minute on a socket; past this many, the rest of the answer is flushed once at the end. */
const MAX_FLUSHES = 18

type DeepgramMessage = { type?: string; description?: string; code?: string }

export class DeepgramStreamingSpeaker implements Speaker {
  private pendingText = ''
  /** Everything said so far, for the fallback. */
  private allText = ''
  /** Sentences held back once the flushes ran out, said together at the end. */
  private heldText = ''
  private flushesSent = 0
  private flushesDone = 0
  private hasFinished = false
  private isSettled = false
  private fallback: DeepgramSpeaker | null = null
  private socket: WebSocket | null = null
  /** Sends go out in order, once the socket is open (null: it never opened). */
  private sendQueue: Promise<WebSocket | null>
  private publishQueue: Promise<void> = Promise.resolve()
  private pieceCount = 0
  /** Audio received and not yet sent to the app. */
  private held: Uint8Array = new Uint8Array(0)
  private readonly createdAt = Date.now()
  private firstSentenceAt: number | null = null
  private resolveDone: () => void = () => {}
  /** Settles once all audio is sent (or the answer was dropped); hand it to waitUntil. */
  readonly done = new Promise<void>((resolve) => {
    this.resolveDone = resolve
  })

  constructor(
    private readonly apiKey: string,
    /** An Aura-2 model, which names the voice ("aura-2-odysseus-en"). */
    private readonly voiceModel: string,
    private readonly publish: (event: SpeechEventBody) => Promise<void>
  ) {
    this.sendQueue = this.connect().catch((error: unknown) => {
      console.error('voice: Deepgram stream unavailable, voicing sentence by sentence', error instanceof Error ? error.message : error)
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
    let boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    while (boundary) {
      const sentenceEnd = boundary.index + boundary[0].length
      this.say(this.pendingText.slice(0, sentenceEnd))
      this.pendingText = this.pendingText.slice(sentenceEnd)
      boundary = SENTENCE_BOUNDARY.exec(this.pendingText)
    }
  }

  finish(): void {
    if (this.hasFinished) return
    this.hasFinished = true
    if (this.fallback) {
      this.fallback.finish()
      return
    }
    const rest = `${this.heldText} ${this.pendingText}`
    this.heldText = ''
    this.pendingText = ''
    this.say(rest, true)
    this.endIfDone()
  }

  cancel(): void {
    this.hasFinished = true
    this.fallback?.cancel()
    this.closeSocket()
    this.settle()
  }

  private async connect(): Promise<WebSocket> {
    const query = new URLSearchParams({ model: this.voiceModel, encoding: 'linear16', sample_rate: String(SAMPLE_RATE) })
    // Workers open outgoing WebSockets with an upgrade fetch over https. A timeout signal would stay tied to the
    // socket and cut it off mid-answer, so a timer races it instead.
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    const response = await Promise.race([
      fetch(`https://api.deepgram.com/v1/speak?${query}`, { headers: { Upgrade: 'websocket', authorization: `Token ${this.apiKey}` } }),
      new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => reject(new Error(`no answer from Deepgram in ${CONNECT_TIMEOUT_MS} ms`)), CONNECT_TIMEOUT_MS)
      })
    ]).finally(() => clearTimeout(connectTimer))
    const socket = response.webSocket
    if (!socket) throw new Error(`no WebSocket (${response.status} ${(await response.text()).slice(0, 200)})`)
    socket.accept()
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.addEventListener('message', (event) => this.handleMessage(event.data))
    socket.addEventListener('close', (event) => this.handleClose(event.code, event.reason))
    socket.addEventListener('error', () => this.handleClose(1006, 'socket error'))
    console.log(`voice: Deepgram stream open (${this.voiceModel}) after ${Date.now() - this.createdAt} ms`)
    return socket
  }

  /** One sentence (or, at the end, what is left): sent, then flushed so it's voiced now rather than with the next. */
  private say(rawText: string, isLast = false): void {
    // Collapses the line breaks left where tags were cut out, and drops markdown and stray tags the voice would read out.
    const text = rawText.replace(/<\/?[^<>\s]{1,30}>/g, '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim()
    if (!/[\p{L}\p{N}]/u.test(text)) return
    if (!isLast && this.flushesSent >= MAX_FLUSHES) {
      this.heldText += ` ${text}`
      return
    }
    this.firstSentenceAt ??= Date.now()
    this.flushesSent += 1
    this.enqueueSend({ type: 'Speak', text })
    this.enqueueSend({ type: 'Flush' })
  }

  private enqueueSend(message: Record<string, string>): void {
    this.sendQueue = this.sendQueue.then((socket) => {
      if (socket && !this.fallback && socket.readyState === WebSocket.READY_STATE_OPEN) socket.send(JSON.stringify(message))
      return socket
    })
  }

  private handleMessage(data: string | ArrayBuffer): void {
    if (this.isSettled || this.fallback) return
    if (typeof data !== 'string') {
      this.addAudio(new Uint8Array(data))
      return
    }
    let message: DeepgramMessage
    try {
      message = JSON.parse(data) as DeepgramMessage
    } catch {
      return
    }
    if (message.type === 'Flushed') {
      this.flushesDone += 1
      // Everything asked for so far has been voiced: what is held goes out now rather than waiting for more.
      this.sendHeld(true)
      this.endIfDone()
    } else if (message.type === 'Warning') {
      console.error(`voice: Deepgram stream warning: ${message.code ?? ''} ${(message.description ?? '').slice(0, 200)}`)
    }
  }

  /** The first tenth of a second goes at once, then about 0.4 s a piece, never splitting a sample. */
  private addAudio(audio: Uint8Array): void {
    if (audio.byteLength === 0) return
    const both = new Uint8Array(this.held.byteLength + audio.byteLength)
    both.set(this.held)
    both.set(audio, this.held.byteLength)
    this.held = both
    this.sendHeld(false)
  }

  private sendHeld(isAll: boolean): void {
    const wanted = isAll ? 2 : Math.round(BYTES_PER_SECOND * (this.pieceCount === 0 ? 0.1 : 0.4))
    if (this.held.byteLength < wanted) return
    const whole = this.held.byteLength - (this.held.byteLength % 2)
    if (whole === 0) return
    const piece = this.held.slice(0, whole)
    this.held = this.held.slice(whole)
    const index = this.pieceCount
    this.pieceCount += 1
    const timing: SpeechTiming | undefined =
      index === 0
        ? { voice: `deepgram ${this.voiceModel} (stream)`, firstSentenceMs: (this.firstSentenceAt ?? Date.now()) - this.createdAt, firstSoundMs: Date.now() - this.createdAt }
        : undefined
    this.publishQueue = this.publishQueue.then(() =>
      this.publish({ type: 'speech', index, audio: bytesToBase64(piece), format: DEEPGRAM_STREAM_FORMAT, ...(timing ? { timing } : {}) })
    )
  }

  /** The answer is over and every flush has come back: the app is told how many pieces to expect. */
  private endIfDone(): void {
    if (this.isSettled || this.fallback || !this.hasFinished || this.flushesDone < this.flushesSent) return
    this.sendHeld(true)
    this.isSettled = true
    const count = this.pieceCount
    console.log(`voice: Deepgram streamed ${count} pieces for ${this.flushesSent} sentences in ${Date.now() - this.createdAt} ms`)
    this.publishQueue = this.publishQueue.then(() => this.publish({ type: 'speech-end', count }))
    this.enqueueSend({ type: 'Close' })
    void this.sendQueue.finally(() => this.closeSocket())
    void this.publishQueue.catch(() => {}).finally(this.resolveDone)
  }

  private handleClose(code: number, reason: string): void {
    if (this.isSettled || this.fallback) return
    console.error(`voice: Deepgram stream closed early (${code} ${reason.slice(0, 200)})`)
    if (this.pieceCount === 0 && this.held.byteLength === 0) {
      this.switchToFallback()
      return
    }
    // Some of it was voiced: the rest is lost, and the app is told what it has.
    this.flushesDone = this.flushesSent
    this.hasFinished = true
    this.endIfDone()
  }

  private switchToFallback(): void {
    if (this.fallback || this.isSettled) return
    this.closeSocket()
    const fallback = new DeepgramSpeaker(this.apiKey, this.voiceModel, this.publish)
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
    const socket = this.socket
    this.socket = null
    try {
      socket?.close(1000, 'done')
    } catch {
      // Already closed.
    }
  }
}
