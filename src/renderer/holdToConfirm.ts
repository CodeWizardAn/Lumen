/**
 * Press and hold to confirm: for what can't be undone, so a stray click can't do it. A fill follows the hold; let go early
 * and it drains back at a speed that matches how far it got (a tap barely moves it, a near miss visibly unwinds);
 * holding all the way through is the confirmation. The idea is Kokonut UI's Hold Button, here without React.
 *
 * `HoldProgress` is the arithmetic and knows nothing of the page (so it can be tested); `bindHoldToConfirm` wires it to a button.
 */

type Phase = 'idle' | 'holding' | 'draining' | 'complete'

export class HoldProgress {
  private mode: Phase = 'idle'
  private from = 0
  private since = 0

  /** `holdMs`: how long a whole hold takes. `drainMs`: how long a full fill takes to drain back. */
  constructor(
    private readonly holdMs: number,
    private readonly drainMs: number
  ) {}

  get phase(): Phase {
    return this.mode
  }

  /** From wherever the fill is now: pressing again while it drains carries on from there. */
  press(now: number): void {
    if (this.mode === 'holding' || this.mode === 'complete') return
    this.from = this.value(now)
    this.since = now
    this.mode = 'holding'
  }

  /** `instant`: no unwinding (reduced motion). */
  release(now: number, instant = false): void {
    if (this.mode !== 'holding') return
    this.from = instant ? 0 : this.value(now)
    this.since = now
    this.mode = 'draining'
  }

  /** How full the fill is, 0..1. */
  value(now: number): number {
    const elapsed = Math.max(0, now - this.since)
    switch (this.mode) {
      case 'idle':
        return 0
      case 'complete':
        return 1
      case 'holding':
        return Math.min(1, this.from + elapsed / this.holdMs)
      case 'draining':
        return Math.max(0, this.from - elapsed / this.drainMs)
    }
  }

  /** True once, when the hold has run its course. A drain that has emptied goes back to idle. */
  tick(now: number): boolean {
    if (this.mode === 'holding' && this.value(now) >= 1) {
      this.mode = 'complete'
      return true
    }
    if (this.mode === 'draining' && this.value(now) <= 0) this.mode = 'idle'
    return false
  }

  /** Back to empty (after the confirmation has been shown). */
  reset(): void {
    this.mode = 'idle'
    this.from = 0
  }
}

export interface HoldToConfirmOptions {
  /** A whole hold. */
  holdMs?: number
  drainMs?: number
  /** Every frame the fill changes: 0..1. */
  onProgress: (value: number) => void
  /** Pressed or let go. */
  onHolding?: (isHolding: boolean) => void
  /** Held all the way: do it. */
  onComplete: () => void
  /** No unwinding when this is true. */
  isReducedMotion?: () => boolean
}

const HOLD_KEYS = new Set([' ', 'Enter'])

export function bindHoldToConfirm(button: HTMLButtonElement, options: HoldToConfirmOptions): { reset: () => void } {
  const progress = new HoldProgress(options.holdMs ?? 1_200, options.drainMs ?? 300)
  let frame: number | null = null

  const step = (now: number): void => {
    frame = null
    options.onProgress(progress.value(now))
    if (progress.tick(now)) options.onComplete()
    if (progress.phase === 'holding' || progress.phase === 'draining') frame = requestAnimationFrame(step)
  }
  const run = (): void => {
    if (frame === null) frame = requestAnimationFrame(step)
  }
  const press = (): void => {
    if (button.disabled || progress.phase === 'complete') return
    progress.press(performance.now())
    options.onHolding?.(true)
    run()
  }
  const release = (): void => {
    if (progress.phase !== 'holding') return
    progress.release(performance.now(), options.isReducedMotion?.() ?? false)
    options.onHolding?.(false)
    run()
  }

  button.addEventListener('pointerdown', (event) => {
    if (event.button === 0) press()
  })
  for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur'] as const) button.addEventListener(type, release)
  button.addEventListener('keydown', (event) => {
    if (!HOLD_KEYS.has(event.key)) return
    // Enter must not click, and Space must not scroll.
    event.preventDefault()
    if (!event.repeat) press()
  })
  button.addEventListener('keyup', (event) => {
    if (HOLD_KEYS.has(event.key)) release()
  })

  return {
    reset: () => {
      progress.reset()
      options.onProgress(0)
    }
  }
}
