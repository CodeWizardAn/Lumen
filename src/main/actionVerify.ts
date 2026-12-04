/**
 * Checking that an action actually happened.
 *
 * Wiser presses a real control by name, so when it presses the wrong one the app says nothing:
 * `kAXPressAction` succeeds, the tool reports success, and the screen did not move. The model is
 * then told the step is done and goes on to the next one, building the rest of its plan on
 * something that never took place. Every failure of this kind looks like success from the inside.
 *
 * The only honest way to know is to look again. What an action does is specific to the app, but
 * that an action does *something* is universal: pressing a button that exists changes what the app
 * reports about its window, and pressing nothing changes nothing. Reading the window twice and
 * comparing needs no knowledge of any particular app, so there is nothing here to keep up to date
 * as apps change, and nothing that has to be written down for an app before it will work.
 *
 * Mere inequality is not enough. Windows carry clocks, unread counts, progress figures and cursor
 * positions, all of which tick along on their own, so "the text differs" would call every action a
 * success including the ones that did nothing. Three signals separate them, and any one is enough:
 *
 *   - the window has more or fewer lines than it had. A clock replaces a line and leaves the count
 *     where it was, while a confirmation appearing, a menu opening or content loading moves it. This
 *     is what catches a single "Saved" arriving in a long window, which is far too small a share of
 *     it to clear the threshold below but is exactly what a person would look for;
 *   - the share of the window's lines that are different clears MEANINGFUL_SHARE, which catches a
 *     screen replaced wholesale by navigating or switching tabs;
 *   - the window is a different window, or a different app is in front. Neither happens by itself.
 *
 * What remains indistinguishable is a single line replaced in place, in a window short enough that
 * one line is a large share of it: a toggle flipping from Off to On reads the same as a clock
 * ticking. Windows that short are treated as having changed, so the error there falls on the side of
 * believing the action, and a clock inside a window of fewer than SMALLEST_MEASURABLE_LINES lines is
 * the one case this gets wrong.
 *
 * Waiting is done by looking rather than by sleeping. An app may answer in 20 ms or in a second, so
 * instead of one delay long enough for the slowest case, the window is re-read until it changes or
 * the deadline passes. A fast app is confirmed as soon as it responds.
 */

import { createHash } from 'node:crypto'

/** What the app says about its front window at one moment. Whatever a reader can supply. */
export interface Observation {
  /** The words the app reports, as a screen reader would receive them. */
  text: string
  /** The window's title. Changes on navigation even when the body does not. */
  window?: string
  /** The frontmost app, because an action can move it. */
  app?: string
}

/**
 * How much of a window has to differ before the difference is the action's doing rather than the
 * window's own ticking. One line of a window reporting dozens is a clock; a fifth of it is a new
 * screen. Small windows are covered by the floor below, where a single changed line is already a
 * large share of what there was to change.
 */
export const MEANINGFUL_SHARE = 0.05
/** Below this many lines a window is too small to take a share of, so any changed line counts. */
export const SMALLEST_MEASURABLE_LINES = 20
/** How often to look again while waiting for the app to respond. */
export const LOOK_AGAIN_MS = 60

export interface ObservationChange {
  /** Lines of the window that are different now, as a share of the longer of the two readings. */
  share: number
  /** True when the window reports more or fewer lines than it did. */
  resized: boolean
  /** True when the window is now a different one, or a different app is in front. */
  movedWindow: boolean
}

export type ActionOutcome =
  /** The app responded: the action did something. */
  | { kind: 'landed'; change: ObservationChange; waitedMs: number }
  /** The app is reporting the same window it was before: the action did nothing. */
  | { kind: 'nothing-changed'; waitedMs: number }
  /** The window cannot be read, so nothing can be confirmed either way. Never reported as success. */
  | { kind: 'unobservable' }

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

/** A short, stable name for one reading, for recognising a reading already sent to the model. */
export function fingerprint(observation: Observation): string {
  const parts = [observation.app ?? '', observation.window ?? '', observation.text]
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32)
}

/** How much two readings of a window differ, and whether it is even the same window. */
export function compareObservations(before: Observation, after: Observation): ObservationChange {
  const movedWindow =
    (before.app ?? '') !== (after.app ?? '') || (before.window ?? '') !== (after.window ?? '')
  const was = lines(before.text)
  const now = lines(after.text)
  const wasSet = new Set(was)
  const nowSet = new Set(now)
  let gone = 0
  let arrived = 0
  for (const line of wasSet) if (!nowSet.has(line)) gone += 1
  for (const line of nowSet) if (!wasSet.has(line)) arrived += 1
  const largest = Math.max(wasSet.size, nowSet.size)
  // One line replaced by another is one line of the window different, not two. Counting both
  // sides of every replacement would put a ticking clock at twice its real size.
  const differing = Math.max(gone, arrived)
  return {
    share: largest === 0 ? 0 : differing / largest,
    resized: was.length !== now.length,
    movedWindow
  }
}

/** Whether a difference is big enough to be something the action did. */
export function isMeaningful(change: ObservationChange, lineCount: number): boolean {
  if (change.movedWindow) return true
  if (change.share === 0 && !change.resized) return false
  // A line arriving or leaving is the signal a person would read, however small a share it is.
  if (change.resized) return true
  if (lineCount < SMALLEST_MEASURABLE_LINES) return true
  return change.share >= MEANINGFUL_SHARE
}

export interface VerifyOptions {
  /** The window as it was immediately before the action. Null when it could not be read. */
  before: Observation | null
  /** Reads the window now. Null when the app reports nothing. */
  observe: () => Promise<Observation | null>
  /** Give up waiting for the app after this long. */
  withinMs: number
  /** Look again this often. */
  everyMs?: number
  /** For tests: what to wait with. */
  sleep?: (ms: number) => Promise<void>
  /** For tests: where the clock comes from. */
  now?: () => number
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Looks at the window until it shows the action happened, or until the time is up.
 *
 * Returns as soon as the app responds, so a quick app costs almost nothing. A silent window is
 * reported as `unobservable` rather than as either outcome: not knowing is its own answer, and
 * calling it success is the thing this exists to stop.
 */
export async function verifyAction(options: VerifyOptions): Promise<ActionOutcome> {
  const { before, observe, withinMs } = options
  if (!before) return { kind: 'unobservable' }
  const everyMs = options.everyMs ?? LOOK_AGAIN_MS
  const sleep = options.sleep ?? wait
  const now = options.now ?? Date.now
  const started = now()
  const lineCount = lines(before.text).length

  let sawAnything = false
  for (;;) {
    const after = await observe()
    if (after) {
      sawAnything = true
      const change = compareObservations(before, after)
      if (isMeaningful(change, lineCount)) {
        return { kind: 'landed', change, waitedMs: now() - started }
      }
    }
    const waited = now() - started
    if (waited >= withinMs) {
      if (!sawAnything) return { kind: 'unobservable' }
      return { kind: 'nothing-changed', waitedMs: waited }
    }
    await sleep(Math.min(everyMs, withinMs - waited))
  }
}

export interface ObservationCounts {
  /** Actions whose effect was confirmed on the screen. */
  landed: number
  /** Actions that reported success and changed nothing. */
  nothingChanged: number
  /** Actions on a window that reports nothing, so neither could be established. */
  unobservable: number
  /** Readings not sent to the model because it had already been given that exact one. */
  repeatsSkipped: number
}

/**
 * What has been seen and what came of it.
 *
 * Two jobs, because they are the same bookkeeping: counting how actions turned out, and
 * remembering which readings the model has already been given. A window re-read to check an
 * action is usually the same window the model was last shown, and sending those bytes again
 * costs a request and teaches it nothing.
 */
export class ObservationLog {
  readonly counts: ObservationCounts = {
    landed: 0,
    nothingChanged: 0,
    unobservable: 0,
    repeatsSkipped: 0
  }
  private lastSent: string | null = null

  /** Records how an action turned out. */
  note(outcome: ActionOutcome): ActionOutcome {
    if (outcome.kind === 'landed') this.counts.landed += 1
    else if (outcome.kind === 'nothing-changed') this.counts.nothingChanged += 1
    else this.counts.unobservable += 1
    return outcome
  }

  /** True when the model has not already been given this exact reading. */
  worthSending(observation: Observation): boolean {
    const mark = fingerprint(observation)
    if (mark === this.lastSent) {
      this.counts.repeatsSkipped += 1
      return false
    }
    this.lastSent = mark
    return true
  }

  /** One line for the log, so a run that quietly did nothing is visible afterwards. */
  summary(): string {
    const { landed, nothingChanged, unobservable, repeatsSkipped } = this.counts
    return (
      `${landed} confirmed on screen, ${nothingChanged} changed nothing, ` +
      `${unobservable} could not be checked, ${repeatsSkipped} repeat readings not sent`
    )
  }

  reset(): void {
    this.counts.landed = 0
    this.counts.nothingChanged = 0
    this.counts.unobservable = 0
    this.counts.repeatsSkipped = 0
    this.lastSent = null
  }
}
