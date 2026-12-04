import type { GuideAction, ScreenMarkOverlayEvent } from '../shared/ipc'
import { isMotionReduced } from './motion'
import { setPointerModeFor } from './pointerModes'

/**
 * A walkthrough's step on their screen (src/main/walkthrough.ts): a soft light round the real control, the rest of
 * the screen dimmed a little, a tag naming the step beside it, and a bar with Next, "Do it for me" and Stop.
 *
 * Nothing here takes a click meant for their app: the light, the dim and the tag let every click through, so the
 * control they click is the real one. Only the bar's buttons take the pointer, and only while it is on them (watch,
 * then interactive, like the Clear marks button). The light breathes by opacity and scale alone, which the compositor
 * does without repainting the dimmed screen; the dim is painted once per step.
 */

type GuideEvent = Extract<ScreenMarkOverlayEvent, { kind: 'guide' }>

/** Room round the control inside the light: close, because the box is measured. */
const LIGHT_PADDING_PX = 7
/** The bar keeps this far from the light, and sits at the other end of the screen from it. */
const BAR_CLEARANCE_PX = 24
/** The light in the top part of the screen sends the bar to the bottom. */
const TOP_PART = 0.4
const POINTER_OWNER = 'guide-bar'

const root = document.createElement('div')
root.className = 'guide'
root.hidden = true
root.setAttribute('aria-hidden', 'true')
const light = document.createElement('div')
light.className = 'guide__light'
const ring = document.createElement('div')
ring.className = 'guide__ring'
const tag = document.createElement('div')
tag.className = 'guide__tag'
const tagNumber = document.createElement('span')
tagNumber.className = 'guide__tag-number'
const tagLabel = document.createElement('span')
tag.append(tagNumber, tagLabel)
root.append(light, ring, tag)

const bar = document.createElement('div')
bar.className = 'guide-bar'
bar.hidden = true
bar.setAttribute('role', 'status')
const barText = document.createElement('span')
barText.className = 'guide-bar__text'
const nextButton = barButton('Next', 'next', 'I did this step')
const handOverButton = barButton('Do it for me', 'hand-over', 'Have Wiser do the rest')
const stopButton = barButton('Stop', 'stop', 'Stop the walkthrough')
bar.append(barText, nextButton, handOverButton, stopButton)
bar.addEventListener('mouseenter', () => setPointerModeFor(POINTER_OWNER, 'interactive'))
bar.addEventListener('mouseleave', () => setPointerModeFor(POINTER_OWNER, bar.hidden ? 'pass-through' : 'watch'))

let shownSpot: GuideEvent['spot'] = null

/** Mounts the light under the cards and the buddy, so they stay on top of it. */
export function mountGuide(before: Element | null): void {
  document.body.insertBefore(root, before)
  document.body.insertBefore(bar, before)
}

/** The step to light, or its phase changing (taken and being looked at, or a nudge). Returns where the light is. */
export function showGuide(event: GuideEvent): { left: number; top: number; right: number; bottom: number } | null {
  const isNewSpot = !sameSpot(shownSpot, event.spot)
  shownSpot = event.spot
  root.hidden = false
  root.dataset['phase'] = event.phase
  root.dataset['tone'] = event.caution ? 'caution' : ''
  root.classList.toggle('has-light', event.spot !== null)
  bar.dataset['tone'] = event.caution ? 'caution' : ''

  const stepWords = event.of ? `${event.step} of ${event.of}` : String(event.step)
  tagNumber.textContent = stepWords
  tagLabel.textContent = event.label
  barText.textContent =
    event.phase === 'waiting'
      ? 'Looking at your screen…'
      : `Step ${stepWords}${event.label ? ` · ${event.label}` : ''}${event.caution ? ' · this one can’t be undone' : ''}`
  nextButton.hidden = event.phase === 'waiting'
  handOverButton.hidden = !event.canHandOver || event.phase === 'waiting'

  let lightRect: { left: number; top: number; right: number; bottom: number } | null = null
  if (event.spot) {
    const { x, y, width, height } = event.spot
    const left = x - LIGHT_PADDING_PX
    const top = y - LIGHT_PADDING_PX
    const lightWidth = width + LIGHT_PADDING_PX * 2
    const lightHeight = height + LIGHT_PADDING_PX * 2
    for (const element of [light, ring]) {
      // Placed with translate, not transform: the ring's breathing scale then grows round its own middle, where a
      // scale on top of a transform's translate would scale the offset too and slide the ring off the control.
      element.style.translate = `${left}px ${top}px`
      element.style.width = `${lightWidth}px`
      element.style.height = `${lightHeight}px`
      element.style.borderRadius = `${Math.min(12, lightHeight / 2)}px`
    }
    lightRect = { left, top, right: left + lightWidth, bottom: top + lightHeight }
    placeTag(lightRect)
    // A new place: the ring draws in again there (the light itself glides across).
    if (isNewSpot && !isMotionReduced()) {
      ring.classList.remove('is-arriving')
      void ring.offsetWidth
      ring.classList.add('is-arriving')
    }
  }
  placeBar(lightRect)
  if (bar.hidden) {
    bar.hidden = false
    setPointerModeFor(POINTER_OWNER, 'watch')
  }
  return lightRect
}

/** The walkthrough is over: the light, the tag and the bar go. */
export function endGuide(): void {
  shownSpot = null
  root.hidden = true
  root.classList.remove('has-light')
  bar.hidden = true
  setPointerModeFor(POINTER_OWNER, 'pass-through')
}

/** The tag sits above the light, or below it when that would leave the top of the screen. */
function placeTag(lightRect: { left: number; top: number; right: number; bottom: number }): void {
  const above = lightRect.top - 34 > 8
  tag.style.translate = `${Math.max(8, Math.min(lightRect.left, window.innerWidth - 220))}px ${above ? lightRect.top - 32 : lightRect.bottom + 8}px`
}

/** At the end of the screen away from the light (top when there is none), and never over it. */
function placeBar(lightRect: { top: number; bottom: number } | null): void {
  const lightInTopPart = lightRect !== null && lightRect.top < window.innerHeight * TOP_PART
  bar.dataset['end'] = lightInTopPart ? 'bottom' : 'top'
  // A light down near the bottom with the bar at the top is fine; one tall enough to reach the bar's end isn't: lift the bar clear.
  if (lightRect && !lightInTopPart && lightRect.top < 46 + 40 + BAR_CLEARANCE_PX) bar.dataset['end'] = 'bottom'
}

function sameSpot(a: GuideEvent['spot'], b: GuideEvent['spot']): boolean {
  if (!a || !b) return a === b
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1
}

function barButton(text: string, action: GuideAction, label: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `guide-bar__button is-${action}`
  button.textContent = text
  button.setAttribute('aria-label', label)
  button.addEventListener('click', () => window.wiser.guideAction(action))
  return button
}
