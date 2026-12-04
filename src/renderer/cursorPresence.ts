/**
 * Where the buddy is at the cursor, for things that need to keep clear of it
 * or grow out of it (answer cards). overlay.ts provides it; null while hidden.
 */

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface CursorPresence {
  /** The buddy's center, in window pixels. */
  x: number
  y: number
  radius: number
  /** Which side of the cursor it sits on: 1 right, -1 left. */
  side: 1 | -1
  /** Its caption, while one is showing. */
  caption: Rect | null
}

let readPresence: (() => CursorPresence | null) | null = null

export function provideCursorPresence(read: () => CursorPresence | null): void {
  readPresence = read
}

export function cursorPresence(): CursorPresence | null {
  return readPresence?.() ?? null
}

/** The card under the pointer, if any: the companion steps off it and waits at its side. */
let hoveredCard: HTMLElement | null = null

export function setHoveredCard(card: HTMLElement | null): void {
  hoveredCard = card
}

export function getHoveredCard(): HTMLElement | null {
  return hoveredCard
}

export function hoveredCardRect(): Rect | null {
  if (!hoveredCard?.isConnected || hoveredCard.classList.contains('is-leaving')) return null
  const bounds = hoveredCard.getBoundingClientRect()
  return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom }
}
