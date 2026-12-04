import type { AnswerCardOverlayEvent } from '../shared/ipc'
import { element, escapeHtml, icon, KIND_LOOKS } from './cardBodies'
import { animate, ACCELERATE, SPRING } from './motion'
import { notchOnThisDisplay, type Point } from './notchFlight'
import { setPointerModeFor } from './pointerModes'

/**
 * Closed cards aren't gone: they shrink into a small black pill that hangs just under the notch, with the card's
 * title on it. A click brings them back where they were left off; after a while the pill slips up into the notch
 * (the menu-bar menu still has every card from today). A new answer replaces it.
 */

/** How many closed cards one pill brings back: as many as the stack shows at once. */
export const MAX_RECALLED_CARDS = 3
/** The pill waits this long under the notch, then goes home into it. */
const RECALL_SHOWN_MS = 30_000
/** Between the notch's bottom edge and the pill's top. */
const GAP_UNDER_NOTCH_PX = 8
const PILL_HEIGHT_PX = 34

/** The cards to bring back, newest first: the same card closed again is one entry, at the front. */
export function rememberClosed(remembered: AnswerCardOverlayEvent[], card: AnswerCardOverlayEvent): AnswerCardOverlayEvent[] {
  if (card.isLive) return remembered
  const others = card.id ? remembered.filter((each) => each.id !== card.id) : remembered
  return [card, ...others].slice(0, MAX_RECALLED_CARDS)
}

/** What the pill says: the card's title, or how many there are when there's more than one. */
export function recallLabel(cards: AnswerCardOverlayEvent[]): string {
  if (cards.length > 1) return `${cards.length} cards`
  const card = cards[0]
  return card ? card.title || KIND_LOOKS[card.kind].label : ''
}

let remembered: AnswerCardOverlayEvent[] = []
let pill: HTMLButtonElement | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null
let layer: HTMLElement | null = null
let reopen: ((cards: AnswerCardOverlayEvent[], at: Point) => void) | null = null

export function mountRecall(into: HTMLElement, onReopen: (cards: AnswerCardOverlayEvent[], at: Point) => void): void {
  layer = into
  reopen = onReopen
}

/** Where the pill sits (its centre), and so where a closing card shrinks to. */
export function recallSpot(): Point {
  const notch = notchOnThisDisplay()
  return { x: notch.x, y: notch.y + GAP_UNDER_NOTCH_PX + PILL_HEIGHT_PX / 2 }
}

export function rememberClosedCard(card: AnswerCardOverlayEvent): void {
  remembered = rememberClosed(remembered, card)
}

/** The last card on screen has gone: the pill drops out of the notch holding what was closed. */
export function offerRecall(): void {
  if (remembered.length === 0 || !layer) return
  const cards = remembered
  const spot = recallSpot()
  const kind = cards[0]!.kind
  const label = recallLabel(cards)
  const next = element(
    'button',
    'recall-pill',
    `<span class="recall-pill__icon">${icon(KIND_LOOKS[kind].icon, 14)}</span><span class="recall-pill__title">${escapeHtml(label)}</span><span class="recall-pill__again">${icon('undo', 13, 2.2)}</span>`
  ) as HTMLButtonElement
  next.type = 'button'
  next.setAttribute('aria-label', `Reopen ${label}`)
  next.title = 'Reopen'
  next.style.left = `${spot.x}px`
  next.style.top = `${spot.y - PILL_HEIGHT_PX / 2}px`
  next.style.setProperty('--hue', String(KIND_LOOKS[kind].hue))
  next.addEventListener('mouseenter', () => setPointerModeFor('recall', 'interactive'))
  next.addEventListener('mouseleave', () => setPointerModeFor('recall', 'watch'))
  next.addEventListener('click', () => {
    const at = { x: spot.x, y: spot.y + PILL_HEIGHT_PX / 2 }
    forgetRecall()
    reopen?.([...cards].reverse(), at)
  })
  removePill(false)
  pill = next
  layer.append(next)
  setPointerModeFor('recall', 'watch')
  animate(next, [{ opacity: 0, transform: 'translate(-50%, -24px) scale(0.4)' }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)' }], { duration: 520, easing: SPRING.pop })
  hideTimer = setTimeout(() => forgetRecall(), RECALL_SHOWN_MS)
}

/** A new answer, a reopen, or time up: the pill slips back up into the notch and what it held is let go. */
export function forgetRecall(): void {
  remembered = []
  removePill(true)
}

function removePill(slipAway: boolean): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = null
  const leaving = pill
  pill = null
  setPointerModeFor('recall', 'pass-through')
  if (!leaving) return
  leaving.style.pointerEvents = 'none'
  if (!slipAway) {
    leaving.remove()
    return
  }
  const gone = animate(leaving, [{ opacity: 1, transform: 'translate(-50%, 0) scale(1)' }, { opacity: 0, transform: 'translate(-50%, -24px) scale(0.4)' }], {
    duration: 260,
    easing: ACCELERATE,
    fill: 'forwards'
  })
  void (gone?.finished ?? Promise.resolve()).then(
    () => leaving.remove(),
    () => leaving.remove()
  )
}
