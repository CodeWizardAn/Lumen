import { describe, expect, it } from 'vitest'
import { pageBoxOnScreen } from './browserPage'

describe('a page button on the screen', () => {
  const window = { screenX: 100, screenY: 50, outerHeight: 900, innerHeight: 800 }

  it('is where the page says at 100% zoom', () => {
    expect(pageBoxOnScreen({ ...window, dpr: 2, box: { x: 10, y: 20, width: 40, height: 30 } }, 2)).toEqual({ x: 110, y: 170, width: 40, height: 30 })
  })

  it('is scaled by the zoom of a zoomed page, and the toolbar is measured with it', () => {
    // 90% on a Retina screen: devicePixelRatio 1.8. 800 page pixels of viewport are 720 points, so the toolbar is 180.
    const box = pageBoxOnScreen({ ...window, dpr: 1.8, box: { x: 100, y: 100, width: 50, height: 20 } }, 2)
    expect(box.x).toBeCloseTo(190)
    expect(box.y).toBeCloseTo(50 + 180 + 90)
    expect(box.width).toBeCloseTo(45)
  })
})
