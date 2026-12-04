import { describe, expect, it } from 'vitest'
import { alignPage, buildScreenMap, findNamedItem, formatScreenMap, MAX_SCREEN_MAP_ITEMS, type ScreenMapCandidate } from './screenMap'
import type { OcrScreenManifest } from './screenText'

const display = { x: 0, y: 0, width: 1000, height: 800 }
const item = (name: string, x: number, y: number, width = 60, height = 20, kind: ScreenMapCandidate['kind'] = 'text', role = 'text'): ScreenMapCandidate => ({
  kind,
  role,
  name,
  box: { x, y, width, height }
})
const screenText = (...lines: Array<[string, number, number, number?, number?]>): OcrScreenManifest => ({
  ok: true,
  count: lines.length,
  lines: lines.map(([text, x, y, width = 60, height = 20]) => ({ text, box: { x, y, width, height }, confidence: 1, words: [] }))
})

describe('the screen map', () => {
  it('numbers everything in reading order: top to bottom, then left to right', () => {
    const map = buildScreenMap({ display, app: [item('Right', 500, 100), item('Below', 10, 300), item('Left', 10, 102)] })
    expect(map.items.map((i) => [i.id, i.name])).toEqual([
      [1, 'Left'],
      [2, 'Right'],
      [3, 'Below']
    ])
  })

  it('keeps one of the same thing read twice, preferring the page, then the app, then the screen', () => {
    const map = buildScreenMap({
      display,
      page: [item('Submit', 100, 100, 80, 30, 'control', 'button')],
      app: [item('Submit', 101, 101, 78, 28, 'control', 'AXButton')],
      screenText: screenText(['Submit', 110, 105, 50, 18])
    })
    expect(map.items).toHaveLength(1)
    expect(map.items[0]).toMatchObject({ source: 'page', role: 'button' })
  })

  it('drops words read off the screen that sit inside something already named with them', () => {
    const map = buildScreenMap({ display, page: [item('Unread 164', 100, 100, 90, 30, 'control', 'button')], screenText: screenText(['164', 160, 106, 20, 16]) })
    expect(map.items.map((i) => i.name)).toEqual(['Unread 164'])
  })

  it('keeps a list row and the name inside it: two things, though both say the name', () => {
    const map = buildScreenMap({
      display,
      page: [item('Advait Kurup 12:06 see you', 50, 100, 370, 65, 'control', 'gridcell'), item('Advait Kurup', 120, 110, 80, 18)]
    })
    expect(map.items.map((i) => i.name)).toEqual(['Advait Kurup 12:06 see you', 'Advait Kurup'])
  })

  it('keeps what only the screen shows (a canvas, an image)', () => {
    const map = buildScreenMap({ display, app: [item('Export', 10, 10, 50, 20, 'control', 'AXButton')], screenText: screenText(['Revenue 2026', 300, 400, 120, 24]) })
    expect(map.items.map((i) => [i.name, i.source])).toEqual([
      ['Export', 'app'],
      ['Revenue 2026', 'screen']
    ])
  })

  it('leaves out what is off the display, too small to see, or has nothing to read (icon-font glyphs)', () => {
    const map = buildScreenMap({ display, app: [item('Off screen', 1200, 10), item('Tiny', 10, 10, 1, 1), item('', 10, 50), item('Kept', 10, 90)] })
    expect(map.items.map((i) => i.name)).toEqual(['Kept'])
  })

  it('clips what runs past the edge of the display', () => {
    const map = buildScreenMap({ display, page: [item('Long list', 50, 700, 300, 5000)] })
    expect(map.items[0]!.box).toEqual({ x: 50, y: 700, width: 300, height: 100 })
  })

  it('stops at the most a list should hold', () => {
    const many = Array.from({ length: MAX_SCREEN_MAP_ITEMS + 50 }, (_, i) => item(`Row ${i}`, 10, i * 2, 60, 2))
    expect(buildScreenMap({ display: { ...display, height: 10_000 }, app: many }).items).toHaveLength(MAX_SCREEN_MAP_ITEMS)
  })

  it('writes one line per item with its id, what it is, its words and roughly where', () => {
    const map = buildScreenMap({ display, app: [item('Toggle Panel (⌘J)', 940, 8, 20, 20, 'control', 'AXCheckBox')] })
    expect(formatScreenMap(map, display)).toBe('#1 control check box "Toggle Panel (⌘J)" at 95%,2%')
  })
})

describe('lining the page up with the screen', () => {
  const page = [item('Problem description', 100, 200), item('Majority Element', 100, 100), item('Given an array nums', 100, 300), item('Submit', 400, 50, 60, 20, 'control', 'button')]

  it('moves the page when several words appear once in both, all off by the same amount', () => {
    const screen = [item('Problem description', 100, 240), item('Majority Element', 101, 140), item('Given an array nums', 100, 340)]
    const aligned = alignPage(page, screen)
    expect(aligned.shift).toEqual({ x: 0, y: 40 })
    expect(aligned.items.find((i) => i.name === 'Submit')!.box.y).toBe(90)
  })

  it('leaves the page alone when the words already line up, or too few match to tell', () => {
    expect(alignPage(page, [item('Problem description', 100, 201), item('Majority Element', 100, 100), item('Given an array nums', 101, 300)]).shift).toBeNull()
    expect(alignPage(page, [item('Problem description', 100, 240)]).shift).toBeNull()
  })

  it('leaves the page alone when the matches disagree', () => {
    const screen = [item('Problem description', 100, 240), item('Majority Element', 300, 500), item('Given an array nums', 10, 10)]
    expect(alignPage(page, screen).shift).toBeNull()
  })
})

describe('finding the next step by its name', () => {
  it('finds the one thing that reads it, however its punctuation is written', () => {
    const map = buildScreenMap({ display, app: [item('Export…', 10, 200, 80, 20, 'control', 'AXMenuItem'), item('Print', 10, 230)] })
    expect(findNamedItem(map, 'Export...', null)?.box).toMatchObject({ x: 10, y: 200 })
    expect(findNamedItem(map, 'Share', null)).toBeNull()
  })

  it('takes the one their click just opened when the same words were already on the screen', () => {
    const before = buildScreenMap({ display, page: [item('Table', 300, 400)] })
    const after = buildScreenMap({ display, page: [item('Table', 300, 400), item('Table', 40, 120, 90, 24, 'control', 'menuitem')] })
    expect(findNamedItem(after, 'Table', before)?.box).toMatchObject({ x: 40, y: 120 })
  })

  it('lights nothing rather than guess between two that are just as likely', () => {
    const map = buildScreenMap({ display, app: [item('OK', 10, 100, 40, 20, 'control', 'AXButton'), item('OK', 500, 100, 40, 20, 'control', 'AXButton')] })
    expect(findNamedItem(map, 'OK', null)).toBeNull()
  })
})
