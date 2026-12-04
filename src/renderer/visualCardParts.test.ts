// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerCard, SceneObject } from '../shared/ipc'

/** The 3D view stands in for three.js: it keeps what the card asks of it. */
const view = vi.hoisted(() => ({
  listener: null as ((index: number | null) => void) | null,
  picked: [] as Array<number | null>,
  shownSteps: [] as number[]
}))
vi.mock('./visualScene', () => ({
  createSceneView: () => ({
    render: () => {},
    showStep: (step: number) => view.shownSteps.push(step),
    highestStep: () => 2,
    snapshot: () => document.createElement('canvas'),
    dispose: () => {},
    onPick: (listener: ((index: number | null) => void) | null) => (view.listener = listener),
    pickPart: (index: number | null) => view.picked.push(index),
    partRect: (index: number) => ({ left: index * 10, top: 20, right: index * 10 + 40, bottom: 60 })
  })
}))

const { letGoOfCardParts, pointAtCardPart, renderVisualBody, setPartAsker } = await import('./visualCard')

function part(overrides: Partial<SceneObject>): SceneObject {
  return { shape: 'box', position: [0, 0, 0], size: [1, 1, 1], rotation: [0, 0, 0], color: '#888888', opacity: 1, label: null, step: 1, spin: null, points: null, ...overrides }
}

const engine: Extract<AnswerCard, { kind: 'scene' }> = {
  kind: 'scene',
  title: 'Car engine',
  steps: ['The pistons move', 'The crankshaft turns'],
  objects: [part({ label: 'Piston', shape: 'cylinder' }), part({ step: 2 })]
}

describe('clicking a part of a 3D model on a card', () => {
  beforeEach(() => {
    view.listener = null
    view.picked = []
    view.shownSteps = []
  })
  afterEach(() => setPartAsker(null))

  it('holds the part up, names it while Wiser is asked, then shows what Wiser says, and lets go on a click on nothing', async () => {
    let answer: (result: { ok: boolean; text: string }) => void = () => {}
    const asker = vi.fn(() => new Promise<{ ok: boolean; text: string }>((resolve) => (answer = resolve)))
    setPartAsker(asker)
    const body = renderVisualBody(engine)
    await vi.waitFor(() => expect(view.listener).not.toBeNull())
    const caption = body.querySelector('.card-visual__caption')!

    view.listener!(0)
    expect(asker).toHaveBeenCalledWith(engine, 0)
    expect(view.picked).toEqual([0])
    expect(caption.textContent).toBe('Piston')
    expect(caption.classList.contains('is-asking')).toBe(true)

    answer({ ok: true, text: 'It slides up and down and turns the crankshaft.' })
    await vi.waitFor(() => expect(caption.classList.contains('is-asking')).toBe(false))
    expect(caption.textContent).toBe('Piston It slides up and down and turns the crankshaft.')

    // Back to the step it was on.
    view.listener!(null)
    expect(caption.textContent).toBe('The pistons move')
    expect(caption.classList.contains('is-asking')).toBe(false)
  })

  it("names a part with no label plainly, says so when there's no answer, and ignores an answer that came too late", async () => {
    const answers: Array<(result: { ok: boolean; text: string }) => void> = []
    setPartAsker(() => new Promise((resolve) => answers.push(resolve)))
    const body = renderVisualBody(engine)
    await vi.waitFor(() => expect(view.listener).not.toBeNull())
    const caption = body.querySelector('.card-visual__caption')!

    view.listener!(1)
    expect(caption.textContent).toBe('This part')
    // Another part clicked before the first answer came: only the newest one's words show.
    view.listener!(0)
    answers[1]!({ ok: false, text: "This hour's free limit is reached." })
    await vi.waitFor(() => expect(caption.classList.contains('is-failed')).toBe(true))
    answers[0]!({ ok: true, text: 'A late answer about the other part.' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(caption.textContent).toBe("Piston This hour's free limit is reached.")
  })

  it('cannot be clicked while the model is still being drawn, or where nothing can answer (the Hub)', async () => {
    setPartAsker(async () => ({ ok: true, text: 'unused' }))
    const isBuilt = (body: HTMLElement) => () => expect(body.querySelector('.card-visual__stage')!.classList.contains('is-loading')).toBe(false)
    const live = renderVisualBody({ ...engine, isLive: true })
    await vi.waitFor(isBuilt(live))
    expect(view.listener).toBeNull()
    // Finished: now it can.
    ;(live as { updateCard?: (card: AnswerCard) => void }).updateCard!({ ...engine, isLive: false })
    expect(view.listener).not.toBeNull()

    setPartAsker(null)
    view.listener = null
    const inHub = renderVisualBody(engine)
    await vi.waitFor(isBuilt(inHub))
    expect(view.listener).toBeNull()
  })

  it('holds up a part Wiser points at as it talks, on the card in front, and lets go when the next answer starts', async () => {
    const card = document.createElement('section')
    card.dataset['depth'] = '0'
    const body = renderVisualBody(engine)
    card.append(body)
    document.body.append(card)
    await vi.waitFor(() => expect(body.querySelector('.card-visual__stage')!.classList.contains('is-loading')).toBe(false))
    const caption = body.querySelector('.card-visual__caption')!

    expect(pointAtCardPart(0)).toEqual({ left: 0, top: 20, right: 40, bottom: 60 })
    expect(view.picked).toEqual([0])
    expect(caption.textContent).toBe('Piston')
    expect(caption.classList.contains('is-asking')).toBe(false)
    expect(pointAtCardPart(9)).toBeNull()

    letGoOfCardParts()
    expect(caption.textContent).toBe('The pistons move')

    // A card that has gone is never pointed into.
    card.remove()
    expect(pointAtCardPart(0)).toBeNull()
  })
})
