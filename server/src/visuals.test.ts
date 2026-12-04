import { describe, expect, it } from 'vitest'
import { ToolCallCollector, toolCallToEvent } from './screenTools'
import { parsePartialJson, toVisualCard, withoutDrawing, drawnSteps } from './visuals'

const SVG = '<svg viewBox="0 0 800 500"><rect x="10" y="10" width="100" height="60"/><g data-step="1"><text x="60" y="45">Input</text></g></svg>'

describe('toVisualCard', () => {
  it('keeps a diagram from its <svg> on, without fences or chatter', () => {
    const card = toVisualCard({ kind: 'diagram', title: 'Flow', steps: ['Input arrives'], svg: `\`\`\`svg\n${SVG}\n\`\`\`` })
    expect(card).toEqual({ kind: 'diagram', title: 'Flow', steps: ['Input arrives'], svg: SVG })
  })

  it('refuses a diagram with nothing to draw', () => {
    expect(toVisualCard({ kind: 'diagram', title: 'x', steps: [], svg: '<svg viewBox="0 0 800 500"></svg>' })).toBeNull()
    expect(toVisualCard({ kind: 'diagram', title: 'x', steps: [], svg: 'no picture here' })).toBeNull()
  })

  it('cleans scene parts: colors, steps, limits, and drops parts it cannot place', () => {
    const card = toVisualCard({
      kind: 'scene',
      title: 'Jet',
      steps: ['Air comes in', 'It is burned'],
      objects: [
        { shape: 'capsule', position: [0, 0, 0], size: [1.2, 10, 1.2], rotation: [0, 0, 90], color: 'silver', label: 'Fuselage' },
        { shape: 'box', position: [0, 0, 0], size: [8, 0, 2], color: '#abc', step: 2 },
        { shape: 'cylinder', position: [3, 0, 0], size: [1, 2, 1], step: 9, spin: 'y', opacity: 0 },
        { shape: 'arrow', position: [-6, 0, 0], to: [-3, 0, 0], size: [0.1, 0, 0], step: 1 },
        { shape: 'tube', position: [0, 0, 0], size: [0.1, 0, 0], points: [[0, 0, 0]] },
        { shape: 'pyramid', position: [0, 0, 0], size: [1, 1, 1] },
        { shape: 'box', position: [0, 'x', 0], size: [1, 1, 1] }
      ]
    })
    expect(card?.kind).toBe('scene')
    if (card?.kind !== 'scene') return
    expect(card.objects).toHaveLength(4)
    expect(card.objects[0]).toMatchObject({ shape: 'capsule', color: '#C7C7CC', label: 'Fuselage', step: 0, spin: null, rotation: [0, 0, 90] })
    // A sheet with no height is drawn paper-thin, not dropped.
    expect(card.objects[1]).toMatchObject({ size: [8, 0.02, 2], color: '#AABBCC', step: 2 })
    // A step that doesn't exist shows it from the start; opacity never goes invisible.
    expect(card.objects[2]).toMatchObject({ step: 0, spin: 'y', opacity: 0.15 })
    expect(card.objects[3]).toMatchObject({ shape: 'arrow', points: [[-6, 0, 0], [-3, 0, 0]], step: 1 })
  })

  it('while a scene is being written, leaves out its last part (it may still be missing fields)', () => {
    const objects = [
      { shape: 'box', position: [0, 0, 0], size: [1, 1, 1] },
      { shape: 'sphere', position: [2, 0, 0], size: [1, 1, 1] }
    ]
    const partial = toVisualCard({ kind: 'scene', title: 'x', steps: [], objects }, true)
    expect(partial?.kind === 'scene' && partial.objects.map((object) => object.shape)).toEqual(['box'])
  })
})

describe('scene labels', () => {
  it('keeps at most 8, the explained parts first', () => {
    const objects = Array.from({ length: 12 }, (_, index) => ({ shape: 'box', position: [index, 0, 0], size: [1, 1, 1], label: `Part ${index}`, step: index >= 9 ? 1 : 0 }))
    const card = toVisualCard({ kind: 'scene', title: 'x', steps: ['One'], objects })
    if (card?.kind !== 'scene') throw new Error('no scene')
    expect(card.objects.filter((part) => part.label).map((part) => part.label)).toEqual(['Part 0', 'Part 1', 'Part 2', 'Part 3', 'Part 4', 'Part 9', 'Part 10', 'Part 11'])
  })
})

describe('round, flat and bladed parts', () => {
  it('keeps a lathe profile, an extruded outline and a fan, and drops ones that cannot be built', () => {
    const card = toVisualCard({
      kind: 'scene',
      title: 'Engine',
      steps: [],
      objects: [
        { shape: 'lathe', position: [-6, 0, 0], rotation: [0, 0, -90], profile: [[1.7, 0], [-2.6, 8], [2.4, 12]] },
        { shape: 'extrude', position: [1, 0, 0], outline: [[0, 0], [1.5, -0.8], [0, 2.4]], size: [0, 0, 0.12] },
        { shape: 'fan', position: [4, 0, 0], size: [4.8, 0.3, 4.8], blades: 90, spin: 'y' },
        { shape: 'fan', position: [3, 0, 0], size: [2, 0.2, 2] },
        { shape: 'lathe', position: [0, 0, 0], profile: [[0, 0], [0, 4]] },
        { shape: 'extrude', position: [0, 0, 0], outline: [[0, 0], [1, 1]] }
      ]
    })
    if (card?.kind !== 'scene') throw new Error('no scene')
    expect(card.objects.map((part) => part.shape)).toEqual(['lathe', 'extrude', 'fan', 'fan'])
    // A negative radius is read as its size.
    expect(card.objects[0]!.outline).toEqual([[1.7, 0], [2.6, 8], [2.4, 12]])
    expect(card.objects[1]!.outline).toHaveLength(3)
    expect(card.objects[2]!.blades).toBe(24)
    expect(card.objects[3]!.blades).toBe(6)
  })
})

describe('parsePartialJson', () => {
  it('closes an SVG string that is still being written', () => {
    const soFar = '{"kind":"diagram","title":"Flow","steps":["One"],"svg":"<svg viewBox=\\"0 0 800 500\\"><rect x=\\"1'
    expect(parsePartialJson(soFar)).toEqual({ kind: 'diagram', title: 'Flow', steps: ['One'], svg: '<svg viewBox="0 0 800 500"><rect x="1' })
  })

  it('drops a half-written escape', () => {
    expect(parsePartialJson('{"svg":"<svg>\\')).toEqual({ svg: '<svg>' })
    expect(parsePartialJson('{"svg":"a\\u00')).toEqual({ svg: 'a' })
  })

  it('cuts back to the last complete value inside arrays and objects', () => {
    // An open value string is closed as it stands (the scene's last part is left out later anyway).
    expect(parsePartialJson('{"objects":[{"shape":"box","position":[1,2,3]},{"shape":"sph')).toEqual({ objects: [{ shape: 'box', position: [1, 2, 3] }, { shape: 'sph' }] })
    expect(parsePartialJson('{"objects":[{"shape":"box","position":[1,2')).toEqual({ objects: [{ shape: 'box', position: [1] }] })
    expect(parsePartialJson('{"kind":"scene","ste')).toEqual({ kind: 'scene' })
  })

  it('is null before there is an object', () => {
    expect(parsePartialJson('')).toBeNull()
    expect(parsePartialJson('{"ki')).toBeNull()
  })
})

describe('show_visual as a tool call', () => {
  it('answers that only asked for a picture still say something', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'a', function: { name: 'show_visual', arguments: JSON.stringify({ kind: 'diagram', title: 'Flow', steps: [], brief: 'Boxes.' }) } }])
    collector.flush()
    expect(collector.silentAnswerLine()).toBe("Here, I've drawn it out for you.")
    expect(collector.doneSummary()).toBe('made a diagram card "Flow"')
  })

  it('speaks the explanation the picture brought, so no second turn is needed for it', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'a', function: { name: 'show_visual', arguments: JSON.stringify({ kind: 'scene', title: 'Fan', say: 'The blades push air forward.', steps: [], brief: 'A fan.' }) } }])
    collector.flush()
    expect(collector.visualWords()).toBe('The blades push air forward.')
    expect(collector.silentAnswerLine()).toBe('The blades push air forward.')
  })

  it('is not a screen event of its own (the drawing call makes the card)', () => {
    expect(toolCallToEvent('show_visual', JSON.stringify({ kind: 'diagram', title: 'Flow', steps: [], brief: 'Boxes.' }))).toBeNull()
  })
})

describe('withoutDrawing', () => {
  it('leaves the drawing out of what the answering model reads back', () => {
    expect(withoutDrawing({ kind: 'diagram', title: 'Flow', steps: ['One'], svg: SVG })).toEqual({ kind: 'diagram', title: 'Flow', steps: ['One'], picture: 'drawn on their screen' })
    expect(withoutDrawing({ kind: 'draft', title: 'Reply', text: 'Hi' })).toEqual({ kind: 'draft', title: 'Reply', text: 'Hi' })
  })
})

describe('toVisualCard repairs', () => {
  it('reads attribute quotes a model escaped twice', () => {
    const card = toVisualCard({ kind: 'diagram', title: 'x', steps: [], svg: '<svg viewBox=\\"0 0 800 500\\"><rect width=\\"5\\" height=\\"5\\"/></svg>' })
    expect(card?.kind === 'diagram' && card.svg).toBe('<svg viewBox="0 0 800 500"><rect width="5" height="5"/></svg>')
  })
})

describe('Penrose diagram cards', () => {
  it('accepts all 4 packs with empty or omitted svg and normalizes variation & stepTargets', () => {
    for (const pack of ['geometry', 'vectors', 'sets', 'graphs'] as const) {
      const card = toVisualCard({
        kind: 'diagram',
        title: ` ${pack} `,
        steps: ['First', 'Second'],
        penrose: {
          pack: ` ${pack.toUpperCase()} `,
          substance: '  Set A\nSet B\nDisjoint(A, B)  ',
          variation: '  seed-42  ',
          stepTargets: [['A', 'bad-id!', 'B'], ['C', '1bad'], [], ['D'], ['E'], ['F'], ['G']]
        }
      })
      expect(card).toEqual({
        kind: 'diagram',
        title: pack,
        steps: ['First', 'Second'],
        svg: '',
        penrose: {
          pack,
          substance: 'Set A\nSet B\nDisjoint(A, B)',
          variation: 'seed-42',
          stepTargets: [['A', 'B'], ['C'], [], ['D'], ['E'], ['F']]
        }
      })
    }
  })

  it('rejects unknown packs or empty substance, falling back to valid svg if supplied', () => {
    expect(toVisualCard({ kind: 'diagram', title: 'x', steps: [], penrose: { pack: 'unknown', substance: 'Point A' } })).toBeNull()
    expect(toVisualCard({ kind: 'diagram', title: 'x', steps: [], penrose: { pack: 'geometry', substance: '   ' } })).toBeNull()
    const fallback = toVisualCard({ kind: 'diagram', title: 'Fallback', steps: [], penrose: { pack: 'unknown', substance: '' }, svg: SVG })
    expect(fallback).toEqual({ kind: 'diagram', title: 'Fallback', steps: [], svg: SVG })
    expect(fallback && 'penrose' in fallback).toBe(false)
  })

  it('counts drawnSteps from stepTargets, -- @step comments, or svg data-step fallback', () => {
    expect(
      drawnSteps({
        kind: 'diagram',
        title: '',
        steps: [],
        svg: '',
        penrose: { pack: 'geometry', substance: 'Point A', stepTargets: [['A'], ['B'], ['C']] }
      })
    ).toBe(3)
    expect(
      drawnSteps({
        kind: 'diagram',
        title: '',
        steps: [],
        svg: '',
        penrose: { pack: 'sets', substance: 'Set A\n-- @step 1\nSet B\n-- @step 4\nDisjoint(A, B)' }
      })
    ).toBe(4)
    expect(
      drawnSteps({
        kind: 'diagram',
        title: '',
        steps: [],
        svg: '<svg><g data-step="2"><rect/></g></svg>',
        penrose: { pack: 'graphs', substance: 'Node A' }
      })
    ).toBe(2)
    expect(
      drawnSteps({
        kind: 'diagram',
        title: '',
        steps: [],
        svg: '',
        penrose: { pack: 'graphs', substance: 'Node A' }
      })
    ).toBe(0)
  })

  it('strips penrose in withoutDrawing', () => {
    expect(
      withoutDrawing({
        kind: 'diagram',
        title: 'Triangle',
        steps: ['One'],
        svg: '',
        penrose: { pack: 'geometry', substance: 'Point A' }
      })
    ).toEqual({ kind: 'diagram', title: 'Triangle', steps: ['One'], picture: 'drawn on their screen' })
  })
})

describe('rounded-box, finish, and CSG cutouts', () => {
  it('validates rounded-box radius, finish, and omits them when absent or invalid', () => {
    const card = toVisualCard({
      kind: 'scene',
      title: 'Enclosure',
      steps: [],
      objects: [
        { shape: 'rounded-box', position: [0, 0, 0], size: [4, 2, 6], radius: 5, finish: ' METAL ' },
        { shape: 'rounded-box', position: [1, 0, 0], size: [2, 2, 2], radius: -1, finish: 'unknown' },
        { shape: 'box', position: [2, 0, 0], size: [2, 2, 2], radius: 0.5, finish: 'Glass' },
        { shape: 'rounded-box', position: [3, 0, 0], size: [0, 0, 0], radius: 0.2 }
      ]
    })
    if (card?.kind !== 'scene') throw new Error('no scene')
    expect(card.objects).toHaveLength(3)
    expect(card.objects[0]).toMatchObject({ shape: 'rounded-box', radius: 1, finish: 'metal' })
    expect(card.objects[1]).toMatchObject({ shape: 'rounded-box', radius: 0 })
    expect('finish' in card.objects[1]!).toBe(false)
    expect(card.objects[2]).toMatchObject({ shape: 'box', finish: 'glass' })
    expect('radius' in card.objects[2]!).toBe(false)
  })

  it('validates cutouts, drops malformed entries without dropping host, and caps at 8 valid cutouts', () => {
    const validCutout = (i: number) => ({
      op: i % 3 === 0 ? 'SUBTRACT' : i % 3 === 1 ? 'union' : 'intersect',
      shape: (['box', 'sphere', 'cylinder', 'cone', 'capsule', 'rounded-box'] as const)[i % 6],
      position: [i, 0, 0],
      size: [1, 0, 2],
      color: i === 0 ? '#abc' : undefined
    })
    const card = toVisualCard({
      kind: 'scene',
      title: 'Cutaway',
      steps: [],
      objects: [
        {
          shape: 'rounded-box',
          position: [0, 0, 0],
          size: [10, 4, 6],
          cutouts: [
            null,
            { shape: 'torus', position: [0, 0, 0], size: [1, 1, 1] },
            { shape: 'box', position: [0, 'bad', 0], size: [1, 1, 1] },
            { shape: 'box', position: [0, 0, 0], size: [0, 0, 0] },
            ...Array.from({ length: 10 }, (_, i) => validCutout(i))
          ]
        },
        {
          shape: 'box',
          position: [5, 0, 0],
          size: [2, 2, 2],
          cutouts: 'not-an-array'
        }
      ]
    })
    if (card?.kind !== 'scene') throw new Error('no scene')
    expect(card.objects).toHaveLength(2)
    expect(card.objects[0]!.cutouts).toHaveLength(8)
    expect(card.objects[0]!.cutouts![0]).toEqual({
      op: 'subtract',
      shape: 'box',
      position: [0, 0, 0],
      size: [1, 0.02, 2],
      rotation: [0, 0, 0],
      color: '#AABBCC'
    })
    expect(card.objects[0]!.cutouts![1]).toMatchObject({ op: 'union', shape: 'sphere' })
    expect(card.objects[0]!.cutouts![2]).toMatchObject({ op: 'intersect', shape: 'cylinder' })
    expect('cutouts' in card.objects[1]!).toBe(false)
  })

  it('handles partial JSON streaming with nested cutouts safely', () => {
    const samples = [
      '{"objects":[{"shape":"box","position":[0,0,0],"size":[2,2,2]},{"shape":"rounded-box","position":[0,2,0],"size":[3,1,3],"cutouts":[{"op":"subtract","shape":"cyl',
      '{"objects":[{"shape":"box","position":[0,0,0],"size":[2,2,2]},{"shape":"rounded-box","position":[0,2,0],"size":[3,1,3],"cutouts":[{"op":"subtract","shape":"box","pos',
      '{"objects":[{"shape":"box","position":[0,0,0],"size":[2,2,2]},{"shape":"rounded-box","position":[0,2,0],"size":[3,1,3],"cutouts":[{"op":"subtract","shape":"box","position":[0,1',
      '{"objects":[{"shape":"box","position":[0,0,0],"size":[2,2,2]},{"shape":"rounded-box","position":[0,2,0],"size":[3,1,3],"cutouts":[{"op":"subtract","shape":"box","position":[0,0,0],"size":[1,1,1]},{"sha'
    ]
    for (const sample of samples) {
      const parsed = parsePartialJson(sample)
      expect(parsed).not.toBeNull()
      const card = toVisualCard({ kind: 'scene', title: 'x', steps: [], objects: parsed!['objects'] }, true)
      expect(card?.kind === 'scene' && card.objects.map((o) => o.shape)).toEqual(['box'])
    }

    const singleStreaming = parsePartialJson('{"objects":[{"shape":"rounded-box","position":[0,0,0],"size":[3,1,3],"cutouts":[{"shape":"box","position":[0,0')
    expect(singleStreaming).not.toBeNull()
    expect(toVisualCard({ kind: 'scene', title: 'x', steps: [], objects: singleStreaming!['objects'] }, true)).toBeNull()
  })
})

describe('drawnSteps', () => {
  it('counts the highest step with something drawn so far, in a diagram and in a scene', () => {
    expect(drawnSteps({ kind: 'diagram', title: '', steps: [], svg: '<svg><rect/><g data-step="1"><text>a</text></g><g data-step="3"><text>b</text></g></svg>' })).toBe(3)
    expect(drawnSteps({ kind: 'diagram', title: '', steps: [], svg: '<svg><rect/></svg>' })).toBe(0)
    const part = { shape: 'box', position: [0, 0, 0], size: [1, 1, 1], rotation: [0, 0, 0], color: '#fff', opacity: 1, label: null, spin: null, points: null, profile: null, outline: null, blades: null }
    expect(drawnSteps({ kind: 'scene', title: '', steps: [], objects: [{ ...part, step: 0 }, { ...part, step: 2 }] } as never)).toBe(2)
    expect(drawnSteps({ kind: 'scene', title: '', steps: [], objects: [] })).toBe(0)
  })
})

describe('annotate_screen with its words', () => {
  const marks = [{ kind: 'circle', box: { top: 0.1, left: 0.1, bottom: 0.3, right: 0.3 }, label: 'stack' }]

  it('brings what to say, so the marks need no second turn to be explained', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'a', function: { name: 'annotate_screen', arguments: JSON.stringify({ say: 'A stack adds and removes from the top.', marks }) } }])
    collector.flush()
    expect(collector.markWords()).toBe('A stack adds and removes from the top.')
    expect(collector.silentAnswerLine()).toBe('A stack adds and removes from the top.')
  })

  it('keeps the words when a card comes in the same turn', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([
      { index: 0, id: 'a', function: { name: 'annotate_screen', arguments: JSON.stringify({ say: 'Look at the circled side first.', marks }) } },
      { index: 1, id: 'b', function: { name: 'show_card', arguments: JSON.stringify({ kind: 'steps', title: 'Solve', steps: ['One'] }) } }
    ])
    collector.flush()
    expect(collector.silentAnswerLine()).toBe('Look at the circled side first.')
  })

  it('still has a line when the marks brought no words', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'a', function: { name: 'annotate_screen', arguments: JSON.stringify({ marks }) } }])
    collector.flush()
    expect(collector.markWords()).toBe('')
    expect(collector.silentAnswerLine()).toBe("Have a look at what I've marked.")
  })
})
