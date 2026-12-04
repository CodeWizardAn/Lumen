/**
 * Pictures Wiser draws to explain something. The answering model asks for one
 * with show_visual (what to draw, and a caption per step); a drawing call of
 * its own makes it (server/src/drawing.ts):
 *
 *   diagram  an SVG: a process, a mechanism, parts and labels, a concept from the screen
 *   scene    a 3D model built from simple parts (boxes, cylinders, tubes, arrows...) they can turn around
 *
 * Both are built in steps that follow the spoken explanation: step n of the
 * picture appears with caption n. The SVG is cut down to size here and
 * sanitized in the app before it is drawn (src/renderer/visualDiagram.ts).
 */

export type PenrosePackId = 'geometry' | 'vectors' | 'sets' | 'graphs'

export interface PenroseDiagramSpec {
  pack: PenrosePackId
  substance: string
  variation?: string
  /** 1-based step groups: stepTargets[0] = Substance identifiers revealed at step 1, etc. */
  stepTargets?: string[][]
}

export type SceneShape =
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'capsule'
  | 'tube'
  | 'arrow'
  | 'lathe'
  | 'extrude'
  | 'fan'
  | 'rounded-box'

export type CsgOperation = 'subtract' | 'union' | 'intersect'
export type SceneFinish = 'default' | 'matte' | 'metal' | 'glass'

export interface SceneCutout {
  op?: CsgOperation
  shape: 'box' | 'sphere' | 'cylinder' | 'cone' | 'capsule' | 'rounded-box'
  position: [number, number, number]
  size: [number, number, number]
  rotation?: [number, number, number]
  color?: string
}

export interface SceneObject {
  shape: SceneShape
  /** Centre, in scene units; y is up. */
  position: [number, number, number]
  /** Width, height, depth of the part (a tube or arrow: its thickness). */
  size: [number, number, number]
  /** Degrees about x, y, z. */
  rotation: [number, number, number]
  color: string
  opacity: number
  label: string | null
  /** The step it appears in; 0 from the start. */
  step: number
  /** Keeps turning about this axis (a fan, a rotor, a wheel). */
  spin: 'x' | 'y' | 'z' | null
  /** A tube's path, or an arrow's [from, to]. */
  points: Array<[number, number, number]> | null
  /** A lathe's profile [radius, height] turned about its y axis, or an extrusion's flat outline [x, y]. */
  outline: Array<[number, number]> | null
  /** A fan's blade count. */
  blades: number | null
  /** Surface finish: 'default' | 'matte' | 'metal' | 'glass'. */
  finish?: SceneFinish
  /** Corner radius for 'rounded-box'. */
  radius?: number | null
  /** Boolean CSG cutouts/additions applied to this part (max 8). */
  cutouts?: SceneCutout[] | null
}

/**
 * `shownStep`: only on a picture still being drawn while it is narrated (narration.ts): the step the voice has
 * reached, so the card shows nothing past it yet. Absent, everything drawn so far shows.
 */
export type VisualCard =
  | { kind: 'diagram'; title: string; steps: string[]; svg: string; penrose?: PenroseDiagramSpec; mermaid?: string; shownStep?: number }
  | { kind: 'scene'; title: string; steps: string[]; objects: SceneObject[]; shownStep?: number }

/** The highest step with something drawn so far (0: only the parts every step shares). */
export function drawnSteps(card: VisualCard): number {
  if (card.kind === 'diagram') {
    if (card.penrose) {
      if (card.penrose.stepTargets?.length) return card.penrose.stepTargets.length
      const commentSteps = Array.from(card.penrose.substance.matchAll(/--\s*@step\s+(\d+)/gi), (match) => Number(match[1]))
      if (commentSteps.length) return Math.max(0, ...commentSteps)
    }
    return Math.max(0, ...Array.from(card.svg.matchAll(/data-step="(\d+)"/g), (match) => Number(match[1])))
  }
  return Math.max(0, ...card.objects.map((part) => part.step))
}

export const SHOW_VISUAL_TOOL = 'show_visual'
/**
 * Each step is said out loud as it is drawn (about 5 s each), so this is a ceiling on how long
 * a picture can take, not a target: at six the most involved one runs about half a minute. Four
 * was too few for anything with real stages - a process like HTTPS or an engine cycle came back
 * squeezed into four sentences - so the ceiling sits higher and the model is told to use only as
 * many as the subject has.
 */
export const MAX_VISUAL_STEPS = 6
const MAX_SVG_LENGTH = 40_000
const MAX_SCENE_OBJECTS = 80
const MAX_TUBE_POINTS = 64
const MAX_OUTLINE_POINTS = 64
const MAX_BLADES = 24
const MAX_SCENE_LABELS = 8
const MAX_COORDINATE = 1_000
const PENROSE_PACKS = new Set<PenrosePackId>(['geometry', 'vectors', 'sets', 'graphs'])
const MAX_PENROSE_SUBSTANCE_LENGTH = 12_000
const MAX_PENROSE_VARIATION_LENGTH = 80
const MAX_STEP_TARGETS = 20
const PENROSE_ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const SHAPES = new Set<SceneShape>(['box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'tube', 'arrow', 'lathe', 'extrude', 'fan', 'rounded-box'])
const MAX_CUTOUTS_PER_OBJECT = 8
const CUTOUT_SHAPES = new Set<SceneCutout['shape']>(['box', 'sphere', 'cylinder', 'cone', 'capsule', 'rounded-box'])
const CSG_OPS = new Set<CsgOperation>(['subtract', 'union', 'intersect'])
const FINISHES = new Set<SceneFinish>(['default', 'matte', 'metal', 'glass'])
/** Apple's dark-mode system colors: a part with no usable color gets the next one. */
const PALETTE = ['#0A84FF', '#30D158', '#FF9F0A', '#FF375F', '#BF5AF2', '#64D2FF', '#FFD60A', '#AC8E68']
const NAMED_COLORS: Record<string, string> = {
  white: '#F5F5F7',
  black: '#2C2C2E',
  gray: '#8E8E93',
  grey: '#8E8E93',
  silver: '#C7C7CC',
  red: '#FF453A',
  green: '#30D158',
  blue: '#0A84FF',
  yellow: '#FFD60A',
  orange: '#FF9F0A',
  purple: '#BF5AF2',
  pink: '#FF375F',
  cyan: '#64D2FF',
  teal: '#40C8E0',
  brown: '#AC8E68',
  gold: '#E6B84C'
}

/** The tool's parameters: what to draw, not the drawing; the drawing call makes it (server/src/drawing.ts). Captions come first. */
export const SHOW_VISUAL_PARAMETERS = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['diagram', 'scene'], description: 'diagram: a 2D drawing. scene: a 3D model they can turn around.' },
    title: { type: 'string', description: 'A few words.' },
    say: {
      type: 'string',
      description:
        "A very short opening, under 8 words, said the moment you start (\"Let's see how it works.\"), in their language. Never a description of the drawing, and never repeating a step. The explanation itself is in the steps."
    },
    steps: {
      type: 'array',
      items: { type: 'string' },
      maxItems: MAX_VISUAL_STEPS,
      description: `One line per real stage of the subject, in order, in their language: as many as it actually has and no more, from 2 up to ${MAX_VISUAL_STEPS}. A simple idea takes 2 or 3; a machine, system or process usually 4 to ${MAX_VISUAL_STEPS}, and is never squeezed into 3. Each is the caption AND is said out loud while that stage is drawn, so write each as one clear whole sentence of 10-20 words that says what happens and why: "First, your browser asks the server for a connection, so the two can agree to talk." Step n of the picture appears as line n is said.`
    },
    brief: {
      type: 'string',
      description:
        'For the illustrator, who can\'t see their screen: what to draw, in 2-6 sentences. The parts or ideas with their real names and numbers (from their screen when it is about that), how they are arranged, connected or moving, and what each step adds.'
    },
    changes_picture: { type: 'boolean', description: 'True when this redraws the picture already on their screen with changes ("now in 3D" is a new picture, not a change).' }
  },
  required: ['kind', 'title', 'say', 'steps', 'brief']
}

/**
 * A drawing as a picture card, or null if it doesn't make one. `partial`: it is still being written;
 * whatever is complete so far is drawn (the last scene part may still be missing fields).
 */
export function toVisualCard(args: Record<string, unknown>, partial = false): VisualCard | null {
  const title = typeof args['title'] === 'string' ? args['title'].trim().slice(0, 120) : ''
  const steps = (Array.isArray(args['steps']) ? args['steps'] : [])
    .filter((step): step is string => typeof step === 'string' && step.trim().length > 0)
    .map((step) => step.trim().slice(0, 240))
    .slice(0, MAX_VISUAL_STEPS)
  if (args['kind'] === 'diagram') {
    const mermaid = typeof args['mermaid'] === 'string' ? cleanMermaid(args['mermaid']) : null
    if (mermaid) return { kind: 'diagram', title, steps, svg: '', mermaid }
    const penrose = toPenroseSpec(args['penrose'])
    const svg = typeof args['svg'] === 'string' ? cleanSvg(args['svg']) : null
    if (penrose) return { kind: 'diagram', title, steps, svg: svg ?? '', penrose }
    return svg ? { kind: 'diagram', title, steps, svg } : null
  }
  if (args['kind'] === 'scene') {
    const rawObjects = Array.isArray(args['objects']) ? args['objects'] : []
    const objects = (partial ? rawObjects.slice(0, -1) : rawObjects)
      .slice(0, MAX_SCENE_OBJECTS)
      .map((value, index) => toSceneObject(value, index, steps.length))
      .filter((object): object is SceneObject => object !== null)
    return objects.length ? { kind: 'scene', title, steps, objects: withFewLabels(objects) } : null
  }
  return null
}

function toPenroseSpec(value: unknown): PenroseDiagramSpec | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const pack = typeof raw['pack'] === 'string' ? (raw['pack'].trim().toLowerCase() as PenrosePackId) : null
  if (!pack || !PENROSE_PACKS.has(pack)) return null
  const substance = typeof raw['substance'] === 'string' ? raw['substance'].trim().slice(0, MAX_PENROSE_SUBSTANCE_LENGTH) : ''
  if (!substance) return null
  const variation = typeof raw['variation'] === 'string' && raw['variation'].trim() ? raw['variation'].trim().slice(0, MAX_PENROSE_VARIATION_LENGTH) : undefined
  let stepTargets: string[][] | undefined
  if (Array.isArray(raw['stepTargets'])) {
    const normalized = raw['stepTargets']
      .slice(0, MAX_VISUAL_STEPS)
      .map((group) =>
        Array.isArray(group)
          ? group
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => PENROSE_ID_PATTERN.test(id))
              .slice(0, MAX_STEP_TARGETS)
          : []
      )
    if (normalized.some((group) => group.length > 0)) stepTargets = normalized
  }
  return {
    pack,
    substance,
    ...(variation !== undefined ? { variation } : {}),
    ...(stepTargets !== undefined ? { stepTargets } : {})
  }
}

/** From the <svg> to its end, without code fences; null when there's nothing to draw. */
const MAX_MERMAID_LENGTH = 12_000

/**
 * Mermaid source as the app will lay it out: out of its code fence, and without any %%{init}%% directive, because
 * the look (colours, fonts, curves) is the app's to set, the same for every diagram.
 */
export function cleanMermaid(text: string): string | null {
  const source = text
    .replace(/^\s*```(?:mermaid)?[^\n]*\n/i, '')
    .replace(/\n?```[\s\S]*$/, '')
    .replace(/%%\{[\s\S]*?\}%%/g, '')
    .trim()
    .slice(0, MAX_MERMAID_LENGTH)
  return source.length > 0 ? source : null
}

function cleanSvg(text: string): string | null {
  const start = text.search(/<svg[\s>]/i)
  if (start < 0) return null
  // Some models escape the attribute quotes twice (viewBox=\"0 0 800 500\"); markup never holds a backslash-quote.
  const svg = text.slice(start, start + MAX_SVG_LENGTH).replace(/\\"/g, '"')
  const end = svg.toLowerCase().lastIndexOf('</svg>')
  const whole = end >= 0 ? svg.slice(0, end + '</svg>'.length) : svg
  return /<(rect|circle|ellipse|line|polyline|polygon|path|text)[\s>/]/i.test(whole) ? whole : null
}

/**
 * At most MAX_SCENE_LABELS names on a scene: the parts its steps explain first, then the rest in order.
 * More than that and they cover the model they name.
 */
function withFewLabels(objects: SceneObject[]): SceneObject[] {
  const labelled = objects.filter((part) => part.label)
  if (labelled.length <= MAX_SCENE_LABELS) return objects
  const kept = new Set([...labelled.filter((part) => part.step > 0), ...labelled.filter((part) => part.step === 0)].slice(0, MAX_SCENE_LABELS))
  return objects.map((part) => (part.label && !kept.has(part) ? { ...part, label: null } : part))
}

/** A card as the answering model sees it in a follow-up: a picture without its drawing (the drawing call gets that). */
export function withoutDrawing(card: object): object {
  if (!('kind' in card) || (card.kind !== 'diagram' && card.kind !== 'scene')) return card
  const { svg: _svg, objects: _objects, penrose: _penrose, mermaid: _mermaid, ...rest } = card as Record<string, unknown>
  return { ...rest, picture: 'drawn on their screen' }
}

function toSceneCutout(value: unknown): SceneCutout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const shape = typeof raw['shape'] === 'string' && CUTOUT_SHAPES.has(raw['shape'] as SceneCutout['shape']) ? (raw['shape'] as SceneCutout['shape']) : null
  const position = toPoint(raw['position'])
  const rawSize = toPoint(raw['size'])?.map((length) => Math.min(Math.abs(length), MAX_COORDINATE)) as [number, number, number] | undefined
  if (!shape || !position || !rawSize || rawSize.every((length) => length === 0)) return null
  const opText = typeof raw['op'] === 'string' ? raw['op'].trim().toLowerCase() : ''
  const op: CsgOperation = CSG_OPS.has(opText as CsgOperation) ? (opText as CsgOperation) : 'subtract'
  const size = rawSize.map((length) => length || 0.02) as [number, number, number]
  const rotation = toPoint(raw['rotation']) ?? [0, 0, 0]
  const color = toColor(raw['color'])
  return { op, shape, position, size, rotation, ...(color ? { color } : {}) }
}

function toSceneObject(value: unknown, index: number, stepCount: number): SceneObject | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const object = value as Record<string, unknown>
  const shape = typeof object['shape'] === 'string' && SHAPES.has(object['shape'] as SceneShape) ? (object['shape'] as SceneShape) : null
  const position = toPoint(object['position'])
  if (!shape || !position) return null
  const size = toPoint(object['size'])?.map((length) => Math.min(Math.abs(length), MAX_COORDINATE)) as [number, number, number] | undefined
  let points: SceneObject['points'] = null
  let outline: SceneObject['outline'] = null
  let blades: number | null = null
  if (shape === 'tube') {
    points = (Array.isArray(object['points']) ? object['points'] : []).map(toPoint).filter((point): point is [number, number, number] => point !== null).slice(0, MAX_TUBE_POINTS)
    if (points.length < 2) return null
  } else if (shape === 'arrow') {
    const to = toPoint(object['to'])
    if (!to || to.every((coordinate, axis) => coordinate === position[axis])) return null
    points = [position, to]
  } else if (shape === 'lathe') {
    // A radius can't be negative; the profile runs along the part's own y axis.
    outline = toFlatPoints(object['profile']).map(([radius, height]) => [Math.abs(radius), height])
    if (outline.length < 2 || outline.every(([radius]) => radius === 0)) return null
  } else if (shape === 'extrude') {
    outline = toFlatPoints(object['outline'])
    if (outline.length < 3) return null
  } else if (!size || size.every((length) => length === 0)) {
    return null
  }
  if (shape === 'fan') blades = Math.min(MAX_BLADES, Math.max(2, Math.round(typeof object['blades'] === 'number' && Number.isFinite(object['blades']) ? object['blades'] : 6)))
  const step = typeof object['step'] === 'number' && Number.isFinite(object['step']) ? Math.round(object['step']) : 0
  const opacity = typeof object['opacity'] === 'number' && Number.isFinite(object['opacity']) ? Math.min(1, Math.max(0.15, object['opacity'])) : 1
  const label = typeof object['label'] === 'string' && object['label'].trim() ? object['label'].trim().slice(0, 40) : null
  const finalSize = (size ?? [0, 0, 0]).map((length) => length || 0.02) as [number, number, number]
  const finishText = typeof object['finish'] === 'string' ? object['finish'].trim().toLowerCase() : ''
  const finish = FINISHES.has(finishText as SceneFinish) ? (finishText as SceneFinish) : undefined
  const radius =
    shape === 'rounded-box' && typeof object['radius'] === 'number' && Number.isFinite(object['radius'])
      ? Math.max(0, Math.min(object['radius'], Math.min(...finalSize) / 2))
      : undefined
  const cutouts = Array.isArray(object['cutouts'])
    ? object['cutouts']
        .slice(0, 32)
        .map(toSceneCutout)
        .filter((cutout): cutout is SceneCutout => cutout !== null)
        .slice(0, MAX_CUTOUTS_PER_OBJECT)
    : []
  return {
    shape,
    position,
    // A tube or arrow is only given a thickness; a part with no depth (a sheet) is drawn paper-thin, not invisible.
    size: finalSize,
    rotation: toPoint(object['rotation']) ?? [0, 0, 0],
    color: toColor(object['color']) ?? PALETTE[index % PALETTE.length]!,
    opacity,
    label,
    step: step >= 1 && step <= stepCount ? step : 0,
    spin: object['spin'] === 'x' || object['spin'] === 'y' || object['spin'] === 'z' ? object['spin'] : null,
    points,
    outline,
    blades,
    ...(finish ? { finish } : {}),
    ...(radius !== undefined ? { radius } : {}),
    ...(cutouts.length ? { cutouts } : {})
  }
}

/** [x, y] pairs, clamped like points; anything else is left out. */
function toFlatPoints(value: unknown): Array<[number, number]> {
  if (!Array.isArray(value)) return []
  return value
    .filter((point): point is unknown[] => Array.isArray(point) && point.length >= 2)
    .map((point) => point.slice(0, 2).map(Number))
    .filter((point) => point.every(Number.isFinite))
    .map((point) => point.map((coordinate) => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, coordinate))) as [number, number])
    .slice(0, MAX_OUTLINE_POINTS)
}

function toPoint(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length < 3) return null
  const point = value.slice(0, 3).map(Number)
  return point.every(Number.isFinite) ? (point.map((coordinate) => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, coordinate))) as [number, number, number]) : null
}

function toColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const color = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(color)) return color.toUpperCase()
  if (/^#[0-9a-f]{3}$/.test(color)) return `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`.toUpperCase()
  return NAMED_COLORS[color] ?? null
}

/**
 * A tool call's arguments while they are still arriving, read as far as they go: an open string (the SVG
 * being written) is closed where it stands, otherwise it is cut back to the last complete value.
 * Null until there's an object to read.
 */
export function parsePartialJson(text: string): Record<string, unknown> | null {
  const closers: string[] = []
  let isInString = false
  let isEscaped = false
  let lastSafeEnd = 0
  let lastSafeClosers = ''
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (isInString) {
      if (isEscaped) isEscaped = false
      else if (character === '\\') isEscaped = true
      else if (character === '"') isInString = false
      continue
    }
    if (character === '"') isInString = true
    else if (character === '{') closers.push('}')
    else if (character === '[') closers.push(']')
    else if (character === '}' || character === ']') {
      closers.pop()
      lastSafeEnd = index + 1
      lastSafeClosers = [...closers].reverse().join('')
    } else if (character === ',') {
      lastSafeEnd = index
      lastSafeClosers = [...closers].reverse().join('')
    }
  }
  const attempts: string[] = []
  if (isInString) {
    // A half-written escape (\ or \u00) can't be closed.
    const upToString = (isEscaped ? text.slice(0, -1) : text).replace(/\\u[0-9a-fA-F]{0,3}$/, '')
    attempts.push(`${upToString}"${[...closers].reverse().join('')}`)
  }
  attempts.push(text.slice(0, lastSafeEnd) + lastSafeClosers)
  for (const attempt of attempts) {
    try {
      const value = JSON.parse(attempt) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
    } catch {
      // Not readable this way; try the next.
    }
  }
  return null
}
