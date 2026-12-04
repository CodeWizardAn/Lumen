// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { createDiagramView, sanitizeSvg } from './visualDiagram'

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
})

const clean = (markup: string): string => {
  const svg = sanitizeSvg(markup, 'd1-')
  return svg ? svg.outerHTML : 'null'
}

describe('sanitizeSvg', () => {
  it('keeps the drawing: shapes, text, steps, markers and gradients, with ids made unique to the card', () => {
    const svg = sanitizeSvg(
      '<svg viewBox="0 0 800 500" width="800" height="500"><defs><marker id="arrow" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="#F5F5F7"/></marker>' +
        '<linearGradient id="glow"><stop offset="0" stop-color="#0A84FF"/></linearGradient></defs>' +
        '<rect x="10" y="10" width="100" height="60" fill="url(#glow)" stroke="#0A84FF"/>' +
        '<g data-step="2"><line x1="0" y1="0" x2="50" y2="50" marker-end="url(#arrow)"/><text x="60" y="40" text-anchor="middle" font-size="16">Input <tspan dy="4">layer</tspan></text></g></svg>',
      'd1-'
    )!
    expect(svg.getAttribute('viewBox')).toBe('0 0 800 500')
    expect(svg.hasAttribute('width')).toBe(false)
    expect(svg.querySelector('marker')?.id).toBe('d1-arrow')
    expect(svg.querySelector('marker')?.getAttribute('refX')).toBe('5')
    expect(svg.querySelector('linearGradient')?.id).toBe('d1-glow')
    expect(svg.querySelector('rect')?.getAttribute('fill')).toBe('url(#d1-glow)')
    expect(svg.querySelector('line')?.getAttribute('marker-end')).toBe('url(#d1-arrow)')
    expect(svg.querySelector('g')?.getAttribute('data-step')).toBe('2')
    expect(svg.querySelector('text')?.textContent).toBe('Input layer')
  })

  it('drops anything that could run, load or link', () => {
    const html = clean(
      '<svg viewBox="0 0 800 500" onload="alert(1)"><script>alert(1)</script><style>rect{fill:red}</style>' +
        '<foreignObject><div>hi</div></foreignObject><image href="https://example.com/x.png"/><a href="https://example.com"><rect width="5" height="5"/></a>' +
        '<rect width="10" height="10" onclick="alert(1)" style="fill:url(https://example.com/track)" class="answer-card"/>' +
        '<circle r="5" fill="url(https://example.com/x#a)"/><use href="#x"/><set attributeName="href" to="javascript:alert(1)"/></svg>'
    )
    expect(html).not.toMatch(/script|alert|style|foreignObject|image|example\.com|onclick|onload|class=|<a|<use|<set/i)
    expect(html).toContain('<rect width="10" height="10"></rect>')
    expect(html).toContain('<circle r="5"></circle>')
  })

  it('blocks schemes hidden with entities and whitespace', () => {
    const html = clean('<svg><rect width="1" height="1" fill="java&#x09;script:alert(1)"/><path d="M0 0" stroke="data:text/html,x"/></svg>')
    expect(html).not.toMatch(/javascript|data:|alert/i)
  })

  it('lets animations move and fade things, never change a link', () => {
    const html = clean(
      '<svg><circle id="dot" r="5"><animate attributeName="cx" values="0;100;0" dur="2s" repeatCount="indefinite"/></circle>' +
        '<path id="track" d="M0 0L100 0"/><circle r="3"><animateMotion dur="3s" repeatCount="indefinite"><mpath href="#track"/></animateMotion></circle>' +
        '<rect width="5" height="5"><animate attributeName="href" to="javascript:alert(1)" dur="1s"/><animate attributeName="opacity" begin="dot.end" from="0" to="1" dur="1s"/></rect>' +
        '<circle r="2"><animateMotion dur="1s"><mpath href="https://example.com/#track"/></animateMotion></circle></svg>'
    )
    expect(html).toContain('attributeName="cx"')
    expect(html).toContain('<mpath href="#d1-track"></mpath>')
    expect(html).toContain('begin="d1-dot.end"')
    expect(html).not.toMatch(/javascript|example\.com|attributeName="href"/)
  })

  it('reads a drawing still being written up to its last whole tag', () => {
    const svg = sanitizeSvg('<svg viewBox="0 0 800 500"><rect x="1" y="1" width="5" height="5"/><text x="5" y="5">Hel', 'd1-')!
    expect(svg.querySelector('rect')).not.toBeNull()
    expect(svg.querySelector('text')?.textContent).toBe('Hel')
    expect(sanitizeSvg('<svg viewBox="0 0 800 500"><rect x="1" y="1" width="5" height="5"/><circle cx="4', 'd1-')!.querySelector('circle')).toBeNull()
  })

  it('falls back to the standard canvas for an odd viewBox, and is null with no svg at all', () => {
    expect(sanitizeSvg('<svg viewBox="javascript:1"><rect width="1" height="1"/></svg>', 'd1-')!.getAttribute('viewBox')).toBe('0 0 800 500')
    expect(sanitizeSvg('<div>not a drawing</div>', 'd1-')).toBeNull()
  })

  it('drops a reference to an id the drawing does not have', () => {
    const html = clean('<svg><rect width="1" height="1" fill="url(#nowhere)" data-step="x"/></svg>')
    expect(html).toBe('<svg viewBox="0 0 800 500" preserveAspectRatio="xMidYMid meet" role="img"><rect width="1" height="1"></rect></svg>')
  })
})

describe('createDiagramView', () => {
  it('supports incremental raw SVG streaming, step visibility, and standaloneSvg export', () => {
    const stage = document.createElement('div')
    const view = createDiagramView(stage)
    const part1 = '<svg viewBox="0 0 800 500"><g data-step="1"><rect x="10" y="10" width="40" height="40"/></g>'
    view.render(part1)
    expect(view.highestStep()).toBe(1)

    const part2 = `${part1}<g data-step="2"><circle cx="120" cy="120" r="20"/></g></svg>`
    view.render(part2)
    expect(view.highestStep()).toBe(2)

    view.showStep(1, true)
    expect(stage.querySelector('[data-step="1"]')?.classList.contains('is-current')).toBe(true)
    expect(stage.querySelector('[data-step="2"]')?.classList.contains('is-future')).toBe(true)

    const exported = view.standaloneSvg(1600, 1000)
    expect(exported).toContain('width="1600"')
    expect(exported).toContain('fill="#1C1C1E"')
    expect(exported).not.toContain('is-future')
  })

  it('compiles Penrose diagrams, handles step visibility, and falls back gracefully on failure', async () => {
    const stage = document.createElement('div')
    const view = createDiagramView(stage)

    const ok = await view.renderPenrose({
      pack: 'sets',
      substance: 'Set A, B\nSubset(A, B)\nAutoLabel A, B',
      stepTargets: [['B'], ['A']]
    })
    expect(ok).toBe(true)
    expect(view.highestStep()).toBe(2)
    view.showStep(1, false)
    expect(stage.querySelector('[data-step="1"]')?.classList.contains('is-current')).toBe(true)
    expect(stage.querySelector('[data-step="2"]')?.classList.contains('is-future')).toBe(true)
    expect(view.standaloneSvg(1600, 1000)).toContain('<svg')

    // Invalid Penrose without fallback clears stage and returns false
    const bad = await view.renderPenrose({ pack: 'geometry', substance: 'InvalidSyntax(((' })
    expect(bad).toBe(false)
    expect(stage.querySelector('svg')).toBeNull()
    expect(view.standaloneSvg(1600, 1000)).toBeNull()
  }, 20_000)

  it('ignores stale async Penrose compilations when superseded by a newer render', async () => {
    const stage = document.createElement('div')
    const view = createDiagramView(stage)

    const slowPenrose = view.renderPenrose({
      pack: 'sets',
      substance: 'Set A, B\nIntersecting(A, B)\nAutoLabel A, B'
    })
    view.render('<svg viewBox="0 0 800 500"><rect x="20" y="20" width="80" height="80"/></svg>')
    await slowPenrose

    // The newer drawing is the one on stage (sketched by hand, so its rect is now a rough.js path), not the stale Penrose one.
    expect(stage.querySelector('svg')).not.toBeNull()
    expect(stage.querySelector('[data-penrose-pack]')).toBeNull()
  }, 20_000)
})
