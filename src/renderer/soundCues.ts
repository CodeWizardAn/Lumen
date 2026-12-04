import cardCueUrl from './sounds/card.mp3?inline'
import errorCueUrl from './sounds/error.mp3?inline'
import gotItCueUrl from './sounds/got-it.mp3?inline'
import listenCueUrl from './sounds/listen.mp3?inline'

/**
 * Tiny sounds that answer the key straight away, before any voice: "listening"
 * on press, "got it" on release, a chime when the card appears, a knock when
 * something fails. Made with ElevenLabs Sound Effects, shipped with the app
 * and decoded at startup, so they play instantly and need no network.
 */

export type SoundCue = 'listen' | 'got-it' | 'card' | 'error'

const CUE_URLS: Record<SoundCue, string> = { listen: listenCueUrl, 'got-it': gotItCueUrl, card: cardCueUrl, error: errorCueUrl }
/** Quiet: a cue confirms, it shouldn't startle (or get picked up much by the mic). */
const CUE_VOLUME = 0.35

const audioContext = new AudioContext()
const output = audioContext.createGain()
output.gain.value = CUE_VOLUME
output.connect(audioContext.destination)

const decodedCues = new Map<SoundCue, Promise<AudioBuffer | null>>(
  (Object.keys(CUE_URLS) as SoundCue[]).map((cue) => [
    cue,
    // Decoded by hand: the page's security policy doesn't let fetch read data: URLs.
    Promise.resolve(dataUrlBytes(CUE_URLS[cue]))
      .then((bytes) => audioContext.decodeAudioData(bytes.buffer))
      .catch((error: unknown) => {
        console.error(`could not load the ${cue} sound:`, error)
        return null
      })
  ])
)

export function playSoundCue(cue: SoundCue): void {
  void audioContext.resume()
  void decodedCues.get(cue)?.then((audioBuffer) => {
    if (!audioBuffer) return
    const source = audioContext.createBufferSource()
    source.buffer = audioBuffer
    source.connect(output)
    source.start()
  })
}

function dataUrlBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}
