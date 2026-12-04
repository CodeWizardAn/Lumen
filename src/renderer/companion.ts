import type { BuddyTone } from '../shared/ipc'
import type { Rect } from './cursorPresence'
import { followLevel, Spring } from './springs'

/**
 * The companion: Wiser's character beside the cursor. A dark capsule with a face: two eyes that say what it is
 * doing. At rest they are soft and open and follow the cursor, blinking now and then; while it hears you they
 * stand tall and grow with your voice; while it thinks they look up and wander; while it speaks they are happy
 * arcs that bounce with its voice; on an error they are crosses. A red dot rides its right end while the answer
 * has seen your screen. (The expressions come from the user's sticker sheet, 3 Dec 2026.)
 *
 * Nothing here jumps between looks. `layoutFor` says what the capsule and each eye want to be for a mood; every
 * part (the capsule's size, each eye's place, size, lid and how much it is a solid eye, an arc, a cross or a
 * chevron) is a spring that chases it, so changing mood is always a morph: an open eye squeezes into an arc, a
 * tall eye settles back into a soft one. It leans into the way it moves, stretches with speed, and looks toward
 * what it's attending to. Everything is drawing and geometry; overlay.ts gives it life (where it is, what it
 * hears, when it blinks).
 */

const TAU = Math.PI * 2
/** How much room it takes up beside the cursor: cards and the spot it lands on to point keep this clear. */
export const COMPANION_RADIUS_PX = 34

const KEYLINE_PX = 2
const RESTING = { width: 54, height: 26 }
/** The red dot sits this far in from the capsule's right end. */
const LOOKING_DOT_INSET_PX = 11
const LOOKING_DOT_RADIUS_PX = 4.6
/** Looking makes room: the capsule grows, and what is inside it moves over. */
const LOOKING_EXTRA_WIDTH_PX = 10
const LOOKING_CONTENT_SHIFT_PX = -5
const MAX_LEAN_RADIANS = 0.22
const MAX_STRETCH = 0.12
const GAZE_PARALLAX_PX = 2.2
/** How far the eyes themselves move toward what it looks at, beyond the capsule's own nudge. */
const EYE_GAZE_PX = { x: 3.2, y: 2 }
/** The stroke of an eye drawn as a line (an arc, a cross, a chevron). */
const EYE_STROKE_PX = 3.2

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))
export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * One eye, as everything it can be at once: a solid rounded eye `w` by `h` at (`x`, `y`) whose top is cut on a
 * slant by `lid` (-1..1, positive is lower toward the nose: a frown), and how far it has become an arc (`arc`, bent
 * up by `bend` 1, down by -1), a cross (`cross`) or a chevron (`chevron`, pointing at the other eye). The left
 * eye's numbers are mirrored for the right one, so a face is described once.
 */
export interface EyeTarget {
  x: number
  y: number
  w: number
  h: number
  lid: number
  arc: number
  bend: number
  cross: number
  chevron: number
}

export interface Layout {
  width: number
  height: number
  /** The left eye; the right one is its mirror image. */
  eye: EyeTarget
}

const EYE_PARTS = ['x', 'y', 'w', 'h', 'lid', 'arc', 'bend', 'cross', 'chevron'] as const
const OPEN_EYE: EyeTarget = { x: -10, y: 0, w: 7, h: 11, lid: 0, arc: 0, bend: 0, cross: 0, chevron: 0 }

/**
 * What the capsule wants to look like for a mood. `voice` (0..1) is the loudness of whoever is speaking:
 * the user while it listens, Wiser while it speaks. Pure, so every mood can be checked without a screen.
 */
export function layoutFor(tone: BuddyTone, voice: number, elapsedSeconds: number, reduced: boolean): Layout {
  const level = clamp01(voice)
  const alive = reduced ? 0 : 1
  switch (tone) {
    case 'waking': {
      // Sleepy, content arcs (the closed eyes of someone just woken), breathing.
      const beat = alive * 0.6 * Math.sin(elapsedSeconds * 4.4)
      return { width: 52, height: RESTING.height, eye: { ...OPEN_EYE, w: 10 + beat, h: 4, arc: 1, bend: -1 } }
    }
    case 'listening': {
      // Wide awake: tall eyes, standing taller the louder they speak, with a heartbeat when it is quiet.
      const pulse = 1 - alive * 0.05 * (1 - Math.sin(elapsedSeconds * 3))
      return {
        width: RESTING.width + 8 * smoothstep(0.2, 0.9, level),
        height: 28,
        eye: { ...OPEN_EYE, w: 5.5, h: (12 + 6 * level) * pulse, x: -9.5 }
      }
    }
    case 'thinking': {
      // Looking up and to the side, and slowly round, the way people look while they work something out.
      const wander = alive * Math.sin(elapsedSeconds * 1.3)
      return { width: 56, height: RESTING.height, eye: { ...OPEN_EYE, w: 6.5, h: 6.5, x: -9 + 3.5 * wander, y: -3.5 } }
    }
    case 'speaking': {
      // Happy arcs that rise and fall with its own voice.
      const lift = alive * 0.35 * Math.sin(elapsedSeconds * 9.5)
      return { width: 58, height: 28, eye: { ...OPEN_EYE, w: 10, h: 4.5 + 3.5 * level, y: -1.2 * level + lift, arc: 1, bend: 1 } }
    }
    case 'error': {
      return { width: 54, height: 26, eye: { ...OPEN_EYE, w: 8, h: 8, cross: 1 } }
    }
    case 'ready': {
      const breathe = alive * Math.sin(elapsedSeconds * 1.6)
      return { width: RESTING.width + 1.2 * breathe, height: RESTING.height + 0.5 * breathe, eye: OPEN_EYE }
    }
  }
}

export interface CompanionInput {
  tone: BuddyTone
  /** 0..1, the smoothed loudness of whoever is speaking. */
  voice: number
  /** This answer has seen the screen: the red dot. */
  looking: boolean
  reduced: boolean
  /** 0..1, a blink in progress: the capsule squeezes shut for a moment. */
  shut: number
  /** Where it is attending, each -1..1: toward the cursor, or what it points at. */
  gazeX: number
  gazeY: number
  /** How it is moving, px/s: it leans into the motion and stretches with speed. */
  velocityX: number
  velocityY: number
}

/** An eye as drawn: an EyeTarget whose parts have been chasing it. */
export type EyePose = EyeTarget

export interface CompanionPose {
  width: number
  height: number
  /** Lean, radians. */
  tilt: number
  /** Stretch along the direction of travel (radians), and by how much along and across it. */
  stretch: { angle: number; along: number; across: number }
  /** A nudge toward where it looks, px. */
  shiftX: number
  shiftY: number
  /** The left eye and the right one, in the capsule's own coordinates. */
  eyes: [EyePose, EyePose]
  /** 0..1 (a little over while it pops in): the red dot. */
  looking: number
}

/** The capsule, as a set of springs. */
export class Companion {
  private elapsed = 0
  private springs: Array<{ spring: Spring; stiffness: number; damping: number }> = []
  private wasReduced = false

  private readonly width = this.spring(RESTING.width, 300, 0.82)
  private readonly height = this.spring(RESTING.height, 360, 0.78)
  private readonly tilt = this.spring(0, 200, 0.72)
  private readonly gazeX = this.spring(0, 130, 0.9)
  private readonly gazeY = this.spring(0, 130, 0.9)
  /** The red dot's size: underdamped, so it pops in with a little overshoot. */
  private readonly lookingDot = this.spring(0, 420, 0.5)
  private readonly contentShift = this.spring(0, 260, 0.9)
  /** Each part of the left eye (the right is its mirror), lively enough to overshoot a little as it changes. */
  private readonly eye = Object.fromEntries(EYE_PARTS.map((part) => [part, this.spring(OPEN_EYE[part], 420, 0.74)])) as Record<(typeof EYE_PARTS)[number], Spring>

  private shut = 0
  private smoothedVelocity = { x: 0, y: 0 }

  private spring(initial: number, stiffness: number, damping: number): Spring {
    const spring = new Spring(initial, stiffness, damping)
    this.springs.push({ spring, stiffness, damping })
    return spring
  }

  /** Reduced motion: the same morphs, only quicker and with no overshoot. */
  private tune(reduced: boolean): void {
    if (reduced === this.wasReduced) return
    this.wasReduced = reduced
    for (const { spring, stiffness, damping } of this.springs) {
      spring.stiffness = reduced ? stiffness * 1.8 : stiffness
      spring.dampingRatio = reduced ? Math.max(1, damping) : damping
    }
  }

  /** Appears in the shape of this mood at once (no morph from whatever it was before it went away). */
  snapTo(input: CompanionInput): void {
    this.tune(input.reduced)
    const layout = layoutFor(input.tone, input.voice, this.elapsed, input.reduced)
    this.width.snapTo(layout.width + (input.looking ? LOOKING_EXTRA_WIDTH_PX : 0))
    this.height.snapTo(layout.height)
    for (const part of EYE_PARTS) this.eye[part].snapTo(layout.eye[part])
    this.lookingDot.snapTo(input.looking ? 1 : 0)
    this.contentShift.snapTo(input.looking ? LOOKING_CONTENT_SHIFT_PX : 0)
    for (const spring of [this.tilt, this.gazeX, this.gazeY]) spring.snapTo(0)
    this.smoothedVelocity = { x: 0, y: 0 }
    this.shut = 0
  }

  /** The mood changed: a small squish, so the change is felt as well as seen. */
  kick(): void {
    this.height.velocity -= 70
    this.width.velocity += 40
  }

  step(deltaSeconds: number, input: CompanionInput): void {
    this.elapsed += deltaSeconds
    this.tune(input.reduced)
    const layout = layoutFor(input.tone, input.voice, this.elapsed, input.reduced)
    this.shut = clamp01(input.shut)

    this.width.target = layout.width + (input.looking ? LOOKING_EXTRA_WIDTH_PX : 0)
    this.height.target = layout.height
    this.lookingDot.target = input.looking ? 1 : 0
    this.contentShift.target = input.looking ? LOOKING_CONTENT_SHIFT_PX : 0
    for (const part of EYE_PARTS) this.eye[part].target = layout.eye[part]

    // It leans into the way it is going, and a little toward what it looks at.
    this.tilt.target = clamp(input.velocityX / 2600, -MAX_LEAN_RADIANS, MAX_LEAN_RADIANS) + input.gazeX * 0.05
    this.gazeX.target = clamp(input.gazeX, -1, 1)
    this.gazeY.target = clamp(input.gazeY, -1, 1)
    this.smoothedVelocity.x = followLevel(this.smoothedVelocity.x, input.velocityX, deltaSeconds, 0.05, 0.12)
    this.smoothedVelocity.y = followLevel(this.smoothedVelocity.y, input.velocityY, deltaSeconds, 0.05, 0.12)

    for (const { spring } of this.springs) spring.step(deltaSeconds)
  }

  pose(): CompanionPose {
    const speed = Math.hypot(this.smoothedVelocity.x, this.smoothedVelocity.y)
    const stretch = this.wasReduced ? 0 : clamp(speed / 5200, 0, MAX_STRETCH)
    // A blink closes the eyes (and squeezes the capsule a touch, so it is felt as well as seen).
    const value = (part: (typeof EYE_PARTS)[number]): number => this.eye[part].value
    const left: EyePose = {
      x: value('x') + this.contentShift.value + this.gazeX.value * EYE_GAZE_PX.x,
      y: value('y') + this.gazeY.value * EYE_GAZE_PX.y,
      w: Math.max(0, value('w')),
      h: Math.max(0, value('h')) * (1 - 0.88 * this.shut),
      lid: clamp(value('lid'), -1, 1),
      arc: clamp01(value('arc')),
      bend: clamp(value('bend'), -1, 1),
      cross: clamp01(value('cross')),
      chevron: clamp01(value('chevron'))
    }
    const right: EyePose = { ...left, x: -value('x') + this.contentShift.value + this.gazeX.value * EYE_GAZE_PX.x }
    return {
      width: Math.max(10, this.width.value) * (1 + 0.015 * this.shut),
      height: Math.max(8, this.height.value) * (1 - 0.08 * this.shut),
      tilt: this.wasReduced ? 0 : this.tilt.value,
      stretch: { angle: Math.atan2(this.smoothedVelocity.y, this.smoothedVelocity.x), along: 1 + stretch, across: 1 - stretch * 0.7 },
      shiftX: this.gazeX.value * GAZE_PARALLAX_PX,
      shiftY: this.gazeY.value * GAZE_PARALLAX_PX,
      eyes: [left, right],
      looking: clamp(this.lookingDot.value, 0, 1.25)
    }
  }
}

/** Draws the capsule centred in a canvas `canvasSize` across (CSS px; the context is already scaled), `scale` being its presence (0 gone, 1 here). */
export function drawCompanion(context: CanvasRenderingContext2D, canvasSize: number, scale: number, pose: CompanionPose): void {
  context.clearRect(0, 0, canvasSize, canvasSize)
  if (scale < 0.02) return
  const { width, height } = pose
  context.save()
  context.translate(canvasSize / 2 + pose.shiftX, canvasSize / 2 + pose.shiftY)
  context.scale(scale, scale)
  context.rotate(pose.tilt)
  // Stretch along the direction of travel, squeeze across it.
  context.rotate(pose.stretch.angle)
  context.scale(pose.stretch.along, pose.stretch.across)
  context.rotate(-pose.stretch.angle)

  // A white keyline, so the dark capsule is an object on any page, light or dark.
  context.beginPath()
  context.roundRect(-width / 2 - KEYLINE_PX, -height / 2 - KEYLINE_PX, width + KEYLINE_PX * 2, height + KEYLINE_PX * 2, (height + KEYLINE_PX * 2) / 2)
  context.fillStyle = 'rgba(255, 255, 255, 0.96)'
  context.fill()

  context.beginPath()
  context.roundRect(-width / 2, -height / 2, width, height, height / 2)
  const body = context.createLinearGradient(0, -height / 2, 0, height / 2)
  body.addColorStop(0, '#1b1b1f')
  body.addColorStop(1, '#08080a')
  context.fillStyle = body
  context.fill()

  // A soft sheen along the top edge: what lifts it off a flat page.
  context.save()
  context.clip()
  const sheen = context.createLinearGradient(0, -height / 2, 0, 0)
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)')
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)')
  context.fillStyle = sheen
  context.fillRect(-width / 2, -height / 2, width, height / 2)
  context.restore()

  pose.eyes.forEach((eye, index) => drawEye(context, eye, index === 0 ? 1 : -1))

  if (pose.looking > 0.01) {
    const radius = LOOKING_DOT_RADIUS_PX * pose.looking
    context.beginPath()
    context.arc(width / 2 - LOOKING_DOT_INSET_PX, 0, Math.max(0, radius), 0, TAU)
    context.fillStyle = '#e5352b'
    context.globalAlpha = Math.min(1, pose.looking * 1.4)
    context.fill()
    context.globalAlpha = 1
  }
  context.restore()
}

/**
 * One eye, white on the capsule. `side` is 1 for the left eye and -1 for the right: lids slant and chevrons point
 * toward the nose on both. The looks blend: a solid eye fades as it becomes an arc, a cross or a chevron.
 */
function drawEye(context: CanvasRenderingContext2D, eye: EyePose, side: 1 | -1): void {
  const { x, y, w, h } = eye
  if (w < 0.4) return
  const solid = (1 - eye.arc) * (1 - eye.cross) * (1 - eye.chevron)
  const line = eye.arc * (1 - eye.cross) * (1 - eye.chevron)
  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = EYE_STROKE_PX
  context.strokeStyle = context.fillStyle = 'rgba(255, 255, 255, 0.96)'

  if (solid > 0.01 && h > 0.4) {
    context.globalAlpha = solid
    context.save()
    if (Math.abs(eye.lid) > 0.01) {
      // The lid: everything above a line from the outer corner to the inner one is cut away.
      const top = y - h / 2
      const drop = eye.lid * h * 0.55
      const outer = x - (side * w) / 2
      const inner = x + (side * w) / 2
      context.beginPath()
      context.moveTo(outer, top + Math.max(0, -drop))
      context.lineTo(inner, top + Math.max(0, drop))
      context.lineTo(inner, y + h)
      context.lineTo(outer, y + h)
      context.closePath()
      context.clip()
    }
    context.beginPath()
    context.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) / 2)
    context.fill()
    context.restore()
  }

  if (line > 0.01) {
    // An arc the eye's width across, bowed up (happy) or down (content).
    context.globalAlpha = line
    context.beginPath()
    // A cubic through both ends with its handles straight above them: a round bow, never a V.
    const end = y + (eye.bend * h) / 2
    const handle = y - eye.bend * h * 0.85
    context.moveTo(x - w / 2, end)
    context.bezierCurveTo(x - w / 2, handle, x + w / 2, handle, x + w / 2, end)
    context.stroke()
  }

  if (eye.cross > 0.01) {
    context.globalAlpha = eye.cross
    const r = Math.max(w, h) / 2
    context.beginPath()
    context.moveTo(x - r, y - r)
    context.lineTo(x + r, y + r)
    context.moveTo(x + r, y - r)
    context.lineTo(x - r, y + r)
    context.stroke()
  }

  if (eye.chevron > 0.01) {
    // > on the left, < on the right: pointing in, the squeeze of a big grin.
    context.globalAlpha = eye.chevron * (1 - eye.cross)
    const r = Math.max(w, h) / 2
    context.beginPath()
    context.moveTo(x - (side * r) / 1.4, y - r)
    context.lineTo(x + (side * r) / 1.4, y)
    context.lineTo(x - (side * r) / 1.4, y + r)
    context.stroke()
  }
  context.restore()
}

/**
 * Where the companion lands to point at something: beside it (left, then right),
 * else above or below it. It keeps clear of the thing itself, of what's
 * written about it (a mark's label), and of the screen's edges.
 */
export function choosePointingSpot(target: Rect, avoid: Rect[], radius: number, viewport: { width: number; height: number }, gap = 14, edge = 8): { x: number; y: number } {
  const middleY = (target.top + target.bottom) / 2
  const middleX = (target.left + target.right) / 2
  const candidates = [
    { x: target.left - gap - radius, y: middleY },
    { x: target.right + gap + radius, y: middleY },
    { x: target.left + radius, y: target.top - gap - radius },
    { x: target.left + radius, y: target.bottom + gap + radius },
    { x: middleX, y: target.bottom + gap + radius }
  ]
  const footprint = ({ x, y }: { x: number; y: number }): Rect => ({ left: x - radius, top: y - radius, right: x + radius, bottom: y + radius })
  const onScreen = (spot: { x: number; y: number }): boolean => spot.x - radius >= edge && spot.y - radius >= edge && spot.x + radius <= viewport.width - edge && spot.y + radius <= viewport.height - edge
  const blocked = (spot: { x: number; y: number }): boolean => [target, ...avoid].some((rect) => overlapsRect(footprint(spot), rect))
  const chosen = candidates.find((spot) => onScreen(spot) && !blocked(spot)) ?? candidates.find(onScreen) ?? candidates[0]!
  return {
    x: Math.min(Math.max(chosen.x, edge + radius), viewport.width - edge - radius),
    y: Math.min(Math.max(chosen.y, edge + radius), viewport.height - edge - radius)
  }
}

function overlapsRect(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}
