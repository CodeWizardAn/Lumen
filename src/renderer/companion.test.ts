import { describe, expect, it } from 'vitest'
import type { BuddyTone } from '../shared/ipc'
import { choosePointingSpot, Companion, type CompanionInput, type CompanionPose, layoutFor, smoothstep } from './companion'

const FRAME = 1 / 60

function input(partial: Partial<CompanionInput> = {}): CompanionInput {
  return { tone: 'ready', voice: 0, looking: false, reduced: false, shut: 0, gazeX: 0, gazeY: 0, velocityX: 0, velocityY: 0, ...partial }
}

/** Runs the companion for `seconds`, handing back the pose after every frame. */
function run(companion: Companion, seconds: number, frameInput: CompanionInput | ((time: number) => CompanionInput)): CompanionPose[] {
  const poses: CompanionPose[] = []
  const frames = Math.round(seconds / FRAME)
  for (let frame = 0; frame < frames; frame++) {
    companion.step(FRAME, typeof frameInput === 'function' ? frameInput(frame * FRAME) : frameInput)
    poses.push(companion.pose())
  }
  return poses
}

const biggestStep = (poses: CompanionPose[], read: (pose: CompanionPose) => number): number =>
  poses.slice(1).reduce((biggest, pose, index) => Math.max(biggest, Math.abs(read(pose) - read(poses[index]!))), 0)

describe('layoutFor', () => {
  it('rests with soft, open eyes', () => {
    const eye = layoutFor('ready', 0, 0, false).eye
    expect(eye.arc + eye.cross + eye.chevron).toBe(0)
    expect(eye.h).toBeGreaterThan(eye.w)
  })

  it('listens with tall eyes that stand taller the louder they speak', () => {
    const quiet = layoutFor('listening', 0, 0, true).eye
    const loud = layoutFor('listening', 1, 0, true).eye
    expect(quiet.h).toBeGreaterThan(layoutFor('ready', 0, 0, true).eye.h)
    expect(loud.h).toBeGreaterThan(quiet.h + 4)
    expect(layoutFor('listening', 1, 0, true).width).toBeGreaterThan(layoutFor('listening', 0, 0, true).width)
  })

  it('looks up and wanders while it thinks, and holds still under reduced motion', () => {
    expect(layoutFor('thinking', 0, 0, false).eye.y).toBeLessThan(-2)
    const xs = [0, 0.6, 1.2, 1.8].map((time) => layoutFor('thinking', 0, time, false).eye.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2)
  })

  it('speaks with happy arcs that rise with its voice', () => {
    const quiet = layoutFor('speaking', 0, 0, true).eye
    const loud = layoutFor('speaking', 1, 0, true).eye
    expect(quiet.arc).toBe(1)
    expect(quiet.bend).toBe(1)
    expect(loud.h).toBeGreaterThan(quiet.h)
  })

  it('wakes with sleepy, content arcs', () => {
    const eye = layoutFor('waking', 0, 0, true).eye
    expect(eye.arc).toBe(1)
    expect(eye.bend).toBe(-1)
  })

  it('is crossed eyes on an error', () => {
    expect(layoutFor('error', 0, 0, false).eye.cross).toBe(1)
  })

  it('stays still under reduced motion: same layout at any time', () => {
    for (const tone of ['waking', 'listening', 'thinking', 'speaking', 'ready'] as BuddyTone[]) {
      expect(layoutFor(tone, 0.5, 0.3, true)).toEqual(layoutFor(tone, 0.5, 7.9, true))
    }
  })
})

describe('Companion', () => {
  it('settles into the shape of every mood', () => {
    for (const tone of ['waking', 'listening', 'thinking', 'speaking', 'ready', 'error'] as BuddyTone[]) {
      const companion = new Companion()
      const settled = run(companion, 2.5, input({ tone, voice: 0.6, reduced: true }))
      const pose = settled.at(-1)!
      const layout = layoutFor(tone, 0.6, 2.5, true)
      expect(pose.width).toBeCloseTo(layout.width, 0)
      expect(pose.height).toBeCloseTo(layout.height, 0)
      const [left, right] = pose.eyes
      expect(left.h).toBeCloseTo(layout.eye.h, 0)
      expect(left.arc).toBeCloseTo(layout.eye.arc, 1)
      expect(left.cross).toBeCloseTo(layout.eye.cross, 1)
      // The right eye is the left one's mirror image.
      expect(left.x + right.x).toBeCloseTo(0, 3)
    }
  })

  it('morphs from thinking into speaking without a jump: the eyes become arcs a little at a time', () => {
    const companion = new Companion()
    run(companion, 1.5, input({ tone: 'thinking' }))
    const before = companion.pose()
    const morph = run(companion, 1.5, input({ tone: 'speaking', voice: 0.6 }))
    expect(before.eyes[0].arc).toBeLessThan(0.05)
    expect(morph.at(-1)!.eyes[0].arc).toBeGreaterThan(0.95)
    expect(biggestStep(morph, (pose) => pose.width)).toBeLessThan(2)
    expect(biggestStep(morph, (pose) => pose.eyes[0].x)).toBeLessThan(1.5)
    expect(biggestStep(morph, (pose) => pose.eyes[0].arc)).toBeLessThan(0.2)
  })

  it('goes quiet by settling back into open eyes, not by cutting', () => {
    const companion = new Companion()
    run(companion, 1, input({ tone: 'speaking', voice: 0.8 }))
    const settling = run(companion, 1.2, input({ tone: 'ready' }))
    expect(biggestStep(settling, (pose) => pose.height)).toBeLessThan(1.6)
    expect(settling.at(-1)!.eyes[0].arc).toBeLessThan(0.02)
  })

  it('follows a changing voice closely while it listens: the eyes grow in step with it', () => {
    const companion = new Companion()
    const poses = run(companion, 1, (time) => input({ tone: 'listening', voice: time < 0.5 ? 0 : 1 }))
    expect(poses.at(-1)!.eyes[0].h).toBeGreaterThan(poses[25]!.eyes[0].h + 4)
  })

  it('pops the red dot in with a little overshoot, and not at all under reduced motion', () => {
    const lively = run(new Companion(), 1, input({ looking: true }))
    expect(Math.max(...lively.map((pose) => pose.looking))).toBeGreaterThan(1.02)
    expect(lively.at(-1)!.looking).toBeCloseTo(1, 1)
    const calm = run(new Companion(), 1, input({ looking: true, reduced: true }))
    expect(Math.max(...calm.map((pose) => pose.looking))).toBeLessThanOrEqual(1.001)
  })

  it('makes room for the red dot: the capsule widens and what is inside moves over', () => {
    const without = run(new Companion(), 1.5, input({ tone: 'thinking' })).at(-1)!
    const withDot = run(new Companion(), 1.5, input({ tone: 'thinking', looking: true })).at(-1)!
    expect(withDot.width - without.width).toBeCloseTo(10, 0)
    expect(withDot.eyes[1].x).toBeLessThan(without.eyes[1].x - 3)
  })

  it('never overshoots its width under reduced motion', () => {
    const companion = new Companion()
    run(companion, 0.5, input({ tone: 'ready', reduced: true }))
    const morph = run(companion, 1.5, input({ tone: 'speaking', voice: 0.5, reduced: true }))
    const target = layoutFor('speaking', 0.5, 0, true).width
    expect(Math.max(...morph.map((pose) => pose.width))).toBeLessThanOrEqual(target + 0.5)
  })

  it('leans into the way it moves, and stretches along it', () => {
    const still = run(new Companion(), 0.6, input()).at(-1)!
    const moving = run(new Companion(), 0.6, input({ velocityX: 1800, velocityY: 0 })).at(-1)!
    expect(moving.tilt).toBeGreaterThan(0.1)
    expect(moving.stretch.along).toBeGreaterThan(still.stretch.along + 0.05)
    expect(moving.stretch.across).toBeLessThan(1)
    // Under reduced motion it keeps its shape.
    const calm = run(new Companion(), 0.6, input({ velocityX: 1800, reduced: true })).at(-1)!
    expect(calm.tilt).toBe(0)
    expect(calm.stretch.along).toBe(1)
  })

  it('looks toward what it attends to, a nudge', () => {
    const pose = run(new Companion(), 1, input({ gazeX: 1, gazeY: -1 })).at(-1)!
    expect(pose.shiftX).toBeGreaterThan(1.5)
    expect(pose.shiftY).toBeLessThan(-1.5)
  })

  it('closes its eyes for a blink and opens them again', () => {
    const companion = new Companion()
    const open = run(companion, 1, input()).at(-1)!
    companion.step(FRAME, input({ shut: 1 }))
    expect(companion.pose().eyes[0].h).toBeLessThan(open.eyes[0].h * 0.2)
    expect(run(companion, 0.3, input()).at(-1)!.eyes[0].h).toBeCloseTo(open.eyes[0].h, 0)
  })

  it('appears already in the shape of the mood, with no morph from before', () => {
    const companion = new Companion()
    companion.snapTo(input({ tone: 'speaking', voice: 0.5, looking: true }))
    const pose = companion.pose()
    const layout = layoutFor('speaking', 0.5, 0, false)
    expect(pose.width).toBeCloseTo(layout.width + 10, 3)
    expect(pose.eyes[0].arc).toBe(1)
    expect(pose.looking).toBe(1)
  })

  it('keeps both eyes inside what can be drawn, whatever the springs do', () => {
    const companion = new Companion()
    const poses = run(companion, 3, (time) => input({ tone: (['waking', 'listening', 'thinking', 'speaking', 'ready', 'error'] as BuddyTone[])[Math.floor(time / 0.5) % 6]!, voice: Math.abs(Math.sin(time * 5)) }))
    for (const pose of poses) {
      expect(Number.isFinite(pose.width + pose.height)).toBe(true)
      for (const eye of pose.eyes) {
        for (const amount of [eye.arc, eye.cross, eye.chevron]) {
          expect(amount).toBeGreaterThanOrEqual(0)
          expect(amount).toBeLessThanOrEqual(1)
        }
        expect(eye.w).toBeGreaterThanOrEqual(0)
        expect(eye.h).toBeGreaterThanOrEqual(0)
        expect(Math.abs(eye.x)).toBeLessThan(pose.width / 2)
      }
    }
  })
})

describe('smoothstep', () => {
  it('eases between its edges', () => {
    expect(smoothstep(0.2, 0.5, 0.1)).toBe(0)
    expect(smoothstep(0.2, 0.5, 0.35)).toBeCloseTo(0.5, 5)
    expect(smoothstep(0.2, 0.5, 0.9)).toBe(1)
  })
})

describe('choosePointingSpot', () => {
  const viewport = { width: 1440, height: 900 }
  const target = { left: 600, top: 400, right: 760, bottom: 440 }

  it('lands just left of the target, level with its middle', () => {
    expect(choosePointingSpot(target, [], 26, viewport)).toEqual({ x: 600 - 14 - 26, y: 420 })
  })

  it('goes right when the left edge of the screen is too close', () => {
    const nearEdge = { left: 30, top: 400, right: 200, bottom: 440 }
    expect(choosePointingSpot(nearEdge, [], 26, viewport)).toEqual({ x: 200 + 14 + 26, y: 420 })
  })

  it('keeps off what is written about the target', () => {
    const label = { left: 540, top: 404, right: 600, bottom: 436 }
    const spot = choosePointingSpot(target, [label], 26, viewport)
    const footprint = { left: spot.x - 26, top: spot.y - 26, right: spot.x + 26, bottom: spot.y + 26 }
    expect(footprint.left < label.right && footprint.right > label.left && footprint.top < label.bottom && footprint.bottom > label.top).toBe(false)
  })

  it('stays on screen when nothing fits cleanly', () => {
    const whole = { left: 0, top: 0, right: 1440, bottom: 900 }
    const spot = choosePointingSpot(whole, [], 26, viewport)
    expect(spot.x).toBeGreaterThanOrEqual(34)
    expect(spot.y).toBeGreaterThanOrEqual(34)
    expect(spot.x).toBeLessThanOrEqual(1440 - 34)
    expect(spot.y).toBeLessThanOrEqual(900 - 34)
  })
})
