import './theme'
import type { BuddyTone, OverlayState, ScreenMarkOverlayEvent, VoiceLevel, WiserOverlayBridge } from '../shared/ipc'
import { showAnswerCard } from './answerCard'
import { hoveredCardRect, provideCursorPresence, type Rect } from './cursorPresence'
import './drawCircle'
import { choosePointingSpot, COMPANION_RADIUS_PX, Companion, type CompanionInput, drawCompanion } from './companion'
import { isMotionReduced, onMotionChange, setMotionPreference } from './motion'
import { endGuide, mountGuide, showGuide } from './guideSpotlight'
import { clearScreenMarks, showScreenMark, whenClearRequested } from './screenMarks'
import { aimPointer, hidePointer, pressPointer } from './screenPointer'
import { followLevel, Spring } from './springs'
import { arcPoint, easeInOut, notchOnThisDisplay, sizeOnTheWayHome, type Point } from './notchFlight'
import { letGoOfCardParts, pointAtCardPart, setPartAsker } from './visualCard'

declare global {
  interface Window {
    wiser: WiserOverlayBridge
  }
}

/**
 * The companion at the cursor (src/renderer/companion.ts draws it). It glides after the
 * cursor on a spring and pops in on the keypress, leaning into the way it moves. Its
 * capsule morphs with the moment: a pulsing dot swelling with the user's voice while it
 * listens, bobbing dots while it thinks, bars dancing with Wiser's voice while it speaks;
 * at rest it blinks now and then, glances about, and looks toward the cursor. It flies off
 * to point at what the answer is about, steps aside when the pointer reaches a card, and
 * shakes once on errors. A red dot on its end means the answer has seen the screen. The
 * animation loop only runs while it's on screen.
 */

/** Must match --buddy-canvas-size in overlay.css: room round the capsule (at its widest) for its shadow and its pop. */
const BUDDY_CANVAS_SIZE_PX = 112
/** The capsule's centre sits this far right of and below the cursor tip (flipped near screen edges). */
const OFFSET_FROM_CURSOR = { x: 46, y: 34 }
const EDGE_MARGIN_PX = 8
const ESTIMATED_CAPTION_WIDTH_PX = 180
/** If no level arrives for this long, treat the speaker as silent. */
const VOICE_LEVEL_STALE_AFTER_MS = 250
const POINTING_FLIGHT_MS = 640
/** Out of the notch to the cursor when they ask, and back into it when the answer is over. */
const LAUNCH_MS = 480
const HOMECOMING_MS = 560
/** Moving the mouse this far means "I've got it": the companion comes back to the cursor. */
const POINTING_RELEASE_DISTANCE_PX = 90
/** Between the companion and a card the pointer is on, and how far down the card's side it waits. */
const CARD_DOCK_GAP_PX = 12
const CARD_DOCK_DROP_PX = 34
/** Cursor faster than this (px/s): they're doing precise or quick work, so the companion fades out of the way. */
const FAST_CURSOR_PX_PER_SECOND = 1_400
const FADED_WHILE_FAST = 0.2
/** Where the companion parks, from the bottom-right corner, while they're in another app. */
const PARKED_INSET_PX = 56
const BLINK_MS = 190
/** After the cursor rests this long, the companion stops watching it and looks about. */
const GLANCE_AFTER_STILL_MS = 900
/** The capture toast stays this brief moment, then disappears cleanly. */
const FRAME_NOTE_MS = 1_500

const buddyElement = document.getElementById('buddy') as HTMLDivElement
const companionCanvas = buddyElement.querySelector('.buddy__canvas') as HTMLCanvasElement
const captionElement = buddyElement.querySelector('.buddy__caption') as HTMLSpanElement
const screenFrame = document.getElementById('screen-frame') as HTMLDivElement
const drawingContext = companionCanvas.getContext('2d') as CanvasRenderingContext2D

let prefersReducedMotion = isMotionReduced()

// Position: critically damped, so it follows the cursor closely with no wobble.
const positionX = new Spring(0, 700, 1)
const positionY = new Spring(0, 700, 1)
// Presence: slightly underdamped for a small pop on wake (none with reduced motion).
let presenceScale = createPresenceSpring()
// The capsule's own shape (its width, its pips, its lean) is a set of springs of its own: see companion.ts.
const companion = new Companion()

let currentTone: BuddyTone = 'waking'
/** The red dot: shown while this answer has seen the screen. */
let isLooking = false
let displayedVoiceLevel = 0
/** Where it was last frame, to know how fast it is moving (it leans into that). */
let lastPosition: { x: number; y: number } | null = null
let errorShakeStartedAt: number | null = null
let blink: { startedAt: number; timesLeft: number } | null = null
let nextBlinkAt = 0
let nextGlanceAt = 0
let glance: [number, number] = [0, 0]
let latestCursor = { x: 0, y: 0 }
let cursorMovedAt = 0
/** The user's choice in the tray: full, subtle or faint. */
let preferredOpacity = 1
let cursorSpeed = 0
let lastCursorSample: { x: number; y: number; at: number } | null = null
let displayedOpacity = 1
/** Set while they're in another app during an answer: the companion parks in the corner with this label. */
let awayLabel: string | null = null

interface PointingFlight {
  fromX: number
  fromY: number
  controlX: number
  controlY: number
  toX: number
  toY: number
  startedAt: number
}
/** Set while the companion is away from the cursor, pointing at a screen mark (and looking at it). */
let pointing: { cursorWhenStarted: { x: number; y: number }; flight: PointingFlight | null; lookAt: { x: number; y: number } } | null = null
/** Set while it flies out of the notch: it heads for wherever the cursor is now, so the trip ends where they are. */
let launch: { from: Point; startedAt: number } | null = null
/** Set while it flies home into the notch at the end of an answer. */
let homecoming: { from: Point; startedAt: number } | null = null
let lastFrameAt: number | null = null
let animationFrameId: number | null = null

const latestVoiceLevels: Record<VoiceLevel['source'], { level: number; receivedAt: number }> = {
  user: { level: 0, receivedAt: 0 },
  agent: { level: 0, receivedAt: 0 }
}

function createPresenceSpring(): Spring {
  return prefersReducedMotion ? new Spring(0, 500, 1) : new Spring(0, 420, 0.58)
}

function sizeCanvasForDisplay(): void {
  const pixelRatio = Math.min(3, window.devicePixelRatio || 1)
  companionCanvas.width = Math.round(BUDDY_CANVAS_SIZE_PX * pixelRatio)
  companionCanvas.height = Math.round(BUDDY_CANVAS_SIZE_PX * pixelRatio)
  drawingContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
}

type Spot = { x: number; y: number; side: 'left' | 'right' }

/** Where the companion's centre should be: beside the cursor, flipped away from screen edges. */
function targetCenterForCursor(cursorX: number, cursorY: number): Spot {
  // Away in another app: parked in the bottom-right corner, out of their way, saying what it's working on.
  if (awayLabel) return { x: window.innerWidth - PARKED_INSET_PX, y: window.innerHeight - PARKED_INSET_PX, side: 'left' }
  const captionWidth = captionElement.dataset['visible'] === 'true' ? captionElement.offsetWidth : ESTIMATED_CAPTION_WIDTH_PX
  const fitsOnRight = cursorX + OFFSET_FROM_CURSOR.x + COMPANION_RADIUS_PX + captionWidth + 24 < window.innerWidth - EDGE_MARGIN_PX
  const fitsBelow = cursorY + OFFSET_FROM_CURSOR.y + COMPANION_RADIUS_PX * 2 < window.innerHeight - EDGE_MARGIN_PX
  return {
    x: cursorX + (fitsOnRight ? OFFSET_FROM_CURSOR.x : -OFFSET_FROM_CURSOR.x),
    y: cursorY + (fitsBelow ? OFFSET_FROM_CURSOR.y : -OFFSET_FROM_CURSOR.y),
    side: fitsOnRight ? 'right' : 'left'
  }
}

/** The pointer is on a card: the companion steps off it and waits at the card's side (left if there's room). */
function spotBesideHoveredCard(): Spot | null {
  const card = hoveredCardRect()
  if (!card) return null
  const y = Math.min(Math.max(card.top + CARD_DOCK_DROP_PX, COMPANION_RADIUS_PX + EDGE_MARGIN_PX), window.innerHeight - COMPANION_RADIUS_PX - EDGE_MARGIN_PX)
  const leftX = card.left - CARD_DOCK_GAP_PX - COMPANION_RADIUS_PX
  if (leftX - COMPANION_RADIUS_PX >= EDGE_MARGIN_PX) return { x: leftX, y, side: 'left' }
  return { x: card.right + CARD_DOCK_GAP_PX + COMPANION_RADIUS_PX, y, side: 'right' }
}

function showCaption(caption: string | null): void {
  if (caption) captionElement.textContent = caption
  // The old text stays during the fade-out so it doesn't blink empty.
  captionElement.dataset['visible'] = caption ? 'true' : 'false'
}

/** The notch on this display, in the overlay's pixels (the overlay covers the whole display, menu bar too). */
function notchSpot(): Point {
  return notchOnThisDisplay()
}

function applyOverlayState(state: OverlayState): void {
  if (state.kind === 'idle') {
    showCaption(null)
    if (homecoming) return
    // Home into the notch; with less motion (or while parked in another app's corner) it simply shrinks away.
    if (!buddyElement.hidden && !prefersReducedMotion && !awayLabel && presenceScale.target !== 0) {
      pointing = null
      launch = null
      homecoming = { from: { x: positionX.value, y: positionY.value }, startedAt: performance.now() }
      return
    }
    presenceScale.target = 0
    return
  }
  // Asked again on its way home: it turns round and comes back to the cursor.
  if (homecoming) {
    homecoming = null
    presenceScale.target = 1
  }

  const now = performance.now()
  if (Math.hypot(state.cursorX - latestCursor.x, state.cursorY - latestCursor.y) > 1) cursorMovedAt = now
  latestCursor = { x: state.cursorX, y: state.cursorY }
  preferredOpacity = state.buddyOpacity
  isLooking = state.looking
  // How fast the cursor moves, smoothed: fast moves fade the companion so it's never in the way.
  if (lastCursorSample && now > lastCursorSample.at) {
    const instantSpeed = Math.hypot(state.cursorX - lastCursorSample.x, state.cursorY - lastCursorSample.y) / ((now - lastCursorSample.at) / 1000)
    cursorSpeed += (instantSpeed - cursorSpeed) * 0.35
  }
  lastCursorSample = { x: state.cursorX, y: state.cursorY, at: now }
  if (pointing && Math.hypot(state.cursorX - pointing.cursorWhenStarted.x, state.cursorY - pointing.cursorWhenStarted.y) > POINTING_RELEASE_DISTANCE_PX) {
    pointing = null
  }

  const wasHidden = buddyElement.hidden
  if (wasHidden) {
    // Appear right where the cursor is, not flying in from the last spot, already in the shape of this mood.
    const target = targetCenterForCursor(state.cursorX, state.cursorY)
    // Out of the notch: it sets off small from the notch and grows on its way to the cursor.
    const from = prefersReducedMotion || awayLabel ? { x: target.x, y: target.y } : notchSpot()
    positionX.snapTo(from.x)
    positionY.snapTo(from.y)
    presenceScale.snapTo(0)
    launch = prefersReducedMotion || awayLabel ? null : { from, startedAt: now }
    lastPosition = null
    currentTone = state.tone
    buddyElement.dataset['tone'] = state.tone
    companion.snapTo(companionInput(0, 0, 0, 0, 0))
    buddyElement.dataset['side'] = target.side
    buddyElement.hidden = false
  }
  presenceScale.target = 1

  if (state.tone !== currentTone) {
    if (state.tone === 'error' && !prefersReducedMotion) errorShakeStartedAt = now
    // Done talking: a slow double blink, like a nod.
    if (currentTone === 'speaking' && state.tone === 'ready') startBlink(now, 2)
    currentTone = state.tone
    buddyElement.dataset['tone'] = state.tone
    // Every change of mood is felt as a small squish as the capsule morphs into its new shape.
    if (!prefersReducedMotion && !wasHidden) companion.kick()
  }
  const caption = awayLabel ?? state.caption
  if (caption !== (captionElement.dataset['visible'] === 'true' ? captionElement.textContent : null)) {
    showCaption(caption)
  }
  startAnimating()
}

/** What the capsule needs to know this frame. */
function companionInput(shut: number, gazeX: number, gazeY: number, velocityX: number, velocityY: number): CompanionInput {
  return { tone: currentTone, voice: displayedVoiceLevel, looking: isLooking, reduced: prefersReducedMotion, shut, gazeX, gazeY, velocityX, velocityY }
}

/** Turns raw loudness into 0..1 for motion: ignores the noise floor, compresses peaks. */
function normalizedVoiceLevel(source: VoiceLevel['source'], now: number): number {
  const { level, receivedAt } = latestVoiceLevels[source]
  if (now - receivedAt > VOICE_LEVEL_STALE_AFTER_MS) return 0
  const [noiseFloor, gain] = source === 'user' ? [0.004, 3.2] : [0.01, 2.2]
  return Math.min(1, Math.sqrt(Math.max(0, level - noiseFloor)) * gain)
}

function startAnimating(): void {
  if (animationFrameId !== null) return
  lastFrameAt = null
  lastPosition = null
  animationFrameId = requestAnimationFrame(renderFrame)
}

function stopAnimating(): void {
  if (animationFrameId !== null) cancelAnimationFrame(animationFrameId)
  animationFrameId = null
  buddyElement.hidden = true
  pointing = null
  launch = null
  homecoming = null
  blink = null
  displayedVoiceLevel = 0
  errorShakeStartedAt = null
  drawingContext.clearRect(0, 0, BUDDY_CANVAS_SIZE_PX, BUDDY_CANVAS_SIZE_PX)
}

function startBlink(now: number, times = 1): void {
  if (prefersReducedMotion || blink) return
  blink = { startedAt: now, timesLeft: times }
}

function renderFrame(now: number): void {
  const deltaSeconds = lastFrameAt === null ? 1 / 60 : Math.min(0.05, (now - lastFrameAt) / 1000)
  lastFrameAt = now

  // Where to be: on its way to (or at) what it points at, beside a card the pointer is on, or by the cursor.
  advancePointingFlight(now)
  if (!pointing && !homecoming) {
    const spot = (!awayLabel && spotBesideHoveredCard()) || targetCenterForCursor(latestCursor.x, latestCursor.y)
    positionX.target = spot.x
    positionY.target = spot.y
    buddyElement.dataset['side'] = spot.side
  }
  positionX.step(deltaSeconds)
  positionY.step(deltaSeconds)
  presenceScale.step(deltaSeconds)
  advanceNotchTrips(now)

  // Fully faded out: stop the loop so an idle Wiser costs nothing.
  if (presenceScale.target === 0 && presenceScale.value < 0.02 && presenceScale.isAtRest(0.02)) {
    stopAnimating()
    return
  }

  const voiceSource = currentTone === 'listening' ? 'user' : currentTone === 'speaking' ? 'agent' : null
  const targetVoiceLevel = voiceSource ? normalizedVoiceLevel(voiceSource, Date.now()) : 0
  displayedVoiceLevel = followLevel(displayedVoiceLevel, targetVoiceLevel, deltaSeconds, 0.035, 0.12)


  // Life at rest: a blink every few seconds (not while it's thinking), a glance about when the cursor is still.
  if (!prefersReducedMotion) {
    if (now > nextBlinkAt && currentTone !== 'thinking' && currentTone !== 'waking' && currentTone !== 'error') {
      if (nextBlinkAt !== 0) startBlink(now, Math.random() < 0.2 ? 2 : 1)
      nextBlinkAt = now + 2_600 + Math.random() * 3_600
    }
    if (currentTone === 'ready' && now > nextGlanceAt) {
      const angle = Math.random() * Math.PI * 2
      glance = [Math.cos(angle), Math.sin(angle) * 0.7]
      nextGlanceAt = now + 1_100 + Math.random() * 2_200
    }
  }

  // Where it attends: at what it points at, at the moving cursor, or glancing about when idle (each -1..1).
  const toward = (x: number, y: number): [number, number] => {
    const deltaX = x - positionX.value
    const deltaY = y - positionY.value
    const distance = Math.hypot(deltaX, deltaY) || 1
    const reach = Math.min(1, distance / 220)
    return [(deltaX / distance) * reach, (deltaY / distance) * reach]
  }
  let gaze: [number, number]
  if (pointing) gaze = toward(pointing.lookAt.x, pointing.lookAt.y)
  else if (currentTone === 'ready' && now - cursorMovedAt > GLANCE_AFTER_STILL_MS && !prefersReducedMotion) gaze = [glance[0] * 0.8, glance[1] * 0.8]
  else gaze = toward(latestCursor.x, latestCursor.y)

  // How fast it is going, so it can lean into the motion (a flight sets its place directly, so read it from where it was).
  const velocityX = lastPosition ? (positionX.value - lastPosition.x) / deltaSeconds : 0
  const velocityY = lastPosition ? (positionY.value - lastPosition.y) / deltaSeconds : 0
  lastPosition = { x: positionX.value, y: positionY.value }

  let shut = 0
  if (blink) {
    const progress = (now - blink.startedAt) / BLINK_MS
    if (progress >= 1) {
      blink.timesLeft -= 1
      blink = blink.timesLeft > 0 ? { startedAt: now + 70, timesLeft: blink.timesLeft } : null
    } else if (progress > 0) {
      shut = Math.sin(Math.PI * progress)
    }
  }

  let shakeOffsetX = 0
  if (errorShakeStartedAt !== null) {
    const shakeSeconds = (now - errorShakeStartedAt) / 1000
    if (shakeSeconds > 0.6) errorShakeStartedAt = null
    else shakeOffsetX = 6 * Math.sin(shakeSeconds * Math.PI * 2 * 7) * Math.exp(-shakeSeconds * 6)
  }

  // Settles back to full once the cursor slows; a still cursor sends no samples, so speed decays here too.
  if (lastCursorSample && now - lastCursorSample.at > 120) cursorSpeed *= Math.exp(-deltaSeconds / 0.15)
  const targetOpacity = preferredOpacity * (cursorSpeed > FAST_CURSOR_PX_PER_SECOND && !pointing && !awayLabel ? FADED_WHILE_FAST : 1)
  displayedOpacity += (targetOpacity - displayedOpacity) * (1 - Math.exp(-deltaSeconds / 0.12))
  buddyElement.style.opacity = displayedOpacity.toFixed(3)

  const halfCanvas = BUDDY_CANVAS_SIZE_PX / 2
  buddyElement.style.transform = `translate3d(${(positionX.value - halfCanvas + shakeOffsetX).toFixed(2)}px, ${(positionY.value - halfCanvas).toFixed(2)}px, 0)`
  companion.step(deltaSeconds, companionInput(shut, gaze[0], gaze[1], velocityX, velocityY))
  const pose = companion.pose()
  // The caption sits just off the capsule's end, wherever that is as it widens and narrows.
  buddyElement.style.setProperty('--pill-half', `${(pose.width / 2 + 2).toFixed(1)}px`)
  drawCompanion(drawingContext, BUDDY_CANVAS_SIZE_PX, Math.max(0, presenceScale.value), pose)

  animationFrameId = requestAnimationFrame(renderFrame)
}

/**
 * Sends the companion to point at a screen mark: it flies on a curved path and
 * lands with a small bounce beside the target, clear of the mark's label,
 * looking at it, then stays until the user moves the mouse away or the next
 * question starts.
 */
function pointAtScreenMark(mark: Rect, label: Rect | null): void {
  if (buddyElement.hidden) return
  const spot = choosePointingSpot(mark, label ? [label] : [], COMPANION_RADIUS_PX, { width: window.innerWidth, height: window.innerHeight })
  const fromX = positionX.value
  const fromY = positionY.value

  // Arc up and over: the control point sits off the straight line, on the upper side.
  const distance = Math.hypot(spot.x - fromX, spot.y - fromY)
  const perpendicularX = -(spot.y - fromY) / (distance || 1)
  const perpendicularY = (spot.x - fromX) / (distance || 1)
  const arcHeight = Math.min(150, distance * 0.3) * (perpendicularY > 0 ? -1 : 1)
  const lookAt = { x: (mark.left + mark.right) / 2, y: (mark.top + mark.bottom) / 2 }
  // Its caption goes on the side away from the mark.
  buddyElement.dataset['side'] = spot.x < lookAt.x ? 'left' : 'right'
  pointing = {
    cursorWhenStarted: { ...latestCursor },
    lookAt,
    flight: {
      fromX,
      fromY,
      controlX: (fromX + spot.x) / 2 + perpendicularX * arcHeight,
      controlY: (fromY + spot.y) / 2 + perpendicularY * arcHeight,
      toX: spot.x,
      toY: spot.y,
      startedAt: performance.now()
    }
  }
  startAnimating()
}

/** The trip out of the notch to the cursor, or home into it: a swinging arc, eased, that ends where it should be. */
function advanceNotchTrips(now: number): void {
  if (launch) {
    const progress = Math.min(1, (now - launch.startedAt) / LAUNCH_MS)
    const at = arcPoint(launch.from, { x: positionX.target, y: positionY.target }, easeInOut(progress))
    positionX.snapTo(at.x)
    positionY.snapTo(at.y)
    if (progress >= 1) {
      launch = null
      // Landing pop: the scale spring overshoots and settles.
      presenceScale.velocity += 3
    }
  }
  if (homecoming) {
    const progress = Math.min(1, (now - homecoming.startedAt) / HOMECOMING_MS)
    const at = arcPoint(homecoming.from, notchSpot(), easeInOut(progress))
    positionX.snapTo(at.x)
    positionY.snapTo(at.y)
    presenceScale.snapTo(sizeOnTheWayHome(progress))
    if (progress >= 1) {
      homecoming = null
      presenceScale.snapTo(0)
      presenceScale.target = 0
    }
  }
}

function advancePointingFlight(now: number): void {
  const flight = pointing?.flight
  if (!flight) return
  const flightProgress = prefersReducedMotion ? 1 : Math.min(1, (now - flight.startedAt) / POINTING_FLIGHT_MS)
  const eased = flightProgress < 0.5 ? 4 * flightProgress ** 3 : 1 - (-2 * flightProgress + 2) ** 3 / 2
  const inverse = 1 - eased
  positionX.snapTo(inverse * inverse * flight.fromX + 2 * inverse * eased * flight.controlX + eased * eased * flight.toX)
  positionY.snapTo(inverse * inverse * flight.fromY + 2 * inverse * eased * flight.controlY + eased * eased * flight.toY)

  if (flightProgress >= 1 && pointing) {
    pointing.flight = null
    // Landing pop: the underdamped scale spring overshoots and settles.
    if (!prefersReducedMotion) presenceScale.velocity += 3
  }
}

/** The companion points at the first thing circled in each answer. */
let hasPointedThisAnswer = false
/** The walkthrough step the buddy last went to point at, so a nudge or the same step again doesn't send it off again. */
let guideStepShown: number | null = null

function handleScreenMarkEvent(screenMarkEvent: ScreenMarkOverlayEvent): void {
  if (screenMarkEvent.kind === 'clear') {
    clearScreenMarks()
    letGoOfCardParts()
    pointing = null
    hasPointedThisAnswer = false
    return
  }
  if (screenMarkEvent.kind === 'pointer') {
    // Wiser's pointer sets off from the companion, the way it would reach for the thing itself.
    if (screenMarkEvent.phase === 'aim') aimPointer(screenMarkEvent.x, screenMarkEvent.y, screenMarkEvent.label, { x: positionX.value, y: positionY.value })
    else if (screenMarkEvent.phase === 'press') pressPointer()
    else hidePointer()
    return
  }
  // A walkthrough's step: the real control lit. The buddy goes to point at each new one; it's theirs to click.
  if (screenMarkEvent.kind === 'guide') {
    const isNewStep = screenMarkEvent.phase === 'lit' && guideStepShown !== screenMarkEvent.step
    guideStepShown = screenMarkEvent.phase === 'waiting' ? null : screenMarkEvent.step
    const lightRect = showGuide(screenMarkEvent)
    if (lightRect && isNewStep) pointAtScreenMark(lightRect, null)
    return
  }
  if (screenMarkEvent.kind === 'guide-end') {
    guideStepShown = null
    endGuide()
    return
  }
  // A part of the 3D model on Wiser's card, held up on the card; the buddy points at it there, like at a circle.
  if (screenMarkEvent.kind === 'card-part') {
    const spot = pointAtCardPart(screenMarkEvent.part)
    if (spot && !hasPointedThisAnswer) {
      hasPointedThisAnswer = true
      pointAtScreenMark(spot, null)
    }
    return
  }
  const markElement = showScreenMark(screenMarkEvent)
  if (screenMarkEvent.markKind === 'circle' && !hasPointedThisAnswer) {
    hasPointedThisAnswer = true
    const { x, y, width, height } = screenMarkEvent
    const labelBounds = markElement.querySelector('.screen-mark__label')?.getBoundingClientRect()
    const label = labelBounds ? { left: labelBounds.left - 6, top: labelBounds.top - 6, right: labelBounds.right + 6, bottom: labelBounds.bottom + 6 } : null
    pointAtScreenMark({ left: x, top: y, right: x + width, bottom: y + height }, label)
  }
}

/** Wiser captured this display for the answer: the corners close in and the note says so, then steps away. */
let frameNoteTimer: ReturnType<typeof setTimeout> | null = null
function showScreenSeen(seen: boolean, announce = true): void {
  if (frameNoteTimer) clearTimeout(frameNoteTimer)
  screenFrame.classList.toggle('is-on', seen)
  screenFrame.classList.toggle('is-announcing', seen && announce)
  if (seen && announce) frameNoteTimer = setTimeout(() => screenFrame.classList.remove('is-announcing'), FRAME_NOTE_MS)
}

// Under the cards and the buddy, so they stay on top of a walkthrough's light.
mountGuide(document.getElementById('solution-card-layer'))
sizeCanvasForDisplay()
window.addEventListener('resize', sizeCanvasForDisplay)
onMotionChange((reduced) => {
  prefersReducedMotion = reduced
  const currentScale = presenceScale
  presenceScale = createPresenceSpring()
  presenceScale.value = currentScale.value
  presenceScale.target = currentScale.target
})

// Answer cards grow out of the companion and keep clear of it and its caption.
provideCursorPresence(() => {
  if (buddyElement.hidden || presenceScale.target === 0 || homecoming) return null
  const captionShowing = captionElement.dataset['visible'] === 'true'
  const caption = captionShowing ? captionElement.getBoundingClientRect() : null
  return {
    x: positionX.value,
    y: positionY.value,
    radius: COMPANION_RADIUS_PX,
    side: buddyElement.dataset['side'] === 'left' ? -1 : 1,
    caption: caption ? { left: caption.left, top: caption.top, right: caption.right, bottom: caption.bottom } : null
  }
})

window.wiser.onMotionPreference(setMotionPreference)
window.wiser.onScreenSeen(showScreenSeen)
window.wiser.onOverlayState(applyOverlayState)
window.wiser.onScreenMark(handleScreenMarkEvent)
// Their "Clear marks" button (and Escape): the same as Wiser clearing them before the next answer.
whenClearRequested(() => handleScreenMarkEvent({ kind: 'clear' }))
window.wiser.onDismissCard(() => handleScreenMarkEvent({ kind: 'clear' }))
window.wiser.onAnswerCard(showAnswerCard)
// A click on a part of a 3D model on a card asks Wiser what it is; its words come back for the card's caption.
setPartAsker(async (card, part) => {
  const result = await window.wiser.runCardAction({ kind: 'ask-about-part', card, part })
  return { ok: result.ok, text: result.message }
})
window.wiser.onAway((label) => {
  awayLabel = label
  // Marks belong to the window they were drawn on: hidden while it's not in front, back when it is.
  document.body.classList.toggle('is-away', label !== null)
  if (label) showCaption(label)
  else showCaption(null)
})
window.wiser.onVoiceLevel(({ source, level }) => {
  latestVoiceLevels[source] = { level, receivedAt: Date.now() }
})
