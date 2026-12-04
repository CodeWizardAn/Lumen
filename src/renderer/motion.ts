import type { MotionPreference } from '../shared/ipc'

/**
 * How everything in Wiser's windows moves. Motion runs on real springs: each
 * curve below is a damped spring sampled into a CSS `linear()` easing, so the
 * same physics drives CSS transitions and the Web Animations API alike.
 *
 * Reduced motion (the system setting, or Motion → Reduced in the tray) keeps
 * the opacity and blur of an animation and drops the movement, so things still
 * fade into place instead of snapping.
 */

/** A spring that settles in `durationSeconds`; `bounce` 0 = no overshoot, 0.3 = a small pop. */
export function springCurve(durationSeconds: number, bounce = 0): string {
  const dampingRatio = 1 - bounce
  const samples = 64
  // Angular frequency chosen so the motion is within 0.1% of its target at `durationSeconds`.
  const omega = dampingRatio >= 1 ? 9.23 / durationSeconds : 6.9 / (dampingRatio * durationSeconds)
  const points: number[] = []
  for (let index = 0; index <= samples; index++) {
    const time = (index / samples) * durationSeconds
    let progress: number
    if (dampingRatio >= 1) {
      progress = 1 - (1 + omega * time) * Math.exp(-omega * time)
    } else {
      const dampedOmega = omega * Math.sqrt(1 - dampingRatio * dampingRatio)
      progress = 1 - Math.exp(-dampingRatio * omega * time) * (Math.cos(dampedOmega * time) + ((dampingRatio * omega) / dampedOmega) * Math.sin(dampedOmega * time))
    }
    points.push(Number(progress.toFixed(4)))
  }
  points[samples] = 1
  return `linear(${points.join(', ')})`
}

const supportsLinearEasing = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transition-timing-function', 'linear(0, 1)')

/** The springs everything uses. `card` overshoots a touch, `pop` more (icons, the send button). */
export const SPRING = supportsLinearEasing
  ? { standard: springCurve(0.55), slow: springCurve(0.75), pop: springCurve(0.5, 0.3), card: springCurve(0.6, 0.12) }
  : { standard: 'cubic-bezier(0.22, 1, 0.36, 1)', slow: 'cubic-bezier(0.22, 1, 0.36, 1)', pop: 'cubic-bezier(0.34, 1.56, 0.64, 1)', card: 'cubic-bezier(0.3, 1.25, 0.5, 1)' }

/** Leaving speeds up as it goes, the way things fall away. */
export const ACCELERATE = 'cubic-bezier(0.4, 0, 1, 1)'

// Absent outside a browser window (tests): motion then counts as full.
const systemQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
let preference: MotionPreference = 'system'
const listeners = new Set<(reduced: boolean) => void>()

export function isMotionReduced(): boolean {
  if (preference === 'full') return false
  if (preference === 'reduced') return true
  return systemQuery?.matches ?? false
}

/** From the tray: follow the system, always animate, or always reduce. */
export function setMotionPreference(next: MotionPreference): void {
  if (next === preference) return
  preference = next
  applyToDocument()
}

export function onMotionChange(listener: (reduced: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Puts the springs on :root as CSS variables (--spring, --spring-slow, --pop,
 * --spring-card) and marks the document `data-motion="reduced"` or "full", so
 * stylesheets key off the same switch as the scripts. Call once per window.
 */
export function installMotion(): void {
  const rootStyle = document.documentElement.style
  rootStyle.setProperty('--spring', SPRING.standard)
  rootStyle.setProperty('--spring-slow', SPRING.slow)
  rootStyle.setProperty('--pop', SPRING.pop)
  rootStyle.setProperty('--spring-card', SPRING.card)
  rootStyle.setProperty('--accelerate', ACCELERATE)
  systemQuery?.addEventListener('change', applyToDocument)
  applyToDocument()
}

function applyToDocument(): void {
  const reduced = isMotionReduced()
  document.documentElement.dataset['motion'] = reduced ? 'reduced' : 'full'
  listeners.forEach((listener) => listener(reduced))
}

export interface MotionOptions {
  duration: number
  delay?: number
  easing?: string
  /** Entrances default to 'backwards' (hold the first frame through the delay, then hand back to CSS). */
  fill?: FillMode
}

/** Properties that only change how something looks, never where it is: kept when motion is reduced. */
const STILL_PROPERTIES = new Set(['opacity', 'filter', 'backgroundColor', 'color', 'boxShadow', 'offset', 'easing', 'composite'])
const REDUCED_MAX_DURATION_MS = 220

/**
 * Element.animate on a spring. With reduced motion, movement is dropped and
 * what's left (a fade, a blur) runs briefly; if nothing is left, it jumps to
 * the last frame.
 */
export function animate(target: Element, keyframes: Keyframe[], options: MotionOptions): Animation {
  const fill = options.fill ?? 'backwards'
  if (!isMotionReduced()) {
    return target.animate(keyframes, { duration: options.duration, delay: options.delay ?? 0, easing: options.easing ?? SPRING.standard, fill })
  }
  const stillFrames = keyframes.map((frame) => Object.fromEntries(Object.entries(frame).filter(([property]) => STILL_PROPERTIES.has(property))) as Keyframe)
  const hasStillChange = stillFrames.some((frame) => Object.keys(frame).some((property) => property !== 'offset' && property !== 'easing' && property !== 'composite'))
  if (!hasStillChange) return target.animate([keyframes[keyframes.length - 1]!], { duration: 1, fill })
  return target.animate(stillFrames, {
    duration: Math.min(options.duration, REDUCED_MAX_DURATION_MS),
    delay: Math.min(options.delay ?? 0, 120),
    easing: 'ease-out',
    fill
  })
}

/** Resolves when every animation running on `target` (and inside it) has finished or been cancelled. */
export function settled(target: Element): Promise<void> {
  return Promise.allSettled(target.getAnimations({ subtree: true }).map((animation) => animation.finished)).then(() => undefined)
}
