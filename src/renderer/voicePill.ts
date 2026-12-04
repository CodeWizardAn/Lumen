/**
 * A saved thought or dictation's recording: interactive audio player with animated
 * soundwave bars, seekable scrubber track, and elapsed/total time display.
 */

const PLAY = '<path d="M8 5v14l11-7z"/>'
const PAUSE = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'

/** 14_200 → "0:14". */
export function formatClipLength(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Only one recording plays at a time across the Hub. */
let playing: HTMLAudioElement | null = null

const BAR_HEIGHTS = [5, 9, 14, 18, 11, 16, 13, 8, 15, 17, 10, 6]

export function voicePill(durationMs: number, loadSource: () => Promise<string | null>): HTMLElement {
  const player = document.createElement('div')
  player.className = 'voice-pill'
  player.setAttribute('role', 'region')
  player.setAttribute('aria-label', `Audio recording (${formatClipLength(durationMs)})`)

  const playBtn = document.createElement('button')
  playBtn.type = 'button'
  playBtn.className = 'voice-pill__play'
  playBtn.title = 'Play recording'
  playBtn.setAttribute('aria-label', 'Play recording')

  const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  glyph.setAttribute('viewBox', '0 0 24 24')
  glyph.setAttribute('aria-hidden', 'true')
  glyph.innerHTML = PLAY
  playBtn.append(glyph)

  // Animated soundwave bars
  const wave = document.createElement('div')
  wave.className = 'voice-pill__wave'
  wave.setAttribute('aria-hidden', 'true')
  BAR_HEIGHTS.forEach((h, i) => {
    const bar = document.createElement('span')
    bar.className = 'voice-pill__bar'
    bar.style.setProperty('--h', `${h}px`)
    bar.style.setProperty('--wave-i', String(i))
    wave.append(bar)
  })

  // Seekable progress track
  const track = document.createElement('div')
  track.className = 'voice-pill__track'
  track.title = 'Seek playback'
  const fill = document.createElement('span')
  fill.className = 'voice-pill__fill'
  track.append(fill)

  // Time label
  const time = document.createElement('span')
  time.className = 'voice-pill__time'
  time.textContent = formatClipLength(durationMs)

  player.append(playBtn, wave, track, time)

  let audio: HTMLAudioElement | null = null

  const show = (isPlaying: boolean): void => {
    glyph.innerHTML = isPlaying ? PAUSE : PLAY
    player.classList.toggle('is-playing', isPlaying)
    playBtn.title = isPlaying ? 'Pause recording' : 'Play recording'
    playBtn.setAttribute('aria-label', isPlaying ? 'Pause recording' : 'Play recording')
  }

  const togglePlay = async (): Promise<void> => {
    if (audio && !audio.paused) {
      audio.pause()
      return
    }
    if (!audio) {
      playBtn.disabled = true
      const source = await loadSource().catch(() => null)
      playBtn.disabled = false
      if (!source) {
        time.textContent = 'Not found'
        return
      }
      audio = new Audio(source)
      audio.addEventListener('play', () => show(true))
      audio.addEventListener('pause', () => show(false))
      audio.addEventListener('ended', () => {
        show(false)
        player.style.setProperty('--played', '0')
        time.textContent = formatClipLength(durationMs)
      })
      audio.addEventListener('timeupdate', () => {
        if (!audio) return
        const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : durationMs
        const current = audio.currentTime * 1000
        const progress = total > 0 ? Math.min(1, current / total) : 0
        player.style.setProperty('--played', String(progress))
        time.textContent = `${formatClipLength(current)} / ${formatClipLength(total)}`
      })
    }
    if (playing && playing !== audio) playing.pause()
    playing = audio
    void audio.play().catch(() => show(false))
  }

  playBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    void togglePlay()
  })

  wave.addEventListener('click', (e) => {
    e.stopPropagation()
    void togglePlay()
  })

  track.addEventListener('click', async (e) => {
    e.stopPropagation()
    const rect = track.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    if (!audio) {
      await togglePlay()
    }
    if (audio) {
      const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationMs / 1000
      audio.currentTime = ratio * total
      player.style.setProperty('--played', String(ratio))
      const currentMs = audio.currentTime * 1000
      time.textContent = `${formatClipLength(currentMs)} / ${formatClipLength(total * 1000)}`
    }
  })

  return player
}
