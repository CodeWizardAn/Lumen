import type { ScreenBox, ScreenMark } from './screenMarksChannel'
import type { DisplayBounds, OcrLine, OcrScreenManifest, ScreenTextBox } from './screenText'

/** Maximum normalized center distance (0..sqrt(2)) between an OCR match and the AI's guessed box. */
const MAX_HINT_DISTANCE = 0.28
/** Descriptive UI words models append to labels ("Sign in button", "Search bar") that aren't printed on screen. */
const UI_LABEL_NOUNS = new Set(['button', 'btn', 'tab', 'link', 'bar', 'field', 'input', 'box', 'menu', 'item', 'option', 'icon', 'panel', 'card', 'row', 'header', 'title'])

export type MarkGroundingSource = 'ocr' | 'dom' | 'ax' | 'ai-box'

export interface GroundedScreenMark {
  mark: ScreenMark
  source: MarkGroundingSource
}

/**
 * Grounds an AI-emitted screen mark against an Accessibility control's exact screen bounds (if within hint range).
 */
export function groundScreenMarkWithBox(
  mark: ScreenMark,
  rawBox: ScreenTextBox | null | undefined,
  bounds: DisplayBounds | null | undefined,
  source: Exclude<MarkGroundingSource, 'ai-box'>
): GroundedScreenMark {
  if (!rawBox || !bounds || bounds.width <= 0 || bounds.height <= 0) return { mark, source: 'ai-box' }
  const normalized = toNormalizedBox(rawBox, bounds)
  if (!normalized) return { mark, source: 'ai-box' }
  const distance = Math.hypot(boxCenter(normalized).x - boxCenter(mark.box).x, boxCenter(normalized).y - boxCenter(mark.box).y)
  if (distance > MAX_HINT_DISTANCE) return { mark, source: 'ai-box' }
  return { mark: { ...mark, box: normalized }, source }
}

/** Strips trailing UI nouns ("Sign in button" -> "Sign in") so Accessibility and OCR queries match cleanly. */
export function cleanMarkLabel(label: string): string {
  const tokens = normalizeText(label).split(' ').filter(Boolean)
  const stripped = tokens.filter((token) => !UI_LABEL_NOUNS.has(token))
  return (stripped.length > 0 ? stripped : tokens).join(' ')
}

/**
 * Grounds an AI-emitted screen mark against an offline OCR manifest of the active display.
 * Uses the AI's guessed `mark.box` as a proximity hint when the same label appears multiple times,
 * and falls back to `mark.box` for unlabeled marks or icon-only targets.
 */
export function groundScreenMark(
  mark: ScreenMark,
  manifest: OcrScreenManifest | null | undefined,
  bounds: DisplayBounds | null | undefined
): GroundedScreenMark {
  const wanted = normalizeText(mark.label)
  if (!wanted || !manifest?.ok || !bounds || bounds.width <= 0 || bounds.height <= 0) {
    return { mark, source: 'ai-box' }
  }

  const aiCenter = boxCenter(mark.box)
  const wantedTokens = wanted.split(' ').filter(Boolean)
  const strippedTokens = wantedTokens.filter((token) => !UI_LABEL_NOUNS.has(token))
  const tokenVariants =
    strippedTokens.length > 0 && strippedTokens.length < wantedTokens.length
      ? [wantedTokens, strippedTokens]
      : [wantedTokens]
  let best: { box: ScreenBox; score: number } | null = null

  const consider = (rawBox: ScreenTextBox, exact: boolean): void => {
    const normalized = toNormalizedBox(rawBox, bounds)
    if (!normalized) return
    const center = boxCenter(normalized)
    const distance = Math.hypot(center.x - aiCenter.x, center.y - aiCenter.y)
    if (distance > MAX_HINT_DISTANCE) return
    // Exact matches strongly beat partial matches; closer to AI hint wins ties.
    const score = (exact ? 0 : 0.12) + distance
    if (!best || score < best.score) best = { box: normalized, score }
  }

  for (const line of manifest.lines) {
    const lineNorm = normalizeText(line.text)
    if (!lineNorm) continue

    if (lineNorm === wanted) {
      consider(line.box, true)
      continue
    }

    // Match contiguous word spans inside the line so circling "YouTube" in a navbar gets "YouTube", not the whole row.
    if (line.words.length > 0) {
      for (const tokens of tokenVariants) {
        if (tokens.length === 0) continue
        for (const match of findWordSpanBoxes(line, tokens)) {
          consider(match.box, match.exact && tokens === wantedTokens)
        }
      }
    }

    if (lineNorm.includes(wanted) && lineNorm.length <= wanted.length * 2.2) {
      consider(line.box, false)
    }
  }

  if (!best) return { mark, source: 'ai-box' }
  return { mark: { ...mark, box: (best as { box: ScreenBox }).box }, source: 'ocr' }
}

function findWordSpanBoxes(line: OcrLine, wantedTokens: readonly string[]): Array<{ box: ScreenTextBox; exact: boolean }> {
  const hits: Array<{ box: ScreenTextBox; exact: boolean }> = []
  const wordNorms = line.words.map((word) => normalizeText(word.text))

  for (let start = 0; start < wordNorms.length; start += 1) {
    if (wordNorms.length - start >= wantedTokens.length) {
      let allMatch = true
      let allExact = true
      for (let offset = 0; offset < wantedTokens.length; offset += 1) {
        const candidate = wordNorms[start + offset]!
        const target = wantedTokens[offset]!
        if (candidate === target) continue
        if (target.length >= 4 && candidate.includes(target)) {
          allExact = false
          continue
        }
        allMatch = false
        break
      }
      if (allMatch) {
        hits.push({ box: unionBoxes(line.words.slice(start, start + wantedTokens.length).map((w) => w.box)), exact: allExact })
        continue
      }
    }

    // Single-token substring fallback (e.g., "YouTube.com" when label is "YouTube").
    if (wantedTokens.length === 1 && wantedTokens[0]!.length >= 3 && wordNorms[start]!.includes(wantedTokens[0]!)) {
      hits.push({ box: line.words[start]!.box, exact: false })
    }
  }
  return hits
}

function unionBoxes(boxes: readonly ScreenTextBox[]): ScreenTextBox {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const box of boxes) {
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.width)
    maxY = Math.max(maxY, box.y + box.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function toNormalizedBox(box: ScreenTextBox, bounds: DisplayBounds): ScreenBox | null {
  if (box.width <= 0 || box.height <= 0) return null
  const left = clamp01((box.x - bounds.x) / bounds.width)
  const top = clamp01((box.y - bounds.y) / bounds.height)
  const right = clamp01((box.x + box.width - bounds.x) / bounds.width)
  const bottom = clamp01((box.y + box.height - bounds.y) / bounds.height)
  if (right <= left || bottom <= top) return null
  return { top, left, bottom, right }
}

function boxCenter(box: ScreenBox): { x: number; y: number } {
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}
