import { describe, expect, it } from 'vitest'
import { chooseCardPlacement, EDGE_MARGIN_PX, GAP_PX, overlaps, type PlacementInput } from './cardPlacement'

const VIEWPORT = { width: 1440, height: 900 }
const CARD = { width: 392, height: 300 }

function input(overrides: Partial<PlacementInput> = {}): PlacementInput {
  return {
    cursor: { x: 600, y: 300 },
    buddy: { x: 640, y: 340, radius: 26, side: 1 },
    caption: null,
    card: CARD,
    viewport: VIEWPORT,
    marks: [],
    stackRoom: 0,
    ...overrides
  }
}

function cardRect(placement: { x: number; y: number }, card = CARD): { left: number; top: number; right: number; bottom: number } {
  return { left: placement.x, top: placement.y, right: placement.x + card.width, bottom: placement.y + card.height }
}

describe('chooseCardPlacement', () => {
  it('puts the card below the buddy, lined up with its outer edge', () => {
    const placement = chooseCardPlacement(input())
    expect(placement.x).toBe(640 - 26)
    expect(placement.y).toBe(340 + 26 + GAP_PX)
  })

  it('grows out of the buddy: the origin is the buddy center, inside the card', () => {
    const placement = chooseCardPlacement(input())
    expect(placement.originX).toBe(26)
    expect(placement.originY).toBe(0)
  })

  it('goes above the buddy when there is no room below', () => {
    // Near the bottom edge the buddy sits above the cursor (overlay.ts flips it).
    const placement = chooseCardPlacement(input({ cursor: { x: 600, y: 860 }, buddy: { x: 640, y: 820, radius: 26, side: 1 } }))
    expect(placement.y + CARD.height).toBe(820 - 26 - GAP_PX)
  })

  it('lines up with the right edge of a buddy sitting left of the cursor', () => {
    const placement = chooseCardPlacement(input({ cursor: { x: 1300, y: 300 }, buddy: { x: 1260, y: 340, radius: 26, side: -1 } }))
    expect(placement.x + CARD.width).toBe(1260 + 26)
  })

  it('never covers the cursor, the buddy or its caption', () => {
    const caption = { left: 672, top: 326, right: 900, bottom: 354 }
    for (const cursorY of [60, 300, 560, 840]) {
      for (const cursorX of [40, 600, 1100, 1400]) {
        const side = cursorX > 1000 ? -1 : 1
        const buddy = { x: cursorX + side * 40, y: Math.min(cursorY + 40, 870), radius: 26, side } as const
        const placement = chooseCardPlacement(input({ cursor: { x: cursorX, y: cursorY }, buddy, caption: null }))
        const rect = cardRect(placement)
        expect(overlaps(rect, { left: cursorX - 4, top: cursorY - 4, right: cursorX + 18, bottom: cursorY + 24 })).toBe(false)
        expect(overlaps(rect, { left: buddy.x - 26, top: buddy.y - 26, right: buddy.x + 26, bottom: buddy.y + 26 })).toBe(false)
      }
    }
    const withCaption = chooseCardPlacement(input({ caption }))
    expect(overlaps(cardRect(withCaption), caption)).toBe(false)
  })

  it('moves off a screen mark when another spot is free', () => {
    const mark = { left: 600, top: 400, right: 900, bottom: 460 }
    const placement = chooseCardPlacement(input({ marks: [mark] }))
    expect(overlaps(cardRect(placement), mark)).toBe(false)
  })

  it('covers a mark rather than the cursor when nothing else fits', () => {
    const everywhere = { left: 0, top: 0, right: VIEWPORT.width, bottom: VIEWPORT.height }
    const placement = chooseCardPlacement(input({ marks: [everywhere] }))
    expect(placement.y).toBe(340 + 26 + GAP_PX)
  })

  it('stays on screen, leaving room above for the cards stacked behind', () => {
    const placement = chooseCardPlacement(input({ cursor: { x: 20, y: 10 }, buddy: { x: 60, y: 50, radius: 26, side: 1 }, stackRoom: 28, card: { width: 392, height: 860 } }))
    expect(placement.x).toBeGreaterThanOrEqual(EDGE_MARGIN_PX)
    expect(placement.y).toBeGreaterThanOrEqual(EDGE_MARGIN_PX + 28)
  })

  it('without a buddy, holds the card just off the cursor tip on the roomier side', () => {
    const right = chooseCardPlacement(input({ buddy: null }))
    expect(right.x).toBeGreaterThan(600 + 18)
    const left = chooseCardPlacement(input({ buddy: null, cursor: { x: 1300, y: 300 } }))
    expect(left.x + CARD.width).toBeLessThan(1300 - 4)
  })
})
