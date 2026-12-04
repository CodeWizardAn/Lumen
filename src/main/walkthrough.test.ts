import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuideStep } from './screenMarksChannel'
import { GIVE_UP_AFTER_MS, NEXT_STEP_GRACE_MS, NUDGE_AFTER_MS, SETTLE_MS, Walkthrough, type WalkthroughDeps, type WalkthroughTurn, type WalkthroughView } from './walkthrough'

const FILE: GuideStep = { label: 'File', box: { top: 0, left: 0, bottom: 0.05, right: 0.05 }, measured: true, step: 1, of: 3 }
const EXPORT: GuideStep = { label: 'Export…', box: { top: 0.1, left: 0, bottom: 0.15, right: 0.1 }, step: 2, of: 3 }
const FILE_RECT = { x: 10, y: 10, width: 40, height: 20 }

function setUp(options: { window?: () => string | null; answer?: 'answered' | 'failed'; onNewScreen?: (label: string) => typeof FILE_RECT | null } = {}) {
  const views: Array<WalkthroughView | null> = []
  const turns: WalkthroughTurn[] = []
  const lines: Array<string | null> = []
  const log: string[] = []
  const deps: WalkthroughDeps = {
    show: (view) => views.push(view),
    screenState: async () => (options.window ? options.window() : 'Finder — Downloads'),
    findOnNewScreen: async (label) => options.onNewScreen?.(label) ?? null,
    nameAt: () => 'Edit',
    askNext: async (turn) => {
      turns.push(turn)
      return options.answer ?? 'answered'
    },
    say: (line) => lines.push(line),
    log: (line) => log.push(line)
  }
  return { walkthrough: new Walkthrough(deps), views, turns, lines, log }
}

/** Lets the settle wait and the promises after it run. */
async function settle(ms = SETTLE_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a walkthrough', () => {
  it('asks for the next step once the lit control is clicked and the app has settled', async () => {
    const { walkthrough, views, turns } = setUp()
    walkthrough.light(FILE, FILE_RECT, 'how do I export this')
    expect(views.at(-1)).toMatchObject({ rect: FILE_RECT, label: 'File', step: 1, of: 3, phase: 'lit', canHandOver: true })

    walkthrough.onMouseDown({ x: 30, y: 20 })
    expect(views.at(-1)?.phase).toBe('waiting')
    expect(turns).toEqual([])
    await settle()
    expect(turns).toEqual([{ ended: 'clicked', goal: 'how do I export this', label: 'File', clicked: null, silent: false, turn: 1 }])

    // The next step lights while that answer is still being spoken.
    walkthrough.light(EXPORT, null, '(Walking me through …)')
    expect(walkthrough.snapshot()).toEqual({
      goal: 'how do I export this',
      done: [{ label: 'File', how: 'clicked' }],
      current: { step: 2, of: 3, label: 'Export…' }
    })
  })

  it('counts a click just outside the light as on it', async () => {
    const { walkthrough, turns } = setUp()
    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.onMouseDown({ x: 55, y: 34 })
    await settle()
    expect(turns[0]?.ended).toBe('clicked')
  })

  it('stays lit after a click elsewhere that changes nothing, and moves on after one that takes them somewhere', async () => {
    let window = 'Finder — Downloads'
    const { walkthrough, turns, views } = setUp({ window: () => window })
    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.onMouseDown({ x: 400, y: 400 })
    await settle()
    expect(turns).toEqual([])
    expect(views.at(-1)?.phase).toBe('lit')

    window = 'Finder — Documents'
    walkthrough.onMouseDown({ x: 400, y: 400 })
    await settle()
    // Already settled: asked straight away, naming what they clicked.
    await settle(0)
    expect(turns).toEqual([{ ended: 'clicked-elsewhere', goal: 'export', label: 'File', clicked: 'Edit', silent: false, turn: 1 }])
  })

  it('takes any click as the step when there is nothing to light, and Return or Next as a step that is not a click', async () => {
    const { walkthrough, turns } = setUp()
    walkthrough.light({ ...FILE, box: null }, null, 'export')
    walkthrough.onMouseDown({ x: 900, y: 900 })
    await settle()
    walkthrough.light(EXPORT, FILE_RECT, '')
    walkthrough.onReturn()
    await settle()
    walkthrough.light({ ...EXPORT, step: 3 }, FILE_RECT, '')
    walkthrough.next()
    await settle()
    expect(turns.map((turn) => turn.ended)).toEqual(['clicked', 'pressed-return', 'pressed-next'])
  })

  it('ends on Stop, on done, and by itself after two minutes, nudging once at thirty seconds', async () => {
    const { walkthrough, views, lines } = setUp()
    walkthrough.light(FILE, FILE_RECT, 'export')
    await vi.advanceTimersByTimeAsync(NUDGE_AFTER_MS)
    expect(views.at(-1)?.phase).toBe('nudge')
    expect(lines.at(-1)).toBe("It's lit up: File")
    await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS - NUDGE_AFTER_MS)
    expect(walkthrough.isActive()).toBe(false)
    expect(views.at(-1)).toBeNull()

    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.finish()
    expect(walkthrough.isActive()).toBe(false)
    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.stop('Esc')
    expect(walkthrough.snapshot()).toBeNull()
  })

  it('hands the rest over, but never at a step that cannot be taken back', async () => {
    const { walkthrough, turns } = setUp()
    walkthrough.light({ ...FILE, caution: true }, FILE_RECT, 'publish it')
    expect(walkthrough.handOver()).toBe(false)
    walkthrough.light({ ...FILE, newTask: true }, FILE_RECT, 'export')
    expect(walkthrough.handOver()).toBe(true)
    expect(walkthrough.isActive()).toBe(false)
    await settle(0)
    expect(turns).toEqual([{ ended: 'hand-over', goal: 'export', label: 'File', clicked: null, silent: false, turn: 1 }])
  })

  it('stops and says so when the next step never comes', async () => {
    const failed = setUp({ answer: 'failed' })
    failed.walkthrough.light(FILE, FILE_RECT, 'export')
    failed.walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    expect(failed.walkthrough.isActive()).toBe(false)
    expect(failed.lines.at(-1)).toMatch(/Lost my place/)

    const empty = setUp()
    empty.walkthrough.light(FILE, FILE_RECT, 'export')
    empty.walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    expect(empty.walkthrough.isAsking()).toBe(true)
    await vi.advanceTimersByTimeAsync(NEXT_STEP_GRACE_MS)
    expect(empty.walkthrough.isActive()).toBe(false)
  })

  it('counts a step a question moved on as taken, starts afresh on a new task, and relights the same step as it is', () => {
    const { walkthrough } = setUp()
    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.light(FILE, FILE_RECT, "I can't find it")
    expect(walkthrough.snapshot()).toMatchObject({ goal: 'export', done: [] })
    walkthrough.light(EXPORT, FILE_RECT, 'what now?')
    expect(walkthrough.snapshot()?.done).toEqual([{ label: 'File', how: 'said' }])
    walkthrough.light({ ...FILE, label: 'Appearance', newTask: true }, FILE_RECT, 'how do I change the theme')
    expect(walkthrough.snapshot()).toEqual({ goal: 'how do I change the theme', done: [], current: { step: 1, of: 3, label: 'Appearance' } })
  })
})

describe('a step that is still being measured', () => {
  it('is waited for, instead of the walkthrough giving up just before it lights', async () => {
    const { walkthrough } = setUp()
    walkthrough.light(FILE, FILE_RECT, 'export')
    walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    walkthrough.noteStepComing()
    await vi.advanceTimersByTimeAsync(NEXT_STEP_GRACE_MS + 1_000)
    expect(walkthrough.isAsking()).toBe(true)
    walkthrough.light(EXPORT, FILE_RECT, '')
    expect(walkthrough.snapshot()?.goal).toBe('export')
  })
})

describe('the next step lit ahead of its answer', () => {
  const TABLE_RECT = { x: 10, y: 60, width: 80, height: 20 }
  const INSERT: GuideStep = { ...FILE, label: 'Insert', then: 'Table' }
  const TABLE: GuideStep = { label: 'Table', box: { top: 0.1, left: 0, bottom: 0.12, right: 0.1 }, measured: true, step: 2, of: 3, then: '1 x 1' }

  it('lights what the step said comes next as soon as their new screen shows it, and the answer only confirms it', async () => {
    const { walkthrough, views, log } = setUp({ onNewScreen: (label) => (label === 'Table' ? TABLE_RECT : null) })
    walkthrough.light(INSERT, FILE_RECT, 'insert a table')
    walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    expect(views.at(-1)).toMatchObject({ rect: TABLE_RECT, label: 'Table', step: 2, phase: 'lit' })
    expect(log.some((line) => line.includes('"Table" lit (measured, from the screen map, ahead of the answer)'))).toBe(true)

    const shown = views.length
    walkthrough.light(TABLE, { ...TABLE_RECT, x: 12 }, '', false, 1)
    expect(views.length).toBe(shown + 1)
    expect(views.at(-1)?.rect).toEqual(TABLE_RECT)
    expect(walkthrough.snapshot()?.done).toEqual([{ label: 'Insert', how: 'clicked' }])
    expect(log.at(-1)).toMatch(/lit ahead was right/)
  })

  it('moves the light when the answer puts the step somewhere else', async () => {
    const { walkthrough, views, log } = setUp({ onNewScreen: () => TABLE_RECT })
    walkthrough.light(INSERT, FILE_RECT, 'insert a table')
    walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    walkthrough.light({ ...TABLE, label: 'Table…' }, { x: 300, y: 300, width: 60, height: 20 }, '', false, 1)
    expect(views.at(-1)).toMatchObject({ rect: { x: 300, y: 300 }, label: 'Table…' })
    expect(log.some((line) => line.includes('moved step 2 from "Table"'))).toBe(true)
  })

  it('waits for the answer when the next control is not plainly on the new screen', async () => {
    const { walkthrough, views } = setUp()
    walkthrough.light(INSERT, FILE_RECT, 'insert a table')
    walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    expect(views.at(-1)?.phase).toBe('waiting')
  })

  it("never lights an answer that came after they took the step it is about, but uses what it says comes next", async () => {
    const { walkthrough, views, turns, log } = setUp({ onNewScreen: (label) => (label === 'Table' ? TABLE_RECT : label === '1 x 1' ? FILE_RECT : null) })
    walkthrough.light(INSERT, FILE_RECT, 'insert a table')
    walkthrough.onMouseDown({ x: 20, y: 20 })
    await settle()
    // They click Table, lit ahead, before the answer about it is in.
    walkthrough.onMouseDown({ x: 20, y: 65 })
    await settle()
    expect(turns.map((turn) => [turn.label, turn.turn])).toEqual([
      ['Insert', 1],
      ['Table', 2]
    ])
    // The first answer arrives late: Table is not lit again, but its "1 x 1" is.
    walkthrough.light(TABLE, TABLE_RECT, '', false, 1)
    await settle(0)
    expect(log.some((line) => line.includes('came after they had moved on'))).toBe(true)
    expect(views.at(-1)).toMatchObject({ label: '1 x 1', step: 3, rect: FILE_RECT })
    // And a late "done" is not taken either.
    walkthrough.finish(1)
    expect(walkthrough.isActive()).toBe(true)
    walkthrough.finish(2)
    expect(walkthrough.isActive()).toBe(false)
  })

  it('never lights a late step once the walkthrough is over', () => {
    const { walkthrough } = setUp()
    walkthrough.light(INSERT, FILE_RECT, 'insert a table')
    walkthrough.stop('Stop')
    walkthrough.light(TABLE, TABLE_RECT, '', false, 1)
    expect(walkthrough.isActive()).toBe(false)
  })
})
