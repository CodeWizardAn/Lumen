/**
 * Diagrams the model writes as Mermaid: it says what is connected to what, and Mermaid lays it out, so boxes never
 * overlap and arrows never cross text, which hand-placed SVG could not promise. Loaded only when such a diagram
 * arrives. The look is set here, once, for every diagram: the model only chooses roles (its classDefs).
 */
import type { MermaidConfig } from 'mermaid'

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"

const CONFIG: MermaidConfig = {
  startOnLoad: false,
  // Labels are sanitised and nothing in a diagram can run or link anywhere.
  securityLevel: 'strict',
  theme: 'base',
  fontFamily: FONT,
  // Text as SVG, not HTML: the picture also has to copy and export as an image, where HTML labels go blank.
  htmlLabels: false,
  flowchart: { htmlLabels: false, curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 56, diagramPadding: 14, useMaxWidth: true },
  sequence: { useMaxWidth: true, mirrorActors: false, showSequenceNumbers: true },
  themeVariables: {
    darkMode: true,
    background: '#111214',
    fontFamily: FONT,
    fontSize: '15px',
    primaryColor: '#2C2C2E',
    primaryTextColor: '#F5F5F7',
    primaryBorderColor: '#636366',
    secondaryColor: '#232326',
    tertiaryColor: '#1C1C1E',
    lineColor: '#8E8E93',
    textColor: '#F5F5F7',
    nodeTextColor: '#F5F5F7',
    titleColor: '#D1D1D6',
    clusterBkg: '#18181B',
    clusterBorder: '#3A3A3C',
    edgeLabelBackground: '#111214',
    noteBkgColor: '#2C2C2E',
    noteTextColor: '#F5F5F7',
    noteBorderColor: '#636366',
    actorBkg: '#0A84FF26',
    actorBorder: '#0A84FF',
    actorTextColor: '#F5F5F7',
    signalColor: '#AEAEB2',
    signalTextColor: '#F5F5F7',
    labelBoxBkgColor: '#2C2C2E',
    labelTextColor: '#F5F5F7'
  }
}

let ready: Promise<typeof import('mermaid').default> | null = null
let renderCount = 0

function loadMermaid(): Promise<typeof import('mermaid').default> {
  ready ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize(CONFIG)
    return mermaid
  })
  return ready
}

/** The words of a line that could name a node: labels, quoted text and edge text taken out first. */
function namesIn(line: string): string[] {
  const bare = line
    .replace(/"[^"]*"/g, ' ')
    .replace(/\|[^|]*\|/g, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
    .replace(/:::\w+/g, ' ')
  return bare.match(/[A-Za-z_]\w*/g) ?? []
}

/** Arrow lines join the names on them in order: "A -->|x| B --> C" joins A to B and B to C. */
const ARROW = /--|==|-\.|~~~/

export interface DiagramSteps {
  /** Each node's step: the first step whose lines mention it; 0 when only the frame (before step 1) does. */
  nodes: Map<string, number>
  /** Each arrow's step, by "from>to": the step whose line draws it. */
  arrows: Map<string, number>
}

/**
 * When each node and arrow is explained, from the `%% step N` comments the model writes before each caption's
 * arrows. A node declared up front, inside its zone, still waits for the step that first connects it, so the zones
 * show first and fill in as they're talked through. Only names Mermaid actually drew count, so a keyword like
 * "subgraph" or "end" is never taken for a node.
 */
export function stepsOf(source: string, drawnNodes: ReadonlySet<string>): DiagramSteps {
  const frame = new Set<string>()
  const nodes = new Map<string, number>()
  const arrows = new Map<string, number>()
  let step = 0
  for (const line of source.split('\n')) {
    const marker = /^\s*%%\s*step\s+(\d{1,2})\b/i.exec(line)
    if (marker) {
      step = Number(marker[1])
      continue
    }
    if (/^\s*%%/.test(line)) continue
    const names = namesIn(line).filter((name) => drawnNodes.has(name))
    for (const name of names) {
      if (step === 0) frame.add(name)
      else if (!nodes.has(name)) nodes.set(name, step)
    }
    if (ARROW.test(line)) {
      for (let index = 0; index + 1 < names.length; index++) {
        const key = `${names[index]}>${names[index + 1]}`
        if (!arrows.has(key)) arrows.set(key, step)
      }
    }
  }
  for (const name of frame) if (!nodes.has(name)) nodes.set(name, 0)
  return { nodes, arrows }
}

/** The node an element Mermaid drew stands for: its id ends "flowchart-<node>-<n>". */
function nodeOf(element: Element): string | null {
  return /flowchart-(.+)-\d+$/.exec(element.id)?.[1] ?? null
}

/** The two nodes an arrow joins, from Mermaid's "L_<from>_<to>_<n>" (node names can hold "_", so matched whole). */
function endsOf(edgeId: string, nodes: readonly string[]): [string, string] | null {
  for (const from of nodes) {
    if (!edgeId.startsWith(`L_${from}_`)) continue
    const rest = edgeId.slice(`L_${from}_`.length)
    const to = nodes.find((node) => new RegExp(`^${node.replace(/\W/g, '\\$&')}_\\d+$`).test(rest))
    if (to) return [from, to]
  }
  return null
}

/** What a drawn element is, kept across redraws, so a diagram growing live only draws in what is new. */
export function partKey(element: Element): string | null {
  const node = element.matches('g.node') ? nodeOf(element) : null
  if (node) return `node:${node}`
  const edge = element.getAttribute('data-id')
  if (edge?.startsWith('L_')) return `edge:${edge}:${element.tagName}`
  if (element.matches('g.cluster')) return `zone:${element.id.replace(/^.*?-(?=[^-]+$)/, '')}`
  return null
}

/** Marks each node and arrow with the step it belongs to, so the card reveals them as they are explained. */
function markSteps(svg: SVGSVGElement, source: string): void {
  const nodeElements = Array.from(svg.querySelectorAll('g.node')).filter((element) => nodeOf(element))
  const nodes = [...new Set(nodeElements.map((element) => nodeOf(element)!))]
  const steps = stepsOf(source, new Set(nodes))
  if (![...steps.nodes.values(), ...steps.arrows.values()].some((step) => step > 0)) return
  for (const element of nodeElements) {
    const step = steps.nodes.get(nodeOf(element)!) ?? 0
    if (step > 0) element.setAttribute('data-step', String(step))
  }
  for (const element of Array.from(svg.querySelectorAll('[data-id^="L_"]'))) {
    const ends = endsOf(element.getAttribute('data-id') ?? '', nodes)
    if (!ends) continue
    const [from, to] = ends
    // The step that wrote it; else once both of its ends are there.
    const step = steps.arrows.get(`${from}>${to}`) ?? steps.arrows.get(`${to}>${from}`) ?? Math.max(steps.nodes.get(from) ?? 0, steps.nodes.get(to) ?? 0)
    if (step > 0) element.setAttribute('data-step', String(step))
  }
}

/** A diagram still being written, made whole enough to lay out: every zone it has opened is closed. */
export function closedSource(source: string): string {
  const lines = source.split('\n')
  const open = lines.filter((line) => /^\s*subgraph\b/.test(line)).length - lines.filter((line) => /^\s*end\s*$/.test(line)).length
  return open > 0 ? `${source.trimEnd()}\n${'end\n'.repeat(open)}` : source
}

/** The flowchart's direction line, to try the other way round. */
const FLOWCHART_DIRECTION = /^(\s*(?:flowchart|graph)\s+)(LR|RL|TB|TD|BT)\b/m

/** How much of a card of this shape a picture of that shape fills, 0 to 1. */
function fill(svg: SVGSVGElement, cardAspect: number): number {
  const box = svg.viewBox.baseVal
  if (!box || !box.width || !box.height) return 0
  const aspect = box.width / box.height
  return Math.min(aspect / cardAspect, cardAspect / aspect)
}

async function renderOnce(mermaid: typeof import('mermaid').default, source: string, idPrefix: string): Promise<SVGSVGElement | null> {
  const id = `${idPrefix}mermaid${++renderCount}`
  try {
    const { svg: markup } = await mermaid.render(id, source)
    const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
    if (!(parsed instanceof SVGSVGElement)) return null
    return document.importNode(parsed, true)
  } catch {
    // A failed render can leave its scratch element behind.
    document.getElementById(`d${id}`)?.remove()
    return null
  }
}

/**
 * The diagram as an SVG element ready to mount, or null when the source doesn't lay out (yet). A flowchart is laid
 * out both across and down, and the one that fills a card of `cardAspect` (width / height) best is kept, so a long
 * chain doesn't end up as a thin strip in the middle of a wide card.
 */
export async function compileMermaidToSvg(source: string, idPrefix: string, cardAspect = 1.6): Promise<SVGSVGElement | null> {
  const mermaid = await loadMermaid()
  const whole = closedSource(source)
  const direction = FLOWCHART_DIRECTION.exec(whole)
  const tries = direction ? ['LR', 'TB'].map((way) => whole.replace(FLOWCHART_DIRECTION, `$1${way}`)) : [whole]
  let best: SVGSVGElement | null = null
  for (const tried of tries) {
    const svg = await renderOnce(mermaid, tried, idPrefix)
    if (svg && (!best || fill(svg, cardAspect) > fill(best, cardAspect))) best = svg
  }
  if (!best) return null
  // Sized by the card, not by Mermaid's own maximum width.
  best.removeAttribute('style')
  best.removeAttribute('width')
  best.removeAttribute('height')
  best.classList.add('is-mermaid')
  markSteps(best, source)
  return best
}
