/**
 * Live dictation: streams the microphone to ElevenLabs' realtime speech-to-text
 * (Scribe v2 Realtime) and reports words while the user is still speaking.
 * `partial` is the phrase in progress and may change; `committed` is a finished
 * phrase that won't (ElevenLabs commits when the speaker pauses). Fillers and
 * false starts are dropped on ElevenLabs' side (`no_verbatim`).
 *
 * The microphone opens straight away; audio captured before the socket is up
 * (the token can take a moment) is held and sent once it connects, so the first
 * words aren't lost.
 */

const REALTIME_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime'
const SAMPLE_RATE = 16_000
/** 2048 samples at 16 kHz: a chunk every 128 ms. */
const CHUNK_SAMPLES = 2048
/** A pause this long ends a phrase, which then gets typed in hands-free mode. */
const PAUSE_ENDS_PHRASE_SECONDS = 0.6
/** After the last audio, how long to wait for the final words before giving up on them. */
const FINAL_PHRASE_TIMEOUT_MS = 2_500
/** How long to wait for the socket to open at the end, if it's still connecting. */
const OPEN_TIMEOUT_MS = 4_000

export interface LiveDictationHandlers {
  onPartial(text: string): void
  onCommitted(text: string): void
  /** The live connection failed; whatever was said since is lost from it (the caller has a fallback). */
  onFailed(reason: string): void
}

export class LiveDictation {
  private socket: WebSocket | null = null
  private microphoneStream: MediaStream | null = null
  private audioContext: AudioContext | null = null
  private unsentChunks: string[] = []
  private hasFailed = false
  private isClosed = false
  /** The phrase in progress, so the end knows whether there's anything left to wait for. */
  private latestPartial = ''
  private onNextCommit: (() => void) | null = null
  private socketOpened: Promise<boolean> = Promise.resolve(false)

  constructor(
    private readonly handlers: LiveDictationHandlers,
    /** The real microphone (see PhraseDictationOptions.openMicrophone for why not the page's getUserMedia). */
    private readonly openMicrophone: (constraints: MediaStreamConstraints) => Promise<MediaStream> = (wanted) => navigator.mediaDevices.getUserMedia(wanted)
  ) {}

  async start(token: Promise<string>, constraints: MediaTrackConstraints): Promise<void> {
    this.socketOpened = token.then((resolvedToken) => this.connect(resolvedToken)).catch((error: unknown) => {
      this.fail(`no token: ${error instanceof Error ? error.message : String(error)}`)
      return false
    })
    try {
      this.microphoneStream = await this.openMicrophone({ audio: constraints, video: false })
      if (this.isClosed) return this.releaseMicrophone()
      // Chromium resamples the mic to the context's rate: 16 kHz is what the model takes.
      this.audioContext = new AudioContext({ sampleRate: SAMPLE_RATE })
      const source = this.audioContext.createMediaStreamSource(this.microphoneStream)
      // ScriptProcessor rather than an AudioWorklet: the page's security policy doesn't allow the worklet's blob module.
      const processor = this.audioContext.createScriptProcessor(CHUNK_SAMPLES, 1, 1)
      processor.onaudioprocess = (event) => this.sendAudio(toBase64Pcm(event.inputBuffer.getChannelData(0)), false)
      source.connect(processor)
      // A processor only runs when connected onward; it outputs silence.
      processor.connect(this.audioContext.destination)
    } catch (error) {
      this.fail(`microphone: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Stops listening, waits for the last phrase, and closes. Resolves once nothing more will arrive. */
  async finish(): Promise<void> {
    this.releaseMicrophone()
    const isOpen = await Promise.race([this.socketOpened, sleep(OPEN_TIMEOUT_MS).then(() => false)])
    if (!isOpen || this.hasFailed || !this.socket) return this.close()
    const lastPhraseCommitted = new Promise<void>((resolve) => (this.onNextCommit = resolve))
    // A tenth of a second of silence carries the commit, and ends the last phrase.
    this.sendAudio(toBase64Pcm(new Float32Array(SAMPLE_RATE / 10)), true)
    if (this.latestPartial) await Promise.race([lastPhraseCommitted, sleep(FINAL_PHRASE_TIMEOUT_MS)])
    this.close()
  }

  /** Stops without reporting anything more. */
  cancel(): void {
    this.isClosed = true
    this.releaseMicrophone()
    this.close()
  }

  private connect(token: string): Promise<boolean> {
    if (this.isClosed) return Promise.resolve(false)
    const query = new URLSearchParams({
      model_id: 'scribe_v2_realtime',
      token,
      audio_format: `pcm_${SAMPLE_RATE}`,
      commit_strategy: 'vad',
      vad_silence_threshold_secs: String(PAUSE_ENDS_PHRASE_SECONDS),
      no_verbatim: 'true'
    })
    const socket = new WebSocket(`${REALTIME_URL}?${query}`)
    this.socket = socket
    socket.addEventListener('message', (event) => this.handleMessage(String(event.data)))
    socket.addEventListener('close', (event) => {
      if (!this.isClosed) this.fail(`connection closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`)
    })
    return new Promise((resolve) => {
      socket.addEventListener('open', () => {
        for (const chunk of this.unsentChunks) socket.send(audioMessage(chunk, false))
        this.unsentChunks = []
        resolve(true)
      })
      socket.addEventListener('error', () => {
        this.fail('connection error')
        resolve(false)
      })
    })
  }

  private handleMessage(data: string): void {
    let message: { message_type?: string; text?: string; error?: string }
    try {
      message = JSON.parse(data) as typeof message
    } catch {
      return
    }
    if (message.message_type === 'partial_transcript') {
      this.latestPartial = message.text ?? ''
      this.handlers.onPartial(this.latestPartial)
      return
    }
    if (message.message_type === 'committed_transcript') {
      this.latestPartial = ''
      const text = (message.text ?? '').trim()
      if (text) this.handlers.onCommitted(text)
      this.onNextCommit?.()
      this.onNextCommit = null
      return
    }
    // Every other type that carries an error ends the session (auth, quota, rate limit, input...).
    if (message.error) this.fail(`${message.message_type}: ${message.error}`)
  }

  private sendAudio(base64Pcm: string, commit: boolean): void {
    if (this.hasFailed || this.isClosed) return
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(audioMessage(base64Pcm, commit))
    else this.unsentChunks.push(base64Pcm)
  }

  private fail(reason: string): void {
    if (this.hasFailed || this.isClosed) return
    this.hasFailed = true
    this.handlers.onFailed(reason)
    this.onNextCommit?.()
  }

  private releaseMicrophone(): void {
    for (const track of this.microphoneStream?.getTracks() ?? []) track.stop()
    this.microphoneStream = null
    void this.audioContext?.close()
    this.audioContext = null
  }

  private close(): void {
    this.isClosed = true
    this.unsentChunks = []
    this.socket?.close()
    this.socket = null
  }
}

function audioMessage(base64Pcm: string, commit: boolean): string {
  return JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: base64Pcm, commit, sample_rate: SAMPLE_RATE })
}

/** Float samples (-1..1) as 16-bit little-endian PCM, base64. */
function toBase64Pcm(samples: Float32Array): string {
  const pcm = new Int16Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]!))
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  const bytes = new Uint8Array(pcm.buffer)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]!)
  return btoa(binary)
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
