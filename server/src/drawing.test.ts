import { afterEach, describe, expect, it, vi } from 'vitest'
import { DIAGRAM_GUIDE, SCENE_GUIDE, drawingMessages, drawPicture, readDrawing, toDrawingOrder, type DrawingEnv, type DrawingOrder } from './drawing'

const DIAGRAM_ORDER: DrawingOrder = { kind: 'diagram', title: 'Handshake', steps: ['SYN', 'SYN-ACK', 'ACK'], brief: 'Client and server with three arrows.', say: '', changesPicture: false }
const SCENE_ORDER: DrawingOrder = { kind: 'scene', title: 'Fan', steps: ['Blades turn'], brief: 'A desk fan.', say: '', changesPicture: false }
const SVG = '<svg viewBox="0 0 800 500"><rect x="10" y="10" width="100" height="60"/><g data-step="1"><text x="60" y="45">Client</text></g></svg>'

/** Answers like Gemini's streamed chat completions: the text in `pieces`, one SSE line each, split mid-line too. */
function streamedResponse(pieces: string[]): Response {
  const body = pieces.map((piece) => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`).join('') + 'data: [DONE]\n\n'
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let index = 0; index < body.length; index += 37) controller.enqueue(encoder.encode(body.slice(index, index + 37)))
        controller.close()
      }
    }),
    { status: 200 }
  )
}

function fakeEnv(models = 'draw-a,draw-b'): DrawingEnv {
  return {
    VISION_MODEL: 'answer-model',
    DRAWING_MODEL: models,
    VISION_BASE_URL: 'https://models.example/v1',
    VISION_API_KEY: 'key',
    USAGE: { idFromName: (name: string) => name, get: () => ({ blockUntil: async () => {}, blockedUntil: async () => 0 }) }
  } as unknown as DrawingEnv
}

afterEach(() => vi.unstubAllGlobals())

describe('toDrawingOrder', () => {
  it('reads what to draw, and refuses an order with no brief', () => {
    expect(toDrawingOrder(JSON.stringify({ kind: 'scene', title: ' Fan ', say: ' It pushes air. ', steps: ['a', ' ', 'b'], brief: ' A fan. ', changes_picture: true }))).toEqual({
      kind: 'scene',
      title: 'Fan',
      steps: ['a', 'b'],
      brief: 'A fan.',
      say: 'It pushes air.',
      changesPicture: true
    })
    expect(toDrawingOrder(JSON.stringify({ kind: 'diagram', title: 'x', steps: [] }))).toBeNull()
    expect(toDrawingOrder('{"kind":"poster","brief":"x"}')).toBeNull()
  })
})

describe('drawingMessages', () => {
  it('gives the drawing model its guide, the captions, the brief, and the picture to change', () => {
    const [system, user] = drawingMessages({ ...DIAGRAM_ORDER, changesPicture: true }, { kind: 'diagram', title: 'Old', steps: [], svg: SVG })
    expect(system!.content).toContain('<svg viewBox="0 0 800 500">')
    expect(user!.content).toContain('1. SYN\n2. SYN-ACK\n3. ACK')
    expect(user!.content).toContain('What to draw: Client and server with three arrows.')
    expect(user!.content).toContain(SVG)
  })

  it('never hands over a picture of the other kind', () => {
    const [, user] = drawingMessages(SCENE_ORDER, { kind: 'diagram', title: 'Old', steps: [], svg: SVG })
    expect(user!.content).not.toContain('<svg')
  })
})

describe('readDrawing', () => {
  it('reads a scene still being written, inside code fences, without its unfinished last part', () => {
    const text = '```json\n{"objects":[{"shape":"box","position":[0,0,0],"size":[1,1,1]},{"shape":"sphere","position":[2,0'
    const sketch = readDrawing(SCENE_ORDER, text, false)
    expect(sketch?.kind === 'scene' && sketch.objects.map((part) => part.shape)).toEqual(['box'])
    const finished = readDrawing(SCENE_ORDER, '```json\n{"objects":[{"shape":"box","position":[0,0,0],"size":[1,1,1]}]}\n```', true)
    expect(finished?.kind === 'scene' && finished.objects).toHaveLength(1)
  })

  it('is null until a diagram has something to draw', () => {
    expect(readDrawing(DIAGRAM_ORDER, '<svg viewBox="0 0 800 500"><defs>', false)).toBeNull()
    expect(readDrawing(DIAGRAM_ORDER, SVG, true)).toEqual({ kind: 'diagram', title: 'Handshake', steps: ['SYN', 'SYN-ACK', 'ACK'], svg: SVG })
  })
})

describe('drawPicture', () => {
  it('passes on the drawing as it streams and resolves with the finished one', async () => {
    vi.spyOn(Date, 'now').mockImplementation((() => {
      let now = 0
      return () => (now += 400)
    })())
    const fetchMock = vi.fn(async () => streamedResponse(['<svg viewBox="0 0 800 500">', '<rect x="10" y="10" width="100" height="60"/>'.padEnd(200), '<g data-step="1"><text x="60" y="45">Client</text></g></svg>']))
    vi.stubGlobal('fetch', fetchMock)
    const sketches: string[] = []
    const picture = await drawPicture(DIAGRAM_ORDER, null, fakeEnv(), (sketch) => sketches.push(sketch.kind === 'diagram' ? sketch.svg : ''))
    expect(picture?.kind === 'diagram' && picture.svg).toContain('<text x="60" y="45">Client</text>')
    expect(sketches.length).toBeGreaterThan(0)
    expect(sketches[0]).not.toContain('Client')
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as { model: string; stream: boolean }
    expect(body).toMatchObject({ model: 'draw-a', stream: true })
    vi.restoreAllMocks()
  })

  it('moves on to the next drawing model when one is out of quota', async () => {
    const fetchMock = vi.fn(async () => new Response('quota', { status: 429 }))
    fetchMock.mockImplementationOnce(async () => new Response('quota', { status: 429 })).mockImplementationOnce(async () => streamedResponse([SVG]))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(DIAGRAM_ORDER, null, fakeEnv('draw-c,draw-d'), () => {})
    expect(picture?.kind).toBe('diagram')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

/** Answers like the Anthropic Messages API streaming: one SSE event per block event, split mid-line too. */
function claudeStreamedResponse(blocks: Array<{ type: 'text' | 'thinking'; pieces: string[] }>): Response {
  const events: Array<[string, unknown]> = [
    ['message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }]
  ]
  blocks.forEach((block, index) => {
    events.push(['content_block_start', { type: 'content_block_start', index, content_block: block.type === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '', signature: '' } }])
    for (const piece of block.pieces) {
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: block.type === 'text' ? { type: 'text_delta', text: piece } : { type: 'thinking_delta', thinking: piece } }])
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }])
  })
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }])
  events.push(['message_stop', { type: 'message_stop' }])
  const body = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let index = 0; index < body.length; index += 37) controller.enqueue(encoder.encode(body.slice(index, index + 37)))
        controller.close()
      }
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}

function claudeEnv(models: string, key: string | undefined = 'claude-key'): DrawingEnv {
  return { ...fakeEnv(models), ANTHROPIC_API_KEY: key } as DrawingEnv
}

describe('drawPicture with Claude', () => {
  it('draws with Claude, sending the system prompt on its own and the key the way Claude takes it', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => claudeStreamedResponse([{ type: 'text', pieces: [SVG.slice(0, 40), SVG.slice(40)] }]))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(DIAGRAM_ORDER, null, claudeEnv('anthropic:claude-sonnet-5-5'), () => {})
    expect(picture?.kind === 'diagram' && picture.svg).toContain('Client')

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string | URL, RequestInit]
    expect(String(url)).toContain('api.anthropic.com/v1/messages')
    const headers = new Headers(init.headers)
    expect(headers.get('x-api-key')).toBe('claude-key')
    const body = JSON.parse(init.body as string) as { model: string; stream: boolean; system: string; messages: Array<{ role: string }> }
    expect(body.model).toBe('claude-sonnet-5-5')
    expect(body.stream).toBe(true)
    expect(body.system.length).toBeGreaterThan(0)
    expect(body.messages.every((message) => message.role === 'user')).toBe(true)
  })

  it("never puts Claude's thinking into the picture", async () => {
    const leaked = '<svg viewBox="0 0 800 500"><g data-step="1"><text x="1" y="1">LEAKED</text></g></svg>'
    vi.stubGlobal('fetch', vi.fn(async () => claudeStreamedResponse([{ type: 'thinking', pieces: [leaked] }, { type: 'text', pieces: [SVG] }])))
    const picture = await drawPicture(DIAGRAM_ORDER, null, claudeEnv('anthropic:claude-sonnet-5-5'), () => {})
    const svg = picture?.kind === 'diagram' ? picture.svg : ''
    expect(svg).toContain('Client')
    expect(svg).not.toContain('LEAKED')
  })

  it('moves straight on to the next model when Claude is out of quota, without retrying it first', async () => {
    const fetchMock = vi.fn(async () => streamedResponse([SVG]))
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'quota' } }), { status: 429, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(DIAGRAM_ORDER, null, claudeEnv('anthropic:claude-sonnet-5-5,draw-b'), () => {})
    expect(picture?.kind).toBe('diagram')
    // One call to Claude, one to the next model. A retrying client would have called Claude again.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('skips Claude when there is no key for it, and draws with the next model', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => streamedResponse([SVG]))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(DIAGRAM_ORDER, null, claudeEnv('anthropic:claude-sonnet-5-5,draw-b', undefined), () => {})
    expect(picture?.kind).toBe('diagram')
    const [url] = fetchMock.mock.calls[0] as unknown as [string]
    expect(String(url)).toContain('models.example')
  })
})

describe('Penrose guides, streaming, and follow-up redraws', () => {
  it('exposes all 4 Penrose packs in DIAGRAM_GUIDE while preserving SVG guide', () => {
    for (const pack of ['geometry', 'vectors', 'sets', 'graphs']) {
      expect(DIAGRAM_GUIDE).toContain(`"${pack}"`)
    }
    expect(DIAGRAM_GUIDE).toContain('never Let')
    expect(DIAGRAM_GUIDE).toContain('<svg viewBox="0 0 800 500">')
  })

  it('serializes previous Penrose JSON in drawingMessages when changesPicture is true', () => {
    const previousPenrose = {
      kind: 'diagram' as const,
      title: 'Venn',
      steps: ['Draw A'],
      svg: '',
      penrose: { pack: 'sets' as const, substance: 'Set A\nSet B\nDisjoint(A, B)', variation: 'v1', stepTargets: [['A'], ['B']] }
    }
    const [, user] = drawingMessages({ ...DIAGRAM_ORDER, changesPicture: true }, previousPenrose)
    expect(user!.content).toContain('"pack":"sets"')
    expect(user!.content).toContain('"substance":"Set A\\nSet B\\nDisjoint(A, B)"')
    expect(user!.content).toContain('"variation":"v1"')
    expect(user!.content).toContain('"stepTargets":[["A"],["B"]]')
  })

  it('waits until Penrose JSON is complete while streaming, salvages truncated JSON on finish, and protects raw SVG', () => {
    const partialPenrose = '{"pack":"geometry","substance":"Point A\\nPoint B'
    expect(readDrawing(DIAGRAM_ORDER, partialPenrose, false)).toBeNull()

    const emptySubstance = '{"pack":"geometry","substance":"   "}'
    expect(readDrawing(DIAGRAM_ORDER, emptySubstance, true)).toBeNull()

    const completeFenced = '```json\n{"pack":"vectors","substance":"Point O\\nVector v","stepTargets":[["O"],["v"]]}\n```'
    expect(readDrawing(DIAGRAM_ORDER, completeFenced, false)).toEqual({
      kind: 'diagram',
      title: 'Handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: '',
      penrose: { pack: 'vectors', substance: 'Point O\nVector v', stepTargets: [['O'], ['v']] }
    })

    const truncatedFinished = '{"pack":"sets","substance":"Set A\\nSet B'
    expect(readDrawing(DIAGRAM_ORDER, truncatedFinished, true)).toEqual({
      kind: 'diagram',
      title: 'Handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: '',
      penrose: { pack: 'sets', substance: 'Set A\nSet B' }
    })

    const svgWithBraces = '<svg viewBox="0 0 800 500"><g data-step="1"><text x="20" y="20">{"pack":"not-penrose"}</text></g></svg>'
    expect(readDrawing(DIAGRAM_ORDER, svgWithBraces, true)).toEqual({
      kind: 'diagram',
      title: 'Handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: svgWithBraces
    })

    const penroseWithSvgComment = '{"pack":"graphs","substance":"-- <svg> comment\\nNode A"}'
    expect(readDrawing(DIAGRAM_ORDER, penroseWithSvgComment, true)).toEqual({
      kind: 'diagram',
      title: 'Handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: '',
      penrose: { pack: 'graphs', substance: '-- <svg> comment\nNode A' }
    })

    const invalidPackWithSvgComment = '{"pack":"unknown_pack","substance":"-- <svg viewBox=\\"0 0 800 500\\"><rect x=\\"10\\" y=\\"10\\" width=\\"20\\" height=\\"20\\"/></svg>\\nPoint A"}'
    expect(readDrawing(DIAGRAM_ORDER, invalidPackWithSvgComment, true)).toBeNull()
  })

  it('streams Penrose JSON end-to-end via drawPicture without emitting incomplete sketches', async () => {
    vi.spyOn(Date, 'now').mockImplementation((() => {
      let now = 0
      return () => (now += 400)
    })())
    const substance = `Point A\nPoint B\n-- ${'x'.repeat(240)}\nSegment s := MakeSegment(A, B)\nAutoLabel All`
    const json = JSON.stringify({ pack: 'geometry', substance, stepTargets: [['A'], ['B', 's']] })
    const c1 = json.slice(0, 180)
    const c2 = json.slice(180, 360)
    const c3 = json.slice(360)
    const fetchMock = vi.fn(async () => streamedResponse([c1, c2, c3]))
    vi.stubGlobal('fetch', fetchMock)
    const sketches: unknown[] = []
    const picture = await drawPicture(DIAGRAM_ORDER, null, fakeEnv(), (sketch) => sketches.push(sketch))
    const expected = {
      kind: 'diagram',
      title: 'Handshake',
      steps: ['SYN', 'SYN-ACK', 'ACK'],
      svg: '',
      penrose: { pack: 'geometry', substance, stepTargets: [['A'], ['B', 's']] }
    }
    expect(picture).toEqual(expected)
    // c1 and c2 are both >= 160 chars and incomplete, so neither emits an incomplete sketch; only c3 (complete JSON) can emit.
    expect(sketches).toEqual([expected])
    vi.restoreAllMocks()
  })
})

describe('SCENE_GUIDE & CSG cutout streaming', () => {
  it('documents all 11 existing shapes plus rounded-box, radius, finish, cutouts, and examples', () => {
    for (const token of ['lathe', 'extrude', 'fan', 'box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'arrow', 'tube', 'rounded-box', 'radius', 'finish', 'cutouts', 'Nozzle', 'Airflow']) {
      expect(SCENE_GUIDE).toContain(token)
    }
  })

  it('drops trailing streaming cutout host while unfinished and emits normalized cutouts on finish', () => {
    const partial = '{"objects":[{"shape":"box","position":[0,0,0],"size":[1,1,1]},{"shape":"rounded-box","position":[0,2,0],"size":[4,2,4],"radius":0.4,"finish":"metal","cutouts":[{"shape":"cyl'
    const sketch = readDrawing(SCENE_ORDER, partial, false)
    expect(sketch?.kind === 'scene' && sketch.objects.map((o) => o.shape)).toEqual(['box'])

    const full = '{"objects":[{"shape":"rounded-box","position":[0,0,0],"size":[4,2,4],"radius":0.5,"finish":"metal","cutouts":[{"shape":"cylinder","position":[0,0,0],"size":[1,3,1]}]}]}'
    const finished = readDrawing(SCENE_ORDER, full, true)
    expect(finished?.kind === 'scene' && finished.objects[0]).toMatchObject({
      shape: 'rounded-box',
      radius: 0.5,
      finish: 'metal',
      cutouts: [{ op: 'subtract', shape: 'cylinder', position: [0, 0, 0], size: [1, 3, 1], rotation: [0, 0, 0] }]
    })
  })

  it('preserves cutouts, finish, and radius in drawingMessages when changesPicture is true', () => {
    const previous = readDrawing(
      SCENE_ORDER,
      '{"objects":[{"shape":"rounded-box","position":[0,0,0],"size":[4,2,4],"radius":0.4,"finish":"glass","cutouts":[{"shape":"box","position":[0,0,0],"size":[1,1,1]}]}]}',
      true
    )
    if (previous?.kind !== 'scene') throw new Error('expected scene')
    const [, user] = drawingMessages({ ...SCENE_ORDER, changesPicture: true }, previous)
    expect(user!.content).toContain('"shape":"rounded-box"')
    expect(user!.content).toContain('"finish":"glass"')
    expect(user!.content).toContain('"cutouts":[')
  })
})

describe("a Penrose drawing that won't compile", () => {
  const WING_ORDER: DrawingOrder = { kind: 'diagram', title: 'Lift', steps: ['Air splits', 'Lift'], brief: 'How a wing makes lift.', say: '', changesPicture: false }
  // What Wiser actually sent for "how does a wing make lift": Incline takes a Body and an Axis, and O is a Point.
  const broken = JSON.stringify({ pack: 'vectors', substance: 'Point O\nOrigin(O)\nBody Wing\nIncline(Wing, O)\nVector Lift\nOnBody(Lift, Wing)' })

  it('is sent back once with what is wrong, and the fixed picture is the one shown', async () => {
    const fetchMock = vi.fn(async () => streamedResponse([broken]))
    fetchMock.mockImplementationOnce(async () => streamedResponse([broken])).mockImplementationOnce(async () => streamedResponse([SVG]))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(WING_ORDER, null, fakeEnv(), () => {})
    expect(picture?.kind === 'diagram' && picture.svg).toBe(SVG)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const retry = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string) as { model: string; messages: Array<{ content: string }> }
    expect(retry.model).toBe('draw-a')
    const asked = retry.messages.at(-1)!.content
    expect(asked).toContain('What to draw: How a wing makes lift.')
    expect(asked).toContain(broken)
    expect(asked).toContain('Incline needs a Axis as argument 2, but O is a Point')
  })

  it('is never sent back when it compiles', async () => {
    const fine = JSON.stringify({ pack: 'sets', substance: 'Set A, B\nDisjoint(A, B)' })
    const fetchMock = vi.fn(async () => streamedResponse([fine]))
    vi.stubGlobal('fetch', fetchMock)
    const picture = await drawPicture(WING_ORDER, null, fakeEnv(), () => {})
    expect(picture?.kind === 'diagram' && picture.penrose?.pack).toBe('sets')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
