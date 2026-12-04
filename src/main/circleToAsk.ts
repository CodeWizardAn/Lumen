/**
 * Circle to ask: while they hold the keys they draw round something on the screen, and the question is about
 * that. This turns the pen stroke into where the thing is and which part of the screenshot to send as a sharp
 * crop. It's maths only (no Electron), so it's tested on its own.
 */

/** A rectangle as fractions 0..1 of a display. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export interface DisplaySize {
  width: number
  height: number
}

export interface CircledArea {
  /** The thing they circled. */
  box: Box
  /** The crop to send: that, with some of what is around it for context. */
  region: Box
}

/** A pen that travelled less than this (in display points) was a click or a slip, not a drawing. */
export const MIN_STROKE_LENGTH_POINTS = 30
/** A ring round a tiny icon, or a line under one word, still circles at least this much. */
const MIN_CIRCLED_POINTS = 32
/** Context around the circled thing in the crop, as a share of its size (and at least this many points). */
const CONTEXT_SHARE = 0.12
const MIN_CONTEXT_POINTS = 16
/** The crop is at least this big: a sharp picture of a 20-point icon alone tells the model nothing. */
const MIN_CROP_POINTS: DisplaySize = { width: 240, height: 160 }
/**
 * A thin ring (one line of text, one row of a list, one column of icons) already shows enough along its long side, so
 * its short side is not padded out to MIN_CROP_POINTS: the padding would be the rows around it, and the model took one
 * of those for the circled one (a list of stories, 14 Nov: wrong in 7 of 9 tries with the padding, right in 8 of 8 without).
 */
const THIN_CROP_POINTS: DisplaySize = { width: 96, height: 64 }

export interface StrokeBox {
  left: number
  top: number
  right: number
  bottom: number
}

/** Where the circled thing is and what to crop, or null if the stroke wasn't a drawing. Stroke and display in the same units (points). */
export function circledArea(stroke: StrokeBox, strokeLength: number, display: DisplaySize): CircledArea | null {
  if (strokeLength < MIN_STROKE_LENGTH_POINTS || display.width <= 0 || display.height <= 0) return null
  if (![stroke.left, stroke.top, stroke.right, stroke.bottom].every(Number.isFinite)) return null

  const thing = fit(growTo(clampToDisplay(stroke, display), MIN_CIRCLED_POINTS, MIN_CIRCLED_POINTS), display)
  const width = thing.right - thing.left
  const height = thing.bottom - thing.top
  const contextX = Math.max(MIN_CONTEXT_POINTS, width * CONTEXT_SHARE)
  const contextY = Math.max(MIN_CONTEXT_POINTS, height * CONTEXT_SHARE)
  const withContext = { left: thing.left - contextX, top: thing.top - contextY, right: thing.right + contextX, bottom: thing.bottom + contextY }
  const isWide = withContext.right - withContext.left >= MIN_CROP_POINTS.width
  const isTall = withContext.bottom - withContext.top >= MIN_CROP_POINTS.height
  const crop = fit(growTo(withContext, isTall ? THIN_CROP_POINTS.width : MIN_CROP_POINTS.width, isWide ? THIN_CROP_POINTS.height : MIN_CROP_POINTS.height), display)

  return { box: toFractions(thing, display), region: toFractions(crop, display) }
}

function clampToDisplay(box: StrokeBox, display: DisplaySize): StrokeBox {
  const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value))
  return { left: clamp(box.left, display.width), top: clamp(box.top, display.height), right: clamp(box.right, display.width), bottom: clamp(box.bottom, display.height) }
}

/** The box made at least this wide and tall, growing evenly around its middle. */
function growTo(box: StrokeBox, minWidth: number, minHeight: number): StrokeBox {
  const centerX = (box.left + box.right) / 2
  const centerY = (box.top + box.bottom) / 2
  const halfWidth = Math.max(box.right - box.left, minWidth) / 2
  const halfHeight = Math.max(box.bottom - box.top, minHeight) / 2
  return { left: centerX - halfWidth, top: centerY - halfHeight, right: centerX + halfWidth, bottom: centerY + halfHeight }
}

/** Slid back inside the display at its edges (shrunk only if it is bigger than the display). */
function fit(box: StrokeBox, display: DisplaySize): StrokeBox {
  const slide = (start: number, end: number, max: number): [number, number] => {
    const size = Math.min(end - start, max)
    const newStart = Math.min(Math.max(0, start), max - size)
    return [newStart, newStart + size]
  }
  const [left, right] = slide(box.left, box.right, display.width)
  const [top, bottom] = slide(box.top, box.bottom, display.height)
  return { left, top, right, bottom }
}

function toFractions(box: StrokeBox, display: DisplaySize): Box {
  return { left: box.left / display.width, top: box.top / display.height, right: box.right / display.width, bottom: box.bottom / display.height }
}
