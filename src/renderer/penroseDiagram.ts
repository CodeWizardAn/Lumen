import type { PenroseDiagramSpec, PenrosePackId } from '../shared/ipc'
import { PENROSE_PACKS } from './penrosePacks'

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const DEFAULT_VIEW_BOX = '0 0 800 500'
const VIEW_BOX_PADDING = 28

let penroseModulePromise: Promise<typeof import('@penrose/core')> | null = null

function loadPenrose(): Promise<typeof import('@penrose/core')> {
  if (!penroseModulePromise) {
    penroseModulePromise = import('@penrose/core').catch((error) => {
      penroseModulePromise = null
      throw error
    })
  }
  return penroseModulePromise
}

function isPackId(value: string): value is PenrosePackId {
  return value === 'geometry' || value === 'vectors' || value === 'sets' || value === 'graphs'
}

/** Extracts `-- @step N` annotations from Substance source when `stepTargets` is omitted. */
function parseSubstanceStepAnnotations(substance: string): Map<string, number> {
  const idToStep = new Map<string, number>()
  let activeStep = 0
  const lines = substance.split(/\r?\n/)
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const stepMatch = rawLine.match(/--\s*@step\s+(\d{1,2})\b/i)
    const commentIndex = rawLine.indexOf('--')
    const codePart = (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim()

    if (!codePart) {
      if (stepMatch) activeStep = Number(stepMatch[1])
      continue
    }

    const lineStep = stepMatch ? Number(stepMatch[1]) : activeStep
    if (lineStep <= 0) continue

    // Match `Type a, b` or `Type x := Constructor(...)` (excluding Label/NoLabel/AutoLabel/Let/predicates)
    const assignMatch = codePart.match(/^[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*:=/)
    if (assignMatch) {
      idToStep.set(assignMatch[1]!, lineStep)
      continue
    }
    const declMatch = codePart.match(/^(?!AutoLabel\b|Label\b|NoLabel\b)[A-Za-z_]\w*\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)$/)
    if (declMatch) {
      for (const id of declMatch[1]!.split(',')) {
        const name = id.trim()
        if (name) idToStep.set(name, lineStep)
      }
    }
  }
  return idToStep
}

export function resolveStepTargetsMap(spec: PenroseDiagramSpec): Map<string, number> {
  const idToStep = new Map<string, number>()
  if (Array.isArray(spec.stepTargets) && spec.stepTargets.length > 0) {
    spec.stepTargets.forEach((identifiers, index) => {
      const step = index + 1
      if (!Array.isArray(identifiers)) return
      for (const id of identifiers) {
        if (typeof id === 'string' && id.trim().length > 0) {
          idToStep.set(id.trim(), step)
        }
      }
    })
    return idToStep
  }
  return parseSubstanceStepAnnotations(spec.substance)
}

function resolveStepForTitle(titleText: string, idToStep: Map<string, number>, idPrefix = ''): number | null {
  if (idToStep.size === 0) return null
  let normalized = titleText.trim()
  if (idPrefix && normalized.startsWith(idPrefix)) {
    normalized = normalized.slice(idPrefix.length)
  }
  normalized = normalized.replace(/`/g, '').trim()
  const direct = idToStep.get(normalized)
  if (direct !== undefined) return direct
  const dotIndex = normalized.indexOf('.')
  if (dotIndex > 0) {
    const prefix = normalized.slice(0, dotIndex).trim()
    const matched = idToStep.get(prefix)
    if (matched !== undefined) return matched
  }
  return null
}

function computeViewBox(svg: SVGSVGElement): string {
  const cropped = svg.querySelector('croppedViewBox')
  const raw = cropped?.textContent?.trim() ?? ''
  if (raw) {
    const parts = raw.split(/\s+/).map(Number)
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const [x, y, w, h] = parts as [number, number, number, number]
      if (w > 0 && h > 0) {
        const pad = Math.max(VIEW_BOX_PADDING, Math.min(48, Math.max(w, h) * 0.08))
        const vx = Math.round((x - pad) * 100) / 100
        const vy = Math.round((y - pad) * 100) / 100
        const vw = Math.round((w + pad * 2) * 100) / 100
        const vh = Math.round((h + pad * 2) * 100) / 100
        return `${vx} ${vy} ${vw} ${vh}`
      }
    }
  }
  const existing = svg.getAttribute('viewBox')
  return existing && /^[\d.\s,-]+$/.test(existing) ? existing : DEFAULT_VIEW_BOX
}

function scopeElementIds(svg: SVGSVGElement, idPrefix: string): void {
  const idMap = new Map<string, string>()
  svg.querySelectorAll('[id]').forEach((el) => {
    const oldId = el.id
    if (!oldId) return
    const nextId = oldId.startsWith(idPrefix) ? oldId : `${idPrefix}${oldId}`
    if (nextId !== oldId) {
      idMap.set(oldId, nextId)
      el.id = nextId
    }
  })
  if (idMap.size === 0) return

  const rewriteUrls = (value: string): string =>
    value.replace(/url\(\s*['"]?#([^'")]+)['"]?\s*\)/gi, (whole, refId: string) => {
      const mapped = idMap.get(refId)
      return mapped ? `url(#${mapped})` : whole
    })

  const elements = [svg, ...Array.from(svg.querySelectorAll('*'))]
  for (const el of elements) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name === 'id') continue
      let next = attr.value
      if (next.includes('url(#')) {
        next = rewriteUrls(next)
      }
      if ((attr.name === 'href' || attr.name === 'xlink:href') && next.startsWith('#')) {
        const mapped = idMap.get(next.slice(1))
        if (mapped) next = `#${mapped}`
      }
      if (next !== attr.value) {
        el.setAttribute(attr.name, next)
      }
    }
  }
}

function attachStepGroups(svg: SVGSVGElement, idToStep: Map<string, number>, idPrefix = ''): void {
  if (idToStep.size === 0) return
  const children = Array.from(svg.children)
  let currentGroup: SVGGElement | null = null
  let currentStep: number | null = null

  for (const child of children) {
    const tag = child.localName
    if (tag === 'defs' || tag === 'title' || tag === 'metadata') continue
    const titleEl =
      Array.from(child.children).find((el) => el.localName === 'title') ??
      child.querySelector('title')
    const titleText = titleEl?.textContent?.trim() ?? ''
    const step = titleText ? resolveStepForTitle(titleText, idToStep, idPrefix) : null

    if (step !== null && step >= 1) {
      if (!currentGroup || currentStep !== step) {
        currentGroup = document.createElementNS(SVG_NAMESPACE, 'g') as SVGGElement
        currentGroup.setAttribute('data-step', String(step))
        currentStep = step
        child.before(currentGroup)
      }
      currentGroup.append(child)
    } else {
      currentGroup = null
      currentStep = null
    }
  }
}

/**
 * Compiles and optimizes a Penrose Substance diagram spec into an SVG element ready for
 * mounting inside `.card-visual__stage`. Never throws; returns `null` on any invalid
 * input, compilation error, optimization failure, or runtime error.
 */
export async function compilePenroseToSvg(spec: PenroseDiagramSpec, idPrefix = 'penrose-'): Promise<SVGSVGElement | null> {
  if (!spec || typeof spec !== 'object') return null
  if (typeof spec.pack !== 'string' || !isPackId(spec.pack)) return null
  if (typeof spec.substance !== 'string' || spec.substance.trim().length === 0) return null

  try {
    const pack = PENROSE_PACKS[spec.pack]
    const penrose = await loadPenrose()
    const compiled = await penrose.compile({
      domain: pack.domain,
      style: pack.style,
      substance: spec.substance,
      variation: typeof spec.variation === 'string' && spec.variation.trim() ? spec.variation.trim() : 'wiser-1'
    })
    if (compiled.isErr()) {
      return null
    }
    const optimized = penrose.optimize(compiled.value)
    if (optimized.isErr()) {
      return null
    }
    const svg = await penrose.toSVG(optimized.value, async () => undefined, idPrefix)
    if (!svg || svg.localName !== 'svg') {
      return null
    }

    const viewBox = computeViewBox(svg)
    svg.querySelectorAll('penrose').forEach((meta) => meta.remove())
    svg.removeAttribute('penrose')
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    svg.setAttribute('viewBox', viewBox)
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
    svg.setAttribute('role', 'img')
    svg.setAttribute('data-penrose-pack', spec.pack)

    scopeElementIds(svg, idPrefix)
    const idToStep = resolveStepTargetsMap(spec)
    attachStepGroups(svg, idToStep, idPrefix)

    return svg
  } catch {
    return null
  }
}
