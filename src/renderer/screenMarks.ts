import rough from 'roughjs'
import type { Options } from 'roughjs/bin/core'
import { isMotionReduced } from './motion'
import { HANDWRITING } from './sketchStyle'
import { setPointerModeFor } from './pointerModes'
import type { ScreenMarkOverlayEvent } from '../shared/ipc'

/**
 * Live annotations, like a pen on the screen: rings (with a numbered label),
 * underlines over a highlighter swipe, arrows with a note at their tail, and
 * handwritten notes. Each stroke draws itself in at the moment the voice
 * reaches it (main times that), with a glowing nib riding its tip, and
 * retracts on the next question or after a while.
 *
 * Drawn with the same hand as Wiser's pictures (sketchStyle.ts): rough.js strokes that wobble the way a pen goes and
 * go round twice, labels in the same handwriting inside sketched chips. A mark on their screen and a diagram Wiser
 * draws are one pen. Where a mark goes is the Mac's measurement of the thing, so the ring can sit close around it.
 */

type ScreenMarkPlacement = Extract<ScreenMarkOverlayEvent, { kind: 'mark' }>

/** Breathing room between the thing and the ring drawn around it: close, because the box is measured. */
const RING_PADDING_PX = 6
/** How round the ring's corners are, at most (a small thing gets a pill, a big one a rounded box). */
const RING_CORNER_PX = 14
/** The pictures' pen (sketchStyle.ts): the same wobble and bow, two passes for an outline. */
const PEN: Options = { roughness: 1, bowing: 1.2, strokeWidth: 2.6, stroke: 'currentColor', fill: undefined }
const pen = rough.generator()
/** Long enough to follow step-by-step directions, short enough not to litter the screen. */
const MARK_LIFETIME_MS = 25_000
const LEAVE_ANIMATION_MS = 380
const LABEL_HEIGHT_ALLOWANCE_PX = 40
const UNDERLINE_OFFSET_PX = 4
const NOTE_GAP_PX = 12
/** Where an arrow's tail (and its note) sits relative to its target. */
const ARROW_REACH_PX = { x: 120, y: 70 }
const EDGE_MARGIN_PX = 8
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

const screenMarksLayer = document.getElementById('screen-marks') as HTMLDivElement
// The pictures' handwriting, for the overlay's labels and notes too (overlay.css reads it).
document.documentElement.style.setProperty('--mark-handwriting', HANDWRITING)
/** Circles are numbered 1, 2, 3 among themselves; other strokes don't take a number. */
let circlesShown = 0

/** Draws the mark and hands back its element (the companion keeps clear of its label when it points). */
export function showScreenMark(placement: ScreenMarkPlacement): HTMLElement {
  const markElement =
    placement.markKind === 'underline'
      ? createUnderline(placement)
      : placement.markKind === 'note'
        ? createNote(placement)
        : placement.markKind === 'arrow'
          ? createArrow(placement)
          : createCircle(placement)

  // 'mistake' is red, 'yours' is the pen's own ink: either way the ink says whose mark this is.
  if (placement.tone) markElement.dataset['tone'] = placement.tone
  screenMarksLayer.append(markElement)
  // Labels and notes sit in a sketched chip, measured now that they're laid out.
  for (const chip of Array.from(markElement.querySelectorAll<HTMLElement>('.screen-mark__label, .screen-mark__handwriting'))) addSketchedBorder(chip, placement.index)

  // Start from the undrawn state, then flip on the next frames so the stroke draws itself in.
  if (isMotionReduced()) markElement.classList.add('is-drawn')
  else requestAnimationFrame(() => requestAnimationFrame(() => markElement.classList.add('is-drawn')))

  setTimeout(() => removeScreenMark(markElement), MARK_LIFETIME_MS)
  showClearButton(true)
  return markElement
}

export function clearScreenMarks(): void {
  circlesShown = 0
  for (const markElement of Array.from(screenMarksLayer.querySelectorAll<HTMLElement>('.screen-mark'))) removeScreenMark(markElement)
}

function removeScreenMark(markElement: HTMLElement): void {
  if (!markElement.isConnected || markElement.classList.contains('is-leaving')) return
  markElement.classList.add('is-leaving')
  setTimeout(() => markElement.remove(), LEAVE_ANIMATION_MS)
  // The last mark going takes the button with it.
  if (!screenMarksLayer.querySelector('.screen-mark:not(.is-leaving)')) showClearButton(false)
}

// ---------- Clear: a quiet button at the top while Wiser has drawn on the screen ----------
// Marks go by themselves after a while; this is for when they want the screen back now. The overlay lets every
// click through to their apps, except over this button: it listens for the pointer while it's shown (watch) and
// takes the click only while the pointer is on it (interactive).

let onClearRequested: () => void = clearScreenMarks
/** What clearing should also do (the companion stops pointing); overlay.ts sets it. */
export function whenClearRequested(listener: () => void): void {
  onClearRequested = listener
}

const clearButton = document.createElement('button')
clearButton.type = 'button'
clearButton.className = 'screen-marks-clear'
clearButton.textContent = 'Clear marks'
clearButton.setAttribute('aria-label', "Clear Wiser's marks from the screen")
clearButton.hidden = true
clearButton.addEventListener('mouseenter', () => setPointerModeFor('clear-marks', 'interactive'))
clearButton.addEventListener('pointerenter', () => setPointerModeFor('clear-marks', 'interactive'))
clearButton.addEventListener('mouseleave', () => setPointerModeFor('clear-marks', clearButton.hidden ? 'pass-through' : 'watch'))
clearButton.addEventListener('pointerleave', () => setPointerModeFor('clear-marks', clearButton.hidden ? 'pass-through' : 'watch'))
clearButton.addEventListener('click', () => {
  onClearRequested()
  showClearButton(false)
})
document.body.append(clearButton)

function showClearButton(shown: boolean): void {
  if (clearButton.hidden === !shown) return
  clearButton.hidden = !shown
  setPointerModeFor('clear-marks', shown ? 'watch' : 'pass-through')
  if (shown && !clearButton.querySelector('svg')) addSketchedBorder(clearButton, 3)
}

/** A hand-drawn ring around the thing, with a numbered label. */
function createCircle(placement: ScreenMarkPlacement): HTMLElement {
  circlesShown += 1
  const ringWidth = placement.width + RING_PADDING_PX * 2
  const ringHeight = placement.height + RING_PADDING_PX * 2

  const markElement = createMarkElement('circle', placement.x - RING_PADDING_PX, placement.y - RING_PADDING_PX, ringWidth, ringHeight)
  markElement.classList.add('screen-mark__footprint')
  // Labels go above the ring, unless that would leave the top of the screen.
  markElement.dataset['labelSide'] = placement.y - RING_PADDING_PX < LABEL_HEIGHT_ALLOWANCE_PX ? 'below' : 'above'
  const outline = roundedBoxPath(1.5, 1.5, ringWidth - 3, ringHeight - 3, Math.min(RING_CORNER_PX, (ringHeight - 3) / 2))
  // The pen goes round twice (rough.js's two passes, one path): the stroke draws itself in along both.
  markElement.append(createStrokeSvg(ringWidth, ringHeight, sketched(pen.path(outline, { ...PEN, seed: placement.index + 1 }))), createNib(outline))

  if (placement.label) {
    const labelElement = document.createElement('div')
    labelElement.className = 'screen-mark__label'
    const badgeElement = document.createElement('span')
    badgeElement.className = 'screen-mark__badge'
    badgeElement.textContent = String(circlesShown)
    const labelTextElement = document.createElement('span')
    labelTextElement.textContent = placement.label
    labelElement.append(badgeElement, labelTextElement)
    markElement.append(labelElement)
  }
  return markElement
}

/** A slightly wavy marker line under the thing, drawn left to right. */
function createUnderline(placement: ScreenMarkPlacement): HTMLElement {
  const lineWidth = placement.width + 8
  const lineHeight = 14
  const markElement = createMarkElement('underline', placement.x - 4, placement.y + placement.height + UNDERLINE_OFFSET_PX - lineHeight / 2, lineWidth, lineHeight)
  markElement.classList.add('screen-mark__footprint')

  const wavePoints: string[] = []
  const segments = Math.max(6, Math.round(lineWidth / 14))
  for (let segmentIndex = 0; segmentIndex <= segments; segmentIndex++) {
    const progress = segmentIndex / segments
    const pointY = lineHeight / 2 + Math.sin(progress * Math.PI * 3 + placement.index) * 1.6 + (progress - 0.5) * 2
    wavePoints.push(`${segmentIndex === 0 ? 'M' : 'L'}${(progress * lineWidth).toFixed(1)} ${pointY.toFixed(1)}`)
  }
  // A highlighter swipe across the words themselves, then the pen line under them.
  const highlightElement = document.createElement('div')
  highlightElement.className = 'screen-mark__highlight'
  highlightElement.style.transform = `translate(4px, ${lineHeight / 2 - UNDERLINE_OFFSET_PX - placement.height}px)`
  highlightElement.style.width = `${placement.width}px`
  highlightElement.style.height = `${placement.height}px`
  const line = pen.line(2, lineHeight / 2, lineWidth - 2, lineHeight / 2 + 1, { ...PEN, seed: placement.index + 1, roughness: 0.8 })
  markElement.append(highlightElement, createStrokeSvg(lineWidth, lineHeight, sketched(line)), createNib(wavePoints.join(' ')))
  return markElement
}

/** Handwritten text beside the thing (or below it near the right edge), written in left to right. */
function createNote(placement: ScreenMarkPlacement): HTMLElement {
  const noteElement = document.createElement('div')
  noteElement.className = 'screen-mark__handwriting screen-mark__footprint'
  noteElement.textContent = placement.label

  const markElement = createMarkElement('note', 0, 0, 0, 0)
  markElement.append(noteElement)
  // Measure first, then sit to the right of the thing if it fits, else below it.
  markElement.style.visibility = 'hidden'
  screenMarksLayer.append(markElement)
  const noteWidth = noteElement.offsetWidth
  const noteHeight = noteElement.offsetHeight
  markElement.remove()
  markElement.style.visibility = ''

  const fitsRight = placement.x + placement.width + NOTE_GAP_PX + noteWidth < window.innerWidth - EDGE_MARGIN_PX
  const noteX = fitsRight ? placement.x + placement.width + NOTE_GAP_PX : Math.max(EDGE_MARGIN_PX, placement.x)
  const noteY = fitsRight ? placement.y + placement.height / 2 - noteHeight / 2 : placement.y + placement.height + 6
  noteElement.style.transform = `translate(${noteX}px, ${noteY}px)`
  const writingLineY = noteY + noteHeight * 0.62
  markElement.append(createNib(`M${noteX} ${writingLineY} L${noteX + noteWidth} ${writingLineY}`, 'writing'))
  return markElement
}

/** A curved arrow pointing at the thing, with its note written at the tail. */
function createArrow(placement: ScreenMarkPlacement): HTMLElement {
  const targetX = placement.x + placement.width / 2
  const targetY = placement.y + placement.height / 2
  // The tail goes up-left of the target, or wherever there's room on screen.
  const tailOnLeft = targetX - ARROW_REACH_PX.x > EDGE_MARGIN_PX + 80
  const tailAbove = targetY - ARROW_REACH_PX.y > EDGE_MARGIN_PX + 30
  const tailX = targetX + (tailOnLeft ? -ARROW_REACH_PX.x : ARROW_REACH_PX.x)
  const tailY = targetY + (tailAbove ? -ARROW_REACH_PX.y : ARROW_REACH_PX.y)
  // Stop at the edge of the box, not its middle.
  const headX = targetX + (tailOnLeft ? -placement.width / 2 - 4 : placement.width / 2 + 4) * 0.9
  const headY = targetY + (tailAbove ? -placement.height / 2 - 4 : placement.height / 2 + 4) * 0.6

  const markElement = createMarkElement('arrow', 0, 0, window.innerWidth, window.innerHeight)
  const bendX = (tailX + headX) / 2 + (tailAbove ? -18 : 18)
  const bendY = (tailY + headY) / 2 + (tailOnLeft ? 18 : -18)
  const angle = Math.atan2(headY - bendY, headX - bendX)
  const barbLength = 11
  const barb = (offset: number): string =>
    `L${(headX - barbLength * Math.cos(angle + offset)).toFixed(1)} ${(headY - barbLength * Math.sin(angle + offset)).toFixed(1)}`
  const shaftPath = `M${tailX} ${tailY} Q${bendX} ${bendY} ${headX} ${headY}`
  const headPath = `M${headX} ${headY} ${barb(0.5)} M${headX} ${headY} ${barb(-0.5)}`
  // The pictures' arrow: a sketched curve, then a sketched head (one pass each, like a quick flick of the pen).
  const arrowPath = `${sketched(pen.path(shaftPath, { ...PEN, seed: placement.index + 1 }))} ${sketched(pen.path(headPath, { ...PEN, seed: placement.index + 2, disableMultiStroke: true }))}`
  markElement.append(createStrokeSvg(window.innerWidth, window.innerHeight, arrowPath), createNib(shaftPath))

  if (placement.label) {
    const noteElement = document.createElement('div')
    noteElement.className = 'screen-mark__handwriting screen-mark__footprint'
    noteElement.dataset['anchor'] = `${tailOnLeft ? 'right' : 'left'}-${tailAbove ? 'bottom' : 'top'}`
    noteElement.textContent = placement.label
    noteElement.style.transform = `translate(${tailX}px, ${tailY}px)`
    markElement.append(noteElement)
  }
  return markElement
}

function createMarkElement(markKind: string, x: number, y: number, width: number, height: number): HTMLElement {
  const markElement = document.createElement('div')
  markElement.className = 'screen-mark'
  markElement.dataset['markKind'] = markKind
  markElement.style.transform = `translate(${x}px, ${y}px)`
  markElement.style.width = `${width}px`
  markElement.style.height = `${height}px`
  return markElement
}

function createStrokeSvg(width: number, height: number, pathData: string, echoPathData?: string): SVGSVGElement {
  const strokeSvg = document.createElementNS(SVG_NAMESPACE, 'svg')
  strokeSvg.setAttribute('class', 'screen-mark__ring')
  strokeSvg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  for (const [data, className] of [
    [pathData, ''],
    [echoPathData, 'is-echo']
  ] as const) {
    if (!data) continue
    const strokePath = document.createElementNS(SVG_NAMESPACE, 'path')
    strokePath.setAttribute('d', data)
    strokePath.setAttribute('pathLength', '1')
    if (className) strokePath.setAttribute('class', className)
    strokeSvg.append(strokePath)
  }
  return strokeSvg
}

/**
 * The pen's tip: a bright dot that rides the stroke as it draws (same path,
 * same timing as the stroke itself), then lifts off.
 */
function createNib(pathData: string, motion: 'stroke' | 'writing' = 'stroke'): HTMLElement {
  const nibElement = document.createElement('div')
  nibElement.className = 'screen-mark__nib'
  nibElement.dataset['motion'] = motion
  nibElement.style.setProperty('offset-path', `path('${pathData}')`)
  return nibElement
}

/** rough.js's strokes for a shape, as one path: both passes of the pen, drawn in one after the other. */
function sketched(drawable: ReturnType<typeof pen.path>): string {
  return pen
    .toPaths(drawable)
    .filter((part) => part.fill === undefined || part.fill === 'none')
    .map((part) => part.d)
    .join(' ')
}

/** A box with rounded corners, as a path (rough.js has rectangles but not rounded ones). */
function roundedBoxPath(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  return [
    `M${x + r} ${y}`,
    `L${x + width - r} ${y}`,
    `Q${x + width} ${y} ${x + width} ${y + r}`,
    `L${x + width} ${y + height - r}`,
    `Q${x + width} ${y + height} ${x + width - r} ${y + height}`,
    `L${x + r} ${y + height}`,
    `Q${x} ${y + height} ${x} ${y + height - r}`,
    `L${x} ${y + r}`,
    `Q${x} ${y} ${x + r} ${y}`
  ].join(' ')
}

/** A label or note gets the pictures' box: a dark chip with a sketched outline in the mark's ink. */
function addSketchedBorder(chip: HTMLElement, seed: number): void {
  const width = chip.offsetWidth
  const height = chip.offsetHeight
  if (!width || !height) return
  const border = document.createElementNS(SVG_NAMESPACE, 'svg')
  border.setAttribute('class', 'screen-mark__chip-border')
  border.setAttribute('viewBox', `0 0 ${width} ${height}`)
  border.setAttribute('width', String(width))
  border.setAttribute('height', String(height))
  const outline = document.createElementNS(SVG_NAMESPACE, 'path')
  outline.setAttribute('d', sketched(pen.rectangle(1.5, 1.5, width - 3, height - 3, { ...PEN, strokeWidth: 1.8, seed: seed + 7 })))
  border.append(outline)
  chip.prepend(border)
}
