/**
 * The pen ring, drawn onto the crop the model is sent. On a page of look-alike rows (a list of stories, an inbox, a
 * table) the crop holds the circled row and the ones around it, and numbers in a caption ("41%-59% down") did not
 * make the model pick the right one: with the ring itself drawn in, it did (a list of stories, 14 Nov: the right row
 * in 0 of 4 tries with a hand-sized ring and the plain crop, 4 of 4 with the outline). Only the picture sent to the
 * model gets it; the picture kept in a saved note stays clean. Pixel maths only (no Electron), so it's tested on its own.
 */

import type { Box } from './circleToAsk'

/** Bright red: nothing on a page is likely to be confused with it. */
const RING_COLOUR = { red: 255, green: 40, blue: 40 }

export interface PixelRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Where the ring sits in a crop of the display (`region`, fractions of the display), in the crop's own pixels. */
export function ringInCrop(ring: Box, region: Box, width: number, height: number): PixelRect | null {
  const regionWidth = region.right - region.left
  const regionHeight = region.bottom - region.top
  if (regionWidth <= 0 || regionHeight <= 0 || width <= 0 || height <= 0) return null
  const across = (fraction: number): number => Math.min(width, Math.max(0, Math.round(((fraction - region.left) / regionWidth) * width)))
  const down = (fraction: number): number => Math.min(height, Math.max(0, Math.round(((fraction - region.top) / regionHeight) * height)))
  const rect = { left: across(ring.left), top: down(ring.top), right: across(ring.right), bottom: down(ring.bottom) }
  return rect.right > rect.left && rect.bottom > rect.top ? rect : null
}

/** A line wide enough to see on a crop of any size (4 px on a 1600 px crop), never thinner than 3. */
export function outlineThickness(width: number, height: number): number {
  return Math.max(3, Math.round(Math.max(width, height) / 400))
}

/**
 * Draws a red frame just outside `rect` on a BGRA bitmap (what Electron's `toBitmap` gives on macOS and Windows), in
 * place, so what the ring surrounds is left as it was. Parts of the frame past the edge are cut off.
 */
export function drawOutline(bitmap: Uint8Array, width: number, height: number, rect: PixelRect, thickness: number): void {
  const fill = (left: number, top: number, right: number, bottom: number): void => {
    for (let y = Math.max(0, top); y < Math.min(height, bottom); y++) {
      for (let x = Math.max(0, left); x < Math.min(width, right); x++) {
        const offset = (y * width + x) * 4
        bitmap[offset] = RING_COLOUR.blue
        bitmap[offset + 1] = RING_COLOUR.green
        bitmap[offset + 2] = RING_COLOUR.red
        bitmap[offset + 3] = 255
      }
    }
  }
  const outer = { left: rect.left - thickness, top: rect.top - thickness, right: rect.right + thickness, bottom: rect.bottom + thickness }
  fill(outer.left, outer.top, outer.right, rect.top) // above
  fill(outer.left, rect.bottom, outer.right, outer.bottom) // below
  fill(outer.left, rect.top, rect.left, rect.bottom) // left
  fill(rect.right, rect.top, outer.right, rect.bottom) // right
}
