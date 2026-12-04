/**
 * Plays Wiser's voice. The server sends each answer as numbered pieces over the event socket: MP3 (ElevenLabs, small
 * chunks when it streams, whole sentences when it doesn't), or raw 16-bit PCM as it is made (Deepgram, `format`
 * "pcm_s16le_<rate>"), which is scheduled straight onto the audio clock.
 * Each MP3 answer gets one media stream and its pieces are appended to it in order (even if one arrives late), so
 * playback starts with the first chunk and runs without gaps. Only one answer plays at a time; a new
 * answer or a key press stops the old one.
 */

/** ~30 level updates a second, like the mic, so the buddy moves with the voice. */
const LEVEL_SAMPLE_INTERVAL_MS = 33

export interface AnswerSpeechCallbacks {
  /** Wiser started or stopped talking. */
  onSpeakingChange(isSpeaking: boolean): void
  /** Loudness of what's playing, 0..1. */
  onLevel(level: number): void
}

/** A little headroom before the first PCM piece plays, so the next one is there before this one ends. */
const PCM_LEAD_SECONDS = 0.06

/** One answer as raw PCM: each piece becomes a buffer played right after the one before. */
interface PcmStream {
  answerId: string
  sampleRate: number
  pieces: Map<number, Uint8Array>
  nextIndex: number
  pieceCount: number | null
  /** Where on the audio clock the next piece starts. */
  playhead: number
  playing: Set<AudioBufferSourceNode>
}

/** The sample rate of a "pcm_s16le_<rate>" piece; null for MP3. */
function pcmSampleRate(format: string | undefined): number | null {
  const rate = Number(/^pcm_s16le_(\d+)$/.exec(format ?? '')?.[1])
  return Number.isFinite(rate) && rate > 0 ? rate : null
}

/** One answer's playback: an audio element fed by a MediaSource. */
interface AnswerStream {
  answerId: string
  audioElement: HTMLAudioElement
  mediaSource: MediaSource
  objectUrl: string
  elementSource: MediaElementAudioSourceNode
  sourceBuffer: SourceBuffer | null
  /** Pieces waiting their turn, by index. */
  pieces: Map<number, Uint8Array<ArrayBuffer>>
  nextIndex: number
  pieceCount: number | null
  hasEnded: boolean
}

export class AnswerSpeechPlayer {
  private audioContext: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private answerId: string | null = null
  private stream: AnswerStream | null = null
  private pcm: PcmStream | null = null
  private isSpeaking = false
  private levelTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly callbacks: AnswerSpeechCallbacks) {}

  /** A new answer began: drop whatever was playing for the last one. */
  startAnswer(answerId: string): void {
    this.stop()
    this.answerId = answerId
  }

  /** One piece of the answer: an MP3 chunk or sentence, or a stretch of PCM (`format` says which). */
  addAudio(answerId: string, index: number, audioBase64: string, format?: string): void {
    if (answerId !== this.answerId) return
    const sampleRate = pcmSampleRate(format)
    if (sampleRate) {
      const pcm = this.pcm ?? this.openPcm(answerId, sampleRate)
      pcm.pieces.set(index, Uint8Array.from(atob(audioBase64), (character) => character.charCodeAt(0)))
      this.schedulePcm(pcm)
      return
    }
    const stream = this.stream ?? this.openStream(answerId)
    stream.pieces.set(index, Uint8Array.from(atob(audioBase64), (character) => character.charCodeAt(0)))
    this.appendReadyPieces(stream)
  }

  /** The server sent every piece of this answer. True when there is something of it to play. */
  endAnswer(answerId: string, pieceCount: number): boolean {
    if (answerId !== this.answerId) return false
    if (this.pcm) {
      this.pcm.pieceCount = pieceCount
      this.schedulePcm(this.pcm)
      return true
    }
    if (!this.stream) {
      // Nothing came through (the voice failed for this answer).
      this.setSpeaking(false)
      return false
    }
    this.stream.pieceCount = pieceCount
    this.appendReadyPieces(this.stream)
    return true
  }

  /** Silence now: the user pressed the key, or the call ended. */
  stop(): void {
    this.answerId = null
    const pcm = this.pcm
    this.pcm = null
    pcm?.playing.forEach((source) => {
      source.onended = null
      try {
        source.stop()
      } catch {
        // Not started yet, or already over.
      }
      source.disconnect()
    })
    const stream = this.stream
    this.stream = null
    if (stream) {
      stream.audioElement.pause()
      stream.elementSource.disconnect()
      stream.audioElement.removeAttribute('src')
      stream.audioElement.load()
      URL.revokeObjectURL(stream.objectUrl)
    }
    this.setSpeaking(false)
  }

  private openPcm(answerId: string, sampleRate: number): PcmStream {
    this.pcm = { answerId, sampleRate, pieces: new Map(), nextIndex: 0, pieceCount: null, playhead: 0, playing: new Set() }
    return this.pcm
  }

  /** Plays every piece that is next in line, each starting where the last ends; ends the answer after the last. */
  private schedulePcm(pcm: PcmStream): void {
    if (this.pcm !== pcm) return
    const audioContext = this.ensureAudioContext()
    for (let piece = pcm.pieces.get(pcm.nextIndex); piece; piece = pcm.pieces.get(pcm.nextIndex)) {
      pcm.pieces.delete(pcm.nextIndex)
      pcm.nextIndex += 1
      const sampleCount = piece.byteLength >> 1
      if (sampleCount === 0) continue
      const samples = new DataView(piece.buffer, piece.byteOffset, sampleCount * 2)
      const buffer = audioContext.createBuffer(1, sampleCount, pcm.sampleRate)
      const channel = buffer.getChannelData(0)
      for (let sample = 0; sample < sampleCount; sample += 1) channel[sample] = samples.getInt16(sample * 2, true) / 32768
      const source = audioContext.createBufferSource()
      source.buffer = buffer
      source.connect(this.analyser!)
      const startsAt = Math.max(pcm.playhead, audioContext.currentTime + PCM_LEAD_SECONDS)
      source.start(startsAt)
      pcm.playhead = startsAt + buffer.duration
      pcm.playing.add(source)
      source.onended = () => {
        pcm.playing.delete(source)
        source.disconnect()
        this.finishPcmIfDone(pcm)
      }
      if (!this.isSpeaking) {
        // Said to be speaking when the sound really starts, not when it was queued.
        setTimeout(() => {
          if (this.pcm === pcm) this.setSpeaking(true)
        }, Math.max(0, (startsAt - audioContext.currentTime) * 1000))
      }
    }
    this.finishPcmIfDone(pcm)
  }

  private finishPcmIfDone(pcm: PcmStream): void {
    if (this.pcm !== pcm || pcm.pieceCount === null || pcm.nextIndex < pcm.pieceCount || pcm.playing.size > 0) return
    this.pcm = null
    this.setSpeaking(false)
  }

  private openStream(answerId: string): AnswerStream {
    const audioContext = this.ensureAudioContext()
    const mediaSource = new MediaSource()
    const audioElement = new Audio()
    const objectUrl = URL.createObjectURL(mediaSource)
    audioElement.src = objectUrl
    // Through the analyser so the buddy moves with the voice.
    const elementSource = audioContext.createMediaElementSource(audioElement)
    elementSource.connect(this.analyser!)
    const stream: AnswerStream = {
      answerId,
      audioElement,
      mediaSource,
      objectUrl,
      elementSource,
      sourceBuffer: null,
      pieces: new Map(),
      nextIndex: 0,
      pieceCount: null,
      hasEnded: false
    }
    mediaSource.addEventListener('sourceopen', () => {
      if (this.stream !== stream) return
      const sourceBuffer = mediaSource.addSourceBuffer('audio/mpeg')
      // Each whole sentence is its own MP3 starting at time 0; play them one after another.
      sourceBuffer.mode = 'sequence'
      sourceBuffer.addEventListener('updateend', () => this.appendReadyPieces(stream))
      sourceBuffer.addEventListener('error', () => console.error('could not play a piece of speech'))
      stream.sourceBuffer = sourceBuffer
      this.appendReadyPieces(stream)
    })
    audioElement.addEventListener('playing', () => {
      if (this.stream === stream) this.setSpeaking(true)
    })
    audioElement.addEventListener('ended', () => {
      if (this.stream === stream) this.setSpeaking(false)
    })
    this.stream = stream
    return stream
  }

  /** Appends the next piece in line once the buffer is free; closes the stream after the last. */
  private appendReadyPieces(stream: AnswerStream): void {
    const sourceBuffer = stream.sourceBuffer
    if (this.stream !== stream || !sourceBuffer || sourceBuffer.updating || stream.hasEnded) return
    const piece = stream.pieces.get(stream.nextIndex)
    if (piece) {
      stream.pieces.delete(stream.nextIndex)
      stream.nextIndex += 1
      try {
        sourceBuffer.appendBuffer(piece)
      } catch (error) {
        console.error('could not queue a piece of speech:', error)
        return
      }
      if (stream.audioElement.paused) {
        void this.ensureAudioContext()
        stream.audioElement.play().catch((error: unknown) => console.error('could not start speech:', error))
      }
      return
    }
    if (stream.pieceCount !== null && stream.nextIndex >= stream.pieceCount && stream.mediaSource.readyState === 'open') {
      stream.hasEnded = true
      stream.mediaSource.endOfStream()
      // Every piece failed to play: there will be no 'ended'.
      if (stream.audioElement.paused) this.setSpeaking(false)
    }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioContext) {
      this.audioContext = new AudioContext()
      this.analyser = this.audioContext.createAnalyser()
      this.analyser.fftSize = 1024
      this.analyser.connect(this.audioContext.destination)
    }
    void this.audioContext.resume()
    return this.audioContext
  }

  private setSpeaking(isSpeaking: boolean): void {
    if (isSpeaking === this.isSpeaking) return
    this.isSpeaking = isSpeaking
    if (isSpeaking) this.startLevelSampling()
    else this.stopLevelSampling()
    this.callbacks.onSpeakingChange(isSpeaking)
  }

  private startLevelSampling(): void {
    this.stopLevelSampling()
    const analyser = this.analyser
    if (!analyser) return
    const samples = new Float32Array(analyser.fftSize)
    this.levelTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      let sumOfSquares = 0
      for (const sample of samples) sumOfSquares += sample * sample
      this.callbacks.onLevel(Math.sqrt(sumOfSquares / samples.length))
    }, LEVEL_SAMPLE_INTERVAL_MS)
  }

  private stopLevelSampling(): void {
    if (this.levelTimer) clearInterval(this.levelTimer)
    this.levelTimer = null
  }
}
