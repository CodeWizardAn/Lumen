import type { AnswerCard } from '../shared/ipc'
import { element, escapeHtml, icon, renderRichText } from './cardBodies'
import { createDiagramView } from './visualDiagram'
import type { SceneView } from './visualScene'

/**
 * A picture card's body: the drawing (2D or 3D) and, under it, the caption of
 * the step being shown. A finished picture plays through its steps once, each
 * for as long as its caption takes to read; one that arrives while still being
 * drawn just grows, newest step showing. Arrows and Play again step through it
 * by hand.
 */

export type VisualCard = Extract<AnswerCard, { kind: 'diagram' } | { kind: 'scene' }>
type SceneCard = Extract<AnswerCard, { kind: 'scene' }>

/** Asks Wiser about one part of a 3D model on a card: its words, or why there are none. */
export type PartAsker = (card: SceneCard, part: number) => Promise<{ ok: boolean; text: string }>
let partAsker: PartAsker | null = null

/**
 * Lets a click on a part of a 3D model ask Wiser what it is: set by the overlay, whose cards answer it in the card's
 * caption. The Hub never sets it, so its models only turn.
 */
export function setPartAsker(asker: PartAsker | null): void {
  partAsker = asker
}

interface PartRect {
  left: number
  top: number
  right: number
  bottom: number
}
/** A 3D model on a card that Wiser can point into: `point` holds a part up (null lets go) and says where it is. */
interface PointableScene {
  body: HTMLElement
  point: (index: number | null) => PartRect | null
  wasOnPage: boolean
}
const pointableScenes = new Set<PointableScene>()

/** The 3D models on cards on the page now, newest last; ones whose card has gone are forgotten. */
function scenesOnPage(): PointableScene[] {
  for (const scene of [...pointableScenes]) {
    if (scene.body.isConnected) scene.wasOnPage = true
    else if (scene.wasOnPage) pointableScenes.delete(scene)
  }
  return [...pointableScenes].filter((scene) => scene.body.isConnected && !scene.body.closest('.is-leaving'))
}

/**
 * Wiser points at a part of the 3D model on its card while it talks ([[part N]], server/src/screenMarks.ts): the card
 * in front (else the newest) holds the part up and names it. The screenshot never shows Wiser's own card, so this is
 * how it points into one, and the card can be anywhere they have moved it. Returns where the part is, or null.
 */
export function pointAtCardPart(index: number): PartRect | null {
  const scenes = scenesOnPage()
  const front = scenes.find((scene) => scene.body.closest('[data-depth="0"]')) ?? scenes.at(-1)
  return front?.point(index) ?? null
}

/** A new answer: parts held up for the last one are let go. */
export function letGoOfCardParts(): void {
  for (const scene of scenesOnPage()) scene.point(null)
}

/** A card body that takes new content in place (a picture still being drawn) and can hand out its picture. */
export interface LiveCardBody extends HTMLElement {
  updateCard?: (card: AnswerCard) => void
  pictureCanvas?: () => Promise<HTMLCanvasElement | null>
  pictureSvg?: () => string | null
  whenReady?: () => Promise<void>
}

interface PictureView {
  render(card: VisualCard): void
  showStep(step: number, animate: boolean): void
  highestStep(): number
}

/** Diagrams are exported at this size (the drawing is 800 x 500 units). */
const DIAGRAM_EXPORT_WIDTH = 1600
const DIAGRAM_EXPORT_HEIGHT = 1000
const ALL_STEPS = Number.POSITIVE_INFINITY

export function renderVisualBody(card: VisualCard): LiveCardBody {
  const body = element('div', `card-visual is-${card.kind}`) as LiveCardBody
  body.dataset['kind'] = card.kind
  const stage = element('div', 'card-visual__stage')
  const counter = element('span', 'card-visual__count')
  const caption = element('p', 'card-visual__caption')
  const previous = stepButton('prev', 'Previous step')
  const next = stepButton('next', 'Next step')
  const replay = stepButton('replay', 'Play again')
  const bar = element('div', 'card-visual__steps')
  bar.append(previous, counter, caption, next, replay)
  body.append(stage, bar)

  let current = card
  let view: PictureView | null = null
  let step = ALL_STEPS
  let playTimer: ReturnType<typeof setTimeout> | null = null
  /** A 3D model's own view, for clicking its parts. */
  let sceneView: SceneView | null = null
  /** The part they clicked, its words in the caption; each click (or step) outdates the answer of the one before. */
  let pickedPart: number | null = null
  let askCount = 0

  const stepCount = (): number => Math.max(current.steps.length, view?.highestStep() ?? 0)

  /** The caption goes back to the picture: a part's answer still on its way is no longer wanted. */
  const letGoOfPart = (): void => {
    pickedPart = null
    askCount += 1
    caption.classList.remove('is-asking', 'is-failed')
  }

  const show = (newStep: number, animate: boolean): void => {
    // A step shown takes the caption back from a part they clicked.
    letGoOfPart()
    step = newStep
    view?.showStep(step, animate)
    const count = stepCount()
    // Still being drawn: the caption of the newest step on screen, not of the last one written.
    const shown = current.isLive ? Math.max(1, Math.min(view?.highestStep() ?? 0, count)) : Math.min(step, count)
    bar.hidden = count === 0
    counter.textContent = count ? `${shown}/${count}` : ''
    const text = current.steps[shown - 1]
    caption.innerHTML = text ? renderRichText(text) : ''
    previous.disabled = shown <= 1
    next.disabled = step >= count
  }

  const stop = (): void => {
    if (playTimer) clearTimeout(playTimer)
    playTimer = null
    body.classList.remove('is-playing')
  }

  /** Through every step once, then everything at rest. */
  const play = (): void => {
    stop()
    const count = stepCount()
    if (count === 0) return show(ALL_STEPS, true)
    body.classList.add('is-playing')
    const advance = (shownStep: number): void => {
      show(shownStep, true)
      const words = (current.steps[shownStep - 1] ?? '').split(/\s+/).length
      playTimer = setTimeout(() => (shownStep < count ? advance(shownStep + 1) : (stop(), show(ALL_STEPS, false))), Math.min(6_000, Math.max(2_400, 1_200 + words * 300)))
    }
    advance(1)
  }

  previous.addEventListener('click', () => {
    stop()
    show(Math.max(1, Math.min(step, stepCount()) - 1), true)
  })
  next.addEventListener('click', () => {
    stop()
    show(Math.min(stepCount(), step + 1), true)
  })
  replay.addEventListener('click', () => {
    // From a blank stage, so every step draws in again.
    view?.showStep(0, false)
    play()
  })

  /**
   * A click on a part of the finished model: it is held up (the rest turn see-through) and its name shows in the
   * caption while Wiser is asked what it is, then Wiser's words. A click on nothing, or on the same part again, lets
   * it go and the caption goes back to the picture's steps.
   */
  const askAboutPart = async (index: number | null): Promise<void> => {
    if (!sceneView || !partAsker || current.kind !== 'scene' || current.isLive) return
    if (index === null || index === pickedPart) {
      if (pickedPart !== null) show(step, false)
      return
    }
    const part = current.objects[index]
    if (!part) return
    stop()
    pickedPart = index
    const asked = ++askCount
    sceneView.pickPart(index)
    const name = `<strong class="card-visual__part">${escapeHtml(part.label ?? 'This part')}</strong>`
    bar.hidden = false
    counter.textContent = ''
    caption.classList.remove('is-failed')
    caption.classList.add('is-asking')
    caption.innerHTML = name
    const answer = await partAsker(current, index).catch(() => ({ ok: false, text: "Couldn't ask about that part. Try again." }))
    if (asked !== askCount) return
    caption.classList.remove('is-asking')
    caption.classList.toggle('is-failed', !answer.ok)
    caption.innerHTML = `${name} ${renderRichText(answer.text)}`
  }
  /** Wiser pointing at a part as it talks about it: held up and named, with no question asked. */
  const pointAt = (index: number | null): PartRect | null => {
    if (!sceneView || current.kind !== 'scene' || current.isLive) return null
    if (index === null) {
      if (pickedPart !== null) show(step, false)
      return null
    }
    const part = current.objects[index]
    if (!part) return null
    stop()
    // A clicked part's answer still on its way would replace the name of the part Wiser is talking about.
    letGoOfPart()
    pickedPart = index
    sceneView.pickPart(index)
    bar.hidden = false
    counter.textContent = ''
    caption.innerHTML = `<strong class="card-visual__part">${escapeHtml(part.label ?? 'This part')}</strong>`
    return sceneView.partRect(index)
  }

  /** Parts can be clicked once the model is finished, and only where something can answer (the overlay). */
  const updatePicking = (): void => {
    sceneView?.onPick(partAsker && current.kind === 'scene' && !current.isLive ? (index) => void askAboutPart(index) : null)
  }

  /** Waiting for the first lines ("Drawing…"), or, finished with nothing drawn, saying so. */
  const markProgress = (): void => {
    stage.classList.toggle('is-waiting', !hasPicture(current) && Boolean(current.isLive))
    stage.classList.toggle('is-empty', !hasPicture(current) && !current.isLive)
  }

  const start = (): void => {
    markProgress()
    if (!view) return
    // A drawing still arriving shows everything as it comes; a finished one starts at its first step and plays.
    const isPlayed = !current.isLive && current.steps.length > 0
    view.showStep(isPlayed ? 1 : ALL_STEPS, false)
    view.render(current)
    if (current.kind === 'diagram' && (current.mermaid || current.penrose?.substance?.trim())) {
      // Wait for the diagram to be laid out (Mermaid or Penrose) before advancing step timers.
      show(isPlayed ? 1 : ALL_STEPS, false)
      return
    }
    if (isPlayed) play()
    else show(ALL_STEPS, false)
  }

  /** Explained as it's drawn: the card shows what the voice has reached, so the picture and the words go together. */
  let isNarrated = false
  const showNarrated = (narratedStep: number): void => {
    if (!view) return
    // From the first time, later steps wait for the voice: held back before the new drawing is built, so none flashes up early.
    if (!isNarrated) {
      isNarrated = true
      view.showStep(narratedStep, false)
    }
    view.render(current)
    view.showStep(narratedStep, true)
    step = narratedStep
    const count = stepCount()
    bar.hidden = count === 0
    counter.textContent = count && narratedStep ? `${Math.min(narratedStep, count)}/${count}` : ''
    const text = current.steps[narratedStep - 1]
    caption.innerHTML = text ? renderRichText(text) : ''
    previous.disabled = true
    next.disabled = true
  }

  body.updateCard = (nextCard) => {
    if (nextCard.kind !== current.kind) return
    current = nextCard as VisualCard
    // Redrawn (a follow-up changed the picture): its captions follow the new drawing.
    letGoOfPart()
    markProgress()
    updatePicking()
    if (!view) return
    stop()
    if (current.isLive && current.shownStep !== undefined) return showNarrated(current.shownStep)
    isNarrated = false
    // Built live: it grew as it was explained, so the finished drawing stays whole (Play again steps through it).
    view.showStep(ALL_STEPS, false)
    view.render(current)
    show(ALL_STEPS, false)
  }

  if (card.kind === 'diagram') {
    const diagram = createDiagramView(stage)
    let pendingPenrose: Promise<boolean> | null = null
    let penroseSeq = 0
    let userStepped = false
    const onUserStep = (): void => {
      userStepped = true
    }
    previous.addEventListener('click', onUserStep)
    next.addEventListener('click', onUserStep)
    replay.addEventListener('click', onUserStep)
    view = {
      render: (shown) => {
        if (shown.kind !== 'diagram') return
        const penrose = shown.penrose && typeof shown.penrose.substance === 'string' && shown.penrose.substance.trim().length > 0 ? shown.penrose : null
        const mermaid = shown.mermaid
        // Laid out by a library rather than drawn as it streams: compiled, then played step by step.
        const compile = mermaid ? () => diagram.renderMermaid(mermaid) : penrose ? () => diagram.renderPenrose(penrose, shown.svg) : null
        if (compile) {
          const seq = ++penroseSeq
          userStepped = false
          if (!stage.querySelector('svg')) {
            stage.classList.add('is-waiting')
            stage.classList.remove('is-empty')
          }
          pendingPenrose = compile().then((ok) => {
            if (seq !== penroseSeq) return ok
            if (!ok) {
              stage.classList.toggle('is-waiting', Boolean(current.isLive))
              stage.classList.toggle('is-empty', !current.isLive)
            } else {
              stage.classList.remove('is-waiting', 'is-empty')
              if (!current.isLive && current.steps.length > 0 && !userStepped && !body.classList.contains('is-playing') && step <= 1) {
                play()
              } else {
                show(step, false)
              }
            }
            return ok
          })
        } else {
          penroseSeq++
          pendingPenrose = null
          stage.classList.remove('is-loading')
          markProgress()
          diagram.render(shown.svg)
        }
      },
      showStep: diagram.showStep,
      highestStep: diagram.highestStep
    }
    body.whenReady = async () => {
      if (pendingPenrose) await pendingPenrose
    }
    body.pictureSvg = () => diagram.standaloneSvg(DIAGRAM_EXPORT_WIDTH, DIAGRAM_EXPORT_HEIGHT)
    body.pictureCanvas = async () => {
      if (pendingPenrose) await pendingPenrose
      const svg = diagram.standaloneSvg(DIAGRAM_EXPORT_WIDTH, DIAGRAM_EXPORT_HEIGHT)
      if (!svg) return null
      const image = new Image()
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      await image.decode()
      const picture = document.createElement('canvas')
      picture.width = DIAGRAM_EXPORT_WIDTH
      picture.height = DIAGRAM_EXPORT_HEIGHT
      picture.getContext('2d')!.drawImage(image, 0, 0)
      return picture
    }
    start()
  } else {
    // three.js is only loaded the first time a 3D card arrives.
    stage.classList.add('is-loading')
    void import('./visualScene').then(({ createSceneView }) => {
      stage.classList.remove('is-loading')
      const scene = createSceneView(stage)
      if (!scene) {
        stage.append(element('p', 'card-visual__fallback', "3D isn't available on this computer."))
        return
      }
      view = { render: (shown) => shown.kind === 'scene' && scene.render(shown.objects), showStep: scene.showStep, highestStep: scene.highestStep }
      sceneView = scene
      body.pictureCanvas = async () => scene.snapshot()
      start()
      updatePicking()
      pointableScenes.add({ body, point: pointAt, wasOnPage: false })
    })
  }
  return body
}

/** Whether anything has been drawn yet: a picture arrives first as its title and captions alone. */
export function hasPicture(card: VisualCard): boolean {
  return card.kind === 'diagram'
    ? card.svg.length > 0 || Boolean(card.mermaid) || Boolean(card.penrose && typeof card.penrose.substance === 'string' && card.penrose.substance.trim().length > 0)
    : card.objects.length > 0
}

/** The picture with its title on the card's dark background, as a PNG to copy or save. */
export async function visualAsPng(body: Element | null, title: string): Promise<string> {
  const picture = await (body as LiveCardBody | null)?.pictureCanvas?.()
  if (!picture) throw new Error('nothing drawn yet')
  const width = 1200
  const height = Math.round((width * picture.height) / picture.width)
  const padding = 28
  const titleHeight = 44
  const canvas = document.createElement('canvas')
  canvas.width = width + padding * 2
  canvas.height = height + padding * 2 + titleHeight
  const context = canvas.getContext('2d')!
  context.fillStyle = '#1C1C1E'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#F5F5F7'
  context.font = "600 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"
  context.fillText(title.replace(/\$/g, ''), padding, padding + 22)
  context.drawImage(picture, padding, padding + titleHeight, width, height)
  return canvas.toDataURL('image/png')
}

function stepButton(name: 'prev' | 'next' | 'replay', label: string): HTMLButtonElement {
  const button = element('button', `card-visual__step-button is-${name}`, icon(name))
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', label)
  button.title = label
  return button
}
