import { describe, expect, it } from 'vitest'
import { circledArea, MIN_STROKE_LENGTH_POINTS } from './circleToAsk'

const display = { width: 1440, height: 900 }
const ring = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
/** About the length of a hand-drawn ring round that box. */
const around = (box: { left: number; top: number; right: number; bottom: number }): number => 2 * (box.right - box.left + (box.bottom - box.top))

describe('circledArea', () => {
  it('puts the circled thing and a roomier crop around it, as fractions of the display', () => {
    const stroke = ring(400, 300, 600, 400)
    const area = circledArea(stroke, around(stroke), display)!
    expect(area.box).toEqual({ left: 400 / 1440, top: 300 / 900, right: 600 / 1440, bottom: 400 / 900 })
    expect(area.region.left).toBeLessThan(area.box.left)
    expect(area.region.right).toBeGreaterThan(area.box.right)
    expect(area.region.top).toBeLessThan(area.box.top)
    expect(area.region.bottom).toBeGreaterThan(area.box.bottom)
  })

  it('ignores a click or a slip of the hand', () => {
    expect(circledArea(ring(500, 500, 510, 508), 14, display)).toBeNull()
    expect(circledArea(ring(500, 500, 500, 500), 0, display)).toBeNull()
    expect(circledArea(ring(500, 500, 540, 520), MIN_STROKE_LENGTH_POINTS - 1, display)).toBeNull()
  })

  it('never crops smaller than a readable panel, even for a tiny icon', () => {
    const stroke = ring(700, 400, 740, 436)
    const { region } = circledArea(stroke, around(stroke), display)!
    expect((region.right - region.left) * display.width).toBeGreaterThanOrEqual(239.9)
    expect((region.bottom - region.top) * display.height).toBeGreaterThanOrEqual(159.9)
  })

  it('does not pad a thin, wide ring (one row of a list) out to a tall crop of the rows around it', () => {
    const stroke = ring(163, 114, 831, 142)
    const { box, region } = circledArea(stroke, around(stroke), display)!
    expect((region.bottom - region.top) * display.height).toBeLessThan(80)
    expect((region.right - region.left) * display.width).toBeGreaterThan(660)
    // The ring is still inside the crop, with a little room on every side.
    expect(region.top).toBeLessThan(box.top)
    expect(region.bottom).toBeGreaterThan(box.bottom)
  })

  it('does not pad a thin, tall ring (a column of icons) out to a wide crop either', () => {
    const stroke = ring(40, 200, 70, 560)
    const { region } = circledArea(stroke, around(stroke), display)!
    expect((region.right - region.left) * display.width).toBeLessThan(110)
    expect((region.bottom - region.top) * display.height).toBeGreaterThan(350)
  })

  it('still gives a ring a little over a readable panel wide the full height it had', () => {
    const stroke = ring(300, 300, 560, 400)
    const { region } = circledArea(stroke, around(stroke), display)!
    expect((region.bottom - region.top) * display.height).toBeGreaterThanOrEqual(120)
  })

  it('keeps the circled thing at the centre of a small crop', () => {
    const stroke = ring(700, 400, 760, 440)
    const { box, region } = circledArea(stroke, around(stroke), display)!
    expect((box.left + box.right) / 2).toBeCloseTo((region.left + region.right) / 2, 5)
    expect((box.top + box.bottom) / 2).toBeCloseTo((region.top + region.bottom) / 2, 5)
  })

  it('grows a flat underline into something with height', () => {
    const { box } = circledArea(ring(300, 500, 520, 503), 230, display)!
    expect((box.bottom - box.top) * display.height).toBeGreaterThanOrEqual(31.9)
  })

  it('slides a crop at the screen edge back inside instead of cutting it off', () => {
    const stroke = ring(0, 0, 50, 40)
    const { region } = circledArea(stroke, around(stroke), display)!
    expect(region.left).toBe(0)
    expect(region.top).toBe(0)
    expect((region.right - region.left) * display.width).toBeGreaterThanOrEqual(239.9)
    const corner = ring(1390, 860, 1440, 900)
    const far = circledArea(corner, around(corner), display)!.region
    expect(far.right).toBe(1)
    expect(far.bottom).toBe(1)
  })

  it('keeps a ring drawn partly off the display on the display', () => {
    const { box, region } = circledArea(ring(-80, 100, 120, 260), 600, display)!
    for (const value of [box.left, box.top, box.right, box.bottom, region.left, region.top, region.right, region.bottom]) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
  })

  it('crops the whole display when they circled most of it', () => {
    const { region } = circledArea(ring(20, 20, 1420, 880), 4000, display)!
    expect(region).toEqual({ left: 0, top: 0, right: 1, bottom: 1 })
  })

  it('refuses nonsense numbers', () => {
    expect(circledArea(ring(Number.NaN, 0, 100, 100), 400, display)).toBeNull()
    expect(circledArea(ring(0, 0, 100, 100), 400, { width: 0, height: 0 })).toBeNull()
  })
})
