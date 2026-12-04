import Anthropic from '@anthropic-ai/sdk'
import { availableModels, noteQuotaExhausted, type ModelCooldownEnv } from './modelCooldown'
import {
  callableModels,
  MODELS_WITH_DEFAULT_FALLBACKS,
  visionEndpoint,
  type VisionEndpoint,
  type VisionProtocol,
  type VisionProviderEnv
} from './visionProviders'
import { claudeUsage, recordTokens, STREAM_USAGE_OPTION, usageOf, type TokenCount, type TokenUsageEnv } from './tokenUsage'
import { MAX_VISUAL_STEPS, parsePartialJson, toVisualCard, type VisualCard } from './visuals'
// One vocabulary for the app's Penrose compiler and this check: the bundler takes these from the app's shared code.
import { penroseMistakes } from '../../src/shared/penroseCheck'
import { PENROSE_DOMAINS } from '../../src/shared/penroseDomains'

/**
 * The picture itself, drawn by a call of its own. The answering model only
 * writes a brief (what to draw, step by step) and goes on talking; this call
 * gets the brief with a full drawing guide and answers in plain text, which
 * streams (tool arguments arrive all at once), so the picture builds on screen
 * as it is written.
 */

export interface DrawingEnv extends VisionProviderEnv, ModelCooldownEnv, TokenUsageEnv {
  VISION_MODEL: string
  VISION_FALLBACK_MODEL?: string
  /** Models that draw, comma-separated, tried in order; the answer models when unset. */
  DRAWING_MODEL?: string
  /** How hard the drawing model thinks first; the answer model's setting when unset. */
  DRAWING_REASONING_EFFORT?: string
  /** Guides to try in place of the built-in ones (the scoreboard sends them; never from the app). */
  DRAWING_GUIDES?: { diagram?: string; scene?: string }
}

/** What the answering model asked for through show_visual. */
export interface DrawingOrder {
  kind: VisualCard['kind']
  title: string
  steps: string[]
  brief: string
  /** The explanation to speak while it's drawn, when the model put it here rather than in its message. */
  say: string
  /** It changes the picture already on their screen ("now label the parts"). */
  changesPicture: boolean
}

const MAX_BRIEF_LENGTH = 3_000
const MAX_SAY_LENGTH = 600
const MAX_DRAWING_TOKENS = 8_192
/** A model that hasn't started drawing by now is given up on for the next one. */
const DRAWING_START_TIMEOUT_MS = 15_000
/** How often a picture still being drawn is passed on, at most, and how much it must have grown. */
const SKETCH_INTERVAL_MS = 300
const SKETCH_MIN_GROWTH = 160
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])

const PALETTE_RULES =
  'accents #0A84FF blue, #30D158 green, #FF9F0A orange, #FF375F red, #BF5AF2 purple, #64D2FF cyan, #FFD60A yellow. One accent per idea; the same thing keeps its colour throughout.'

export const DIAGRAM_GUIDE = `You draw one diagram that explains something, shown on a dark card beside the user's cursor while it is explained out loud. Pick ONE output mode for the whole response:

MODE A — Penrose Substance JSON (preferred for exact math, geometry, vectors/physics, sets, and graphs):
Use when the subject is: Euclidean geometry (triangles, circles, tangents, angles, midpoints), vectors/forces/free-body diagrams, set/Venn relations, or directed/undirected graphs, trees, and state machines. A Penrose pack draws only its own abstract shapes (points, arrows, circles, nodes), never a real object: when the picture needs the thing itself (a wing, an engine, a cell, a bridge), even with forces on it, use MODE B.
Output ONLY a single JSON object (no prose, no markdown code fences):
{"pack":"geometry","substance":"...","stepTargets":[["A","B"],["C"]]}
Optional field: "variation":"seed" (only if a layout seed is helpful).
Penrose Substance rules (v3.3.1):
- One statement per line, newline-separated, no semicolons. Comments use -- comment (never // or #).
- Declare variables with Type x or Type x, y or Type x := Constructor(...) — ALWAYS write the Type before := (never Let).
- No nested calls: every argument to a constructor, function, or predicate must be a declared identifier or literal. Bind intermediate results on earlier lines (e.g. Set U := Union(A, B) then In(x, U)).
- Labels: AutoLabel All, Label x $math$ (TeX), Label x "text", or NoLabel x, y (one identifier per Label line).
- Steps: stepTargets is an array of Substance identifier lists, one per caption in order (stepTargets[0] revealed at step 1, etc.; unlisted identifiers show from the start).
Available packs and vocabularies:
- "geometry": Types Point, Segment, Line, Ray, Circle, Triangle, Angle (Segment <: Line, Ray <: Line). Constructors/Functions: MakeSegment(Point, Point) -> Segment, MakeLine(Point, Point) -> Line, MakeRay(Point, Point) -> Ray, MakeCircle(Point) -> Circle, MakeTriangle(Point, Point, Point) -> Triangle, MakeAngle(Point, Point, Point) -> Angle, Midpoint(Point, Point) -> Point. Predicates: Collinear(Point, Point, Point), OnCircle(Point, Circle), RightAngle(Point, Point, Point), Perpendicular(Line, Line), Parallel(Line, Line), EqualLength(Segment, Segment), EqualAngle(Angle, Angle), Tangent(Line, Circle), Incircle(Circle, Triangle), Circumcircle(Circle, Triangle).
- "vectors": Types Point, Vector, Axis, Body, Angle. Constructors/Functions: MakeVector(Point, Point) -> Vector, Add(Vector, Vector) -> Vector, Scale(Number, Vector) -> Vector, Neg(Vector) -> Vector, Project(Vector, Vector) -> Vector, AngleBetween(Vector, Vector) -> Angle. Predicates: Origin(Point), OnBody(Vector, Body), TailToTip(Vector, Vector), SameOrigin(Vector, Vector), Perpendicular(Vector, Vector), Parallel(Vector, Vector), Horizontal(Axis), Vertical(Axis), Incline(Body, Axis).
- "sets": Types Set, Element. Functions: Union(Set, Set) -> Set, Intersect(Set, Set) -> Set, Diff(Set, Set) -> Set. Predicates: Subset(Set, Set), Disjoint(Set, Set), Intersecting(Set, Set), Equal(Set, Set), In(Element, Set), NotIn(Element, Set).
- "graphs": Types Node, StartNode <: Node, AcceptNode <: Node, HighlightNode <: Node, Edge. Functions: DirectedEdge(Node, Node) -> Edge, UndirectedEdge(Node, Node) -> Edge, SelfLoop(Node) -> Edge. Predicates: Above(Node, Node), Below(Node, Node), LeftOf(Node, Node), Connected(Node, Node), HighlightEdge(Edge).

MODE B — A whiteboard sketch, as streamed SVG (the default for everything that isn't exact math: how something works, a process, a system, a payment, the internet, a cell, an engine, a cycle):
Output only the SVG: start with <svg and end with </svg>. No prose, no markdown, no code fences, no backslashes.

Canvas: <svg viewBox="0 0 800 500"> with no width or height. The background is already dark (#1C1C1E): text #F5F5F7, secondary text and lines #98989D, ${PALETTE_RULES} Fill shapes with their accent at fill-opacity 0.15 to 0.25 and stroke them in the accent, stroke-width 2.

Draw it the way a good teacher sketches on a whiteboard while talking, never as a flowchart of labelled boxes. The app redraws every line by hand (a slight wobble) and writes the labels in handwriting, so draw clean, simple shapes and never fake the wobble yourself.
- Draw little pictures of the real things, simplified to a few strokes: a phone is a tall rounded rectangle with a screen and a button, a bank a building with a triangle roof and pillars, a server a stack of boxes with dots, a person a circle head on a rounded body, the internet a cloud, money a coin or a note, a lock, an envelope, a cell, an engine. Even a process is people and things with what passes between them.
- 3 to 6 main things, big, with room around them. Not 15 small boxes.
- What moves between them is a curved arrow (a path with one gentle bend) with a short note beside it ("₹500 + PIN").
- Mark the one thing that matters most: a yellow ring around it, or a yellow underline under its label, like a teacher circling the answer.
- A few words of handwriting in the empty space when it helps ("instant!", "2 sec"), never sentences.

Plan the layout, then draw:
- Use the whole canvas: 30px margins, the content spread across the width and height. 15 to 45 elements, most of them the strokes that make up the few pictures.
- Arrange the main things across the width (or in a loop for a cycle) with generous, even gaps.
- Text never overlaps a shape's edge, a line or other text. A label goes inside its shape only when the shape is at least 30px wider than the text (about 11px per character at font-size 20); otherwise just outside it, with clear space.
- A label for a line or arrow sits beside it, at least 8px clear, never on it. Nothing is drawn over a box's text.
- Labels are 1 to 4 words, font-size 18 to 24 (handwriting needs the size to read well), text-anchor="middle", and dominant-baseline="middle" when centred in a shape. Use the real names and numbers from the brief.
- Arrows: put <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#98989D"/></marker> in <defs> and end lines or paths with marker-end="url(#arrow)". Stop an arrow 6px short of what it points at.

Steps: plan first which things each caption names; each is drawn in that caption's step. Everything that step n adds goes inside <g data-step="n">, n from 1, one group per caption, in order. What is there from the start goes outside any group. Every step adds something visible.
Write in the order the captions are said, because each caption is spoken the moment its group appears: first only the frame every step shares (a few boxes and their names), then all of step 1, then all of step 2, and so on. Never write a later step before an earlier one.

Motion travels along lines and through empty space, never across text. Motion, only where it explains (something flowing, turning, travelling), at most 3: a small circle moving along a path with <animateMotion dur="2s" repeatCount="indefinite" path="M..."/>, a turning part with <animateTransform attributeName="transform" type="rotate" from="0 cx cy" to="360 cx cy" dur="3s" repeatCount="indefinite"/>, a pulse with <animate attributeName="opacity" values="1;0.4;1" dur="1.5s" repeatCount="indefinite"/>.

Allowed elements only: svg g rect circle ellipse line polyline polygon path text tspan defs marker linearGradient radialGradient stop animate animateTransform animateMotion mpath. No style, class, CSS, images, links, scripts or foreignObject. Inside text write & as &amp; and < as &lt;.`

export const SCENE_GUIDE = `You build one 3D model that explains something, out of parts, for a viewer the user can turn around while it is explained out loud. Output only JSON, {"objects":[...]}, with no prose and no code fences.

First plan, silently: for each caption, the parts it adds or explains and the arrow that shows what moves. Everything a caption names is in the model, in that caption's step (for "a shaft drives the lift fan behind the cockpit", the shaft and the lift fan are parts with that step, plus an arrow for the air it pushes down). Then build.
Write the parts in the order the captions are said: each caption is spoken the moment its first part appears. First only a few parts every step shares (the body they all belong to), then all of step 1's parts, then step 2's, and so on. Never write a later step's parts before an earlier one's, and keep the shared parts few.

Build it the way a great illustrated textbook or a friendly toy model shows it, not as a technical replica. It is drawn with flat cartoon shading and chalk outlines, so what makes it work is shape and clarity, not detail:
- The silhouette anyone recognises at once from any side: its real overall shape and proportions, the main sections in their real order.
- 8 to 25 parts, each big and simple. Leave out bolts, vents, panel lines and anything the explanation never mentions.
- Exaggerate what is being explained a little: the part the captions are about is a touch bigger and in a clear accent colour, so the eye goes straight to it.
- Open it up when the point is inside: a see-through outer body (opacity 0.3) or a cutaway, so the working parts show.
- Show what moves: arrows for flow, force, heat or light, and spin on anything that turns. Motion is what makes it click.

Each part is an object with these fields (leave out the ones it doesn't need):
- shape, one of:
  - "lathe": a round part made by turning a profile about its own y axis. "profile": [[radius, height], ...] from one end to the other, 3 to 20 points. Use it for anything round in section: engine casings and nacelles, nozzles, cones, domes, rocket and plane bodies, bottles, pipes that change width.
  - "extrude": a flat outline with thickness. "outline": [[x, y], ...] in its own x-y plane, 3 to 20 points; size [0, 0, thickness]. Use it for wings, fins, blades, brackets, boards, plates, any flat shape that isn't a rectangle.
  - "fan": a hub with blades around its own y axis. "blades": 2 to 24; size [diameter, thickness, diameter]. Use it for fans, propellers, rotors, compressor and turbine stages; add "spin": "y" so it turns.
  - "box", "sphere", "cylinder", "cone", "torus", "capsule": simple solids of the given size. Cylinders, cones and capsules stand along their own y axis; a torus lies in the x-y plane.
  - "rounded-box": a box with rounded corners (enclosures, housings, phones, blocks); optional "radius" (corner radius, default ~12% of shortest side).
  - "arrow": starts at position and points to "to" [x, y, z]; size [thickness 0.1 to 0.3, 0, 0]. For airflow, force, light, current, heat, motion.
  - "tube": follows "points" [[x, y, z], ...]; size [thickness, 0, 0]. For cables, wires, shafts that bend, pipes.
- position: where the part's own origin goes [x, y, z] (a solid's centre; a lathe's or extrude's 0,0). y is up. The whole model is 10 to 20 units across, centred on 0,0,0.
- size: [width along x, height along y, depth along z] before rotation.
- rotation: degrees about x, y and z. A machine that lies flat (an engine, a plane, a car, a train) lies along x with its front at +x: rotation [0, 0, -90] turns a lathe's, fan's or cylinder's own y axis to point along +x.
- color: hex. Friendly, clearly separated colours: neighbouring parts never share a shade, and nothing is near-black, which disappears on the dark card (use #636366 or lighter for dark parts). Real colours for the object (#AEAEB2 metal, #D1D1D6 light metal, #7C7C80 dark metal, #636366 dark plastic, #2E8B57 circuit board) and accents only on what is being explained: #0A84FF blue, #30D158 green, #FF9F0A orange, #FF375F red, #BF5AF2 purple, #64D2FF cyan, #FFD60A yellow. Cold air blue, hot gas orange and red.
- opacity: 0.25 to 0.35 for an outer casing or body when the explanation is about what's inside it, so the inside shows.
- label: 1 to 3 words, only on the parts the captions name, at most 6 labels. Unnamed parts get no label.
- step: the caption number (from 1) where the part appears or is explained; 0 or left out for what is there from the start. Every caption has at least one part with its number; the flows and arrows come in the steps.
- spin: "x", "y" or "z": keeps turning about that axis of its own (fans, rotors, wheels, gears: "y").
- finish: optional: "metal" gives it a cartoon shine (steel, aluminium, copper), "glass" makes it see-through (lenses, domes, windows); leave it out for everything else.
- cutouts: optional array (at most 8) of CSG boolean operations on a solid part — hollow casings, bores, slots, museum cutaway windows: {"op":"subtract"|"union"|"intersect","shape":"box"|"sphere"|"cylinder"|"cone"|"capsule"|"rounded-box","position":[x,y,z],"size":[w,h,d],"rotation":[rx,ry,rz],"color":"#hex"}, where position is local to the host part's centre, op defaults to "subtract", and rotation and color are optional.

Parts touch or overlap a little; nothing floats. List them in build order: the outer shape first, then the insides, then the arrows.

Example, a small rocket standing up: {"objects":[{"shape":"lathe","position":[0,0,0],"profile":[[0.9,0],[1,0.4],[1,8],[0.7,10],[0,11.5]],"color":"#C7C7CC","opacity":0.3,"label":"Body"},{"shape":"cylinder","position":[0,5.6,0],"size":[1.6,4,1.6],"color":"#0A84FF","label":"Fuel","step":1},{"shape":"cylinder","position":[0,2.4,0],"size":[1.6,2.2,1.6],"color":"#64D2FF","label":"Oxidiser","step":1},{"shape":"lathe","position":[0,-1.3,0],"profile":[[0.95,0],[0.6,0.8],[0.35,1.3]],"color":"#7C7C80","label":"Nozzle","step":2},{"shape":"extrude","position":[0.9,0.2,0],"outline":[[0,0],[1.5,-0.8],[1.5,0.2],[0,2.4]],"size":[0,0,0.12],"color":"#FF375F","label":"Fins"},{"shape":"extrude","position":[-0.9,0.2,0],"rotation":[0,180,0],"outline":[[0,0],[1.5,-0.8],[1.5,0.2],[0,2.4]],"size":[0,0,0.12],"color":"#FF375F"},{"shape":"arrow","position":[0,-1.6,0],"to":[0,-5.5,0],"size":[0.35,0,0],"color":"#FF9F0A","label":"Thrust","step":2}]}

Example, a desk fan: {"objects":[{"shape":"cylinder","position":[0,0.15,0],"size":[3,0.3,3],"color":"#2C2C2E","label":"Base"},{"shape":"cylinder","position":[0,2.2,0],"size":[0.3,4,0.3],"color":"#8E8E93"},{"shape":"lathe","position":[0,4.3,-1.4],"rotation":[90,0,0],"profile":[[0,0],[0.6,0.2],[0.65,1.3],[0.3,1.6]],"color":"#8E8E93","label":"Motor","step":1},{"shape":"fan","position":[0,4.3,0.4],"rotation":[90,0,0],"size":[3.4,0.15,3.4],"blades":5,"spin":"y","color":"#64D2FF","label":"Blades","step":1},{"shape":"torus","position":[0,4.3,0.4],"size":[4,4,0.3],"color":"#C7C7CC","opacity":0.5},{"shape":"arrow","position":[0,4.3,0.9],"to":[0,4.3,4.5],"size":[0.2,0,0],"color":"#0A84FF","label":"Airflow","step":2}]}

Example, a cutaway sensor housing: {"objects":[{"shape":"rounded-box","position":[0,0,0],"size":[4,2.4,3],"radius":0.35,"color":"#8E8E93","finish":"metal","label":"Housing","cutouts":[{"op":"subtract","shape":"box","position":[1.1,0.5,0.8],"size":[2.4,1.6,1.8],"color":"#FF9F0A"}]},{"shape":"box","position":[0,-0.4,0],"size":[2.8,0.2,2],"color":"#1F6F3F","finish":"matte","label":"Board","step":1},{"shape":"sphere","position":[0.4,0.4,0],"size":[0.9,0.9,0.9],"color":"#64D2FF","finish":"glass","opacity":0.8,"label":"Lens","step":2}]}`

/** show_visual's arguments as an order for the drawing call, or null when they don't make one. */
export function toDrawingOrder(rawArguments: string): DrawingOrder | null {
  let args: Record<string, unknown>
  try {
    args = JSON.parse(rawArguments || '{}') as Record<string, unknown>
  } catch {
    return null
  }
  const kind = args['kind'] === 'scene' ? 'scene' : args['kind'] === 'diagram' ? 'diagram' : null
  const brief = typeof args['brief'] === 'string' ? args['brief'].trim().slice(0, MAX_BRIEF_LENGTH) : ''
  if (!kind || !brief) return null
  const steps = (Array.isArray(args['steps']) ? args['steps'] : [])
    .filter((step): step is string => typeof step === 'string' && step.trim().length > 0)
    .map((step) => step.trim().slice(0, 240))
    .slice(0, MAX_VISUAL_STEPS)
  const title = typeof args['title'] === 'string' ? args['title'].trim().slice(0, 120) : ''
  const say = typeof args['say'] === 'string' ? args['say'].trim().slice(0, MAX_SAY_LENGTH) : ''
  return { kind, title, steps, brief, say, changesPicture: args['changes_picture'] === true }
}

/** What the drawing model is asked: the order, and the picture on screen when this one changes it. */
export function drawingMessages(order: DrawingOrder, previous: VisualCard | null, guides: DrawingEnv['DRAWING_GUIDES'] = {}): Array<{ role: 'system' | 'user'; content: string }> {
  const lines = [
    `Title: ${order.title || '(none)'}`,
    'Captions, one per step:',
    ...(order.steps.length ? order.steps.map((step, index) => `${index + 1}. ${step}`) : ['(none: draw it all at once)']),
    `What to draw: ${order.brief}`
  ]
  if (previous && previous.kind === order.kind) {
    const drawing =
      previous.kind === 'diagram'
        ? previous.mermaid
          ? `\`\`\`mermaid\n${previous.mermaid}\n\`\`\``
          : previous.penrose
          ? JSON.stringify({
              pack: previous.penrose.pack,
              substance: previous.penrose.substance,
              ...(previous.penrose.variation ? { variation: previous.penrose.variation } : {}),
              ...(previous.penrose.stepTargets ? { stepTargets: previous.penrose.stepTargets } : {})
            })
          : previous.svg
        : JSON.stringify({ objects: previous.objects })
    lines.push(`The picture on their screen now, to change as asked. Keep everything the brief doesn't change:\n${drawing}`)
  }
  return [
    { role: 'system', content: order.kind === 'diagram' ? (guides.diagram ?? DIAGRAM_GUIDE) : (guides.scene ?? SCENE_GUIDE) },
    { role: 'user', content: lines.join('\n') }
  ]
}

/** The drawing so far (or finished) as a picture card, or null while there is nothing to draw yet. */
export function readDrawing(order: DrawingOrder, text: string, isFinished: boolean): VisualCard | null {
  const { kind, title, steps } = order
  if (kind === 'diagram') {
    // Mermaid is drawn as it is written, a whole line at a time (the app closes any group still open).
    if (/^\s*```mermaid\b/i.test(text)) {
      const written = isFinished ? text : text.slice(0, text.lastIndexOf('\n') + 1)
      return toVisualCard({ kind, title, steps, mermaid: written }, !isFinished)
    }
    const unfenced = text.trim().replace(/^```(?:json|svg|xml)?\s*/i, '').trimStart()
    const svgIndex = unfenced.search(/<svg[\s>]/i)
    const braceIndex = unfenced.indexOf('{')
    if (braceIndex >= 0 && (svgIndex < 0 || braceIndex < svgIndex)) {
      const jsonSlice = unfenced.slice(braceIndex).replace(/```\s*$/, '').trim()
      let parsed: Record<string, unknown> | null = null
      try {
        const value = JSON.parse(jsonSlice) as unknown
        if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>
      } catch {
        if (isFinished) parsed = parsePartialJson(jsonSlice)
      }
      if (!parsed) {
        return isFinished && svgIndex >= 0 ? toVisualCard({ kind, title, steps, svg: text }, false) : null
      }
      const hasPenroseKeys = 'pack' in parsed || 'substance' in parsed
      const penroseInput =
        parsed['penrose'] && typeof parsed['penrose'] === 'object'
          ? parsed['penrose']
          : hasPenroseKeys
            ? parsed
            : undefined
      const card = toVisualCard(
        {
          kind,
          title,
          steps,
          penrose: penroseInput,
          svg: typeof parsed['svg'] === 'string' ? parsed['svg'] : ''
        },
        !isFinished
      )
      if (card) return card
      return !hasPenroseKeys && isFinished && svgIndex >= 0 ? toVisualCard({ kind, title, steps, svg: text }, false) : null
    }
    return toVisualCard({ kind, title, steps, svg: text }, !isFinished)
  }
  const start = text.indexOf('{')
  const parsed = start >= 0 ? parsePartialJson(text.slice(start).replace(/```\s*$/, '')) : null
  return parsed ? toVisualCard({ kind, title, steps, objects: parsed['objects'] }, !isFinished) : null
}

/**
 * Drawing is the one call taught both protocols. It sends plain text and reads plain text
 * back, with no tools and nothing the app reads directly, so Claude can draw here without
 * the answering path - which streams tool calls in the chat-completions shape the app
 * depends on - having to change at all.
 */
const DRAWING_PROTOCOLS: readonly VisionProtocol[] = ['chat-completions', 'anthropic']

type DrawingMessage = ReturnType<typeof drawingMessages>[number]

/** A drawing stream that has started, or why it did not. */
type OpenedStream =
  /** `read` resolves with the tokens the drawing used, when the provider said. */
  | { ok: true; read: (onText: (piece: string) => void) => Promise<TokenCount | null> }
  | { ok: false; status: number | null; errorBody: string }

/**
 * Draws it with the first drawing model that answers, passing on each readable version while it streams.
 * Resolves with the finished picture, or the most it got before the stream ended; null if nothing was drawn.
 */
export async function drawPicture(order: DrawingOrder, previous: VisualCard | null, env: DrawingEnv, onSketch: (sketch: VisualCard) => void): Promise<VisualCard | null> {
  const listed = (env.DRAWING_MODEL || [env.VISION_MODEL, env.VISION_FALLBACK_MODEL ?? ''].join(','))
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean)
  // A backup counted in tokens per minute can't take a drawing's output allowance.
  const drawable = callableModels([...new Set(listed)], env, DRAWING_PROTOCOLS).filter((model) => !visionEndpoint(model, env)!.isTokenLimited)
  const models = await availableModels(env, drawable)
  const startedAt = Date.now()
  for (const model of models) {
    const endpoint = visionEndpoint(model, env, env.DRAWING_REASONING_EFFORT || env.VISION_REASONING_EFFORT)!
    const messages = drawingMessages(order, previous, env.DRAWING_GUIDES)
    const opened = endpoint.protocol === 'anthropic' ? await openClaudeStream(endpoint, messages) : await openChatCompletionStream(endpoint, messages)
    if (!opened.ok) {
      console.error(`drawing: ${model} failed: ${opened.status !== null ? `${opened.status} ${opened.errorBody.slice(0, 200)}` : 'no response in time'}`)
      if (opened.status === 429) await noteQuotaExhausted(env, model, opened.errorBody)
      if (opened.status !== null && !RETRYABLE_STATUSES.has(opened.status)) return null
      continue
    }
    const first = await readDrawingStream(opened, order, startedAt, onSketch)
    let picture = readDrawing(order, first.text, true)
    await recordTokens(env, order.kind, model, first.tokens)
    console.log(`drawing: ${order.kind} by ${model}, first text after ${first.firstTextMs ?? '-'} ms, done after ${Date.now() - startedAt} ms (${first.text.length} characters)${picture ? '' : ', unusable'}`)

    // A Penrose program the app can't compile would show as an error: the model gets one go at fixing it.
    const mistakes = compileMistakes(picture)
    if (mistakes.length > 0) {
      console.log(`drawing: ${model}'s Penrose program won't compile (${mistakes.join('; ')}); asked to fix it`)
      const fixing = repairMessages(messages, first.text, mistakes)
      const reopened = endpoint.protocol === 'anthropic' ? await openClaudeStream(endpoint, fixing) : await openChatCompletionStream(endpoint, fixing)
      if (reopened.ok) {
        const second = await readDrawingStream(reopened, order, startedAt, onSketch)
        await recordTokens(env, order.kind, model, second.tokens)
        const fixed = readDrawing(order, second.text, true)
        const stillWrong = compileMistakes(fixed)
        console.log(`drawing: fixed by ${model} after ${Date.now() - startedAt} ms${fixed ? (stillWrong.length ? `, still won't compile (${stillWrong.join('; ')})` : '') : ', unusable'}`)
        if (fixed) picture = fixed
      }
    }
    return picture
  }
  return null
}

/** Reads a drawing as it streams, passing on each readable version of it. */
async function readDrawingStream(
  opened: Extract<OpenedStream, { ok: true }>,
  order: DrawingOrder,
  startedAt: number,
  onSketch: (sketch: VisualCard) => void
): Promise<{ text: string; tokens: TokenCount | null; firstTextMs: number | null }> {
  let text = ''
  let sentAtMs = 0
  let sentLength = 0
  let firstTextMs: number | null = null
  const tokens = await opened.read((piece) => {
    text += piece
    firstTextMs ??= Date.now() - startedAt
    const now = Date.now()
    if (now - sentAtMs < SKETCH_INTERVAL_MS || text.length - sentLength < SKETCH_MIN_GROWTH) return
    const sketch = readDrawing(order, text, false)
    if (!sketch) return
    sentAtMs = now
    sentLength = text.length
    onSketch(sketch)
  })
  return { text, tokens, firstTextMs }
}

/** What would stop the app's Penrose compiler on this picture, checked against the pack's own vocabulary. */
export function compileMistakes(picture: VisualCard | null): string[] {
  if (!picture || picture.kind !== 'diagram' || !picture.penrose) return []
  return penroseMistakes(PENROSE_DOMAINS[picture.penrose.pack], picture.penrose.substance)
}

/**
 * The same order again, with what it sent and why it won't compile. A picture of how something works may come back
 * as a sketch instead, which is what the guide wanted for it in the first place.
 */
export function repairMessages(messages: DrawingMessage[], sent: string, mistakes: string[]): DrawingMessage[] {
  const request = messages.at(-1)!
  return [
    ...messages.slice(0, -1),
    {
      role: 'user',
      content: [
        request.content,
        '',
        'You answered this before with:',
        sent.trim(),
        '',
        "That Penrose program won't compile:",
        ...mistakes.map((mistake) => `- ${mistake}`),
        '',
        "Send the whole drawing again, fixed, using only this pack's types, constructors and predicates with the right argument types. If what is being explained is how something works rather than exact math, draw it as a MODE B whiteboard sketch (SVG) instead."
      ].join('\n')
    }
  ]
}

/** A chat-completions provider (Gemini, Groq): the request as it has always been sent. */
async function openChatCompletionStream(endpoint: VisionEndpoint, messages: DrawingMessage[]): Promise<OpenedStream> {
  const startTimeout = new AbortController()
  const startTimer = setTimeout(() => startTimeout.abort(), DRAWING_START_TIMEOUT_MS)
  const response = await fetch(endpoint.url, {
    method: 'POST',
    signal: startTimeout.signal,
    headers: { authorization: `Bearer ${endpoint.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: endpoint.model,
      messages,
      stream: true,
      ...STREAM_USAGE_OPTION,
      max_tokens: MAX_DRAWING_TOKENS,
      ...(endpoint.reasoningEffort ? { reasoning_effort: endpoint.reasoningEffort } : {})
    })
  }).catch(() => null)
  clearTimeout(startTimer)
  if (!response?.ok || !response.body) {
    return { ok: false, status: response ? response.status : null, errorBody: response ? await response.text() : '' }
  }
  const body = response.body
  return { ok: true, read: (onText) => readStreamedText(body, onText) }
}

/** Claude takes its system prompt on its own, outside the conversation. */
export function splitSystemPrompt(messages: readonly DrawingMessage[]): { system: string; messages: Array<{ role: 'user'; content: string }> } {
  return {
    system: messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n'),
    messages: messages.filter((message) => message.role === 'user').map((message) => ({ role: 'user' as const, content: message.content }))
  }
}

/**
 * Claude, through its own SDK. The start timeout means the same thing it does for the others:
 * a model that has not begun answering in time is given up on for the next one, and once it
 * has begun the timer is cleared, so a long drawing is never cut off part way.
 */
async function openClaudeStream(endpoint: VisionEndpoint, drawing: DrawingMessage[]): Promise<OpenedStream> {
  const { system, messages } = splitSystemPrompt(drawing)
  // No retries of its own: a model that is out of quota or failing is answered by moving on to
  // the next one at once, as for every other provider, not by waiting through a backoff first.
  const claude = new Anthropic({ apiKey: endpoint.apiKey, maxRetries: 0 })
  const withFallbacks = MODELS_WITH_DEFAULT_FALLBACKS.has(endpoint.model)
  const startTimeout = new AbortController()
  const startTimer = setTimeout(() => startTimeout.abort(), DRAWING_START_TIMEOUT_MS)
  const stream = claude.beta.messages.stream(
    {
      model: endpoint.model,
      max_tokens: MAX_DRAWING_TOKENS,
      ...(system ? { system } : {}),
      messages,
      ...(endpoint.reasoningEffort ? { output_config: { effort: endpoint.reasoningEffort } } : {}),
      // A declined drawing is re-run on another model inside the same call rather than coming back empty.
      ...(withFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {})
    } as Anthropic.Beta.MessageCreateParamsStreaming,
    { signal: startTimeout.signal }
  )
  const events = stream[Symbol.asyncIterator]()
  let first: Awaited<ReturnType<typeof events.next>>
  try {
    first = await events.next()
  } catch (error) {
    clearTimeout(startTimer)
    if (error instanceof Anthropic.APIError && typeof error.status === 'number') {
      return { ok: false, status: error.status, errorBody: error.message }
    }
    return { ok: false, status: null, errorBody: '' }
  }
  clearTimeout(startTimer)
  // Only the drawing's own words. Thinking arrives as deltas of another kind and is left out,
  // so a model that reasons before it draws never puts its reasoning into the picture.
  const emit = (result: typeof first, onText: (piece: string) => void): void => {
    if (result.done) return
    const event = result.value
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text)
  }
  return {
    ok: true,
    read: async (onText) => {
      emit(first, onText)
      try {
        for (;;) {
          const next = await events.next()
          if (next.done) break
          emit(next, onText)
        }
      } catch (error) {
        // The stream broke off part way: what was drawn so far is still used, as for any other model.
        console.error(`drawing: ${endpoint.model} stopped early: ${error instanceof Error ? error.message : String(error)}`)
      }
      const message = await stream.finalMessage().catch(() => null)
      return message ? usageOf({ usage: claudeUsage(message.usage) }) : null
    }
  }
}

/** The text of a streamed chat completion, piece by piece. */
async function readStreamedText(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<TokenCount | null> {
  let tokens: TokenCount | null = null
  const reader = body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
    if (done) break
    buffered += value
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue
      try {
        const chunk = JSON.parse(line.slice(5)) as { choices?: Array<{ delta?: { content?: string | null } }> }
        tokens = usageOf(chunk) ?? tokens
        const content = chunk.choices?.[0]?.delta?.content
        if (content) onText(content)
      } catch {
        // A keep-alive or a line we don't need.
      }
    }
  }
  return tokens
}
