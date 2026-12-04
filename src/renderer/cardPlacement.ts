import type { Rect } from './cursorPresence'

/**
 * Where an answer card goes. It grows out of the buddy, so it sits against
 * the buddy: below it first, then above, then out to the side, then on the
 * other side of the cursor, then the top corner. A spot is only taken if the
 * card keeps clear of the cursor, the buddy and its caption, and (if it can)
 * of what Wiser marked on the screen. Pure, so it is tested on its own.
 */

export interface PlacementInput {
  cursor: { x: number; y: number }
  /** The buddy at the cursor, while it's showing: center, radius, and the side of the cursor it's on. */
  buddy: { x: number; y: number; radius: number; side: 1 | -1 } | null
  /** The buddy's caption, while one is showing. */
  caption: Rect | null
  card: { width: number; height: number }
  viewport: { width: number; height: number }
  /** What Wiser marked on the screen: covered only if there's no other room. */
  marks: Rect[]
  /** Room kept above the card for the older cards peeking out behind it. */
  stackRoom: number
}

export interface Placement {
  x: number
  y: number
  /** The point it grows from (and shrinks back into), relative to the card. */
  originX: number
  originY: number
}

export const EDGE_MARGIN_PX = 12
/** Between the card and the buddy. */
export const GAP_PX = 16
/** The arrow cursor's footprint below-right of its tip. */
const CURSOR_FOOTPRINT = { left: 4, top: 4, right: 18, bottom: 24 }
/** When there's no buddy, the card is held this far from the cursor tip. */
const CURSOR_ONLY_OFFSET_PX = 28

export function chooseCardPlacement(input: PlacementInput): Placement {
  const { cursor, card, viewport, stackRoom } = input
  const anchor = input.buddy ?? anchorAtCursor(input)
  const { x: anchorX, y: anchorY, radius, side } = anchor

  const keepClear: Rect[] = [
    { left: cursor.x - CURSOR_FOOTPRINT.left, top: cursor.y - CURSOR_FOOTPRINT.top, right: cursor.x + CURSOR_FOOTPRINT.right, bottom: cursor.y + CURSOR_FOOTPRINT.bottom }
  ]
  if (input.buddy) keepClear.push(grow({ left: anchorX - radius, top: anchorY - radius, right: anchorX + radius, bottom: anchorY + radius }, 6))
  if (input.caption) keepClear.push(grow(input.caption, 6))

  // Lined up with the buddy's outer edge, so the card reads as coming out of it.
  const alignedX = side > 0 ? anchorX - radius : anchorX + radius - card.width
  const raw = [
    { x: alignedX, y: anchorY + radius + GAP_PX },
    { x: alignedX, y: anchorY - radius - GAP_PX - card.height },
    { x: side > 0 ? anchorX + radius + GAP_PX : anchorX - radius - GAP_PX - card.width, y: anchorY - card.height / 3 },
    { x: side > 0 ? cursor.x - GAP_PX - card.width : cursor.x + CURSOR_FOOTPRINT.right + GAP_PX, y: cursor.y - card.height / 3 },
    { x: viewport.width - card.width - EDGE_MARGIN_PX, y: EDGE_MARGIN_PX + stackRoom }
  ]
  const candidates = raw.map(({ x, y }) => ({
    x: clamp(x, EDGE_MARGIN_PX, viewport.width - card.width - EDGE_MARGIN_PX),
    y: clamp(y, EDGE_MARGIN_PX + stackRoom, viewport.height - card.height - EDGE_MARGIN_PX)
  }))

  const box = ({ x, y }: { x: number; y: number }): Rect => ({ left: x, top: y, right: x + card.width, bottom: y + card.height })
  const isClear = (spot: { x: number; y: number }): boolean => !keepClear.some((rect) => overlaps(box(spot), rect))
  const missesMarks = (spot: { x: number; y: number }): boolean => !input.marks.some((rect) => overlaps(box(spot), rect))
  const chosen = candidates.find((spot) => isClear(spot) && missesMarks(spot)) ?? candidates.find(isClear) ?? candidates[0]!

  return {
    x: chosen.x,
    y: chosen.y,
    originX: clamp(anchorX - chosen.x, 0, card.width),
    originY: clamp(anchorY - chosen.y, 0, card.height)
  }
}

/** No buddy showing: a point just off the cursor tip, on the side with more room. */
function anchorAtCursor({ cursor, card, viewport }: PlacementInput): { x: number; y: number; radius: number; side: 1 | -1 } {
  const side = cursor.x + CURSOR_ONLY_OFFSET_PX + card.width + EDGE_MARGIN_PX <= viewport.width || cursor.x < viewport.width / 2 ? 1 : -1
  return { x: cursor.x + side * CURSOR_ONLY_OFFSET_PX, y: cursor.y + CURSOR_ONLY_OFFSET_PX, radius: 0, side }
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

function grow(rect: Rect, by: number): Rect {
  return { left: rect.left - by, top: rect.top - by, right: rect.right + by, bottom: rect.bottom + by }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}
