import { describe, expect, it } from 'vitest'
import { HoldProgress } from './holdToConfirm'

const hold = (): HoldProgress => new HoldProgress(1_200, 300)

describe('holding to confirm', () => {
  it('fills at a steady pace and confirms once, at the end', () => {
    const progress = hold()
    progress.press(0)
    expect(progress.value(600)).toBeCloseTo(0.5)
    expect(progress.tick(600)).toBe(false)
    expect(progress.tick(1_199)).toBe(false)
    expect(progress.tick(1_200)).toBe(true)
    // Once only, and it stays full.
    expect(progress.tick(1_300)).toBe(false)
    expect(progress.value(5_000)).toBe(1)
    expect(progress.phase).toBe('complete')
  })

  it('unwinds at a speed that matches how far it got: a tap barely moves, a near miss visibly drains', () => {
    const tap = hold()
    tap.press(0)
    tap.release(60)
    expect(tap.value(60)).toBeCloseTo(0.05)
    expect(tap.value(60 + 15)).toBe(0)

    const nearMiss = hold()
    nearMiss.press(0)
    nearMiss.release(1_080)
    expect(nearMiss.value(1_080)).toBeCloseTo(0.9)
    expect(nearMiss.value(1_080 + 150)).toBeCloseTo(0.4)
    expect(nearMiss.tick(1_080 + 300)).toBe(false)
    expect(nearMiss.phase).toBe('idle')
    expect(nearMiss.value(9_999)).toBe(0)
  })

  it('carries on from where the fill is when pressed again while it drains', () => {
    const progress = hold()
    progress.press(0)
    progress.release(600)
    progress.press(675)
    expect(progress.value(675)).toBeCloseTo(0.25)
    expect(progress.value(675 + 600)).toBeCloseTo(0.75)
    expect(progress.tick(675 + 900)).toBe(true)
  })

  it('does not unwind at all when asked not to', () => {
    const progress = hold()
    progress.press(0)
    progress.release(900, true)
    expect(progress.value(900)).toBe(0)
    expect(progress.tick(900)).toBe(false)
    expect(progress.phase).toBe('idle')
  })

  it('ignores a release that has nothing to release, and a press once it is done', () => {
    const progress = hold()
    progress.release(10)
    expect(progress.phase).toBe('idle')
    progress.press(0)
    progress.tick(1_200)
    progress.press(2_000)
    progress.release(2_100)
    expect(progress.phase).toBe('complete')
    expect(progress.value(2_200)).toBe(1)
  })

  it('starts empty again after a reset, and never leaves 0..1', () => {
    const progress = hold()
    progress.press(0)
    progress.tick(1_200)
    progress.reset()
    expect(progress.value(3_000)).toBe(0)
    progress.press(3_000)
    // A clock reading from before the press is not a negative fill.
    expect(progress.value(2_000)).toBeGreaterThanOrEqual(0)
    expect(progress.value(1_000_000)).toBe(1)
  })
})
