import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * Finds words on the screen itself and says exactly where they are, through macOS's own text
 * recognition (ax-ocr).
 *
 * Wiser reaches things by asking whoever knows: a web page presses its own button by the words on it,
 * a Mac app presses its own control by name. A canvas answers neither. Figma, Photoshop, a PDF, a
 * slide, a video, a screen shared from another machine: Accessibility is told nothing about what is
 * written in them, and until now Wiser's only option there was to say so and leave it to the hand.
 *
 * This is the third route, and the distinction that matters is that it is a measurement, not a guess.
 * The old `click` tool asked the model to point at a spot on a photograph, which is how Wiser used to
 * press the paragraph under the Download button. Here macOS reads the picture and returns the rectangle
 * the words occupy, so the point Wiser clicks is where those words are, to the pixel. The model never
 * supplies a coordinate; it supplies words, and the screen supplies the place.
 *
 * It is given the picture Wiser already took (`capture.source`, the display at full sharpness) rather
 * than taking one. A second screenshot would be waste, and a helper that captures for itself is asked
 * for Screen Recording permission on its own account — which on macOS 27 means a dialog nobody is
 * looking at and a process that never returns. Full sharpness matters: measured on a 2560-wide screen,
 * reading it whole finds 150 lines of text and reading a 1280-wide copy of it finds 67, because
 * interface text is small and shrinking the picture makes half of it illegible.
 */

/** The helper that reads words off a picture (build/native/ax-ocr); unset in tests and off macOS. */
let screenTextReaderPath: string | null = null

export function setScreenTextReaderPath(path: string | null): void {
  screenTextReaderPath = path && existsSync(path) ? path : null
}

/** Reading a whole screen measured ~250 ms; this is the budget for a bad one, not the expected cost. */
const READ_TIMEOUT_MS = 6_000

export interface DisplayBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenTextBox {
  x: number
  y: number
  width: number
  height: number
}

export interface OcrWord {
  text: string
  box: ScreenTextBox
}

export interface OcrLine {
  text: string
  box: ScreenTextBox
  confidence: number
  words: OcrWord[]
}

export interface OcrScreenManifest {
  ok: boolean
  count: number
  lines: OcrLine[]
  reason?: string
}

export type ScreenTextHit =
  /** `point` is in the screen points the mouse uses, ready to click as it stands. */
  | { ok: true; text: string; point: { x: number; y: number }; box: ScreenTextBox; confidence: number }
  /** `nearest` is what the screen does say, nearest to the words asked for first. */
  | { ok: false; reason: string; nearest: string[] }

/**
 * Where `wanted` is written on `displayBounds`, read from `png` (that display at full sharpness).
 *
 * `displayBounds` is the display's place and size in points; the helper divides the picture's pixels by
 * it, so a Retina screen's answer comes back in the coordinates the pointer actually uses.
 */
export async function findTextOnScreen(
  png: Buffer,
  displayBounds: DisplayBounds,
  wanted: string
): Promise<ScreenTextHit> {
  const text = wanted.trim()
  if (!screenTextReaderPath) return { ok: false, reason: 'reading the screen needs the macOS helper', nearest: [] }
  if (!text) return { ok: false, reason: 'no words to look for', nearest: [] }
  // Never --list or another option, whatever the model asked for: words that look like a flag are not one.
  if (text.startsWith('-')) return { ok: false, reason: 'not words to look for', nearest: [] }
  if (!png.length || displayBounds.width <= 0 || displayBounds.height <= 0) {
    return { ok: false, reason: 'no picture of the screen to read', nearest: [] }
  }

  // The picture is streamed directly over stdin so no unencrypted screenshot ever touches the disk.
  const output = await new Promise<string | null>((resolve) => {
    const child = execFile(
      screenTextReaderPath!,
      ['-', text, String(displayBounds.x), String(displayBounds.y), String(displayBounds.width), String(displayBounds.height)],
      { timeout: READ_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout) => resolve(error && !stdout ? null : stdout)
    )
    if (child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(png)
    }
  })
  if (output === null) return { ok: false, reason: 'macOS did not finish reading the screen in time', nearest: [] }
  try {
    const result = JSON.parse(output) as {
      ok?: unknown
      reason?: unknown
      text?: unknown
      point?: unknown
      box?: unknown
      confidence?: unknown
      nearest?: unknown
    }
    if (result.ok === true && isPoint(result.point) && isBox(result.box)) {
      return {
        ok: true,
        text: typeof result.text === 'string' ? result.text : text,
        point: result.point,
        box: result.box,
        confidence: typeof result.confidence === 'number' ? result.confidence : 0
      }
    }
    const nearest = Array.isArray(result.nearest) ? result.nearest.filter((entry): entry is string => typeof entry === 'string') : []
    return { ok: false, reason: typeof result.reason === 'string' ? result.reason : 'those words are not on the screen', nearest }
  } catch {
    return { ok: false, reason: 'macOS answered with something unreadable', nearest: [] }
  }
}

/**
 * Reads every line of text on `bounds` from `png`, with bounding boxes for both lines and constituent words.
 */
export async function listAllTextOnScreen(
  png: Buffer,
  bounds: DisplayBounds
): Promise<OcrScreenManifest> {
  if (!screenTextReaderPath) {
    return { ok: false, count: 0, lines: [], reason: 'reading the screen needs the macOS helper' }
  }
  if (!png.length || bounds.width <= 0 || bounds.height <= 0) {
    return { ok: false, count: 0, lines: [], reason: 'no picture of the screen to read' }
  }

  const output = await new Promise<string | null>((resolve) => {
    const child = execFile(
      screenTextReaderPath!,
      ['-', '--list', String(bounds.x), String(bounds.y), String(bounds.width), String(bounds.height)],
      { timeout: READ_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout) => resolve(error && !stdout ? null : stdout)
    )
    if (child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(png)
    }
  })
  if (output === null) {
    return { ok: false, count: 0, lines: [], reason: 'macOS did not finish reading the screen in time' }
  }
  try {
    const result = JSON.parse(output) as {
      ok?: unknown
      reason?: unknown
      count?: unknown
      lines?: unknown
    }
    if (result.ok === true && Array.isArray(result.lines)) {
      const lines: OcrLine[] = []
      for (const item of result.lines) {
        const line = parseOcrLine(item)
        if (line) lines.push(line)
      }
      return {
        ok: true,
        count: typeof result.count === 'number' ? result.count : lines.length,
        lines
      }
    }
    return {
      ok: false,
      count: 0,
      lines: [],
      reason: typeof result.reason === 'string' ? result.reason : 'macOS could not read text from screen'
    }
  } catch {
    return {
      ok: false,
      count: 0,
      lines: [],
      reason: 'macOS answered with something unreadable'
    }
  }
}

function parseOcrLine(item: unknown): OcrLine | null {
  if (!item || typeof item !== 'object') return null
  const raw = item as { text?: unknown; box?: unknown; confidence?: unknown; words?: unknown }
  if (typeof raw.text !== 'string' || !isBox(raw.box)) return null
  const confidence =
    typeof raw.confidence === 'number'
      ? raw.confidence
      : typeof raw.confidence === 'string'
        ? Number.parseFloat(raw.confidence) || 0
        : 0
  const words: OcrWord[] = []
  if (Array.isArray(raw.words)) {
    for (const w of raw.words) {
      if (w && typeof w === 'object') {
        const rawWord = w as { text?: unknown; box?: unknown }
        if (typeof rawWord.text === 'string' && isBox(rawWord.box)) {
          words.push({ text: rawWord.text, box: rawWord.box })
        }
      }
    }
  }
  return {
    text: raw.text,
    box: raw.box,
    confidence,
    words
  }
}

function isPoint(value: unknown): value is { x: number; y: number } {
  const point = value as { x?: unknown; y?: unknown } | null
  return !!point && typeof point.x === 'number' && typeof point.y === 'number'
}

function isBox(value: unknown): value is ScreenTextBox {
  const box = value as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null
  return (
    !!box &&
    typeof box.x === 'number' &&
    typeof box.y === 'number' &&
    typeof box.width === 'number' &&
    typeof box.height === 'number'
  )
}
