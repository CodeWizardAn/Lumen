/**
 * Where Wiser lives when it isn't helping: the notch at the top of the screen. The companion flies out of it to the
 * cursor when they ask and back into it when the answer is over, and a closed card waits in a small pill just under
 * it. Pure geometry, so the paths can be checked without a screen.
 */

export interface Point {
  x: number
  y: number
}

/** A menu bar that hides itself reports no height; the notch is still about this tall. */
const FALLBACK_MENU_BAR_PX = 24

/**
 * The notch's bottom edge, in the overlay's own pixels: the middle of the display, as low as the menu bar reaches.
 * `menuBarHeight` is how far the usable screen starts below the display's top (the browser's screen.availTop - top).
 */
export function notchDock(viewportWidth: number, menuBarHeight: number): Point {
  return { x: viewportWidth / 2, y: menuBarHeight > 0 ? menuBarHeight : FALLBACK_MENU_BAR_PX }
}

/** The notch on the display this overlay covers (its window starts at the display's top, menu bar included). */
export function notchOnThisDisplay(): Point {
  // availTop isn't in the standard typings, but Chromium has it: where the usable screen starts, below the menu bar.
  const availTop = (window.screen as Screen & { availTop?: number }).availTop ?? window.screenY
  return notchDock(window.innerWidth, availTop - window.screenY)
}

/** Ease in and out, so it leaves gently, travels fast and settles. */
export function easeInOut(progress: number): number {
  const t = Math.min(1, Math.max(0, progress))
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
}

/**
 * A point on the arc from `from` to `to`, `progress` 0..1 (already eased). The arc bows sideways off the straight
 * line, away from the middle of the screen's top, so a trip out of the notch swings out like a throw rather than
 * dropping straight down.
 */
export function arcPoint(from: Point, to: Point, progress: number): Point {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const bow = Math.min(120, distance * 0.25) * (to.x >= from.x ? 1 : -1)
  // The control point sits beside the line's midpoint, on the side the trip heads toward.
  const control = { x: (from.x + to.x) / 2 + bow, y: (from.y + to.y) / 2 - Math.abs(bow) * 0.4 }
  const inverse = 1 - progress
  return {
    x: inverse * inverse * from.x + 2 * inverse * progress * control.x + progress * progress * to.x,
    y: inverse * inverse * from.y + 2 * inverse * progress * control.y + progress * progress * to.y
  }
}

/** How big the companion is on the way home: full size most of the way, then it shrinks into the notch. */
export function sizeOnTheWayHome(progress: number): number {
  const t = Math.min(1, Math.max(0, (progress - 0.55) / 0.45))
  return 1 - t * t * (3 - 2 * t)
}
