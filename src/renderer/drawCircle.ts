import {
  appendTrailPoint,
  boundingBox,
  growTo,
  HOVER_TAIL_MAX_AGE_MS,
  maybeSpawnSparks,
  pruneTrail,
  stepSparks,
  TAIL_MAX_AGE_MS,
  traceSmoothPath,
  type Spark,
  type TrailPoint
} from './circleTrail'
import { isMotionReduced } from './motion'
import { clearScreenMarks, showScreenMark } from './screenMarks'
import { createCircleToAskMachine, type CircleArea } from '../shared/appStateMachines'

/**
 * Circle to ask. While the pen is armed (main arms it while Control+Option are held, or for one
 * stroke from the silent pill) the overlay catches the mouse and renders a luminous pen nib with a
 * tapered comet tail as you move and circle. When the stroke ends it settles into one of Wiser's
 * hand-drawn rings round what you circled, and main crops & sends that exact region.
 */

/** A drag shorter than this is a click; longer, the server is told to wait for the crop. Matches MIN_STROKE_LENGTH_POINTS in main. */
const ANNOUNCE_AFTER_PX = 30
/** Points closer than this add nothing to the line. */
const MIN_POINT_SPACING_PX = 2
/** The ring round a tiny or flat stroke is at least this big, as in main's crop (circleToAsk.ts). */
const MIN_RING_PX = 32
/**
 * Circling with no button held. The trail follows the cursor whenever the pen is out, so a loop drawn
 * that way looks exactly like drawing and people draw it: the path is kept here and watched for the
 * moment it crosses itself, and that loop is the ring. Holding the button still works and is still the
 * surer way; this is for the hand that doesn't think to.
 */
const HOVER_PATH_MAX_POINTS = 600
/** Half a turn of the cursor: a loop is on its way, so the server is told to hold the question for it. */
const HOVER_TURN_TO_ANNOUNCE = Math.PI
/**
 * Below this a crossing is a wiggle, not a loop drawn round something. Real circles round a bookmark
 * measured 198-338 px; the wiggles thrown off mid-gesture measured 60-95, so the line sits between.
 */
const HOVER_LOOP_MIN_PX = 150
/** And a ring has to be wide and tall enough to hold anything: a 38x32 sliver is not a circle. */
const HOVER_RING_MIN_SIDE_PX = 40
/**
 * A hand rarely closes a loop exactly: it comes back alongside where it started and stops. Within
 * this far of the earlier path, after nearly two full turns, counts as closed.
 */
const HOVER_CLOSE_ENOUGH_PX = 26
const HOVER_TURN_TO_CLOSE = Math.PI * 1.6
/** Points this recent are the line you are on, not a part of the loop to close against. */
const HOVER_RECENT_POINTS = 8
const SETTLE_MS = 280
/**
 * Your ink. Wiser answers in marker yellow (overlay.css), and the two must never be taken for each
 * other: a ring you did not draw is Wiser's guess at what you meant, and it has to look like one.
 */
const YOUR_INK = '143, 227, 255'
const YOUR_INK_DEEP = '96, 206, 255'
const MAX_SPARKS = 18

const drawCanvas = document.getElementById('draw-layer') as HTMLCanvasElement
const drawingContext = drawCanvas.getContext('2d') as CanvasRenderingContext2D

interface SettlingStroke {
  points: TrailPoint[]
  startedAt: number
}

let isArmed = false
let isOneStroke = false
let isDrawing = false
let strokePoints: TrailPoint[] = []
let hoverTrail: TrailPoint[] = []
/** The cursor's path while the pen is out and no button is down, kept to find a closed loop in. */
let hoverPath: TrailPoint[] = []
let hoverTurn = 0
let kinksCut = 0
/** One ring per press: a hand circling on keeps closing new loops, and each one would send a crop. */
let hasDrawnARing = false
let settlingStrokes: SettlingStroke[] = []
let sparks: Spark[] = []
let pointerPos: { x: number; y: number } | null = null
let length = 0
let hasAnnounced = false
let strokesDrawn = 0
let animationFrameId: number | null = null
let lastFrameAt: number | null = null
let watchdogTimer: ReturnType<typeof setTimeout> | null = null
const PEN_WATCHDOG_MS = 60_000

function resetWatchdog(): void {
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer)
    watchdogTimer = null
  }
}

function startWatchdog(): void {
  resetWatchdog()
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null
    notePen('the pen was armed for too long; watchdog expired')
    if (circleMachine.can({ type: 'WATCHDOG_EXPIRED' })) {
      circleMachine.send({ type: 'WATCHDOG_EXPIRED' })
    }
  }, PEN_WATCHDOG_MS)
}

export const circleMachine = createCircleToAskMachine({
  onEnableOverlayCapture: () => {
    isArmed = true
    drawCanvas.classList.add('is-armed')
    startWatchdog()
    ensureAnimating()
  },
  onDisableOverlayCapture: () => {
    putThePenAway()
  },
  onRingSettled: (area: CircleArea, length: number) => {
    resetWatchdog()
    markTheRing(area)
    window.wiser.reportCircle({ phase: 'done', stroke: { ...area, length } })
    hasAnnounced = false
    ensureAnimating()
  },
  onWatchdogTimeout: () => {
    notePen('circle watchdog timed out')
  }
})

function sizeCanvasForDisplay(): void {
  const pixelRatio = Math.min(3, window.devicePixelRatio || 1)
  drawCanvas.width = Math.round(window.innerWidth * pixelRatio)
  drawCanvas.height = Math.round(window.innerHeight * pixelRatio)
  drawingContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
}

sizeCanvasForDisplay()
window.addEventListener('resize', sizeCanvasForDisplay)

/** One short line to the app's log about what the pen sees, once per arming for the pointer ones (a ring that never arrives is found from these). */
let hasNotedEnter = false
let hasNotedHover = false
const notePen = (text: string): void => window.wiser.notePen(text)

window.wiser.onDrawState(({ active, once }) => {
  if (active) {
    hasNotedEnter = false
    hasNotedHover = false
    notePen(`the overlay got the pen (${window.innerWidth}x${window.innerHeight} points)`)
    isOneStroke = once
    if (circleMachine.getState().status === 'timed_out') {
      circleMachine.send({ type: 'RESET' })
    } else if (circleMachine.getState().status !== 'disarmed') {
      circleMachine.send({ type: 'DISARM' })
    }
    circleMachine.send({ type: 'ARM', mode: once ? 'once' : 'active' })
  } else {
    // Put away mid-stroke (the keys were let go): the stroke ends where it is.
    if (isDrawing) finishStroke()
    pointerPos = null
    forgetHoverPath()
    if (circleMachine.can({ type: 'DISARM' })) {
      circleMachine.send({ type: 'DISARM' })
    }
  }
  isArmed = active
  isOneStroke = once
  drawCanvas.classList.toggle('is-armed', active)
  ensureAnimating()
})

drawCanvas.addEventListener('pointerenter', (event) => {
  if (!isArmed || isDrawing) return
  if (!hasNotedEnter) {
    hasNotedEnter = true
    notePen('the pointer reached the overlay')
  }
  pointerPos = { x: event.clientX, y: event.clientY }
  ensureAnimating()
})

drawCanvas.addEventListener('pointerdown', (event) => {
  if (!isArmed) return notePen('a button went down on the overlay, but the pen was not armed')
  if (circleMachine.getState().status === 'settling_ring') return
  notePen(`button down (button ${event.button}, control ${event.ctrlKey ? 'held' : 'not held'})`)
  event.preventDefault()
  drawCanvas.setPointerCapture(event.pointerId)
  // The new ring replaces the last one.
  clearScreenMarks()
  const now = performance.now()
  pointerPos = { x: event.clientX, y: event.clientY }
  hoverTrail = []
  strokePoints = [{ x: event.clientX, y: event.clientY, at: now }]
  length = 0
  // Whatever the hover path had promised the server, this stroke is what answers it.
  hoverPath = []
  hoverTurn = 0
  kinksCut = 0
  hasDrawnARing = false
  isDrawing = true
  if (circleMachine.can({ type: 'POINTER_DOWN', x: event.clientX, y: event.clientY })) {
    circleMachine.send({ type: 'POINTER_DOWN', x: event.clientX, y: event.clientY })
  }
  ensureAnimating()
})

drawCanvas.addEventListener('pointermove', (event) => {
  if (!isArmed && !isDrawing) return
  const now = performance.now()
  const point: TrailPoint = { x: event.clientX, y: event.clientY, at: now }
  pointerPos = { x: point.x, y: point.y }

  if (!isDrawing) {
    if (!hasNotedHover) {
      hasNotedHover = true
      notePen(`the pointer is moving over the overlay, button ${event.buttons ? 'down but no stroke began' : 'not pressed'}`)
    }
    if (!isMotionReduced()) {
      appendTrailPoint(hoverTrail, point, MIN_POINT_SPACING_PX)
      hoverTrail = pruneTrail(hoverTrail, now, HOVER_TAIL_MAX_AGE_MS)
      ensureAnimating()
    }
    if (isArmed) watchForALoop(point)
    return
  }

  const previous = strokePoints[strokePoints.length - 1]
  const { added, distance } = appendTrailPoint(strokePoints, point, MIN_POINT_SPACING_PX)
  if (!added) return
  length += distance
  if (previous && !isMotionReduced()) {
    maybeSpawnSparks(sparks, previous, point, now, MAX_SPARKS)
  }
  let turnDelta: number | undefined
  if (strokePoints.length >= 3) {
    turnDelta = turnBetween(strokePoints[strokePoints.length - 3]!, strokePoints[strokePoints.length - 2]!, strokePoints[strokePoints.length - 1]!)
  }
  if (circleMachine.can({ type: 'POINTER_MOVE', x: point.x, y: point.y, turnDelta })) {
    circleMachine.send({ type: 'POINTER_MOVE', x: point.x, y: point.y, turnDelta })
  }
  if (!hasAnnounced && length >= ANNOUNCE_AFTER_PX) {
    hasAnnounced = true
    window.wiser.reportCircle({ phase: 'drawing' })
  }
  ensureAnimating()
})

drawCanvas.addEventListener('pointerup', finishStroke)
drawCanvas.addEventListener('pointercancel', () => {
  if (isDrawing) notePen('the system cancelled the stroke')
  finishStroke()
})
drawCanvas.addEventListener('pointerleave', () => {
  if (!isDrawing) pointerPos = null
})
// Control-click is a right click on a Mac: no menu, it is a pen stroke here.
drawCanvas.addEventListener('contextmenu', (event) => event.preventDefault())

/**
 * Follows the cursor while the pen is out and nothing is pressed. When the path crosses itself, the
 * part from the crossing onwards is a loop the hand drew, and it becomes the ring.
 */
function watchForALoop(point: TrailPoint): void {
  if (hasDrawnARing || circleMachine.getState().status === 'settling_ring') return
  const { added } = appendTrailPoint(hoverPath, point, MIN_POINT_SPACING_PX)
  if (!added) return
  if (hoverPath.length > HOVER_PATH_MAX_POINTS) hoverPath.splice(0, hoverPath.length - HOVER_PATH_MAX_POINTS)

  const count = hoverPath.length
  if (count >= 3) hoverTurn += turnBetween(hoverPath[count - 3]!, hoverPath[count - 2]!, hoverPath[count - 1]!)
  // Half a turn in: tell the server a crop is coming, so the question waits for it rather than
  // being answered from the whole screen. A loop that never closes is taken back when the pen goes away.
  if (!hasAnnounced && hoverTurn >= HOVER_TURN_TO_ANNOUNCE) {
    hasAnnounced = true
    notePen('a loop is taking shape with no button held')
    window.wiser.reportCircle({ phase: 'drawing' })
  }

  const found = closedLoopIn(hoverPath)
  if (found) closeHoverLoop(found.from, found.loop)
}

/** How far the line turns at `middle`, in radians, whichever way it bends. */
function turnBetween(before: TrailPoint, middle: TrailPoint, after: TrailPoint): number {
  const turn = Math.atan2(after.y - middle.y, after.x - middle.x) - Math.atan2(middle.y - before.y, middle.x - before.x)
  return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))
}

/** Where two segments cross, or null. */
function crossingOf(a: TrailPoint, b: TrailPoint, c: TrailPoint, d: TrailPoint): { x: number; y: number } | null {
  const abX = b.x - a.x
  const abY = b.y - a.y
  const cdX = d.x - c.x
  const cdY = d.y - c.y
  const denominator = abX * cdY - abY * cdX
  if (denominator === 0) return null
  const alongAb = ((c.x - a.x) * cdY - (c.y - a.y) * cdX) / denominator
  const alongCd = ((c.x - a.x) * abY - (c.y - a.y) * abX) / denominator
  if (alongAb < 0 || alongAb > 1 || alongCd < 0 || alongCd > 1) return null
  return { x: a.x + abX * alongAb, y: a.y + abY * alongAb }
}

/**
 * The newest step, against everything before it: the first crossing closes a loop. Failing a crossing,
 * a hand that has turned nearly twice round and come back alongside where it started has closed one
 * too, and means to have.
 */
function closedLoopIn(path: TrailPoint[]): { from: number; loop: TrailPoint[] } | null {
  if (path.length < 6) return null
  const end = path[path.length - 1]!
  const before = path[path.length - 2]!
  for (let index = 0; index < path.length - 3; index += 1) {
    const crossing = crossingOf(path[index]!, path[index + 1]!, before, end)
    if (!crossing) continue
    const at = end.at
    return { from: index, loop: [{ ...crossing, at }, ...path.slice(index + 1), { ...crossing, at }] }
  }
  if (hoverTurn < HOVER_TURN_TO_CLOSE) return null
  for (let index = 0; index < path.length - HOVER_RECENT_POINTS; index += 1) {
    const candidate = path[index]!
    if (Math.hypot(end.x - candidate.x, end.y - candidate.y) > HOVER_CLOSE_ENOUGH_PX) continue
    return { from: index, loop: [...path.slice(index), { ...candidate, at: end.at }] }
  }
  return null
}

/** A loop drawn with no button held, treated exactly as a finished stroke would be. */
function closeHoverLoop(from: number, loop: TrailPoint[]): void {
  let drawn = 0
  for (let index = 1; index < loop.length; index += 1) {
    drawn += Math.hypot(loop[index]!.x - loop[index - 1]!.x, loop[index]!.y - loop[index - 1]!.y)
  }
  const around = boundingBox(loop)
  const isBigEnough = drawn >= HOVER_LOOP_MIN_PX && around.right - around.left >= HOVER_RING_MIN_SIDE_PX && around.bottom - around.top >= HOVER_RING_MIN_SIDE_PX
  if (!isBigEnough) {
    // A kink in the line, not a ring: take the kink out and let the circle being drawn carry on.
    // (Clearing the whole path here is what stopped real circles closing: every wobble wiped them.)
    const here = hoverPath[hoverPath.length - 1]!
    hoverPath = [...hoverPath.slice(0, from + 1), here]
    kinksCut += 1
    if (kinksCut === 1) notePen(`a kink in the line, cut out so the circle can carry on (${Math.round(drawn)} px)`)
    return
  }
  hoverPath = []
  hoverTurn = 0
  kinksCut = 0
  hasDrawnARing = true

  notePen(`a ring closed with no button held (${Math.round(drawn)} px)`)
  if (!hasAnnounced) {
    hasAnnounced = true
    window.wiser.reportCircle({ phase: 'drawing' })
  }
  clearScreenMarks()
  settlingStrokes.push({ points: loop, startedAt: performance.now() })
  if (circleMachine.can({ type: 'LOOP_DETECTED', area: around, strokeLength: drawn })) {
    circleMachine.send({ type: 'LOOP_DETECTED', area: around, strokeLength: drawn })
  } else {
    markTheRing(around)
    window.wiser.reportCircle({ phase: 'done', stroke: { ...around, length: drawn } })
    hasAnnounced = false
    ensureAnimating()
  }
  if (isOneStroke) putThePenAway()
}

/**
 * The keys were let go. A hand that went most of the way round and stopped meant the circle it drew,
 * so that path becomes the ring rather than being thrown away; only a path that never turned far
 * enough is given back, and then the question is answered without a ring.
 */
function forgetHoverPath(): void {
  const path = hoverPath
  const turned = hoverTurn
  hoverPath = []
  hoverTurn = 0
  kinksCut = 0
  if (isDrawing || hasDrawnARing || circleMachine.getState().status === 'settling_ring') {
    hasDrawnARing = false
    return
  }
  hasDrawnARing = false
  if (turned >= HOVER_TURN_TO_CLOSE && path.length > 2) {
    let drawn = 0
    for (let index = 1; index < path.length; index += 1) {
      drawn += Math.hypot(path[index]!.x - path[index - 1]!.x, path[index]!.y - path[index - 1]!.y)
    }
    const box = boundingBox(path)
    if (drawn >= HOVER_LOOP_MIN_PX && box.right - box.left >= MIN_RING_PX && box.bottom - box.top >= MIN_RING_PX) {
      notePen(`the keys went up round an open loop, taken as the ring (${Math.round(drawn)} px)`)
      if (!hasAnnounced) {
        hasAnnounced = true
        window.wiser.reportCircle({ phase: 'drawing' })
      }
      clearScreenMarks()
      settlingStrokes.push({ points: path, startedAt: performance.now() })
      hasDrawnARing = true
      if (circleMachine.can({ type: 'LOOP_DETECTED', area: box, strokeLength: drawn })) {
        circleMachine.send({ type: 'LOOP_DETECTED', area: box, strokeLength: drawn })
      } else {
        markTheRing(box)
        window.wiser.reportCircle({ phase: 'done', stroke: { ...box, length: drawn } })
        hasAnnounced = false
        ensureAnimating()
      }
      return
    }
  }
  if (!hasAnnounced) return
  hasAnnounced = false
  notePen('the line never came round far enough to be a ring, so the question is answered without one')
  window.wiser.reportCircle({ phase: 'done', stroke: null })
}

function putThePenAway(): void {
  // Put away in time: its watchdog has nothing to catch (left running, it logged "armed for too long" a minute later).
  resetWatchdog()
  isArmed = false
  pointerPos = null
  drawCanvas.classList.remove('is-armed')
}

/** The ring Wiser draws round what you circled: your own ink, not the marker it answers in. */
function markTheRing(box: { left: number; top: number; right: number; bottom: number }): void {
  strokesDrawn += 1
  const ring = growTo(box, MIN_RING_PX)
  showScreenMark({
    kind: 'mark',
    index: strokesDrawn,
    markKind: 'circle',
    label: '',
    tone: 'yours',
    x: ring.left,
    y: ring.top,
    width: ring.right - ring.left,
    height: ring.bottom - ring.top
  })
}

function finishStroke(): void {
  if (!isDrawing) return
  isDrawing = false
  notePen(`lifted after ${Math.round(length)} px${length >= ANNOUNCE_AFTER_PX ? '' : ' (too short for a ring: a click)'}`)
  const now = performance.now()
  const finishedPoints = strokePoints
  strokePoints = []

  const box = boundingBox(finishedPoints)
  const isCircleSelection = hasAnnounced && length >= ANNOUNCE_AFTER_PX
  if (finishedPoints.length > 1) {
    settlingStrokes.push({ points: finishedPoints, startedAt: now })
  }
  ensureAnimating()

  if (!isCircleSelection) {
    if (circleMachine.can({ type: 'POINTER_UP' })) {
      circleMachine.send({ type: 'POINTER_UP' })
    }
    if (hasAnnounced) window.wiser.reportCircle({ phase: 'done', stroke: null })
    hasAnnounced = false
    return
  }

  hasDrawnARing = true
  if (circleMachine.can({ type: 'LOOP_DETECTED', area: box, strokeLength: length })) {
    circleMachine.send({ type: 'LOOP_DETECTED', area: box, strokeLength: length })
  } else {
    markTheRing(box)
    window.wiser.reportCircle({ phase: 'done', stroke: { ...box, length } })
    hasAnnounced = false
    ensureAnimating()
  }

  // One stroke from the silent pill: the pen is put away at once, so they can scroll or switch again.
  if (isOneStroke) putThePenAway()
}

function ensureAnimating(): void {
  if (animationFrameId !== null) return
  lastFrameAt = null
  animationFrameId = requestAnimationFrame(renderFrame)
}

function renderFrame(now: number): void {
  const dtSeconds = lastFrameAt === null ? 1 / 60 : Math.min(0.05, (now - lastFrameAt) / 1000)
  lastFrameAt = now

  const hadSettling = settlingStrokes.length > 0
  hoverTrail = pruneTrail(hoverTrail, now, HOVER_TAIL_MAX_AGE_MS)
  settlingStrokes = settlingStrokes.filter((stroke) => now - stroke.startedAt < SETTLE_MS)
  sparks = stepSparks(sparks, dtSeconds, now)

  if (hadSettling && settlingStrokes.length === 0) {
    if (circleMachine.can({ type: 'SETTLING_COMPLETE' })) {
      circleMachine.send({ type: 'SETTLING_COMPLETE' })
    }
  }

  drawingContext.clearRect(0, 0, window.innerWidth, window.innerHeight)

  const reduced = isMotionReduced()

  // 1. Settling strokes fading smoothly into the settled marker ring.
  for (const stroke of settlingStrokes) {
    const progress = (now - stroke.startedAt) / SETTLE_MS
    const alpha = Math.max(0, 1 - progress)
    drawPersistentStroke(drawingContext, stroke.points, alpha * alpha, 1 - progress * 0.25)
  }

  // 2. Armed hover comet tail (instant tactile trace as soon as Control+Option is held and cursor moves).
  if (!isDrawing && !reduced && hoverTrail.length > 1) {
    drawCometTail(drawingContext, hoverTrail, now, HOVER_TAIL_MAX_AGE_MS, 0.72, 0.75)
  }

  // 3. Active circled stroke + vibrant comet tail at the pen tip.
  if (isDrawing && strokePoints.length > 0) {
    const lockedBoost = hasAnnounced ? 1 : 0.85
    drawPersistentStroke(drawingContext, strokePoints, lockedBoost, 1)
    if (!reduced) {
      const tailPoints = pruneTrail(strokePoints, now, TAIL_MAX_AGE_MS)
      if (tailPoints.length > 1) {
        drawCometTail(drawingContext, tailPoints, now, TAIL_MAX_AGE_MS, 1, 1.15)
      }
    }
  }

  // 4. Trailing ink embers on fast sweeps.
  if (!reduced && sparks.length > 0) {
    drawSparks(drawingContext, sparks, now)
  }

  // 5. Glowing pen nib centered on the active tip.
  const nibPoint = isDrawing ? strokePoints[strokePoints.length - 1] ?? pointerPos : pointerPos
  if ((isArmed || isDrawing) && nibPoint) {
    drawPenNib(drawingContext, nibPoint.x, nibPoint.y, now, isDrawing, reduced)
  }

  const stillNeeded =
    isArmed ||
    isDrawing ||
    hoverTrail.length > 0 ||
    settlingStrokes.length > 0 ||
    sparks.length > 0 ||
    circleMachine.getState().status === 'settling_ring'
  if (stillNeeded) {
    animationFrameId = requestAnimationFrame(renderFrame)
  } else {
    animationFrameId = null
  }
}

/** Draws the persistent circled ink ribbon with dark contrast edge + golden glow + warm core. */
function drawPersistentStroke(context: CanvasRenderingContext2D, points: readonly TrailPoint[], alpha: number, widthScale: number): void {
  if (points.length === 0 || alpha <= 0.01) return
  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'

  traceSmoothPath(context, points)
  context.strokeStyle = `rgba(18, 14, 8, ${(0.38 * alpha).toFixed(3)})`
  context.lineWidth = 6.8 * widthScale
  context.stroke()

  context.shadowColor = `rgba(${YOUR_INK}, ${(0.55 * alpha).toFixed(3)})`
  context.shadowBlur = 10
  context.strokeStyle = `rgba(${YOUR_INK}, ${(0.95 * alpha).toFixed(3)})`
  context.lineWidth = 4 * widthScale
  context.stroke()

  context.shadowBlur = 0
  context.strokeStyle = `rgba(236, 250, 255, ${(0.68 * alpha).toFixed(3)})`
  context.lineWidth = 1.4 * widthScale
  context.stroke()
  context.restore()
}

/** Draws a fluid tapered luminous comet tail trailing behind the active pen tip. */
function drawCometTail(
  context: CanvasRenderingContext2D,
  points: readonly TrailPoint[],
  now: number,
  maxAgeMs: number,
  alphaScale: number,
  widthScale: number
): void {
  if (points.length < 2) return
  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'

  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!
    const end = points[index]!
    const ageProgress = Math.max(0, 1 - (now - end.at) / maxAgeMs)
    const orderProgress = index / (points.length - 1)
    const strength = ageProgress * (0.35 + 0.65 * orderProgress)
    if (strength <= 0.01) continue
    const eased = strength * strength * (3 - 2 * strength)

    // Soft outer amber aura.
    context.beginPath()
    context.moveTo(start.x, start.y)
    context.lineTo(end.x, end.y)
    context.strokeStyle = `rgba(${YOUR_INK_DEEP}, ${(0.34 * eased * alphaScale).toFixed(3)})`
    context.lineWidth = (1.5 + 8.5 * eased) * widthScale
    context.stroke()

    // Crisp bright warm-white inner filament.
    context.beginPath()
    context.moveTo(start.x, start.y)
    context.lineTo(end.x, end.y)
    context.strokeStyle = `rgba(240, 251, 255, ${(0.9 * eased * alphaScale).toFixed(3)})`
    context.lineWidth = (0.6 + 3.4 * eased) * widthScale
    context.stroke()
  }
  context.restore()
}

function drawSparks(context: CanvasRenderingContext2D, activeSparks: readonly Spark[], now: number): void {
  context.save()
  for (const spark of activeSparks) {
    const life = Math.max(0, 1 - (now - spark.bornAt) / spark.lifeMs)
    const alpha = life * life
    if (alpha <= 0.02) continue
    context.fillStyle = `rgba(214, 243, 255, ${(0.85 * alpha).toFixed(3)})`
    context.beginPath()
    context.arc(spark.x, spark.y, spark.size * (0.4 + 0.6 * life), 0, Math.PI * 2)
    context.fill()
  }
  context.restore()
}

function drawPenNib(context: CanvasRenderingContext2D, x: number, y: number, now: number, drawing: boolean, reduced: boolean): void {
  const pulse = reduced ? 1 : 1 + 0.09 * Math.sin(now * 0.009)
  const auraRadius = (drawing ? 18 : 13) * pulse
  const coreRadius = drawing ? 3.8 : 2.8

  context.save()
  const glow = context.createRadialGradient(x, y, 0, x, y, auraRadius)
  glow.addColorStop(0, drawing ? 'rgba(240, 252, 255, 0.95)' : 'rgba(228, 246, 255, 0.72)')
  glow.addColorStop(0.35, drawing ? `rgba(${YOUR_INK}, 0.55)` : `rgba(${YOUR_INK}, 0.34)`)
  glow.addColorStop(1, `rgba(${YOUR_INK}, 0)`)
  context.fillStyle = glow
  context.beginPath()
  context.arc(x, y, auraRadius, 0, Math.PI * 2)
  context.fill()

  context.fillStyle = '#f4fdff'
  context.strokeStyle = 'rgba(18, 14, 8, 0.55)'
  context.lineWidth = 1.2
  context.beginPath()
  context.arc(x, y, coreRadius, 0, Math.PI * 2)
  context.fill()
  context.stroke()
  context.restore()
}
