/**
 * Direct mode: records the question while push-to-talk is held. The mic opens
 * on press and closes on release, so Bluetooth headphones drop back to their
 * high-quality playback mode before Wiser answers (an open mic holds them in
 * call quality).
 */

/** Opus in WebM: small to upload on a slow connection, and ElevenLabs reads it directly. */
const RECORDING_TYPE = 'audio/webm;codecs=opus'
/** Shorter than this is a tap, not a question. */
const MIN_QUESTION_MS = 400

export interface RecordedQuestion {
  audio: ArrayBuffer
  mimeType: string
  durationMs: number
}

interface RecordingState {
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Blob[]
  startedAt: number
  ownsStream?: boolean
}

export class QuestionRecorder {
  private recording: Promise<RecordingState | null> | null = null

  constructor(
    private readonly constraints: MediaTrackConstraints,
    private readonly openMicrophone: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  ) {}

  /** Starts recording; any earlier recording is dropped. */
  start(): void {
    void QuestionRecorder.discard(this.recording)
    this.recording = this.openMicrophone({ audio: this.constraints, video: false })
      .then((stream) => {
        const mimeType = MediaRecorder.isTypeSupported(RECORDING_TYPE) ? RECORDING_TYPE : ''
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
        const chunks: Blob[] = []
        recorder.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) chunks.push(event.data)
        })
        recorder.start()
        return { recorder, stream, chunks, startedAt: performance.now(), ownsStream: true }
      })
      .catch((error: unknown) => {
        console.error('could not open the microphone to record the question:', error)
        return null
      })
  }

  /** Starts recording from an already open stream without claiming ownership of its lifetime. */
  startWithStream(stream: MediaStream): void {
    void QuestionRecorder.discard(this.recording)
    try {
      const mimeType = MediaRecorder.isTypeSupported(RECORDING_TYPE) ? RECORDING_TYPE : ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      const chunks: Blob[] = []
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      })
      recorder.start()
      this.recording = Promise.resolve({ recorder, stream, chunks, startedAt: performance.now(), ownsStream: false })
    } catch (error) {
      console.error('could not start recorder with stream:', error)
      this.recording = null
    }
  }

  /** Stops and returns the question, or null if there was none (a tap, or no mic). */
  async finish(): Promise<RecordedQuestion | null> {
    const recording = await this.recording
    this.recording = null
    if (!recording) return null
    const { recorder, stream, chunks, startedAt } = recording
    const durationMs = performance.now() - startedAt
    try {
      if (recorder.state !== 'inactive') {
        const stopped = new Promise<void>((resolve) => recorder.addEventListener('stop', () => resolve(), { once: true }))
        recorder.stop()
        await Promise.race([stopped, new Promise<void>((r) => setTimeout(r, 1000))])
      }
    } catch {
      // Ignore if stop was already triggered or in inactive state
    }
    if (recording.ownsStream !== false) {
      for (const track of stream.getTracks()) track.stop()
    }
    if (durationMs < MIN_QUESTION_MS || chunks.length === 0) return null
    const mimeType = recorder.mimeType || 'audio/webm'
    return { audio: await new Blob(chunks, { type: mimeType }).arrayBuffer(), mimeType: mimeType.split(';')[0]!, durationMs }
  }

  private static async discard(previousRecording: QuestionRecorder['recording']): Promise<void> {
    const recording = await previousRecording
    if (!recording) return
    try {
      if (recording.recorder.state !== 'inactive') recording.recorder.stop()
    } catch {
      // Ignore
    }
    if (recording.ownsStream !== false) {
      for (const track of recording.stream.getTracks()) track.stop()
    }
  }
}
