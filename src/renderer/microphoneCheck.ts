/**
 * Measures how loud the microphone is while push-to-talk is held, so a silent
 * mic (wrong input device, or macOS handing back zeros without permission)
 * shows up in the logs instead of looking like the agent "didn't hear you".
 *
 * Opens its own short-lived mic stream; it's released on every key-up so the
 * OS microphone indicator doesn't stay on between questions. The same live
 * level also drives the buddy, so it moves with the user's voice.
 */

/** ~30 updates a second: smooth enough for the buddy once it springs between them. */
const LEVEL_SAMPLE_INTERVAL_MS = 33

/** A voice (not a hum or a click on the desk) is at least this loud, as RMS. */
export const SPEECH_RMS_THRESHOLD = 0.02
/** About a quarter of a second of it, not necessarily in one go. */
const SPEECH_SAMPLES_NEEDED = 8

/** The setup window's "say something": tells apart a microphone that hears from one that hands back silence. */
export class SpeechDetector {
  private loudSamples = 0

  /** Feed each level as it is measured; true once enough of it was loud, and from then on. */
  push(rmsLevel: number): boolean {
    if (rmsLevel >= SPEECH_RMS_THRESHOLD) this.loudSamples += 1
    return this.loudSamples >= SPEECH_SAMPLES_NEEDED
  }
}

/** How full a level meter is for this loudness, 0..1: a quiet room stays low, a speaking voice gets most of the way up. */
export function meterLevel(rmsLevel: number): number {
  return Math.min(1, Math.sqrt(Math.max(0, rmsLevel - 0.004)) * 3.2)
}

export interface MicrophoneCheckResult {
  deviceLabel: string
  /** Loudest RMS level seen while held, 0..1. Speech is usually above ~0.02. */
  peakLevel: number
  heldForMs: number
}

let microphoneStream: MediaStream | null = null
let ownsMicrophoneStream = true
let audioContext: AudioContext | null = null
let levelSamplingTimer: ReturnType<typeof setInterval> | null = null
let peakLevel = 0
let checkStartedAt = 0
/** Which start is current, so a check finished while its microphone was still opening doesn't keep it open. */
let checkGeneration = 0

/** `from`: a microphone already open (dictation's); the check listens to a clone of it instead of opening the device again. */
export async function startMicrophoneCheck(onLevel: (rmsLevel: number) => void, from?: Promise<MediaStream>): Promise<void> {
  stopTracksAndTimers()
  const generation = ++checkGeneration
  peakLevel = 0
  checkStartedAt = performance.now()
  ownsMicrophoneStream = true

  const stream = from ? (await from).clone() : await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  // Finished (or started again) while the microphone was opening: this one is no longer wanted.
  if (generation !== checkGeneration) {
    stream.getTracks().forEach((track) => track.stop())
    return
  }
  microphoneStream = stream
  audioContext = new AudioContext()
  // A context made without a click starts suspended, and a suspended one measures silence.
  await audioContext.resume().catch(() => undefined)
  const analyser = audioContext.createAnalyser()
  analyser.fftSize = 1024
  audioContext.createMediaStreamSource(microphoneStream).connect(analyser)

  const samples = new Float32Array(analyser.fftSize)
  levelSamplingTimer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    let sumOfSquares = 0
    for (const sample of samples) sumOfSquares += sample * sample
    const rmsLevel = Math.sqrt(sumOfSquares / samples.length)
    peakLevel = Math.max(peakLevel, rmsLevel)
    onLevel(rmsLevel)
  }, LEVEL_SAMPLE_INTERVAL_MS)
}

/** Measures volume level from an already-open stream (e.g. PhraseDictation) without opening an extra hardware session. */
export async function startMicrophoneCheckWithStream(
  stream: MediaStream,
  onLevel: (rmsLevel: number) => void
): Promise<void> {
  stopTracksAndTimers()
  peakLevel = 0
  checkStartedAt = performance.now()
  microphoneStream = stream
  ownsMicrophoneStream = false

  try {
    audioContext = new AudioContext()
    await audioContext.resume().catch(() => undefined)
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 1024
    audioContext.createMediaStreamSource(stream).connect(analyser)

    const samples = new Float32Array(analyser.fftSize)
    levelSamplingTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      let sumOfSquares = 0
      for (const sample of samples) sumOfSquares += sample * sample
      const rmsLevel = Math.sqrt(sumOfSquares / samples.length)
      peakLevel = Math.max(peakLevel, rmsLevel)
      onLevel(rmsLevel)
    }, LEVEL_SAMPLE_INTERVAL_MS)
  } catch (error) {
    console.error('could not connect analyser to stream for level check:', error)
  }
}

/** The name of the input being listened to (the check must be running). */
export function microphoneCheckDevice(): string {
  return microphoneStream?.getAudioTracks()[0]?.label || ''
}

export function finishMicrophoneCheck(): MicrophoneCheckResult | null {
  checkGeneration += 1
  if (!microphoneStream) return null
  const result: MicrophoneCheckResult = {
    deviceLabel: microphoneStream.getAudioTracks()[0]?.label || 'unknown device',
    peakLevel: Math.round(peakLevel * 1000) / 1000,
    heldForMs: Math.round(performance.now() - checkStartedAt)
  }
  stopTracksAndTimers()
  return result
}

function stopTracksAndTimers(): void {
  if (levelSamplingTimer) clearInterval(levelSamplingTimer)
  levelSamplingTimer = null
  if (ownsMicrophoneStream) {
    microphoneStream?.getTracks().forEach((track) => track.stop())
  }
  microphoneStream = null
  ownsMicrophoneStream = true
  void audioContext?.close()
  audioContext = null
}
