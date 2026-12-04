/**
 * Times annotations and typing to the voice, so the pen moves when Wiser says
 * "yahan", not seconds before. The server tells us how many characters of the
 * answer are spoken before each one; we know when Wiser started speaking. The
 * AI's text arrives much faster than it's spoken, so without this everything
 * would land at once while the voice is still on its first sentence.
 */

/** Roughly how fast the agent's voice speaks Hinglish (about 150 words a minute). */
const SPOKEN_CHARACTERS_PER_SECOND = 14
/** If we never hear the voice start (muted, missed), don't hold things back longer than this. */
const SPEECH_START_FALLBACK_MS = 2_500

interface WaitingAction {
  spokenCharsBefore: number
  run: () => void
}

export class SpeechTimeline {
  private speakingStartedAt: number | null = null
  private waitingForSpeech: WaitingAction[] = []
  private timers = new Set<ReturnType<typeof setTimeout>>()

  /** A new answer: forget the last one's timing and drop anything not yet shown. */
  startAnswer(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.waitingForSpeech = []
    this.speakingStartedAt = null
  }

  /** The voice became audible for the current answer. */
  noteSpeakingStarted(): void {
    if (this.speakingStartedAt !== null) return
    this.speakingStartedAt = Date.now()
    const waitingActions = this.waitingForSpeech
    this.waitingForSpeech = []
    for (const action of waitingActions) this.schedule(action)
  }

  /** Runs `run` when the voice has spoken `spokenCharsBefore` characters of this answer. */
  at(spokenCharsBefore: number, run: () => void): void {
    const action = { spokenCharsBefore, run }
    if (this.speakingStartedAt !== null) {
      this.schedule(action)
      return
    }
    this.waitingForSpeech.push(action)
    this.addTimer(() => {
      if (this.waitingForSpeech.includes(action)) this.noteSpeakingStarted()
    }, SPEECH_START_FALLBACK_MS)
  }

  private schedule(action: WaitingAction): void {
    const dueAt = (this.speakingStartedAt ?? Date.now()) + (action.spokenCharsBefore / SPOKEN_CHARACTERS_PER_SECOND) * 1000
    this.addTimer(action.run, Math.max(0, dueAt - Date.now()))
  }

  private addTimer(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      callback()
    }, delayMs)
    this.timers.add(timer)
  }
}
