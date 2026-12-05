import type { DisplayBounds, OcrScreenManifest, ScreenTextBox } from './screenText'

/**
 * The screen as a numbered list: everything on it a person could name, each with exactly where it is.
 *
 * Three readers, each the one that knows:
 *  - the web page, for the tab in front (pageMap.ts): the page knows where it drew its own elements;
 *  - the app, through Accessibility (ax-reader --map): every control, field and line of text, icons by name;
 *  - macOS reading the words off the screenshot (ax-ocr), for whatever neither of those can see: a canvas, an
 *    image, a video frame, a window shared from another machine.
 *
 * With this the model never has to say where something is, only which one: "#12". Where comes from here.
 */

export type ScreenMapSource = 'page' | 'app' | 'screen'
export type ScreenMapKind = 'control' | 'field' | 'text' | 'heading' | 'image'

export interface ScreenMapCandidate {
  kind: ScreenMapKind
  role: string
  name: string
  /** Screen points, like the mouse. */
  box: ScreenTextBox
}

export interface ScreenMapItem extends ScreenMapCandidate {
  /** 1, 2, 3… in reading order: top to bottom, then left to right. */
  id: number
  source: ScreenMapSource
}

export interface ScreenMap {
  items: ScreenMapItem[]
  /** How many came from each reader, after duplicates were dropped (for the log). */
  counts: Record<ScreenMapSource, number>
  /** How far the page's own coordinates were moved to match the screen, when they didn't (see alignPage). */
  pageShift: { x: number; y: number } | null
}

/** More than this and the list stops being something to choose from; the rest is cut, keeping the top of the screen. */
export const MAX_SCREEN_MAP_ITEMS = 400
/** Two items are the same thing when they say the same and overlap at least this much (of the smaller one). */
const SAME_PLACE_OVERLAP = 0.5
/** …and are no more than this many times the other's area: the words of a button, read twice, not a row and its name. */
const SAME_SIZE_RATIO = 4
/** Smaller than this, in points, and it can't be seen, let alone pointed at. */
const MIN_SIDE = 2
/** Lines of text whose middles are this close vertically are on one row, read left to right. */
const ROW_TOLERANCE = 6

export interface ScreenMapInputs {
  display: DisplayBounds
  page?: ScreenMapCandidate[] | null
  app?: ScreenMapCandidate[] | null
  screenText?: OcrScreenManifest | null
}

export function buildScreenMap({ display, page, app, screenText }: ScreenMapInputs): ScreenMap {
  const counts: Record<ScreenMapSource, number> = { page: 0, app: 0, screen: 0 }
  const screenLines = screenText?.ok ? screenText.lines.map((line) => ({ kind: 'text' as const, role: 'text', name: line.text, box: line.box })) : []
  const alignedPage = page ? alignPage(page, screenLines) : null
  const kept: Array<ScreenMapCandidate & { source: ScreenMapSource }> = []

  // The page first: it is the most exact about itself. Then the app's own (the browser's toolbar, or a whole Mac
  // app), then the words read off the screen for whatever the other two left out.
  const add = (candidates: readonly ScreenMapCandidate[], source: ScreenMapSource): void => {
    for (const candidate of candidates) {
      const name = cleanName(candidate.name)
      const box = clipToDisplay(candidate.box, display)
      if (!name || !box) continue
      const item = { ...candidate, name, box, source }
      if (kept.some((other) => isSameThing(other, item))) continue
      kept.push(item)
      counts[source] += 1
    }
  }
  if (alignedPage) add(alignedPage.items, 'page')
  if (app) add(app, 'app')
  add(screenLines, 'screen')

  const ordered = readingOrder(kept).slice(0, MAX_SCREEN_MAP_ITEMS)
  return {
    items: ordered.map((item, index) => ({ ...item, id: index + 1 })),
    counts,
    pageShift: alignedPage?.shift ?? null
  }
}

/**
 * The one thing on the screen that reads `name`: a walkthrough's next step, which the model named ahead of time, lit
 * from this map before the next answer is in. When several read the same, the one that wasn't on the screen `before`
 * (the menu or panel their click just opened), else the one control among them. With none, or no way to tell them
 * apart, null: the answer lights it instead, so a guess is never a coin toss.
 */
export function findNamedItem(map: ScreenMap, name: string, before: ScreenMap | null): ScreenMapItem | null {
  const key = normalize(name)
  if (!key) return null
  const named = map.items.filter((item) => normalize(item.name) === key)
  if (named.length <= 1) return named[0] ?? null
  const wasThere = (item: ScreenMapItem): boolean =>
    before?.items.some((old) => normalize(old.name) === key && overlapOfSmaller(old.box, item.box) >= SAME_PLACE_OVERLAP) ?? false
  const fresh = named.filter((item) => !wasThere(item))
  if (fresh.length === 1) return fresh[0]!
  const controls = (fresh.length ? fresh : named).filter((item) => item.kind === 'control' || item.kind === 'field')
  return controls.length === 1 ? controls[0]! : null
}

/**
 * The page reports its elements relative to its own top-left corner, and where that corner is on the screen is
 * worked out from the window's sizes (pageMap.ts), which is wrong when a side panel or a bottom bar is open.
 * The words macOS reads off the screenshot are where they really are, so text that appears exactly once in both
 * tells how far off the page is. Moved only when several agree; otherwise the page's own numbers stand.
 */
export function alignPage(
  page: readonly ScreenMapCandidate[],
  screenLines: readonly ScreenMapCandidate[]
): { items: ScreenMapCandidate[]; shift: { x: number; y: number } | null } {
  const onlyOnce = <T extends ScreenMapCandidate>(items: readonly T[]): Map<string, T> => {
    const byText = new Map<string, T | null>()
    for (const item of items) {
      const key = normalize(item.name)
      if (key.length < 4) continue
      byText.set(key, byText.has(key) ? null : item)
    }
    return new Map([...byText].filter((entry): entry is [string, T] => entry[1] !== null))
  }
  const pageTexts = onlyOnce(page.filter((item) => item.kind === 'text' || item.kind === 'heading'))
  const screenTexts = onlyOnce(screenLines)
  const shifts: Array<{ x: number; y: number }> = []
  for (const [key, pageItem] of pageTexts) {
    const screenItem = screenTexts.get(key)
    if (screenItem) shifts.push({ x: screenItem.box.x - pageItem.box.x, y: screenItem.box.y - pageItem.box.y })
  }
  if (shifts.length < 3) return { items: [...page], shift: null }
  const shift = { x: median(shifts.map((s) => s.x)), y: median(shifts.map((s) => s.y)) }
  // They must agree: a few points either way is the reader's rounding, not a different offset.
  const agreeing = shifts.filter((s) => Math.abs(s.x - shift.x) <= 4 && Math.abs(s.y - shift.y) <= 4).length
  if (agreeing < Math.ceil(shifts.length * 0.6)) return { items: [...page], shift: null }
  if (Math.abs(shift.x) <= 2 && Math.abs(shift.y) <= 2) return { items: [...page], shift: null }
  return { items: page.map((item) => ({ ...item, box: { ...item.box, x: item.box.x + shift.x, y: item.box.y + shift.y } })), shift }
}

/** The map as the model reads it: one line each, the id, what it is, its words, and roughly where (in % of the screen). */
export function formatScreenMap(map: ScreenMap, display: DisplayBounds): string {
  return map.items
    .map((item) => {
      const across = Math.round(((item.box.x + item.box.width / 2 - display.x) / display.width) * 100)
      const down = Math.round(((item.box.y + item.box.height / 2 - display.y) / display.height) * 100)
      const what = item.kind === 'control' || item.kind === 'field' ? `${item.kind} ${shortRole(item.role)}`.trim() : item.kind
      return `#${item.id} ${what} "${item.name.replace(/"/g, "'")}" at ${across}%,${down}%`
    })
    .join('\n')
}

/** "AXButton" reads as "button"; a page's "button" stays as it is. */
function shortRole(role: string): string {
  return role.replace(/^AX/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

/**
 * Names with nothing to read in them go: icon-font glyphs (private-use characters) and lone punctuation. Spaces
 * are collapsed.
 */
function cleanName(name: string): string {
  const flat = name.replace(/\s+/g, ' ').trim()
  return /[\p{L}\p{N}]/u.test(flat.replace(/\p{Co}/gu, '')) ? flat.replace(/\p{Co}/gu, '').trim() : ''
}

function clipToDisplay(box: ScreenTextBox, display: DisplayBounds): ScreenTextBox | null {
  const left = Math.max(box.x, display.x)
  const top = Math.max(box.y, display.y)
  const right = Math.min(box.x + box.width, display.x + display.width)
  const bottom = Math.min(box.y + box.height, display.y + display.height)
  if (right - left < MIN_SIDE || bottom - top < MIN_SIDE) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * `later` repeats `earlier`: the same words in nearly the same place, or words read off the screen that sit inside
 * something already named with them (the "164" on an "Unread 164" button). A list row and the name inside it are
 * two things, though both say the name: when neither reader is the screen, a much bigger box is a different thing.
 */
function isSameThing(earlier: ScreenMapCandidate & { source: ScreenMapSource }, later: ScreenMapCandidate & { source: ScreenMapSource }): boolean {
  if (overlapOfSmaller(earlier.box, later.box) < SAME_PLACE_OVERLAP) return false
  const [x, y] = [normalize(earlier.name), normalize(later.name)]
  if (x === y) return true
  const oneInOther = (x.length >= 2 && y.includes(x)) || (y.length >= 2 && x.includes(y))
  if (!oneInOther) return false
  if (later.source === 'screen') return true
  const [areaA, areaB] = [earlier.box.width * earlier.box.height, later.box.width * later.box.height]
  return Math.max(areaA, areaB) <= Math.min(areaA, areaB) * SAME_SIZE_RATIO
}

function overlapOfSmaller(a: ScreenTextBox, b: ScreenTextBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  return (width * height) / Math.min(a.width * a.height, b.width * b.height)
}

function readingOrder<T extends ScreenMapCandidate>(items: readonly T[]): T[] {
  const middle = (item: T): number => item.box.y + item.box.height / 2
  return [...items].sort((a, b) => {
    if (overlapOfSmaller(a.box, b.box) >= SAME_PLACE_OVERLAP) {
      return a.box.y - b.box.y || a.box.x - b.box.x
    }
    const rows = middle(a) - middle(b)
    return Math.abs(rows) <= ROW_TOLERANCE ? a.box.x - b.box.x : rows
  })
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}
