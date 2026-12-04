// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { PENROSE_PACKS, getPenrosePack } from './penrosePacks'
import { compilePenroseToSvg, resolveStepTargetsMap } from './penroseDiagram'
import { createDiagramView } from './visualDiagram'

beforeAll(() => {
  if (typeof (global as any).SVGGeometryElement === 'undefined') {
    ;(global as any).SVGGeometryElement = (window as any).SVGElement
  }
  if (typeof Element.prototype.animate === 'undefined') {
    Element.prototype.animate = () =>
      ({
        cancel: () => {},
        finish: () => {},
        addEventListener: () => {},
        removeEventListener: () => {}
      }) as any
  }
  const origGetContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, contextId: string, ...args: unknown[]) {
    if (contextId === '2d') {
      return {
        font: '',
        measureText: (text: string) => ({
          width: Math.max(8, text.length * 8),
          actualBoundingBoxAscent: 11,
          actualBoundingBoxDescent: 3,
          fontBoundingBoxAscent: 12,
          fontBoundingBoxDescent: 4
        })
      } as unknown as CanvasRenderingContext2D
    }
    return origGetContext.apply(this, [contextId, ...args] as [string])
  } as typeof HTMLCanvasElement.prototype.getContext
})

describe('Penrose 2D Diagram Packs & Compiler', () => {
  it('ships all 4 pre-built Domain/Style packs (geometry, vectors, sets, graphs)', () => {
    expect(Object.keys(PENROSE_PACKS)).toEqual(['geometry', 'vectors', 'sets', 'graphs'])
    for (const packId of ['geometry', 'vectors', 'sets', 'graphs'] as const) {
      const pack = getPenrosePack(packId)
      expect(pack).not.toBeNull()
      expect(pack!.domain.length).toBeGreaterThan(50)
      expect(pack!.style).toContain('canvas {')
      expect(pack!.style).toContain('width = 800')
      expect(pack!.style).toContain('height = 500')
    }
    expect(getPenrosePack('unknown')).toBeNull()
  })

  it('compiles a concise geometry Substance program to valid SVG with step groups', async () => {
    const svg = await compilePenroseToSvg(
      {
        pack: 'geometry',
        substance: [
          'Point A, B, C',
          'Triangle T := MakeTriangle(A, B, C)',
          'RightAngle(A, B, C)',
          'Segment s := MakeSegment(A, C)',
          'AutoLabel A, B, C'
        ].join('\n'),
        variation: 'geom-test-1',
        stepTargets: [['A', 'B', 'C', 'T'], ['s']]
      },
      'pgeom-'
    )
    expect(svg).not.toBeNull()
    expect(svg!.tagName.toLowerCase()).toBe('svg')
    expect(svg!.getAttribute('viewBox')).toBeTruthy()
    expect(svg!.getAttribute('data-penrose-pack')).toBe('geometry')
    expect(svg!.querySelectorAll('circle, polygon, line, polyline, path').length).toBeGreaterThan(0)
    expect(svg!.querySelector('[data-step="1"]')).not.toBeNull()
    expect(svg!.querySelector('[data-step="2"]')).not.toBeNull()
  }, 20_000)

  it('compiles a concise vectors/physics Substance program to valid SVG', async () => {
    const svg = await compilePenroseToSvg(
      {
        pack: 'vectors',
        substance: [
          'Body block',
          'Vector Fg, Fn',
          'OnBody(Fg, block)',
          'OnBody(Fn, block)',
          'Perpendicular(Fg, Fn)',
          'Label block $m$',
          'Label Fg $\\vec{F}_g$',
          'Label Fn $\\vec{F}_N$'
        ].join('\n'),
        variation: 'vec-test-1',
        stepTargets: [['block'], ['Fg', 'Fn']]
      },
      'pvec-'
    )
    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('data-penrose-pack')).toBe('vectors')
    expect(svg!.querySelectorAll('rect, line, circle, path').length).toBeGreaterThan(0)
    expect(svg!.querySelector('[data-step="1"]')).not.toBeNull()
    expect(svg!.querySelector('[data-step="2"]')).not.toBeNull()
  }, 20_000)

  it('compiles a concise sets Substance program to valid SVG', async () => {
    const svg = await compilePenroseToSvg(
      {
        pack: 'sets',
        substance: [
          'Set A, B',
          'Subset(A, B)',
          'Element x',
          'In(x, A)',
          'AutoLabel A, B, x'
        ].join('\n'),
        variation: 'sets-test-1',
        stepTargets: [['B'], ['A', 'x']]
      },
      'psets-'
    )
    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('data-penrose-pack')).toBe('sets')
    expect(svg!.querySelectorAll('circle').length).toBeGreaterThanOrEqual(3)
    expect(svg!.querySelector('[data-step="1"]')).not.toBeNull()
    expect(svg!.querySelector('[data-step="2"]')).not.toBeNull()
  }, 20_000)

  it('compiles a concise graphs Substance program to valid SVG', async () => {
    const svg = await compilePenroseToSvg(
      {
        pack: 'graphs',
        substance: [
          'StartNode S',
          'Node A',
          'AcceptNode T',
          'Edge e1 := DirectedEdge(S, A)',
          'Edge e2 := DirectedEdge(A, T)',
          'LeftOf(S, A)',
          'LeftOf(A, T)',
          'AutoLabel S, A, T'
        ].join('\n'),
        variation: 'graphs-test-1',
        stepTargets: [['S', 'A', 'e1'], ['T', 'e2']]
      },
      'pgraph-'
    )
    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('data-penrose-pack')).toBe('graphs')
    expect(svg!.querySelectorAll('circle, line').length).toBeGreaterThan(0)
    expect(svg!.querySelector('[data-step="1"]')).not.toBeNull()
    expect(svg!.querySelector('[data-step="2"]')).not.toBeNull()
  }, 20_000)

  it('fails gracefully (returns null without throwing) on invalid Penrose inputs and supports fallback SVG in createDiagramView', async () => {
    expect(await compilePenroseToSvg({ pack: 'geometry', substance: '' })).toBeNull()
    expect(await compilePenroseToSvg({ pack: 'geometry', substance: 'InvalidType foo := Bar(baz)' })).toBeNull()
    expect(await compilePenroseToSvg({ pack: 'invalid' as any, substance: 'Point A' })).toBeNull()

    const stage = document.createElement('div')
    const view = createDiagramView(stage)
    const ok = await view.renderPenrose(
      { pack: 'geometry', substance: 'NotValidPenroseSyntax(((' },
      '<svg viewBox="0 0 800 500"><g data-step="1"><circle cx="100" cy="100" r="40"/></g></svg>'
    )
    expect(ok).toBe(true)
    expect(stage.querySelector('svg circle')).not.toBeNull()
    expect(view.highestStep()).toBe(1)
  })

  it('resolves step targets from inline -- @step comments when stepTargets is omitted', () => {
    const map = resolveStepTargetsMap({
      pack: 'geometry',
      substance: '-- @step 1\nPoint A, B\n-- @step 2\nSegment s := MakeSegment(A, B)'
    })
    expect(map.get('A')).toBe(1)
    expect(map.get('B')).toBe(1)
    expect(map.get('s')).toBe(2)
  })

  it('compiles extended geometry predicates, text labels, and scoped marker IDs', async () => {
    const svg = await compilePenroseToSvg(
      {
        pack: 'geometry',
        substance: [
          'Point A, B, C, D',
          'Triangle T := MakeTriangle(A, B, C)',
          'Circle Cin := MakeCircle(D)',
          'Incircle(Cin, T)',
          'Point M := Midpoint(A, C)',
          'Segment s1 := MakeSegment(A, B)',
          'Segment s2 := MakeSegment(B, C)',
          'EqualLength(s1, s2)',
          'Ray R := MakeRay(A, C)',
          'Label M "Midpoint"'
        ].join('\n'),
        variation: 'geom-ext-1'
      },
      'pext-'
    )
    expect(svg).not.toBeNull()
    expect(svg!.querySelectorAll('polygon, circle, line, text').length).toBeGreaterThan(4)
    for (const el of Array.from(svg!.querySelectorAll('[id]'))) {
      expect(el.id.startsWith('pext-')).toBe(true)
    }
    for (const line of Array.from(svg!.querySelectorAll('line[marker-end]'))) {
      expect(line.getAttribute('marker-end')).toMatch(/^url\(#pext-/)
    }
  }, 20_000)

  it('compiles extended vectors, sets, and graphs constructors with text labels and -- @step SVG groups', async () => {
    const vecSvg = await compilePenroseToSvg(
      {
        pack: 'vectors',
        substance: [
          'Point O, P, Q',
          'Origin(O)',
          'Axis ax',
          'Horizontal(ax)',
          'Body blk',
          'Incline(blk, ax)',
          'Vector u := MakeVector(O, P)',
          'Vector v := MakeVector(O, Q)',
          'Vector sum := Add(u, v)',
          'Vector scaled := Scale(0.5, u)',
          'Vector proj := Project(u, v)',
          'Angle th := AngleBetween(u, v)',
          'Label sum "Net Force"'
        ].join('\n'),
        variation: 'vec-ext-1'
      },
      'pvext-'
    )
    expect(vecSvg).not.toBeNull()
    expect(vecSvg!.querySelectorAll('rect, line, path').length).toBeGreaterThan(4)

    const setsSvg = await compilePenroseToSvg(
      {
        pack: 'sets',
        substance: [
          '-- @step 1',
          'Set A, B, C',
          'Intersecting(A, B)',
          'Disjoint(A, C)',
          '-- @step 2',
          'Set I := Intersect(A, B)',
          'Element x, y',
          'In(x, I)',
          'NotIn(y, A)',
          'AutoLabel All'
        ].join('\n'),
        variation: 'sets-ext-1'
      },
      'psext-'
    )
    expect(setsSvg).not.toBeNull()
    expect(setsSvg!.querySelector('[data-step="1"]')).not.toBeNull()
    expect(setsSvg!.querySelector('[data-step="2"]')).not.toBeNull()

    const graphSvg = await compilePenroseToSvg(
      {
        pack: 'graphs',
        substance: [
          'StartNode q0',
          'HighlightNode q1',
          'Node q2',
          'Above(q0, q2)',
          'Edge loop := SelfLoop(q1)',
          'Edge e := UndirectedEdge(q1, q2)',
          'HighlightEdge(e)',
          'Label q1 "Active"'
        ].join('\n'),
        variation: 'graphs-ext-1'
      },
      'pgext-'
    )
    expect(graphSvg).not.toBeNull()
    expect(graphSvg!.querySelectorAll('circle, line, path').length).toBeGreaterThan(3)
  }, 20_000)
})
