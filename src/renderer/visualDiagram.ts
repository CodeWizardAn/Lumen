import { sketchify } from './sketchStyle'
import type { PenroseDiagramSpec } from '../shared/ipc'
import { isMotionReduced } from './motion'

/**
 * Diagram cards: the SVG the model wrote, rebuilt from an allowlist and drawn
 * stroke by stroke. Nothing the model wrote reaches the page as markup: each
 * allowed element is created fresh and given only allowed attributes, with
 * references kept inside the drawing (url(#id), href="#id") and anything that
 * could load, link or run (scripts, images, links, style, javascript:, data:)
 * dropped.
 */

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const DEFAULT_VIEW_BOX = '0 0 800 500'
const MAX_ELEMENTS = 3_000
const MAX_ATTRIBUTE_LENGTH = 20_000

const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'defs',
  'marker',
  'linearGradient',
  'radialGradient',
  'stop',
  'animate',
  'animateTransform',
  'animateMotion',
  'mpath'
])

const ALLOWED_ATTRIBUTES = new Set([
  'id',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'width',
  'height',
  'd',
  'points',
  'pathLength',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'opacity',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'letter-spacing',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'viewBox',
  'preserveAspectRatio',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'attributeName',
  'attributeType',
  'from',
  'to',
  'by',
  'values',
  'keyTimes',
  'keySplines',
  'keyPoints',
  'calcMode',
  'dur',
  'begin',
  'end',
  'repeatCount',
  'repeatDur',
  'restart',
  'additive',
  'accumulate',
  'type',
  'path',
  'visibility',
  'display',
  'vector-effect',
  'paint-order',
  'href',
  'xlink:href',
  'data-step'
])

/** What an <animate> may change: geometry, paint and opacity, never a link or an event. */
const ANIMATABLE_ATTRIBUTES = new Set([
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'd',
  'points',
  'transform',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'offset',
  'stop-color',
  'stop-opacity',
  'visibility',
  'font-size'
])

const ANIMATION_ELEMENTS = new Set(['animate', 'animateTransform', 'animateMotion'])
const DRAWABLE_SELECTOR = 'rect, circle, ellipse, line, polyline, polygon, path, text'
const UNSAFE_VALUE = /javascript:|vbscript:|data:|expression\(|@import/i
const ID_PATTERN = /^[A-Za-z_][\w-]{0,63}$/

/** The model's SVG as a safe <svg> in this document, or null. Every id gets `idPrefix`, so two diagrams never share one. */
export function sanitizeSvg(markup: string, idPrefix: string): SVGSVGElement | null {
  // The HTML parser, not XML: a drawing still being written (or slightly malformed) still reads, cut at its last whole tag.
  const parsed = new DOMParser().parseFromString(`<!doctype html><body>${markup}`, 'text/html')
  const source = parsed.querySelector('svg')
  if (!source) return null
  const knownIds = new Set(Array.from(source.querySelectorAll('[id]'), (node) => node.id).filter((id) => ID_PATTERN.test(id)))
  const cleanReferences = (value: string): string | null => {
    // url(#id) and id.begin/id.end (animation timing) may only point inside this drawing.
    let isBroken = false
    const withUrls = value.replace(/url\(\s*['"]?([^'")]*)['"]?\s*\)/gi, (_whole, target: string) => {
      const id = target.startsWith('#') ? target.slice(1) : null
      if (!id || !knownIds.has(id)) isBroken = true
      return `url(#${idPrefix}${id})`
    })
    if (isBroken) return null
    return withUrls.replace(/(^|[\s;])([A-Za-z_][\w-]*)\.(begin|end)\b/g, (whole, before: string, id: string, event: string) =>
      knownIds.has(id) ? `${before}${idPrefix}${id}.${event}` : whole
    )
  }

  let elementCount = 0
  const copy = (from: Element): SVGElement | null => {
    const name = from.localName
    if (!ALLOWED_ELEMENTS.has(name) || from.namespaceURI !== SVG_NAMESPACE || ++elementCount > MAX_ELEMENTS) return null
    if (ANIMATION_ELEMENTS.has(name) && name !== 'animateMotion' && !ANIMATABLE_ATTRIBUTES.has(from.getAttribute('attributeName') ?? '')) return null
    const to = document.createElementNS(SVG_NAMESPACE, name) as SVGElement
    for (const attribute of Array.from(from.attributes)) {
      const value = cleanAttribute(name, attribute.name, attribute.value)
      if (value === null) continue
      const cleaned = attribute.name === 'id' ? `${idPrefix}${value}` : /^(href|xlink:href)$/.test(attribute.name) ? `#${idPrefix}${value.slice(1)}` : cleanReferences(value)
      if (cleaned !== null) to.setAttribute(attribute.name === 'xlink:href' ? 'href' : attribute.name, cleaned)
    }
    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        // Words only belong in text; whitespace between shapes means nothing.
        if (name === 'text' || name === 'tspan') to.append(document.createTextNode(child.textContent ?? ''))
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const copied = copy(child as Element)
        if (copied) to.append(copied)
      }
    }
    return to
  }

  const cleanAttribute = (element: string, attribute: string, value: string): string | null => {
    if (!ALLOWED_ATTRIBUTES.has(attribute) || value.length > MAX_ATTRIBUTE_LENGTH) return null
    // Entities are already decoded; spaces and control characters can't hide a scheme either.
    if (UNSAFE_VALUE.test(value.replace(/[\s\u0000-\u001F]+/g, ''))) return null
    if (attribute === 'id') return ID_PATTERN.test(value) ? value : null
    if (attribute === 'href' || attribute === 'xlink:href') return element === 'mpath' && value.startsWith('#') && knownIds.has(value.slice(1)) ? value : null
    if (attribute === 'attributeName') return ANIMATABLE_ATTRIBUTES.has(value) ? value : null
    if (attribute === 'data-step') return /^\d{1,2}$/.test(value.trim()) ? value.trim() : null
    return value
  }

  const svg = copy(source) as SVGSVGElement | null
  if (!svg) return null
  const viewBox = source.getAttribute('viewBox')
  svg.setAttribute('viewBox', viewBox && /^[\d.\s,-]+$/.test(viewBox) ? viewBox : DEFAULT_VIEW_BOX)
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  svg.setAttribute('role', 'img')
  return svg
}

/** The steps a drawing marks with data-step, highest first among them. */
function highestStep(svg: SVGSVGElement): number {
  return Math.max(0, ...Array.from(svg.querySelectorAll('[data-step]'), (group) => Number(group.getAttribute('data-step')) || 0))
}

/** Draws parts in, one after another: lines trace themselves, then fill; text fades up. */
function drawIn(parts: SVGElement[]): void {
  if (parts.length === 0 || isMotionReduced()) return
  const staggerMs = Math.max(16, Math.min(70, 1_500 / parts.length))
  parts.forEach((part, index) => {
    const delay = index * staggerMs
    const style = getComputedStyle(part)
    if (typeof SVGGeometryElement !== 'undefined' && part instanceof SVGGeometryElement && style.stroke !== 'none') {
      let length = 0
      try {
        length = part.getTotalLength()
      } catch {
        // Some shapes can't be measured: they fade in instead.
      }
      if (length > 0 && length < 20_000) {
        const dash = `${length}`
        part.animate(
          [
            { strokeDasharray: dash, strokeDashoffset: dash, fillOpacity: 0 },
            { strokeDasharray: dash, strokeDashoffset: '0', fillOpacity: 0, offset: 0.7 },
            { strokeDasharray: dash, strokeDashoffset: '0', fillOpacity: style.fillOpacity }
          ],
          { duration: 700, delay, easing: 'ease-out', fill: 'backwards' }
        )
        return
      }
    }
    part.animate([{ opacity: 0 }, { opacity: style.opacity }], { duration: 380, delay, easing: 'ease-out', fill: 'backwards' })
  })
}

let diagramCount = 0

export interface DiagramView {
  /** New content: drawn fresh, or (while it's still being written) only the new parts drawn in. */
  render(svgMarkup: string): void
  /** Compiles and mounts a Penrose diagram specification, falling back to `fallbackSvg` if compilation fails. */
  renderPenrose(spec: PenroseDiagramSpec, fallbackSvg?: string): Promise<boolean>
  /** Lays out and mounts a Mermaid diagram; false when it doesn't parse (the card then shows its captions alone). */
  renderMermaid(source: string): Promise<boolean>
  /** Everything up to `step` shown, its own parts highlighted; parts of later steps hidden. */
  showStep(step: number, animate: boolean): void
  highestStep(): number
  /** The whole drawing as standalone SVG, every step showing, on its dark background. */
  standaloneSvg(width: number, height: number): string | null
}

export function createDiagramView(stage: HTMLElement): DiagramView {
  const idPrefix = `d${++diagramCount}-`
  let svg: SVGSVGElement | null = null
  let markup = ''
  let penroseKey = ''
  let renderToken = 0
  let shownStep = Number.POSITIVE_INFINITY
  /** The newest Mermaid source asked for, and the layouts queued one after another. */
  let wantedMermaid = ''
  let mermaidLine: Promise<boolean> = Promise.resolve(false)
  /** Parts already drawn (in document order), so a redraw of a growing drawing only draws in what's new. */
  let drawnParts = 0

  const visibleParts = (root: ParentNode): SVGElement[] => Array.from(root.querySelectorAll<SVGElement>(DRAWABLE_SELECTOR)).filter((part) => !part.closest('defs, marker, .is-future'))

  const applyStep = (): SVGElement[] => {
    const newlyShown: SVGElement[] = []
    svg?.querySelectorAll<SVGElement>('[data-step]').forEach((group) => {
      const step = Number(group.getAttribute('data-step')) || 0
      const wasHidden = group.classList.contains('is-future')
      group.classList.toggle('is-future', step > shownStep)
      group.classList.toggle('is-current', step === shownStep)
      if (wasHidden && step <= shownStep) newlyShown.push(group)
    })
    return newlyShown
  }

  const mountSvgElement = (next: SVGSVGElement, isGrowing: boolean): void => {
    if (svg) svg.replaceWith(next)
    else stage.append(next)
    svg = next
    applyStep()
    const parts = visibleParts(svg)
    drawIn(isGrowing ? parts.slice(drawnParts) : parts)
    drawnParts = parts.length
  }

  return {
    render(nextMarkup) {
      penroseKey = ''
      renderToken++
      if (nextMarkup === markup) return
      const isGrowing = Boolean(svg) && nextMarkup.startsWith(markup.slice(0, Math.max(0, markup.length - 200)))
      markup = nextMarkup
      const next = sanitizeSvg(nextMarkup, idPrefix)
      if (!next) return
      // Sketched by hand, like a teacher at a whiteboard; the wobble is seeded by each shape, so redraws match.
      sketchify(next)
      mountSvgElement(next, isGrowing)
    },
    async renderPenrose(spec, fallbackSvg = '') {
      const nextKey = JSON.stringify(spec)
      if (nextKey === penroseKey && svg) return true
      penroseKey = nextKey
      markup = ''
      const token = ++renderToken
      try {
        const { compilePenroseToSvg } = await import('./penroseDiagram')
        const compiled = await compilePenroseToSvg(spec, idPrefix)
        if (token !== renderToken) return Boolean(svg)
        if (compiled) {
          mountSvgElement(compiled, false)
          return true
        }
      } catch {
        if (token !== renderToken) return Boolean(svg)
      }
      // Graceful fallback to raw SVG if present
      penroseKey = ''
      if (fallbackSvg) {
        const fallback = sanitizeSvg(fallbackSvg, idPrefix)
        if (fallback) {
          markup = fallbackSvg
          mountSvgElement(fallback, false)
          return true
        }
      }
      if (svg) {
        svg.remove()
        svg = null
      }
      drawnParts = 0
      return false
    },
    async renderMermaid(source) {
      // Asked again with every line written while it streams: one layout at a time, and only the newest is laid out.
      wantedMermaid = source
      mermaidLine = mermaidLine.then(async () => {
        if (source !== wantedMermaid) return Boolean(svg)
        const nextKey = `mermaid:${source}`
        if (nextKey === penroseKey && svg) return true
        const token = ++renderToken
        try {
          const { compileMermaidToSvg, partKey } = await import('./mermaidDiagram')
          const aspect = stage.clientWidth && stage.clientHeight ? stage.clientWidth / stage.clientHeight : undefined
          const compiled = await compileMermaidToSvg(source, idPrefix, aspect)
          if (token !== renderToken || !compiled) return Boolean(svg)
          penroseKey = nextKey
          markup = ''
          // Only what is new is drawn in; what was already there stays put, so a growing diagram doesn't flicker.
          const before = new Set(svg ? Array.from(svg.querySelectorAll('g.node, g.cluster, [data-id]'), partKey).filter(Boolean) : [])
          if (svg) svg.replaceWith(compiled)
          else stage.append(compiled)
          svg = compiled
          applyStep()
          const fresh = Array.from(compiled.querySelectorAll('g.node, g.cluster, [data-id]')).filter((part) => !before.has(partKey(part)))
          drawIn(fresh.flatMap((part) => (part instanceof SVGElement && part.matches(DRAWABLE_SELECTOR) ? [part] : visibleParts(part))))
          drawnParts = visibleParts(compiled).length
          return true
        } catch {
          return Boolean(svg)
        }
      })
      return mermaidLine
    },
    showStep(step, animate) {
      shownStep = step
      const newlyShown = applyStep()
      if (svg) drawnParts = visibleParts(svg).length
      if (animate) drawIn(newlyShown.flatMap((group) => visibleParts(group)))
    },
    highestStep: () => (svg ? highestStep(svg) : 0),
    standaloneSvg(width, height) {
      if (!svg) return null
      const copy = svg.cloneNode(true) as SVGSVGElement
      // Every step showing; the drawing's own classes stay, since a laid-out diagram is styled by them.
      copy.querySelectorAll('.is-future, .is-current').forEach((part) => {
        part.classList.remove('is-future', 'is-current')
        if (!part.getAttribute('class')) part.removeAttribute('class')
      })
      copy.setAttribute('xmlns', SVG_NAMESPACE)
      copy.setAttribute('width', String(width))
      copy.setAttribute('height', String(height))
      copy.setAttribute('font-family', "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif")
      const background = document.createElementNS(SVG_NAMESPACE, 'rect')
      background.setAttribute('width', '100%')
      background.setAttribute('height', '100%')
      background.setAttribute('fill', '#1C1C1E')
      copy.prepend(background)
      return new XMLSerializer().serializeToString(copy)
    }
  }
}
