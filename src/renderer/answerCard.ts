import type { AnswerCard, AnswerCardOverlayEvent, CardActionResult } from '../shared/ipc'
import { setPointerModeFor } from './pointerModes'
import { createCardStackMachine } from '../shared/appStateMachines'
import { attachCodeCopyHandler, cardButtons, element, escapeHtml, icon, KIND_LOOKS, referenceLine, renderCardBody, renderRichText, type CardButton } from './cardBodies'
import { chooseCardPlacement } from './cardPlacement'
import { cursorPresence, getHoveredCard, setHoveredCard, type Rect } from './cursorPresence'
import { ACCELERATE, animate, isMotionReduced, SPRING } from './motion'
import type { LiveCardBody } from './visualCard'
import { forgetRecall, mountRecall, offerRecall, recallSpot, rememberClosedCard } from './recallPill'
import './cards.css'

/**
 * Answer cards next to the cursor. Each one is a white panel held in a flat
 * tone (one hue per kind). It grows out of the buddy on a spring, its panel
 * rises into the frame, and its parts come in one after another, paced by how
 * much there is to read.
 *
 * The cards are a fold stack (registry/own/fold-stack): the newest is open and
 * the ones before it fold into pills beneath it, each showing its kind's icon
 * and its title, a little narrower the further back it is. Click a pill and it
 * unfolds as the open card folds away. Positions, heights and widths all move
 * on the same spring, so the cards never overlap mid-motion, and a card's body
 * stays laid out at its open width the whole time (the card just clips it), so
 * nothing reflows while it folds.
 *
 * The user can drag the stack by the open card's header and use its buttons;
 * once they've touched it, it stays until they close it. Untouched, it leaves
 * after a couple of minutes, folding back the way it came.
 */

const CARD_LIFETIME_MS = 120_000
const MAX_STACKED_CARDS = 3
/** A folded card is as tall as Fold Stack's pill: with the card's radius it is a full capsule. */
const PILL_HEIGHT_PX = 56
const PILL_GAP_PX = 10
/** Each card further back is this much narrower than the one in front of it. */
const PILL_NARROWING = 0.06
const FOLD_MS = 550
const EDGE_MARGIN_PX = 12
const BUTTON_RESULT_MS = 1_800
/** Parts start coming in once the panel has mostly risen. */
const REVEAL_START_MS = 300
const MAX_STAGGERED_PARTS = 14

const cardLayer = (document.getElementById('solution-card-layer') as HTMLDivElement) ?? element('div', 'solution-card-layer')
const stack = element('div', 'card-stack')
cardLayer.append(stack)
attachCodeCopyHandler(stack, (copiedText) => void window.wiser.runCardAction({ kind: 'copy-text', text: copiedText }))
let stackPosition = { x: 0, y: 0 }
let removeTimer: ReturnType<typeof setTimeout> | null = null
let dragStart: { pointerX: number; pointerY: number; stackX: number; stackY: number } | null = null
let autoCardId = 0
const exitAnimations = new WeakMap<HTMLElement, Animation[]>()
/** What each card on screen is showing now, so a closed one can be brought back from the pill under the notch. */
const shownAs = new WeakMap<HTMLElement, AnswerCardOverlayEvent>()

// Cards brought back from the pill come out of it, oldest first, so the newest ends up open on top.
mountRecall(cardLayer, (cards, at) => {
  for (const card of cards) showAnswerCard({ ...card, cursorX: at.x, cursorY: at.y })
})

export const cardStackMachine = createCardStackMachine({
  onPointerModeChange: (mode) => {
    setPointerModeFor('cards', mode)
  }
})

/** All card elements currently in the DOM, including those animating exit. */
function allCards(): HTMLElement[] {
  return Array.from(stack.children) as HTMLElement[]
}

/** Finds a card in the stack by ID, including cards currently animating exit. */
function findCardElement(cardId: string): HTMLElement | undefined {
  return allCards().find((candidate) => candidate.dataset['cardId'] === cardId)
}

/**
 * Resurrects a card that is currently in its exit animation:
 * cancels running exit animations, restores interactivity, and brings it back to the top.
 */
function restoreLeavingCard(card: HTMLElement): void {
  const anims = exitAnimations.get(card)
  if (anims) {
    anims.forEach((anim) => anim.cancel())
    exitAnimations.delete(card)
  }
  card.getAnimations?.({ subtree: true })?.forEach((anim) => anim.cancel())
  card.classList.remove('is-leaving')
  card.style.pointerEvents = ''
  card.removeAttribute('aria-hidden')
  stack.prepend(card)
}

export function showAnswerCard(card: AnswerCardOverlayEvent): void {
  const layer = document.getElementById('solution-card-layer')
  if (layer && stack.parentElement !== layer) {
    layer.append(stack)
  }

  const cardId = card.id || `card-auto-${++autoCardId}`
  const existingCard = card.id ? findCardElement(card.id) : undefined

  // Something new to show: the pill holding the last answer's cards goes back into the notch.
  forgetRecall()

  if (existingCard) {
    if (existingCard.classList.contains('is-leaving')) {
      restoreLeavingCard(existingCard)
    }
    cardStackMachine.send({ type: 'CARD_ARRIVED', cardId, kind: card.kind })
    updateCard(existingCard, card)
    return
  }

  cardStackMachine.send({ type: 'CARD_ARRIVED', cardId, kind: card.kind })

  const look = KIND_LOOKS[card.kind]
  const cardElement = element('section', 'answer-card')
  cardElement.dataset['kind'] = card.kind
  cardElement.style.setProperty('--hue', String(look.hue))
  cardElement.dataset['cardId'] = cardId
  shownAs.set(cardElement, { ...card, id: cardId })
  cardElement.classList.toggle('is-live', Boolean(card.isLive))
  cardElement.dataset['label'] = `${look.label}: ${card.title}`
  cardElement.dataset['fold'] = 'open'
  cardElement.setAttribute('aria-label', cardElement.dataset['label'])
  // The top glow leans toward the pointer (cards.css eases it; Reduced Motion pins it in the middle).
  cardElement.addEventListener('pointermove', (event) => {
    if (isMotionReduced()) return
    const bounds = cardElement.getBoundingClientRect()
    const across = bounds.width > 0 ? (event.clientX - bounds.left) / bounds.width : 0.5
    cardElement.style.setProperty('--glow-x', `${Math.round(Math.min(1, Math.max(0, across)) * 100)}%`)
  })
  cardElement.addEventListener('pointerleave', () => cardElement.style.removeProperty('--glow-x'))

  const head = element('header', 'answer-card__head')
  const meta = element('div', 'answer-card__meta')
  // Open: what kind of card, and where it came from (so a card that arrives in another app still makes sense).
  const labels = element('div', 'answer-card__labels')
  labels.append(element('p', 'answer-card__kind', `<span>${look.label}</span><i class="answer-card__live" aria-hidden="true"></i>`))
  if (card.source) labels.append(element('p', 'answer-card__source', `from ${escapeHtml(card.source.label)}`))
  // Folded: its title, which is what tells one pill from another.
  meta.append(labels, element('p', 'answer-card__pilltitle', renderRichText(card.title || look.label)))
  const tools = element('div', 'answer-card__tools')
  tools.append(snapshotButton(cardElement), closeButton(cardElement))
  head.append(element('span', 'answer-card__icon', icon(look.icon, 17)), meta, tools)

  const body = element('div', 'answer-card__body')
  body.append(titleElement(card), renderCardBody(card))
  const actions = element('footer', 'answer-card__actions')
  actions.append(...cardButtons(card, contentOf(body)).map((button) => actionButton(button, cardElement, false)))
  const panel = element('div', 'answer-card__panel')
  panel.append(body, actions)
  const frame = element('div', 'answer-card__frame')
  frame.append(head, panel)
  cardElement.append(frame)
  syncReference(cardElement, card)
  makeInteractive(cardElement, head)
  // The frame is laid out at the card's open size and never constrained by the card, so its size is the card's natural size.
  frameObserver.observe(frame)

  // Measure invisibly, then place it (and the pills under it) against the buddy where it fits.
  const hadCards = liveCards().length > 0
  cardElement.style.visibility = 'hidden'
  stack.prepend(cardElement)
  reservePillRoom()
  const open = openSizeOf(cardElement)
  settleCard(cardElement, open.width, open.height)
  const presence = cursorPresence()
  const placement = chooseCardPlacement({
    cursor: { x: card.cursorX, y: card.cursorY },
    buddy: presence ? { x: presence.x, y: presence.y, radius: presence.radius, side: presence.side } : null,
    caption: presence?.caption ?? null,
    card: { width: open.width, height: open.height + pillsHeight(Math.min(liveCards().length, MAX_STACKED_CARDS) - 1) },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    marks: markRects(),
    stackRoom: 0
  })
  // With cards already out, the stack glides over; otherwise it's simply there.
  moveStack(placement.x, placement.y, hadCards)
  cardElement.style.transformOrigin = `${placement.originX}px ${placement.originY}px`
  cardElement.style.visibility = ''
  restack()
  playEntrance(cardElement)

  if (removeTimer) clearTimeout(removeTimer)
  removeTimer = setTimeout(closeAllCards, CARD_LIFETIME_MS)
  // Ensure pointer mode is synced from the state machine
  setPointerModeFor('cards', cardStackMachine.getState().pointerMode)
}

/**
 * It grows out of the buddy the way the Dynamic Island does: a small pill at the buddy that stretches wide first and
 * then tall into the card, on a spring. Only transform and opacity move (no blur on the whole card, which stuttered in
 * the transparent overlay), and what is inside waits until the shape has nearly settled, then comes in part by part.
 */
function playEntrance(cardElement: HTMLElement): void {
  const part = (selector: string): HTMLElement => cardElement.querySelector(selector) as HTMLElement
  animate(
    cardElement,
    [
      { opacity: 0, transform: 'scale(0.22, 0.09)' },
      { opacity: 1, transform: 'scale(0.62, 0.16)', offset: 0.22 },
      { opacity: 1, transform: 'none' }
    ],
    { duration: 720, easing: SPRING.card }
  )
  animate(part('.answer-card__head'), [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 230 })
  animate(part('.answer-card__icon'), [{ transform: 'scale(0.4) rotate(-12deg)' }, { transform: 'none' }], { duration: 560, delay: 250, easing: SPRING.pop })
  animate(part('.answer-card__panel'), [{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: 300 })
  revealParts(cardElement, REVEAL_START_MS + 140)
}

/**
 * Parts come in one after another, each given a beat that grows with how much
 * it says. Past the first few, the rest arrive together.
 */
function revealParts(container: HTMLElement, startMs: number): void {
  const parts = Array.from(container.querySelectorAll<HTMLElement>('.reveal:not(.is-shown)'))
  if (isMotionReduced()) {
    parts.forEach((part) => part.classList.add('is-shown'))
    return
  }
  let at = startMs
  parts.forEach((part, index) => {
    setTimeout(() => part.classList.add('is-shown'), at)
    if (index < MAX_STAGGERED_PARTS) at += Math.min(150, 50 + (part.textContent?.length ?? 0) * 0.9)
  })
}

/** New content for a card already on screen: same place, no entrance. */
/**
 * The source line under the card's body, above its buttons, when the answer's facts were looked up. Added once (a
 * picture still being drawn may get it on a later update); the card is never given a second one.
 */
function syncReference(cardElement: HTMLElement, card: AnswerCard): void {
  const panel = cardElement.querySelector('.answer-card__panel')
  if (!card.reference || !panel || panel.querySelector('.answer-card__reference')) return
  const line = referenceLine(card.reference, (url) => void window.wiser.runCardAction({ kind: 'open-source', url }))
  panel.insertBefore(line, panel.querySelector('.answer-card__actions'))
}

function updateCard(cardElement: HTMLElement, card: AnswerCardOverlayEvent): void {
  if (cardElement.classList.contains('is-leaving')) {
    restoreLeavingCard(cardElement)
  }
  syncReference(cardElement, card)
  const cardId = cardElement.dataset['cardId']
  shownAs.set(cardElement, { ...card, id: cardId })
  if (cardId) {
    cardStackMachine.send({ type: 'CARD_UPDATED', cardId, kind: card.kind })
  }
  // A card that's folded comes forward first, so what changes in it changes where you can see it.
  if (cardElement.dataset['depth'] !== '0') bringToFront(cardElement)
  cardElement.classList.toggle('is-live', Boolean(card.isLive))
  const body = cardElement.querySelector('.answer-card__body') as HTMLElement
  const title = body.querySelector('.answer-card__title') as HTMLElement
  const newTitle = renderRichText(card.title || KIND_LOOKS[card.kind].label)
  if (title.innerHTML !== newTitle) {
    title.innerHTML = newTitle
    ;(cardElement.querySelector('.answer-card__pilltitle') as HTMLElement).innerHTML = newTitle
    cardElement.dataset['label'] = `${KIND_LOOKS[card.kind].label}: ${card.title}`
    if (cardElement.dataset['fold'] === 'open') cardElement.setAttribute('aria-label', cardElement.dataset['label'])
  }
  const isScrolledToEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4
  const content = contentOf(body) as LiveCardBody | null

  if (content?.updateCard && content.dataset['kind'] === card.kind) {
    // A picture still being drawn takes its new parts where it is, rather than being drawn again from nothing.
    content.updateCard(card)
  } else if (!(content && card.kind === 'plan' && tickPlan(content, card))) {
    const next = renderCardBody(card)
    showAllParts(next)
    content?.replaceWith(next)
    // Words still streaming in just appear; a finished change swaps in softly.
    if (!card.isLive) animate(next, [{ opacity: 0, transform: 'translateY(6px)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { duration: 450 })
  }
  // New words arrive at the end: keep them in view unless the user scrolled up to read.
  if (isScrolledToEnd) body.scrollTop = body.scrollHeight

  replaceButtons(cardElement, card)
  // The card eases to the height its new content needs, and the pills under it move with it.
  layoutStack()
  if (removeTimer) clearTimeout(removeTimer)
  removeTimer = setTimeout(closeAllCards, CARD_LIFETIME_MS)
}

/**
 * A running plan ticks its steps off where they are, so each tick animates
 * once instead of the whole list being drawn again. False if the steps changed.
 */
function tickPlan(content: Element, card: Extract<AnswerCard, { kind: 'plan' }>): boolean {
  const rows = Array.from(content.querySelectorAll<HTMLElement>('.card-plan__step'))
  if (rows.length !== card.steps.length) return false
  content.className = `card-plan is-${card.state}`
  rows.forEach((row, index) => {
    const status = index < card.done ? 'is-done' : index === card.done && card.state === 'running' ? 'is-current' : 'is-pending'
    if (row.classList.contains(status)) return
    row.classList.remove('is-done', 'is-current', 'is-pending')
    row.classList.add(status)
    const check = row.querySelector('.card-plan__check') as HTMLElement
    check.innerHTML = status === 'is-done' ? icon('check', 12, 3) : String(index + 1)
  })
  const fresh = renderCardBody(card).querySelector('.card-plan__note')
  const note = content.querySelector('.card-plan__note')
  if (fresh?.textContent !== note?.textContent) {
    if (fresh) showAllParts(fresh)
    if (note && fresh) note.replaceWith(fresh)
    else if (fresh) content.append(fresh)
    else note?.remove()
    if (fresh) animate(fresh, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }], { duration: 400 })
  }
  return true
}

/** Content that replaces content already on screen is shown as it lands (it doesn't stagger in again). */
function showAllParts(root: Element): void {
  if (root.classList.contains('reveal')) root.classList.add('is-shown')
  root.querySelectorAll('.reveal').forEach((part) => part.classList.add('is-shown'))
}

/** Buttons for new content. The same set again only takes the new actions; a new set comes in softly. */
function replaceButtons(cardElement: HTMLElement, card: AnswerCard): void {
  const footer = cardElement.querySelector('.answer-card__actions') as HTMLElement
  const content = contentOf(cardElement.querySelector('.answer-card__body') as HTMLElement)
  const buttons = cardButtons(card, content)
  const signature = buttons.map((button) => `${button.icon}:${button.label}`).join('|')
  if (footer.dataset['signature'] === signature) {
    footer.replaceChildren(...buttons.map((button) => actionButton(button, cardElement, true)))
    return
  }
  footer.dataset['signature'] = signature
  footer.replaceChildren(...buttons.map((button) => actionButton(button, cardElement, false)))
  revealParts(footer, 60)
}

/** The cards currently shown, front first. */
function liveCards(): HTMLElement[] {
  return (Array.from(stack.children) as HTMLElement[]).filter((card) => !card.classList.contains('is-leaving'))
}

/** The newest card is open on top; the ones before it fold into pills beneath it; past the limit they leave. */
function restack(): void {
  liveCards().forEach((card, depth) => {
    if (depth >= MAX_STACKED_CARDS) {
      closeCard(card)
      return
    }
    card.dataset['depth'] = String(depth)
    card.style.zIndex = String(MAX_STACKED_CARDS - depth)
  })
  layoutStack()
}

function bringToFront(card: HTMLElement): void {
  const cardId = card.dataset['cardId']
  if (cardId) {
    cardStackMachine.send({ type: 'CARD_ARRIVED', cardId, kind: card.dataset['kind'] })
  }
  stack.prepend(card)
  restack()
}

// ---------- the fold: every card has a size and a place, and moves between them on one spring ----------

/** A card's frame is laid out at the card's open size whatever the card is doing, so it measures it. */
function openSizeOf(card: HTMLElement): { width: number; height: number } {
  const frame = card.firstElementChild as HTMLElement
  return { width: frame.offsetWidth, height: frame.offsetHeight }
}

function pillsHeight(count: number): number {
  return count > 0 ? count * (PILL_HEIGHT_PX + PILL_GAP_PX) : 0
}

/** Room for the pills under the open card, taken out of how tall it may be. */
function reservePillRoom(): void {
  stack.style.setProperty('--pills-room', `${pillsHeight(Math.min(liveCards().length, MAX_STACKED_CARDS) - 1)}px`)
}

/** Sets a card's size at once, with nothing to animate (a card that has just been made). */
function settleCard(card: HTMLElement, width: number, height: number): void {
  card.dataset['tw'] = String(width)
  card.dataset['th'] = String(height)
  card.style.width = `${width}px`
  card.style.height = `${height}px`
}

const resizeMotions = new WeakMap<HTMLElement, Animation>()

/** Moves a card to a size on the spring, from wherever it is now (so a card turned round mid-fold doesn't jump). */
function resizeCard(card: HTMLElement, width: number, height: number): void {
  if (card.dataset['tw'] === String(width) && card.dataset['th'] === String(height)) return
  const fromWidth = card.offsetWidth
  const fromHeight = card.offsetHeight
  resizeMotions.get(card)?.cancel()
  settleCard(card, width, height)
  if (Math.abs(fromWidth - width) < 1 && Math.abs(fromHeight - height) < 1) return
  resizeMotions.set(card, animate(card, [{ width: `${fromWidth}px`, height: `${fromHeight}px` }, { width: `${width}px`, height: `${height}px` }], { duration: FOLD_MS }))
}

function markFold(card: HTMLElement, folded: boolean): void {
  const next = folded ? 'folded' : 'open'
  if (card.dataset['fold'] === next) return
  card.dataset['fold'] = next
  if (folded) {
    card.setAttribute('role', 'button')
    card.setAttribute('aria-label', `Open ${card.dataset['label']}`)
  } else {
    card.removeAttribute('role')
    card.setAttribute('aria-label', card.dataset['label'] ?? '')
  }
}

/** Where a card sits in the stack: offsets from the stack's corner, moved by the CSS translate. */
function placeInStack(card: HTMLElement, x: number, y: number): void {
  card.style.setProperty('--fold-x', `${x}px`)
  card.style.setProperty('--fold-y', `${y}px`)
}

/**
 * The open card at the top, at its natural size; every other card folded to a pill under it, centred and a little
 * narrower the further back it is. Run whenever the order changes or the open card's content does.
 */
function layoutStack(): void {
  const cards = liveCards().slice(0, MAX_STACKED_CARDS)
  const front = cards[0]
  if (!front) return
  reservePillRoom()
  const open = openSizeOf(front)
  cards.forEach((card, depth) => {
    if (depth === 0) {
      markFold(card, false)
      const own = openSizeOf(card)
      resizeCard(card, own.width, own.height)
      placeInStack(card, 0, 0)
      return
    }
    markFold(card, true)
    const pillWidth = Math.round(open.width * (1 - PILL_NARROWING * depth))
    resizeCard(card, pillWidth, PILL_HEIGHT_PX)
    placeInStack(card, (open.width - pillWidth) / 2, open.height + PILL_GAP_PX + (depth - 1) * (PILL_HEIGHT_PX + PILL_GAP_PX))
  })
  // A taller card, or a new pill, may reach the bottom of the screen: the whole stack moves up to keep them all in.
  const bottomRoom = window.innerHeight - EDGE_MARGIN_PX - (open.height + pillsHeight(cards.length - 1))
  if (!dragStart && stackPosition.y > bottomRoom) moveStack(stackPosition.x, Math.max(EDGE_MARGIN_PX, bottomRoom), true)
}

/** A card's content changed size on its own (a picture's caption wrapping to another line): the stack follows. */
let layoutQueued = false
const frameObserver = new ResizeObserver(() => {
  if (layoutQueued) return
  layoutQueued = true
  requestAnimationFrame(() => {
    layoutQueued = false
    layoutStack()
  })
})

/**
 * It folds away: the panel drops into the frame, then the card shrinks up into the pill under the notch, which holds
 * it for a while in case they want it back. A dictation still being spoken just shrinks into the buddy.
 */
function closeCard(card: HTMLElement): void {
  if (card.classList.contains('is-leaving')) return
  const shown = shownAs.get(card)
  const kept = Boolean(shown && !shown.isLive)
  if (shown) rememberClosedCard(shown)
  card.classList.add('is-leaving')
  card.style.pointerEvents = 'none'
  card.setAttribute('aria-hidden', 'true')
  card.style.transformOrigin = kept ? originToward(card, recallSpot()) : exitOrigin(card)

  const cardId = card.dataset['cardId']
  if (cardId) {
    cardStackMachine.send({ type: 'CLOSE_CARD', cardId })
  }

  const panel = card.querySelector('.answer-card__panel') as HTMLElement | null
  const panelAnim = panel ? animate(panel, [{ transform: 'none' }, { transform: 'translateY(104%)' }], { duration: 260, easing: ACCELERATE, fill: 'forwards' }) : null
  // The entrance run backwards: it flattens to a wide pill, then the pill shrinks away (transform and opacity only).
  const leaving = animate(card, [
    { opacity: 1, transform: 'none' },
    { opacity: 1, transform: 'scale(0.62, 0.16)', offset: 0.55 },
    { opacity: 0, transform: kept ? 'scale(0.06, 0.04)' : 'scale(0.22, 0.09)' }
  ], {
    duration: kept ? 440 : 340,
    delay: 90,
    easing: ACCELERATE,
    fill: 'forwards'
  })

  const anims: Animation[] = []
  if (panelAnim) anims.push(panelAnim)
  if (leaving) anims.push(leaving)
  exitAnimations.set(card, anims)

  void (leaving?.finished ?? Promise.resolve()).then(
    () => removeCard(card),
    () => removeCard(card)
  )
  // Safety fallback in case the Web Animations API promise is stalled or cancelled.
  setTimeout(() => removeCard(card), 700)
  restack()
  if (getHoveredCard() === card) {
    setHoveredCard(null)
  }
  if (liveCards().length === 0) {
    if (removeTimer) clearTimeout(removeTimer)
    removeTimer = null
    dragStart = null
    setHoveredCard(null)
    // The last one has gone: the pill drops out of the notch as it arrives there.
    void (leaving?.finished ?? Promise.resolve()).then(
      () => liveCards().length === 0 && offerRecall(),
      () => undefined
    )
  }
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    const front = liveCards()[0]
    if (front) {
      closeCard(front)
      event.preventDefault()
    }
  }
})

window.wiser?.onDismissCard?.(() => {
  const front = liveCards()[0]
  if (front) closeCard(front)
})

// On Windows, `setIgnoreMouseEvents(true, { forward: true })` forwards `mousemove`
// reliably even when `pointerenter` on an unfocused overlay element does not fire.
// Sync hover state on `mousemove` so the close button and card actions always catch clicks.
window.addEventListener(
  'mousemove',
  (event) => {
    if (dragStart) return
    const target = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null
    const cardUnder = target?.closest<HTMLElement>('.answer-card:not(.is-leaving)') ?? null
    const hovered = getHoveredCard()
    if (cardUnder) {
      const cardId = cardUnder.dataset['cardId']
      if (cardUnder !== hovered || cardStackMachine.getState().pointerMode !== 'interactive') {
        setHoveredCard(cardUnder)
        if (cardId) cardStackMachine.send({ type: 'HOVER_ENTER', cardId })
      }
    } else if (hovered) {
      const cardId = hovered.dataset['cardId']
      setHoveredCard(null)
      if (cardId) cardStackMachine.send({ type: 'HOVER_LEAVE', cardId })
    }
  },
  { passive: true }
)

/** Gone for good: the observer lets go of its frame too, or every card ever shown would be held on to. */
function removeCard(card: HTMLElement): void {
  if (!card.classList.contains('is-leaving')) return
  exitAnimations.delete(card)
  if (card.firstElementChild) frameObserver.unobserve(card.firstElementChild)
  const cardId = card.dataset['cardId']
  card.remove()
  if (cardId) {
    cardStackMachine.send({ type: 'EXIT_ANIMATION_COMPLETE', cardId })
  }
  // The pointer may already rest on the card now in front: the stack doesn't hear a card entered while one is leaving,
  // and left as it is the overlay would hand that card's clicks (its close button too) to the app underneath.
  const underPointer = [getHoveredCard(), stack.querySelector<HTMLElement>('.answer-card:hover')].find(
    (candidate) => candidate?.isConnected && !candidate.classList.contains('is-leaving')
  )
  const underPointerId = underPointer?.dataset['cardId']
  if (underPointer && underPointerId && cardStackMachine.getState().pointerMode !== 'interactive') {
    setHoveredCard(underPointer)
    cardStackMachine.send({ type: 'HOVER_ENTER', cardId: underPointerId })
  }
}

/** The point on (or off) the card that it shrinks toward: scaling about a point outside it moves it there. */
function originToward(card: HTMLElement, point: { x: number; y: number }): string {
  const bounds = card.getBoundingClientRect()
  if (bounds.width === 0) return '50% 0%'
  return `${point.x - bounds.left}px ${point.y - bounds.top}px`
}

/** Toward the buddy if it's out, else the card's own top edge. */
function exitOrigin(card: HTMLElement): string {
  const presence = cursorPresence()
  const bounds = card.getBoundingClientRect()
  if (!presence || bounds.width === 0) return '50% 0%'
  const x = Math.min(Math.max(presence.x - bounds.left, 0), bounds.width)
  const y = Math.min(Math.max(presence.y - bounds.top, 0), bounds.height)
  return `${x}px ${y}px`
}

function closeAllCards(): void {
  liveCards().forEach(closeCard)
}

function titleElement(card: AnswerCard): HTMLElement {
  return element('h2', 'answer-card__title reveal', renderRichText(card.title || KIND_LOOKS[card.kind].label))
}

/** The body's content (what renderCardBody made), after the title. */
function contentOf(body: Element): Element | null {
  return body.querySelector(':scope > .answer-card__title + *')
}

function closeButton(cardElement: HTMLElement): HTMLButtonElement {
  const button = element('button', 'answer-card__tool answer-card__close', toolIcon(icon('close', 15, 2.2)))
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', 'Close')
  button.title = 'Close'
  button.addEventListener('pointerdown', (event) => {
    event.stopPropagation()
  })
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    closeCard(cardElement)
  })
  return button
}

/** Copy as image: the card itself, for sharing in a chat. */
function snapshotButton(cardElement: HTMLElement): HTMLButtonElement {
  const button = element('button', 'answer-card__tool answer-card__snapshot', toolIcon(icon('camera', 15)))
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', 'Copy as image')
  button.title = 'Copy as image'
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    void copyCardAsImage(cardElement, button)
  })
  return button
}

/** Room around the card in the image, so its soft shadow is in the picture too. */
const SNAPSHOT_MARGIN_PX = 18

/**
 * Copies the card as a picture: its buttons step aside for a frame, the
 * overlay is captured around it, then everything comes back.
 */
async function copyCardAsImage(cardElement: HTMLElement, button: HTMLButtonElement): Promise<void> {
  if (button.dataset['busy']) return
  button.dataset['busy'] = '1'
  cardElement.classList.add('is-snapshot')
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const bounds = cardElement.getBoundingClientRect()
  let result: CardActionResult
  try {
    result = await window.wiser.runCardAction({
      kind: 'copy-card-image',
      rect: { x: bounds.x - SNAPSHOT_MARGIN_PX, y: bounds.y - SNAPSHOT_MARGIN_PX, width: bounds.width + SNAPSHOT_MARGIN_PX * 2, height: bounds.height + SNAPSHOT_MARGIN_PX * 2 }
    })
  } catch {
    result = { ok: false, message: "Couldn't copy" }
  }
  cardElement.classList.remove('is-snapshot')
  const glyph = button.querySelector('.answer-card__tool-icon') as HTMLElement
  button.classList.add(result.ok ? 'is-done' : 'is-failed')
  await swapContent(glyph, icon(result.ok ? 'check' : 'close', 15, 2.4))
  await wait(BUTTON_RESULT_MS)
  if (!button.isConnected) return
  button.classList.remove('is-done', 'is-failed')
  await swapContent(glyph, icon('camera', 15))
  delete button.dataset['busy']
}

function toolIcon(svg: string): string {
  return `<span class="answer-card__tool-icon">${svg}</span>`
}

function actionButton(button: CardButton, cardElement: HTMLElement, isShown: boolean): HTMLButtonElement {
  const buttonElement = element('button', `card-button reveal${isShown ? ' is-shown' : ''}${button.isPrimary ? ' is-primary' : ''}`)
  buttonElement.setAttribute('type', 'button')
  const restingLabel = `${icon(button.icon)}<span>${escapeHtml(button.label)}</span>`
  buttonElement.append(element('span', 'card-button__label', restingLabel))
  buttonElement.addEventListener('click', async (event) => {
    event.stopPropagation()
    if (buttonElement.dataset['busy']) return
    buttonElement.dataset['busy'] = '1'
    buttonElement.classList.add('is-busy')
    let result: CardActionResult
    try {
      result = await window.wiser.runCardAction(await button.action())
    } catch {
      result = { ok: false, message: "Couldn't do that" }
    }
    buttonElement.classList.remove('is-busy')
    if (result.card) {
      delete buttonElement.dataset['busy']
      updateCard(cardElement, { ...result.card, cursorX: stackPosition.x, cursorY: stackPosition.y })
      return
    }
    buttonElement.classList.add(result.ok ? 'is-done' : 'is-failed')
    await swapLabel(buttonElement, `${icon(result.ok ? 'check' : 'close', 16, 2.4)}<span>${escapeHtml(result.message)}</span>`)
    await wait(BUTTON_RESULT_MS)
    if (!buttonElement.isConnected) return
    buttonElement.classList.remove('is-done', 'is-failed')
    await swapLabel(buttonElement, restingLabel)
    delete buttonElement.dataset['busy']
  })
  return buttonElement
}

/** A button's label lifts away, the button eases to its new width, and the new label settles in. */
async function swapLabel(buttonElement: HTMLElement, html: string): Promise<void> {
  const label = buttonElement.querySelector('.card-button__label') as HTMLElement
  const fromWidth = buttonElement.offsetWidth
  await swapContent(label, html, () => {
    const toWidth = buttonElement.offsetWidth
    if (Math.abs(toWidth - fromWidth) > 1) animate(buttonElement, [{ width: `${fromWidth}px` }, { width: `${toWidth}px` }], { duration: 450 })
  })
}

/** Out (up, blurring), new content, back in (from below). `afterSwap` runs once the new content is in place. */
async function swapContent(target: HTMLElement, html: string, afterSwap?: () => void): Promise<void> {
  const leaving = animate(target, [{ opacity: 1, transform: 'none', filter: 'blur(0px)' }, { opacity: 0, transform: 'translateY(-6px)', filter: 'blur(3px)' }], { duration: 130, easing: ACCELERATE, fill: 'forwards' })
  await (leaving?.finished ?? Promise.resolve()).catch(() => undefined)
  target.innerHTML = html
  afterSwap?.()
  leaving.cancel()
  animate(target, [{ opacity: 0, transform: 'translateY(6px)', filter: 'blur(3px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { duration: 450 })
}

/**
 * The overlay lets every click through, except while the pointer is over a
 * card: then the card catches it, so it can be dragged, scrolled and used.
 */
function makeInteractive(card: HTMLElement, dragHandle: HTMLElement): void {
  card.addEventListener('pointerenter', () => {
    if (card.classList.contains('is-leaving')) return
    setHoveredCard(card)
    const cardId = card.dataset['cardId']
    if (cardId) {
      cardStackMachine.send({ type: 'HOVER_ENTER', cardId })
    }
    // Touched: the user is working with it, so it no longer leaves on its own.
    if (removeTimer) clearTimeout(removeTimer)
    removeTimer = null
  })
  card.addEventListener('pointerleave', () => {
    if (getHoveredCard() === card) {
      setHoveredCard(null)
    }
    const cardId = card.dataset['cardId']
    if (cardId) {
      cardStackMachine.send({ type: 'HOVER_LEAVE', cardId })
    }
  })
  // A pill unfolds when it's clicked.
  card.addEventListener('pointerdown', (event) => {
    if ((event.target as HTMLElement).closest('.answer-card__close')) return
    if (card.dataset['depth'] !== '0') bringToFront(card)
  })

  dragHandle.addEventListener('pointerdown', (event) => {
    if ((event.target as HTMLElement).closest('button') || card.dataset['depth'] !== '0') return
    dragStart = { pointerX: event.clientX, pointerY: event.clientY, stackX: stackPosition.x, stackY: stackPosition.y }
    dragHandle.setPointerCapture(event.pointerId)
    stack.classList.add('is-dragging')
    const cardId = card.dataset['cardId']
    if (cardId) {
      cardStackMachine.send({ type: 'DRAG_START', cardId })
    }
  })
  dragHandle.addEventListener('pointermove', (event) => {
    if (!dragStart) return
    const x = clamp(dragStart.stackX + event.clientX - dragStart.pointerX, 0, window.innerWidth - card.offsetWidth)
    const y = clamp(dragStart.stackY + event.clientY - dragStart.pointerY, 0, window.innerHeight - 48)
    moveStack(x, y, false)
  })
  const endDrag = (): void => {
    if (dragStart) {
      dragStart = null
      stack.classList.remove('is-dragging')
      cardStackMachine.send({ type: 'DRAG_END' })
    }
  }
  dragHandle.addEventListener('pointerup', endDrag)
  dragHandle.addEventListener('pointercancel', endDrag)
}

function moveStack(x: number, y: number, glide: boolean): void {
  stackPosition = { x, y }
  stack.classList.toggle('is-placing', !glide)
  stack.style.transform = `translate(${x}px, ${y}px)`
  if (!glide && !stack.classList.contains('is-dragging')) {
    // Applied without a transition, then transitions come back for the next glide.
    void stack.offsetWidth
    stack.classList.remove('is-placing')
  }
}

/** What Wiser marked on the screen, so a new card keeps off it when it can. */
function markRects(): Rect[] {
  return Array.from(document.querySelectorAll('.screen-mark:not(.is-leaving) .screen-mark__footprint, .screen-mark__footprint.screen-mark:not(.is-leaving)')).map((mark) => {
    const rect = mark.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  })
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}
