import type { GuideStep } from './screenMarksChannel'

/**
 * A walkthrough (docs/walkthrough-design.md): Wiser lights up the real control on their screen, says one line, and
 * waits for them. It never presses anything. When they take the step, their new screen goes to the server, which
 * answers with the next step to light, or says it is done.
 *
 * A step is taken when they:
 *  - click the lit control (or anywhere, for a step with nothing to light);
 *  - click something else and their window changes (a wrong turn is the next step's starting point);
 *  - press Return (they typed into the lit field and sent it), or Next on the bar (a step that isn't a click).
 * A click beside the control that changes nothing leaves it lit. Esc or Stop ends it; so do two minutes of nothing.
 *
 * The next step is lit before the answer about it is in, when it can be: each step says which control comes next
 * (`then`), and the moment their new screen is mapped, the one thing on it that reads that is lit. The answer then
 * confirms it or moves it. A step they take before its answer arrives makes that answer late: it is never lit.
 *
 * One walkthrough at a time, and one step lit at a time. This holds what it needs to know; everything it does to the
 * screen, the server or the log goes through its deps, so it can be tested without either.
 */

/** Screen points, as the mouse uses. */
export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

/** How a lit step ended (the server's WalkthroughStepEnd). `said`: a question asked about it moved it on. */
export type StepEnd = 'clicked' | 'clicked-elsewhere' | 'window-changed' | 'pressed-return' | 'pressed-next' | 'said'

/** What the server is sent to carry the walkthrough on (server/src/directQuestions.ts WalkthroughTurn). */
export interface WalkthroughTurn {
  ended: Exclude<StepEnd, 'said'> | 'hand-over'
  goal: string
  label: string
  clicked: string | null
  /** Started by a typed question (silent mode): its next steps are shown, never spoken. */
  silent: boolean
  /** Which look at their screen this is; its answer's steps come back with it, so a late one is known for what it is. */
  turn: number
}

/** The walkthrough as the model is told it with each question (server/src/buddyContext.ts WalkthroughState). */
export interface WalkthroughSnapshot {
  goal: string
  done: Array<{ label: string; how: StepEnd }>
  current: { step: number; of: number | null; label: string; caution?: true } | null
}

/** What the screen shows of it. */
export interface WalkthroughView {
  rect: ScreenRect | null
  label: string
  step: number
  of: number | null
  caution: boolean
  canHandOver: boolean
  phase: 'lit' | 'waiting' | 'nudge'
}

export interface WalkthroughDeps {
  /** Light the step (or take the light away, null). */
  show(view: WalkthroughView | null): void
  /**
   * What is on the screen, in brief (the app and window in front, and the windows open), to tell whether a click
   * elsewhere took them somewhere or opened something.
   */
  screenState(): Promise<string | null>
  /** Where the thing reading `label` is on their new screen, once it is mapped; null when it isn't there for sure. */
  findOnNewScreen(label: string): Promise<ScreenRect | null>
  /** What the screen map names at this point, for "clicked X instead"; null when nothing. */
  nameAt(point: { x: number; y: number }): string | null
  /** Send their screen now and ask for what comes next. Resolves when the answer is over. */
  askNext(turn: WalkthroughTurn): Promise<'answered' | 'failed'>
  /** A short line on the buddy (a nudge, or why it stopped); null clears it. */
  say(line: string | null): void
  log(line: string): void
}

/** A click this close outside the control still counts as on it: the light's edge is not a wall. */
export const CLICK_SLOP_PT = 8
/** After a click, the app gets this long to show what it did before Wiser looks (the design's 0.4 s). */
export const SETTLE_MS = 400
/** Lit this long without being taken, the light pulses and the buddy says where it is. */
export const NUDGE_AFTER_MS = 30_000
/** And this long, the walkthrough ends by itself, quietly. */
export const GIVE_UP_AFTER_MS = 120_000
/** After the answer to "what next?" is over, how long its step may still be on its way (events come on another socket). */
export const NEXT_STEP_GRACE_MS = 1_500
/** A step that has arrived but is still being measured (OCR, the page, the app) gets this much longer to be lit. */
export const MEASURING_GRACE_MS = 5_000

type Phase = 'idle' | 'lit' | 'asking'

interface LitStep {
  step: GuideStep
  rect: ScreenRect | null
  litAt: number
  /** The screen in brief when it was lit. */
  screenWhenLit: Promise<string | null>
  /** Lit from their new screen before the answer about it came: the answer confirms or moves it. */
  ahead: boolean
}

export class Walkthrough {
  private phase: Phase = 'idle'
  private goal = ''
  private silent = false
  private done: Array<{ label: string; how: StepEnd }> = []
  private current: LitStep | null = null
  private startedAt = 0
  /** When the last step ended, for how long the next light took. */
  private lastEndedAt: number | null = null
  /** Bumped whenever the walkthrough moves on, so late work for an earlier moment does nothing. */
  private generation = 0
  /** A step arrived and is being measured: until then the walkthrough must not give up on it. */
  private stepComingUntil = 0
  /** The newest look at their screen sent for a next step. Never reset, so an answer to an older one is always known. */
  private turn = 0
  /** The step taken last, whose answer may still come with what follows it. */
  private taken: GuideStep | null = null
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null
  private giveUpTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly deps: WalkthroughDeps,
    private readonly now: () => number = Date.now
  ) {}

  isActive(): boolean {
    return this.phase !== 'idle'
  }

  /** Waiting for the server's next step (the screen is being looked at). */
  isAsking(): boolean {
    return this.phase === 'asking'
  }

  /**
   * A step arrived. It starts a walkthrough when none is going on, or when the model says it starts a new one (they
   * asked how to do something else meanwhile). Otherwise it is the next step of this one, or the lit one lit again.
   */
  light(step: GuideStep, rect: ScreenRect | null, goal: string, silent = false, turn: number | null = null): void {
    // The answer to an earlier look at their screen: they have moved on since (they took the step lit ahead of it,
    // or stopped). What it says comes after the step they took may still be right, and is lit if it is on the screen.
    if (turn !== null && (this.phase === 'idle' || turn < this.turn)) {
      this.deps.log(`walkthrough: step ${step.step} "${step.label}" came after they had moved on, so it isn't lit`)
      const taken = this.taken
      if (this.phase === 'asking' && step.then && taken && sameWords(taken.label, step.label)) void this.lightAhead(step, this.generation)
      return
    }
    const startsNew = this.phase === 'idle' || step.newTask === true
    // The answer about a step lit ahead of it: the same place, and it stays; somewhere else, and it moves there.
    if (!startsNew && this.phase === 'lit' && this.current?.ahead) {
      const lit = this.current
      const isSame = rect && lit.rect ? overlaps(rect, lit.rect) : sameWords(step.label, lit.step.label)
      if (isSame) {
        this.deps.log(`walkthrough: step ${step.step} "${step.label}" lit ahead was right${this.sinceLastStep()}`)
        this.current = { ...lit, step: { ...step, measured: true }, rect: lit.rect, ahead: false }
        this.show('lit')
        return
      }
      this.deps.log(`walkthrough: the answer moved step ${lit.step.step} from "${lit.step.label}", lit ahead, to "${step.label}"`)
      this.lightStep(step, rect, false)
      return
    }
    if (startsNew) {
      if (this.phase !== 'idle') this.deps.log(`walkthrough: a new one replaces "${this.goal}" at step ${this.current?.step.step ?? 0}`)
      this.goal = goal.trim() || this.goal
      this.silent = silent
      this.done = []
      this.startedAt = this.now()
      this.lastEndedAt = null
      this.deps.log(`walkthrough: started${silent ? ' (typed, so shown and not spoken)' : ''}`)
    } else if (this.phase === 'lit' && this.current && step.step > this.current.step.step) {
      // A question about the lit step moved it on: that step counts as taken. (The same step again is it lit anew.)
      this.done.push({ label: this.current.step.label, how: 'said' })
    }
    this.lightStep(step, rect, false)
  }

  private lightStep(step: GuideStep, rect: ScreenRect | null, ahead: boolean): void {
    this.generation += 1
    this.stepComingUntil = 0
    const found = rect ? (step.measured ? 'measured, from the screen map' : "the model's box") : 'nothing to light'
    this.deps.log(
      `walkthrough: step ${step.step}${step.of ? ` of about ${step.of}` : ''} "${step.label}" lit (${found}${step.caution ? ', caution' : ''}${ahead ? ', ahead of the answer' : ''})${this.sinceLastStep()}`
    )
    this.current = { step, rect, litAt: this.now(), screenWhenLit: this.deps.screenState().catch(() => null), ahead }
    this.phase = 'lit'
    this.deps.say(null)
    this.show('lit')
    this.startTimers()
  }

  /** The step that comes after `taken`, by the name it gave, lit from their new screen if it is plainly there. */
  private async lightAhead(taken: GuideStep, generation: number): Promise<void> {
    const label = taken.then
    if (!label) return
    const rect = await this.deps.findOnNewScreen(label).catch(() => null)
    if (generation !== this.generation || this.phase !== 'asking') return
    if (!rect) {
      this.deps.log(`walkthrough: "${label}", said to come next, isn't plainly on their new screen; the answer will light what is`)
      return
    }
    const step = taken.step + 1
    this.lightStep({ label, box: null, measured: true, step, of: taken.of !== null && taken.of >= step ? taken.of : null }, rect, true)
  }

  private sinceLastStep(): string {
    return this.lastEndedAt !== null ? `, ${seconds(this.now() - this.lastEndedAt)} after the last step ended` : ''
  }

  /** A step has arrived and is being measured before it is lit. */
  noteStepComing(): void {
    this.stepComingUntil = this.now() + MEASURING_GRACE_MS
  }

  /** The mouse went down at this point (screen points), anywhere but on Wiser's own windows. */
  onMouseDown(point: { x: number; y: number }): void {
    const lit = this.current
    if (this.phase !== 'lit' || !lit) return
    if (!lit.rect || isInside(point, lit.rect, CLICK_SLOP_PT)) {
      void this.endStep('clicked', null)
      return
    }
    // Somewhere else: a wrong turn if it took them somewhere, nothing if it didn't.
    const clicked = this.deps.nameAt(point)
    const generation = this.generation
    setTimeout(() => {
      if (generation !== this.generation || this.phase !== 'lit') return
      void Promise.all([lit.screenWhenLit, this.deps.screenState().catch(() => null)]).then(([before, after]) => {
        if (generation !== this.generation || this.phase !== 'lit') return
        if (before !== null && after !== null && before !== after) void this.endStep('clicked-elsewhere', clicked, true)
        else this.deps.log('walkthrough: a click beside the lit step changed no window, so it stays lit')
      })
    }, SETTLE_MS)
  }

  /** Return: they typed into the lit field and sent it. */
  onReturn(): void {
    if (this.phase === 'lit') void this.endStep('pressed-return', null)
  }

  /** Next on the bar: they did a step that isn't a click (typed, dragged, scrolled). */
  next(): void {
    if (this.phase === 'lit') void this.endStep('pressed-next', null)
  }

  /** A question is being asked while a step is lit: they are with it, so the clock starts again. */
  onQuestion(): void {
    if (this.phase === 'lit') this.startTimers()
  }

  /** "Do it for me": the rest goes to the doing tools, and the walkthrough is over. Never for a step that can't be taken back. */
  handOver(): boolean {
    const lit = this.current
    if (this.phase !== 'lit' || !lit || lit.step.caution) return false
    this.turn += 1
    const turn: WalkthroughTurn = { ended: 'hand-over', goal: this.goal, label: lit.step.label, clicked: null, silent: this.silent, turn: this.turn }
    this.end(`handed over at step ${lit.step.step}`)
    void this.deps.askNext(turn)
    return true
  }

  /** The server says it's done (`turn`: the look at their screen it answered, when it was one). */
  finish(turn: number | null = null): void {
    if (this.phase === 'idle') return
    if (turn !== null && turn < this.turn) {
      this.deps.log('walkthrough: "done" came after they had moved on, so it is not taken')
      return
    }
    this.end('done')
  }

  /** Esc, Stop, or Wiser started doing it itself: the light goes. `line`: what the buddy says about it. */
  stop(reason: string, line: string | null = null): void {
    if (this.phase === 'idle') return
    this.end(`stopped (${reason})`)
    if (line) this.deps.say(line)
  }

  /** For the next question: the goal, the steps taken and the step lit now. Null when none is going on. */
  snapshot(): WalkthroughSnapshot | null {
    if (this.phase === 'idle') return null
    const lit = this.phase === 'lit' ? this.current : null
    return {
      goal: this.goal,
      done: [...this.done],
      current: lit ? { step: lit.step.step, of: lit.step.of, label: lit.step.label, ...(lit.step.caution ? { caution: true as const } : {}) } : null
    }
  }

  private async endStep(how: Exclude<StepEnd, 'said'>, clicked: string | null, hasSettled = false): Promise<void> {
    const lit = this.current
    if (this.phase !== 'lit' || !lit) return
    this.phase = 'asking'
    this.generation += 1
    const generation = this.generation
    this.clearTimers()
    this.done.push({ label: lit.step.label, how })
    this.taken = lit.step
    this.lastEndedAt = this.now()
    this.deps.log(`walkthrough: step ${lit.step.step} "${lit.step.label}" ended: ${how}${clicked ? ` ("${clicked}")` : ''}, ${seconds(this.now() - lit.litAt)} after it was lit`)
    this.show('waiting')
    if (!hasSettled) await wait(SETTLE_MS)
    if (generation !== this.generation) return
    this.turn += 1
    const asking = this.deps.askNext({ ended: how, goal: this.goal, label: lit.step.label, clicked, silent: this.silent, turn: this.turn })
    // What comes next, lit from their new screen as soon as it is mapped, while the answer is still being worked out.
    void this.lightAhead(lit.step, generation)
    const result = await asking
    if (generation !== this.generation || this.phase !== 'asking') return
    if (result === 'failed') {
      this.stop('the next step did not come', "Lost my place. Ask me again from here.")
      return
    }
    // The answer is over; its step travels on the screen events' socket and may land a moment after, and one that has
    // landed may still be being measured.
    await wait(NEXT_STEP_GRACE_MS)
    if (generation !== this.generation || this.phase !== 'asking') return
    const measuring = this.stepComingUntil - this.now()
    if (measuring > 0) await wait(measuring)
    if (generation !== this.generation || this.phase !== 'asking') return
    this.stop('the answer had no next step', "I couldn't see the next step. Ask me again from here.")
  }

  private end(how: string): void {
    const steps = this.done.length
    this.deps.log(`walkthrough: ${how} after ${steps} step${steps === 1 ? '' : 's'} taken, in ${seconds(this.now() - this.startedAt)}`)
    this.generation += 1
    this.clearTimers()
    this.phase = 'idle'
    this.current = null
    this.taken = null
    this.done = []
    this.goal = ''
    this.silent = false
    this.lastEndedAt = null
    this.deps.show(null)
  }

  private show(phase: WalkthroughView['phase']): void {
    const lit = this.current
    if (!lit) return
    this.deps.show({
      rect: lit.rect,
      label: lit.step.label,
      step: lit.step.step,
      of: lit.step.of,
      caution: lit.step.caution === true,
      canHandOver: lit.step.caution !== true,
      phase
    })
  }

  private startTimers(): void {
    this.clearTimers()
    const generation = this.generation
    this.nudgeTimer = setTimeout(() => {
      const lit = this.current
      if (generation !== this.generation || this.phase !== 'lit' || !lit) return
      this.deps.log(`walkthrough: step ${lit.step.step} not taken after ${seconds(NUDGE_AFTER_MS)}; nudged`)
      this.show('nudge')
      this.deps.say(lit.step.label ? `It's lit up: ${lit.step.label}` : 'Still here when you need me')
    }, NUDGE_AFTER_MS)
    this.giveUpTimer = setTimeout(() => {
      if (generation !== this.generation || this.phase !== 'lit') return
      this.stop(`nothing for ${seconds(GIVE_UP_AFTER_MS)}`)
      this.deps.say(null)
    }, GIVE_UP_AFTER_MS)
  }

  private clearTimers(): void {
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer)
    if (this.giveUpTimer) clearTimeout(this.giveUpTimer)
    this.nudgeTimer = null
    this.giveUpTimer = null
  }
}

/** Two lights on the same thing: one's middle is inside the other. */
function overlaps(a: ScreenRect, b: ScreenRect): boolean {
  const middle = (rect: ScreenRect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
  return isInside(middle(a), b) || isInside(middle(b), a)
}

/** The same name, however its case, spacing and punctuation are written ("Export…", "export..."). */
function sameWords(a: string, b: string): boolean {
  const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return words(a) === words(b)
}

export function isInside(point: { x: number; y: number }, rect: ScreenRect, slop = 0): boolean {
  return point.x >= rect.x - slop && point.x <= rect.x + rect.width + slop && point.y >= rect.y - slop && point.y <= rect.y + rect.height + slop
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
