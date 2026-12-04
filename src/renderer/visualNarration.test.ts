// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

/** A picture explained as it's drawn: the card shows each step as the voice reaches it, never ahead. */
describe('a picture narrated as it is drawn', () => {
  beforeEach(() => {
    const scope = globalThis as unknown as Record<string, unknown>
    if (typeof scope['SVGGeometryElement'] === 'undefined') scope['SVGGeometryElement'] = (window as unknown as Record<string, unknown>)['SVGElement']
    if (typeof (window as unknown as Record<string, unknown>)['wiser'] === 'undefined') {
      ;(window as unknown as Record<string, unknown>)['wiser'] = { setPointerMode: () => {}, runCardAction: async () => ({ ok: true }) }
    }
    if (typeof Element.prototype.animate === 'undefined') {
      Element.prototype.animate = () => ({ cancel: () => {}, finish: () => {}, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as Animation
    }
    if (typeof scope['ResizeObserver'] === 'undefined') {
      scope['ResizeObserver'] = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  it('holds later steps back until their line is said, then shows the whole picture', async () => {
    document.body.innerHTML = `
      <div id="solution-card-layer"></div>
      <div id="buddy" hidden><canvas class="buddy__canvas"></canvas><span class="buddy__caption"></span></div>
    `
    const { showAnswerCard } = await import('./answerCard')
    const svg = (groups: number): string =>
      `<svg viewBox="0 0 800 500"><rect x="10" y="10" width="100" height="60"/>${Array.from({ length: groups }, (_, index) => `<g data-step="${index + 1}"><text x="60" y="${45 + index * 20}">Part ${index + 1}</text></g>`).join('')}</svg>`
    const card = (overrides: Record<string, unknown>) =>
      ({ kind: 'diagram' as const, id: 'visual-1', title: 'Handshake', steps: ['Client says hello.', 'Server answers.', 'Client confirms.'], svg: '', cursorX: 400, cursorY: 300, isLive: true, ...overrides }) as Parameters<typeof showAnswerCard>[0]
    const hiddenSteps = (): Array<string | null> => Array.from(document.querySelectorAll('.card-visual__stage svg [data-step].is-future'), (group) => group.getAttribute('data-step'))
    const caption = (): string | undefined => document.querySelector('.card-visual__caption')?.textContent ?? undefined
    const count = (): string | undefined => document.querySelector('.card-visual__count')?.textContent ?? undefined

    showAnswerCard(card({}))
    // Everything is drawn already, but the voice has only reached step 1.
    showAnswerCard(card({ svg: svg(3), shownStep: 1 }))
    expect(hiddenSteps()).toEqual(['2', '3'])
    expect(caption()).toBe('Client says hello.')
    expect(count()).toBe('1/3')

    showAnswerCard(card({ svg: svg(3), shownStep: 2 }))
    expect(hiddenSteps()).toEqual(['3'])
    expect(caption()).toBe('Server answers.')

    showAnswerCard(card({ svg: svg(3), isLive: false }))
    expect(hiddenSteps()).toEqual([])
  })
})
