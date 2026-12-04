import { describe, expect, it } from 'vitest'
import { arcPoint, easeInOut, notchDock, sizeOnTheWayHome } from './notchFlight'

describe('flying out of the notch and back', () => {
  it('lives at the middle of the top, just under the menu bar, even when the menu bar hides itself', () => {
    expect(notchDock(1512, 37)).toEqual({ x: 756, y: 37 })
    expect(notchDock(1440, 0)).toEqual({ x: 720, y: 24 })
  })

  it('starts at the notch, ends at the cursor, and swings out sideways on the way', () => {
    const notch = { x: 756, y: 37 }
    const cursor = { x: 1100, y: 600 }
    expect(arcPoint(notch, cursor, 0)).toEqual(notch)
    expect(arcPoint(notch, cursor, 1)).toEqual(cursor)
    const halfway = arcPoint(notch, cursor, 0.5)
    const straightHalfway = { x: (notch.x + cursor.x) / 2, y: (notch.y + cursor.y) / 2 }
    expect(halfway.x).toBeGreaterThan(straightHalfway.x)
    // A cursor to the left swings out to the left.
    expect(arcPoint(notch, { x: 300, y: 600 }, 0.5).x).toBeLessThan((756 + 300) / 2)
  })

  it('eases out and in, and stays full size until near home, then shrinks to nothing', () => {
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(1)).toBe(1)
    expect(easeInOut(0.25)).toBeLessThan(0.25)
    expect(sizeOnTheWayHome(0.3)).toBe(1)
    expect(sizeOnTheWayHome(0.8)).toBeGreaterThan(0)
    expect(sizeOnTheWayHome(0.8)).toBeLessThan(1)
    expect(sizeOnTheWayHome(1)).toBe(0)
  })
})
