import rough from 'roughjs'
import { isMotionReduced } from './motion'

/**
 * Wiser's own pointer: never the mouse, which stays theirs. Before Wiser presses something it flies there from the
 * companion, in the same sketched hand as the marks and pictures, and rests on the exact spot (the Mac measured it),
 * so they can see what is about to be pressed and stop it. On the press it dips and a ring spreads from the tip; then
 * it lifts off.
 */

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const FLIGHT_MS = 420
const LEAVE_MS = 260
/** The classic arrow pointer, its tip at 0,0, about 26 points tall. */
const ARROW_OUTLINE: Array<[number, number]> = [
  [0, 0],
  [0, 21],
  [5.5, 16.5],
  [9.5, 25],
  [13, 23.5],
  [9, 15],
  [16, 15]
]

const pen = rough.generator()
const layer = document.getElementById('screen-marks') as HTMLDivElement
let pointerElement: HTMLElement | null = null
/** Where the pointer last was, so the next flight starts from there rather than from the companion. */
let restingAt: { x: number; y: number } | null = null

export function aimPointer(x: number, y: number, label: string, from: { x: number; y: number }): void {
  const element = pointerElement ?? createPointer()
  pointerElement = element
  element.classList.remove('is-leaving', 'is-pressing')
  element.dataset['label'] = label
  element.setAttribute('aria-label', label)
  const start = restingAt ?? from
  restingAt = { x, y }
  if (isMotionReduced()) {
    element.style.transform = `translate(${x}px, ${y}px)`
    return
  }
  // A short arc, like a hand moving a mouse: up and over, landing on the spot.
  const lift = Math.min(90, Math.hypot(x - start.x, y - start.y) * 0.25)
  element.animate(
    [
      { transform: `translate(${start.x}px, ${start.y}px) scale(0.6)`, opacity: 0 },
      { transform: `translate(${(start.x + x) / 2}px, ${(start.y + y) / 2 - lift}px) scale(1.05)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${x}px, ${y}px) scale(1)`, opacity: 1 }
    ],
    { duration: FLIGHT_MS, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)', fill: 'forwards' }
  )
}

export function pressPointer(): void {
  if (!pointerElement) return
  pointerElement.classList.remove('is-pressing')
  // Restart the press animation even if it just ran.
  void pointerElement.offsetWidth
  pointerElement.classList.add('is-pressing')
}

export function hidePointer(): void {
  const element = pointerElement
  if (!element) return
  pointerElement = null
  restingAt = null
  element.classList.add('is-leaving')
  setTimeout(() => element.remove(), LEAVE_MS)
}

function createPointer(): HTMLElement {
  const element = document.createElement('div')
  element.className = 'screen-pointer'
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg')
  svg.setAttribute('viewBox', '-4 -4 26 34')
  svg.setAttribute('width', '26')
  svg.setAttribute('height', '34')
  const drawable = pen.polygon(ARROW_OUTLINE, { roughness: 0.9, bowing: 1, strokeWidth: 2, seed: 11, fill: 'solid', fillStyle: 'solid' })
  for (const part of pen.toPaths(drawable)) {
    const path = document.createElementNS(SVG_NAMESPACE, 'path')
    path.setAttribute('d', part.d)
    path.setAttribute('class', part.fill && part.fill !== 'none' ? 'screen-pointer__fill' : 'screen-pointer__stroke')
    svg.append(path)
  }
  const ripple = document.createElement('div')
  ripple.className = 'screen-pointer__ripple'
  element.append(ripple, svg)
  layer.append(element)
  return element
}
