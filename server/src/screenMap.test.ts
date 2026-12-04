import { describe, expect, it } from 'vitest'
import { boxOfItem, parseScreenMapUpload } from './screenMap'
import { ScreenMarkExtractor, type ScreenMark } from './screenMarks'
import { parseAnnotations, toolCallToEvent } from './screenTools'

const submitBox = { top: 0.12, left: 0.48, bottom: 0.15, right: 0.53 }
const map = { items: [{ id: 12, box: submitBox }], text: '#12 control button "Submit" at 50%,13%' }
const onMap = (id: unknown) => boxOfItem(map, id)

describe('the screen map upload', () => {
  it('keeps numbered boxes in fractions of the screenshot, and the list as text', () => {
    expect(parseScreenMapUpload(map)).toEqual(map)
  })

  it('drops items without a whole number or a sensible box, and refuses a map with none left', () => {
    const upload = { text: 'x', items: [{ id: 1.5, box: submitBox }, { id: 2, box: { ...submitBox, bottom: 0.1 } }, { id: 3, box: { ...submitBox, right: 2 } }, { id: 4, box: submitBox }] }
    expect(parseScreenMapUpload(upload)?.items.map((item) => item.id)).toEqual([4])
    expect(parseScreenMapUpload({ text: 'x', items: [] })).toBeNull()
    expect(parseScreenMapUpload({ items: map.items })).toBeNull()
  })
})

describe('naming a thing by its number', () => {
  it('finds its measured box, whether the number comes as 12 or "#12"', () => {
    expect(boxOfItem(map, 12)).toEqual(submitBox)
    expect(boxOfItem(map, '#12')).toEqual(submitBox)
    expect(boxOfItem(map, 13)).toBeNull()
    expect(boxOfItem(null, 12)).toBeNull()
  })

  it('clicks on the measured box, and says it is measured', () => {
    const event = toolCallToEvent('click', JSON.stringify({ item: 12, label: 'Submit' }), onMap)
    expect(event).toMatchObject({ type: 'action', action: { kind: 'click', box: submitBox, measured: true } })
  })

  it("prefers the number to a box given beside it, and falls back to the box for something not on the map", () => {
    const both = toolCallToEvent('click', JSON.stringify({ item: 12, box: [500, 500, 600, 600], label: 'Submit' }), onMap)
    expect(both).toMatchObject({ action: { box: submitBox, measured: true } })
    const notOnMap = toolCallToEvent('click', JSON.stringify({ item: 99, box: [500, 500, 600, 600], label: 'Avatar' }), onMap)
    expect(notOnMap).toMatchObject({ action: { box: { top: 0.5, left: 0.5, bottom: 0.6, right: 0.6 } } })
    expect(notOnMap && notOnMap.type === 'action' && 'measured' in notOnMap.action).toBe(false)
    expect(toolCallToEvent('click', JSON.stringify({ item: 99, label: 'Avatar' }), onMap)).toBeNull()
  })

  it('draws annotate_screen strokes on measured boxes', () => {
    const strokes = parseAnnotations(JSON.stringify({ say: 'Here', marks: [{ kind: 'circle', item: 12, label: 'Submit' }] }), onMap)
    expect(strokes).toEqual([{ kind: 'circle', label: 'Submit', box: submitBox, measured: true }])
  })

  it('draws a mark written as [[circle #12|…]] in the spoken words on the measured box, and never speaks the tag', () => {
    const marks: ScreenMark[] = []
    const extractor = new ScreenMarkExtractor((mark) => marks.push(mark), onMap)
    const spoken = extractor.push('Press Submit [[circle #12|Submit]] when ready.') + extractor.flush()
    expect(spoken).not.toContain('#12')
    expect(marks).toMatchObject([{ kind: 'circle', label: 'Submit', box: submitBox, measured: true }])
  })

  it('drops a tag whose number is not on the map rather than guess where it is', () => {
    const marks: ScreenMark[] = []
    const extractor = new ScreenMarkExtractor((mark) => marks.push(mark), onMap)
    extractor.push('Here [[circle #40|thing]] it is.')
    extractor.flush()
    expect(marks).toEqual([])
  })
})
