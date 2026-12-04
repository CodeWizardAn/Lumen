// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('renderVisualCard', () => {
  beforeEach(() => {
    if (typeof (global as any).SVGGeometryElement === 'undefined') {
      ;(global as any).SVGGeometryElement = (window as any).SVGElement
    }
    if (typeof (window as any).wiser === 'undefined') {
      ;(window as any).wiser = {
        setPointerMode: () => {},
        runCardAction: async () => ({ ok: true }),
      }
    }
    if (typeof Element.prototype.animate === 'undefined') {
      Element.prototype.animate = () =>
        ({
          cancel: () => {},
          finish: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
        } as any)
    }
    if (typeof (global as any).ResizeObserver === 'undefined') {
      ;(global as any).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  it('renders diagram and scene cards properly', async () => {
    document.body.innerHTML = `
      <div id="solution-card-layer"></div>
      <div id="buddy" hidden><canvas class="buddy__canvas"></canvas><span class="buddy__caption"></span></div>
    `
    const { showAnswerCard } = await import('./answerCard')
    const sampleDiagram = {
      kind: 'diagram' as const,
      id: 'diag-1',
      title: 'The TCP handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: '<svg viewBox="0 0 800 500"><rect x="10" y="10" width="100" height="60"/><g data-step="1"><text x="60" y="45">Input</text></g></svg>',
      cursorX: 400,
      cursorY: 300,
    }

    expect(() => showAnswerCard(sampleDiagram)).not.toThrow()
    const cardEl = document.querySelector('.answer-card[data-kind="diagram"]')
    expect(cardEl).not.toBeNull()
    const stage = cardEl?.querySelector('.card-visual__stage')
    expect(stage).not.toBeNull()
    const svg = stage?.querySelector('svg')
    expect(svg).not.toBeNull()

    const sampleScene = {
      kind: 'scene' as const,
      id: 'scene-1',
      title: 'Jet engine',
      steps: ['Intake', 'Compression'],
      objects: [
        { shape: 'cylinder' as const, position: [0, 0, 0] as [number, number, number], size: [2, 4, 2] as [number, number, number], color: '#64D2FF', step: 1, label: 'Fan', rotation: [0, 0, 0] as [number, number, number], opacity: 1, spin: null, points: null }
      ],
      cursorX: 400,
      cursorY: 300,
    }

    expect(() => showAnswerCard(sampleScene)).not.toThrow()
    const sceneCardEl = document.querySelector('.answer-card[data-kind="scene"]')
    expect(sceneCardEl).not.toBeNull()
  })

  it('handles live streaming arrival (blank then drawing)', async () => {
    const { showAnswerCard } = await import('./answerCard')
    // 1. Initial live blank card
    showAnswerCard({
      kind: 'diagram',
      id: 'diag-stream',
      title: 'Diagram streaming',
      steps: ['Step 1'],
      svg: '',
      isLive: true,
      cursorX: 200,
      cursorY: 200,
    })

    const card = document.querySelector('.answer-card[data-card-id="diag-stream"]') as HTMLElement
    expect(card).not.toBeNull()
    const stage = card.querySelector('.card-visual__stage') as HTMLElement
    expect(stage.classList.contains('is-waiting')).toBe(true)

    // 2. Updated card arrives with svg
    showAnswerCard({
      kind: 'diagram',
      id: 'diag-stream',
      title: 'Diagram streaming',
      steps: ['Step 1'],
      svg: '<svg viewBox="0 0 800 500"><circle cx="100" cy="100" r="50"/></svg>',
      isLive: false,
      cursorX: 200,
      cursorY: 200,
    })

    expect(stage.classList.contains('is-waiting')).toBe(false)
    const svg = stage.querySelector('svg')
    expect(svg).not.toBeNull()
  })

  it('handles live streaming arrival for 3D scene (blank then objects, testing async import race)', async () => {
    const { showAnswerCard } = await import('./answerCard')
    // 1. Initial live blank scene
    showAnswerCard({
      kind: 'scene',
      id: 'scene-stream',
      title: 'Scene streaming',
      steps: ['Step 1'],
      objects: [],
      isLive: true,
      cursorX: 200,
      cursorY: 200,
    })

    const card = document.querySelector('.answer-card[data-card-id="scene-stream"]') as HTMLElement
    expect(card).not.toBeNull()
    const stage = card.querySelector('.card-visual__stage') as HTMLElement
    expect(stage.classList.contains('is-loading')).toBe(true)

    // 2. Updated scene card arrives immediately with objects
    showAnswerCard({
      kind: 'scene',
      id: 'scene-stream',
      title: 'Scene streaming',
      steps: ['Step 1'],
      objects: [
        { shape: 'box' as const, position: [0, 0, 0] as [number, number, number], size: [1, 1, 1] as [number, number, number], color: '#64D2FF', step: 1, label: 'Cube', rotation: [0, 0, 0] as [number, number, number], opacity: 1, spin: null, points: null }
      ],
      isLive: false,
      cursorX: 200,
      cursorY: 200,
    })

    // Wait for dynamic import of visualScene
    await vi.waitFor(() => {
      expect(stage.classList.contains('is-loading')).toBe(false)
    }, { timeout: 5_000 })
  })

  it('recognizes Penrose diagrams in hasPicture and renders steps and SVG export cleanly', async () => {
    const { hasPicture, renderVisualBody } = await import('./visualCard')
    const { cardButtons } = await import('./cardBodies')

    expect(
      hasPicture({
        kind: 'diagram',
        title: 'Empty',
        steps: [],
        svg: ''
      })
    ).toBe(false)

    const penroseCard = {
      kind: 'diagram' as const,
      id: 'diag-penrose-1',
      title: 'Set Subset',
      steps: ['Draw set B', 'Draw subset A inside B'],
      svg: '',
      penrose: {
        pack: 'sets' as const,
        substance: 'Set A, B\nSubset(A, B)\nAutoLabel A, B',
        stepTargets: [['B'], ['A']]
      },
      isLive: false
    }

    expect(hasPicture(penroseCard)).toBe(true)

    const body = renderVisualBody(penroseCard)
    const stage = body.querySelector('.card-visual__stage') as HTMLElement
    expect(stage.classList.contains('is-waiting')).toBe(true)

    await body.whenReady?.()

    expect(stage.classList.contains('is-waiting')).toBe(false)
    expect(stage.classList.contains('is-empty')).toBe(false)
    expect(stage.querySelector('svg[data-penrose-pack="sets"]')).not.toBeNull()
    expect(body.querySelector('.card-visual__count')?.textContent).toBe('1/2')

    const svgText = body.pictureSvg?.()
    expect(svgText).toContain('<svg')
    expect(svgText).toContain('width="1600"')

    const buttons = cardButtons(penroseCard, body)
    const svgButton = buttons.find((b) => b.label === 'SVG')
    expect(svgButton).toBeDefined()
    const action = await svgButton!.action()
    expect(action.kind).toBe('save-file')
    if (action.kind === 'save-file') {
      expect(action.fileName).toBe('set-subset.svg')
      expect(action.text).toContain('<svg')
    }
  }, 20_000)

  it('falls back to raw SVG or marks .is-empty gracefully when Penrose compilation fails', async () => {
    const { renderVisualBody } = await import('./visualCard')

    const fallbackBody = renderVisualBody({
      kind: 'diagram',
      title: 'Fallback test',
      steps: ['Step 1'],
      svg: '<svg viewBox="0 0 800 500"><circle cx="150" cy="150" r="40"/></svg>',
      penrose: { pack: 'geometry', substance: 'BrokenSyntax(((' },
      isLive: false
    })
    await fallbackBody.whenReady?.()
    const fallbackStage = fallbackBody.querySelector('.card-visual__stage') as HTMLElement
    expect(fallbackStage.classList.contains('is-empty')).toBe(false)
    expect(fallbackStage.querySelector('svg circle')).not.toBeNull()

    const emptyBody = renderVisualBody({
      kind: 'diagram',
      title: 'Broken Penrose',
      steps: [],
      svg: '',
      penrose: { pack: 'geometry', substance: 'BrokenSyntax(((' },
      isLive: false
    })
    await emptyBody.whenReady?.()
    const emptyStage = emptyBody.querySelector('.card-visual__stage') as HTMLElement
    expect(emptyStage.classList.contains('is-waiting')).toBe(false)
    expect(emptyStage.classList.contains('is-empty')).toBe(true)
  }, 20_000)
})
