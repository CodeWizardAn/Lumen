import { describe, expect, it } from 'vitest'
import { parsePageMap } from './pageMap'

const raw = (overrides: Record<string, unknown>, items: unknown[]): string =>
  JSON.stringify({ ok: true, screenX: 0, screenY: 25, outerWidth: 1280, outerHeight: 775, innerWidth: 1280, innerHeight: 687, dpr: 2, items, ...overrides })

describe("reading the page's map", () => {
  it("puts the page's elements where they are on the screen, below the browser's bars", () => {
    const map = parsePageMap(raw({}, [{ kind: 'control', role: 'button', name: 'Submit', box: { x: 600, y: 20, width: 80, height: 30 } }]), 2)
    // 775 - 687 = 88 points of tabs and toolbar above the page, which starts 25 points down the screen.
    expect(map).toEqual({ ok: true, items: [{ kind: 'control', role: 'button', name: 'Submit', box: { x: 600, y: 133, width: 80, height: 30 } }] })
  })

  it('turns page pixels into points when the page is zoomed', () => {
    // At 125% zoom on a Retina screen the page reports devicePixelRatio 2.5 and its own pixels are 1.25 points.
    const map = parsePageMap(raw({ dpr: 2.5, innerHeight: 550 }, [{ kind: 'text', role: 'p', name: 'Hello', box: { x: 100, y: 100, width: 40, height: 16 } }]), 2)
    expect(map.ok && map.items[0]!.box).toEqual({ x: 125, y: 25 + (775 - 550 * 1.25) + 125, width: 50, height: 20 })
  })

  it('skips anything without a name or a box, and says so when the page answered nothing usable', () => {
    const map = parsePageMap(raw({}, [{ kind: 'control', name: '', box: { x: 1, y: 1, width: 1, height: 1 } }, { kind: 'text', name: 'No box' }]), 2)
    expect(map).toEqual({ ok: true, items: [] })
    expect(parsePageMap('not json', 2)).toEqual({ ok: false, reason: 'unreadable' })
    expect(parsePageMap('{"ok":false}', 2)).toEqual({ ok: false, reason: 'unreadable' })
  })
})
