// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerCardOverlayEvent } from '../shared/ipc'

describe('answerCard with CardStackMachine', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="solution-card-layer"></div>
      <div id="buddy" hidden><canvas class="buddy__canvas"></canvas><span class="buddy__caption"></span></div>
    `
    const scope = globalThis as unknown as Record<string, unknown>
    if (typeof scope['SVGGeometryElement'] === 'undefined') {
      scope['SVGGeometryElement'] = (window as unknown as Record<string, unknown>)['SVGElement']
    }
    if (typeof (window as unknown as Record<string, unknown>)['wiser'] === 'undefined') {
      ;(window as unknown as Record<string, unknown>)['wiser'] = {
        setPointerMode: vi.fn(),
        runCardAction: async () => ({ ok: true })
      }
    }
    if (typeof Element.prototype.animate === 'undefined') {
      Element.prototype.animate = () =>
        ({
          cancel: vi.fn(),
          finish: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn()
        }) as unknown as Animation
    }
    if (typeof scope['ResizeObserver'] === 'undefined') {
      scope['ResizeObserver'] = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  beforeEach(async () => {
    const { cardStackMachine } = await import('./answerCard')
    cardStackMachine.send({ type: 'CLEAR_ALL' })
    const stack = document.querySelector('.card-stack')
    stack?.replaceChildren()
  })

  it('eliminates card duplication bug when card arrives during exit animation', async () => {
    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    const card: AnswerCardOverlayEvent = {
      kind: 'steps',
      id: 'dup-test-card',
      title: 'Fix Duplication',
      steps: ['Step 1', 'Step 2'],
      answer: 'Done',
      cursorX: 200,
      cursorY: 200
    }

    // 1. First arrival
    showAnswerCard(card)
    const elements1 = document.querySelectorAll('.answer-card[data-card-id="dup-test-card"]')
    expect(elements1.length).toBe(1)
    const cardEl = elements1[0] as HTMLElement
    expect(cardEl.classList.contains('is-leaving')).toBe(false)
    expect(cardStackMachine.getState().status).toBe('presenting')

    // 2. Trigger close -> card is marked leaving
    const closeBtn = cardEl.querySelector('.answer-card__close') as HTMLButtonElement
    closeBtn.click()
    expect(cardEl.classList.contains('is-leaving')).toBe(true)
    expect(cardStackMachine.getState().status).toBe('animating_exit')

    // 3. Card re-arrives while still in exit animation
    showAnswerCard({
      ...card,
      title: 'Resurrected Card'
    })

    // Bug prevented: NO second DOM element created!
    const elementsAfter = document.querySelectorAll('.answer-card[data-card-id="dup-test-card"]')
    expect(elementsAfter.length).toBe(1)
    expect(elementsAfter[0]).toBe(cardEl)
    // is-leaving class was removed and card was restored
    expect(cardEl.classList.contains('is-leaving')).toBe(false)
    expect(cardStackMachine.getState().status).toBe('presenting')
    expect(cardStackMachine.getState().cards).toHaveLength(1)
    expect(cardStackMachine.getState().cards[0]).toMatchObject({ id: 'dup-test-card', fold: 'open', depth: 0 })
  })

  it('coordinates pointer modes via cardStackMachine during hover lifecycle', async () => {
    const setPointerModeSpy = vi.fn()
    ;(window as unknown as Record<string, unknown>)['wiser'] = {
      setPointerMode: setPointerModeSpy,
      runCardAction: async () => ({ ok: true })
    }

    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    showAnswerCard({
      kind: 'draft',
      id: 'pointer-test-card',
      title: 'Draft',
      text: 'Sample text',
      cursorX: 100,
      cursorY: 100
    })

    const cardEl = document.querySelector('.answer-card[data-card-id="pointer-test-card"]') as HTMLElement
    expect(cardEl).not.toBeNull()

    // Hover enters -> interactive
    cardEl.dispatchEvent(new Event('pointerenter'))
    expect(cardStackMachine.getState().pointerMode).toBe('interactive')
    expect(setPointerModeSpy).toHaveBeenLastCalledWith('interactive')

    // Hover leaves -> watch
    cardEl.dispatchEvent(new Event('pointerleave'))
    expect(cardStackMachine.getState().pointerMode).toBe('watch')
    expect(setPointerModeSpy).toHaveBeenLastCalledWith('watch')

    // Close card -> pass-through
    const closeBtn = cardEl.querySelector('.answer-card__close') as HTMLButtonElement
    closeBtn.click()
    expect(cardStackMachine.getState().pointerMode).toBe('pass-through')
    expect(setPointerModeSpy).toHaveBeenLastCalledWith('pass-through')
  })

  it('restacks cards and folds older cards up to MAX_STACKED_CARDS', async () => {
    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    showAnswerCard({
      kind: 'steps',
      id: 'stack-c1',
      title: 'Card 1',
      steps: ['s1'],
      answer: 'a1',
      cursorX: 100,
      cursorY: 100
    })
    showAnswerCard({
      kind: 'steps',
      id: 'stack-c2',
      title: 'Card 2',
      steps: ['s2'],
      answer: 'a2',
      cursorX: 100,
      cursorY: 100
    })

    const c1 = document.querySelector('.answer-card[data-card-id="stack-c1"]') as HTMLElement
    const c2 = document.querySelector('.answer-card[data-card-id="stack-c2"]') as HTMLElement

    expect(c2.dataset['fold']).toBe('open')
    expect(c1.dataset['fold']).toBe('folded')
    expect(cardStackMachine.getState().cards[0]?.id).toBe('stack-c2')
    expect(cardStackMachine.getState().cards[1]?.id).toBe('stack-c1')

    // Click c1 (pill) to bring it to front
    c1.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(c1.dataset['fold']).toBe('open')
    expect(c2.dataset['fold']).toBe('folded')
    expect(cardStackMachine.getState().cards[0]?.id).toBe('stack-c1')
    expect(cardStackMachine.getState().cards[1]?.id).toBe('stack-c2')
  })

  it('restores card and cancels exit animation when CARD_UPDATED arrives during exit animation', async () => {
    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    showAnswerCard({
      kind: 'draft',
      id: 'stream-exit-card',
      title: 'Initial Title',
      text: 'Draft stream 1',
      isLive: true,
      cursorX: 100,
      cursorY: 100
    })

    const cardEl = document.querySelector('.answer-card[data-card-id="stream-exit-card"]') as HTMLElement
    expect(cardEl).not.toBeNull()

    // Close card -> animating exit
    const closeBtn = cardEl.querySelector('.answer-card__close') as HTMLButtonElement
    closeBtn.click()
    expect(cardEl.classList.contains('is-leaving')).toBe(true)
    expect(cardStackMachine.getState().status).toBe('animating_exit')

    // Live update arrives before exit animation completes
    showAnswerCard({
      kind: 'draft',
      id: 'stream-exit-card',
      title: 'Updated Stream Title',
      text: 'Draft stream 2 updated',
      isLive: false,
      cursorX: 100,
      cursorY: 100
    })

    expect(cardEl.classList.contains('is-leaving')).toBe(false)
    expect(cardStackMachine.getState().status).toBe('presenting')
    expect(cardStackMachine.getState().cards).toHaveLength(1)
    expect(cardEl.querySelector('.answer-card__title')?.textContent).toContain('Updated Stream Title')
    // No duplicate DOM elements
    expect(document.querySelectorAll('.answer-card[data-card-id="stream-exit-card"]').length).toBe(1)
  })

  it('closes front card when Escape key is pressed', async () => {
    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    showAnswerCard({
      kind: 'steps',
      id: 'esc-test-card',
      title: 'Escape Test',
      steps: ['s1'],
      answer: 'a1',
      cursorX: 100,
      cursorY: 100
    })

    const cardEl = document.querySelector('.answer-card[data-card-id="esc-test-card"]') as HTMLElement
    expect(cardEl.classList.contains('is-leaving')).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(cardEl.classList.contains('is-leaving')).toBe(true)
    expect(cardStackMachine.getState().status).toBe('animating_exit')
  })

  it('tracks drag interactions on the machine', async () => {
    const { showAnswerCard, cardStackMachine } = await import('./answerCard')

    showAnswerCard({
      kind: 'steps',
      id: 'drag-test-card',
      title: 'Drag Test',
      steps: ['s1'],
      answer: 'a1',
      cursorX: 100,
      cursorY: 100
    })

    const cardEl = document.querySelector('.answer-card[data-card-id="drag-test-card"]') as HTMLElement
    const head = cardEl.querySelector('.answer-card__head') as HTMLElement
    head.setPointerCapture = vi.fn()

    // Hover enters first (interacting state)
    cardEl.dispatchEvent(new Event('pointerenter'))
    expect(cardStackMachine.getState().status).toBe('interacting')

    // Pointer down on header starts drag
    head.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true }))
    expect(cardStackMachine.getState().status).toBe('interacting')
    if (cardStackMachine.getState().status === 'interacting') {
      expect((cardStackMachine.getState() as any).isDragging).toBe(true)
    }

    // Pointer up ends drag
    head.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    if (cardStackMachine.getState().status === 'interacting') {
      expect((cardStackMachine.getState() as any).isDragging).toBe(false)
    }
  })
})
