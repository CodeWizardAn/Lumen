/**
 * Makes a drawing look sketched by hand on a whiteboard: every shape redrawn with rough.js (a slight wobble, the way
 * a pen goes) and every label in handwriting. The model draws clean shapes; the hand is added here, the same for
 * every picture. Exact maths (Penrose) stays crisp and never comes through here.
 */
import rough from 'roughjs'
import type { Options } from 'roughjs/bin/core'

/** macOS's own handwriting faces, so nothing has to be downloaded. */
export const HANDWRITING = "'Chalkboard SE', 'Marker Felt', 'Comic Sans MS', cursive"

const SHAPES = 'rect, circle, ellipse, line, polyline, polygon, path'
/** Kept exactly as drawn: anything animated, referred to by id (a path something travels along), or not a picture. */
const LEFT_CLEAN = 'defs, marker, clipPath, mask, linearGradient, radialGradient, pattern'
/** Carried from the clean shape to its sketch, so steps, placement and see-through still apply. */
const CARRIED = ['transform', 'opacity', 'fill-opacity', 'stroke-opacity', 'data-step', 'stroke-linecap', 'stroke-dasharray']

const number = (element: Element, name: string): number => Number.parseFloat(element.getAttribute(name) ?? '') || 0

/** A seed from the shape itself, so the same shape wobbles the same way every time a growing drawing is redrawn. */
function seedOf(element: Element): number {
  let hash = 7
  for (const character of element.outerHTML) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return (Math.abs(hash) % 2_000_000) + 1
}

function points(element: Element): Array<[number, number]> {
  const values = (element.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite)
  const pairs: Array<[number, number]> = []
  for (let index = 0; index + 1 < values.length; index += 2) pairs.push([values[index]!, values[index + 1]!])
  return pairs
}

function optionsFor(element: Element): Options {
  const fill = element.getAttribute('fill')
  const stroke = element.getAttribute('stroke')
  const hasFill = Boolean(fill) && fill !== 'none' && fill !== 'transparent'
  return {
    seed: seedOf(element),
    roughness: 1,
    bowing: 1.2,
    stroke: stroke && stroke !== 'none' ? stroke : 'none',
    strokeWidth: number(element, 'stroke-width') || 2,
    // Solid, not hatched: hatching behind a label makes it harder to read.
    ...(hasFill ? { fill: fill!, fillStyle: 'solid' } : {}),
    // One pass of the pen for thin lines, two for outlines, like someone going over a shape.
    disableMultiStroke: (number(element, 'stroke-width') || 2) < 1.5
  }
}

function sketchOf(canvas: ReturnType<typeof rough.svg>, element: Element): SVGGElement | null {
  const options = optionsFor(element)
  switch (element.tagName.toLowerCase()) {
    case 'rect': {
      const width = number(element, 'width')
      const height = number(element, 'height')
      return width > 0 && height > 0 ? canvas.rectangle(number(element, 'x'), number(element, 'y'), width, height, options) : null
    }
    case 'circle': {
      const radius = number(element, 'r')
      return radius > 0 ? canvas.circle(number(element, 'cx'), number(element, 'cy'), radius * 2, options) : null
    }
    case 'ellipse': {
      const rx = number(element, 'rx')
      const ry = number(element, 'ry')
      return rx > 0 && ry > 0 ? canvas.ellipse(number(element, 'cx'), number(element, 'cy'), rx * 2, ry * 2, options) : null
    }
    case 'line':
      return canvas.line(number(element, 'x1'), number(element, 'y1'), number(element, 'x2'), number(element, 'y2'), options)
    case 'polyline': {
      const line = points(element)
      return line.length >= 2 ? canvas.linearPath(line, options) : null
    }
    case 'polygon': {
      const outline = points(element)
      return outline.length >= 3 ? canvas.polygon(outline, options) : null
    }
    case 'path': {
      const d = element.getAttribute('d')
      return d ? canvas.path(d, options) : null
    }
    default:
      return null
  }
}

/** Redraws the drawing's shapes by hand and its labels in handwriting, in place. */
export function sketchify(svg: SVGSVGElement): void {
  const canvas = rough.svg(svg)
  const shapes = Array.from(svg.querySelectorAll(SHAPES)).filter(
    (shape) => !shape.closest(LEFT_CLEAN) && !shape.id && shape.children.length === 0 && !shape.closest('text')
  )
  for (const shape of shapes) {
    let sketch: SVGGElement | null = null
    try {
      sketch = sketchOf(canvas, shape)
    } catch {
      // A shape rough.js can't read stays as it was drawn.
    }
    if (!sketch) continue
    for (const name of CARRIED) {
      const value = shape.getAttribute(name)
      if (value !== null) sketch.setAttribute(name, value)
    }
    // An arrow keeps its head, on the pen's first stroke (rough.js draws the outline as the unfilled paths).
    const stroke = Array.from(sketch.querySelectorAll('path')).find((path) => path.getAttribute('fill') === 'none' || !path.getAttribute('fill'))
    for (const marker of ['marker-end', 'marker-start']) {
      const value = shape.getAttribute(marker)
      if (value && stroke) stroke.setAttribute(marker, value)
    }
    shape.replaceWith(sketch)
  }
  svg.querySelectorAll('text').forEach((label) => label.setAttribute('font-family', HANDWRITING))
  svg.classList.add('is-sketch')
}
