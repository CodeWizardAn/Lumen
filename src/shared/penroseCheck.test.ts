import { describe, expect, it } from 'vitest'
import { penroseMistakes, readDomain } from './penroseCheck'
import { PENROSE_DOMAINS } from './penroseDomains'

describe('checking a Penrose drawing before it is shown', () => {
  it("reads each pack's types, makers and predicates from the pack itself", () => {
    const geometry = readDomain(PENROSE_DOMAINS.geometry)
    expect(geometry.types.get('Segment')).toBe('Line')
    expect(geometry.makers.get('Midpoint')).toEqual({ params: ['Point', 'Point'], returns: 'Point' })
    expect(geometry.predicates.get('OnCircle')).toEqual({ params: ['Point', 'Circle'] })
  })

  it('finds what stopped the wing drawing: a point where an incline needs an axis', () => {
    const wing = 'Point O\nOrigin(O)\n\nBody Wing\nIncline(Wing, O)\n\nVector FlowTop\nVector Lift\nOnBody(Lift, Wing)\nLabel Wing "Airfoil"\nNoLabel O'
    expect(penroseMistakes(PENROSE_DOMAINS.vectors, wing)).toEqual(['line 5: Incline needs a Axis as argument 2, but O is a Point'])
  })

  it('passes programs the guide asks for, subtypes included', () => {
    const triangle = [
      'Point A, B, C',
      'Triangle T := MakeTriangle(A, B, C)',
      'Segment AB := MakeSegment(A, B)',
      'Segment BC := MakeSegment(B, C)',
      'Perpendicular(AB, BC) -- a Segment is a Line',
      'Point M := Midpoint(A, B)',
      'Circle K := MakeCircle(M)',
      'OnCircle(A, K)',
      'AutoLabel All',
      'Label M $M$'
    ].join('\n')
    expect(penroseMistakes(PENROSE_DOMAINS.geometry, triangle)).toEqual([])
    expect(penroseMistakes(PENROSE_DOMAINS.sets, 'Set A, B\nSubset(A, B)\nAutoLabel A, B')).toEqual([])
    expect(penroseMistakes(PENROSE_DOMAINS.vectors, 'Vector u, v\nVector w := Scale(2, u)\nPerpendicular(u, v)')).toEqual([])
    expect(penroseMistakes(PENROSE_DOMAINS.graphs, 'StartNode s\nAcceptNode a\nEdge e := DirectedEdge(s, a)\nHighlightEdge(e)')).toEqual([])
  })

  it('names unknown words, wrong counts, nested calls and names never declared', () => {
    const mistakes = penroseMistakes(PENROSE_DOMAINS.sets, ['Set A, B', 'Wing W', 'Subset(A)', 'In(x, A)', 'Subset(A, Union(A, B))', 'Glows(A)', 'Let C = A'].join('\n'))
    expect(mistakes).toEqual([
      'line 2: this pack has no type Wing (it has Set, Element)',
      'line 3: Subset takes 2 (Set, Set), not 1',
      'line 4: x is used before it is declared',
      'line 5: Subset has a call inside it: bind that on an earlier line (Type x := ...) and pass x',
      'line 6: this pack has no predicate Glows',
      'line 7: not a line Penrose reads here: Let C = A'
    ])
  })
})
