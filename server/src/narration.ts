/**
 * A picture explained while it's drawn. Each step's line is said when that step starts to appear, and the card
 * shows the step as its line starts: the voice never talks about what isn't there yet, and the drawing never runs
 * ahead of the voice. (They used to run on two clocks: the voice read a summary, the picture grew when the
 * illustrator got to it, and for a long answer they were half a minute apart.)
 */

/** How fast the voice speaks: the estimate the app times screen marks by (src/main/speechTimeline.ts). */
export const SPOKEN_CHARACTERS_PER_SECOND = 14
/** A breath between lines. */
const LINE_GAP_MS = 300
/** The longest the voice waits for a step to show up on the picture before saying its line anyway. */
export const STEP_WAIT_MAX_MS = 9_000
/** The whole narration, so a stuck drawing can't hold an answer open. After this, lines go out at the pace of speech. */
export const NARRATION_MAX_MS = 75_000

/** About how long the voice takes to say this. */
export function speakingMs(text: string): number {
  return Math.round((text.length / SPOKEN_CHARACTERS_PER_SECOND) * 1000)
}

/**
 * The lines of a narrated picture, handed to the answer as they're due. The answer's text stream stays open
 * (the voice is fed from it) until the last line has gone out.
 */
export class NarrationFeed {
  private queue: string[] = []
  private waiting: (() => void) | null = null
  private isBegun = false
  private isSealed = false
  private isClosed = false
  private isGivenUp = false

  /**
   * A picture is being narrated: the answer waits for its lines. False when the answer's text has already
   * ended (sealed), too late to add to it: the picture is then drawn without narration.
   */
  begin(): boolean {
    if (this.isSealed) return false
    this.isBegun = true
    return true
  }

  /** The answer's text has ended without a narration: one begun from now on would be too late to be spoken. */
  seal(): void {
    if (!this.isBegun) this.isSealed = true
  }

  get hasBegun(): boolean {
    return this.isBegun
  }

  /** The answer stopped listening (they asked something else): no more lines are due. */
  get hasBeenGivenUp(): boolean {
    return this.isGivenUp
  }

  push(line: string): void {
    if (this.isClosed) return
    this.queue.push(line)
    this.wake()
  }

  close(): void {
    this.isClosed = true
    this.wake()
  }

  /** Hands each line to `write` as it comes, until the narration ends. A no-op when nothing is being narrated. */
  async drain(write: (line: string) => Promise<void>): Promise<void> {
    if (!this.isBegun) return
    try {
      for (;;) {
        const line = this.queue.shift()
        if (line !== undefined) {
          await write(line)
          continue
        }
        if (this.isClosed) return
        await new Promise<void>((resolve) => (this.waiting = resolve))
      }
    } catch (error) {
      this.isGivenUp = true
      this.isClosed = true
      throw error
    }
  }

  private wake(): void {
    const waiting = this.waiting
    this.waiting = null
    waiting?.()
  }
}

export interface NarrationPorts {
  /** The highest step with something drawn so far. */
  drawnSteps(): number
  isDrawingOver(): boolean
  /** Resolves when the drawing next changes (a new sketch, or its end), or after `ms`. */
  nextChange(ms: number): Promise<void>
  /** The voice says this line. */
  say(line: string, step: number): void
  /** The card shows this step (and everything before it). */
  reveal(step: number): void
  isCancelled(): boolean
  now(): number
  sleep(ms: number): Promise<void>
}

/**
 * Says each line when its step is on the picture and the voice is free, and shows the step as the line starts.
 * `voiceBusyForMs`: how long the voice is still busy with what it said first (the opening line).
 */
export async function narrate(lines: string[], ports: NarrationPorts, voiceBusyForMs = 0): Promise<void> {
  const startedAt = ports.now()
  let voiceFreeAt = startedAt + voiceBusyForMs
  for (let index = 0; index < lines.length; index += 1) {
    const step = index + 1
    const line = lines[index]!
    // The step has to be on the picture first, but a slow drawing doesn't leave the voice waiting for ever.
    const waitingSince = Math.max(ports.now(), voiceFreeAt)
    while (!ports.isCancelled() && !ports.isDrawingOver() && ports.drawnSteps() < step) {
      const waited = ports.now() - waitingSince
      if (waited >= STEP_WAIT_MAX_MS || ports.now() - startedAt >= NARRATION_MAX_MS) break
      await ports.nextChange(Math.max(50, STEP_WAIT_MAX_MS - Math.max(0, waited)))
    }
    if (ports.isCancelled()) return
    const voiceFreeIn = voiceFreeAt - ports.now()
    if (voiceFreeIn > 0) await ports.sleep(voiceFreeIn)
    if (ports.isCancelled()) return
    ports.say(line, step)
    ports.reveal(step)
    voiceFreeAt = ports.now() + speakingMs(line) + LINE_GAP_MS
  }
}
