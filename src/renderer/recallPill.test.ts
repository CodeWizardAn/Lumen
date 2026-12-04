import { describe, expect, it, vi } from 'vitest'
import type { AnswerCardOverlayEvent } from '../shared/ipc'

vi.mock('./pointerModes', () => ({ setPointerModeFor: () => undefined }))
const { MAX_RECALLED_CARDS, recallLabel, rememberClosed } = await import('./recallPill')

const card = (id: string, title: string, extra: Partial<AnswerCardOverlayEvent> = {}): AnswerCardOverlayEvent =>
  ({ kind: 'reply', id, title, text: title, cursorX: 0, cursorY: 0, ...extra }) as unknown as AnswerCardOverlayEvent

describe('the pill under the notch that closed cards shrink into', () => {
  it('keeps the newest closed cards first, once each, up to what the stack shows', () => {
    let kept: AnswerCardOverlayEvent[] = []
    for (const id of ['a', 'b', 'a', 'c', 'd']) kept = rememberClosed(kept, card(id, id))
    expect(kept.map((each) => each.id)).toEqual(['d', 'c', 'a'])
    expect(kept).toHaveLength(MAX_RECALLED_CARDS)
  })

  it('never keeps a dictation still being spoken', () => {
    expect(rememberClosed([], card('live', 'Draft', { isLive: true }))).toEqual([])
  })

  it("says the card's title, or how many cards it holds", () => {
    expect(recallLabel([card('a', 'Photosynthesis')])).toBe('Photosynthesis')
    expect(recallLabel([card('a', 'One'), card('b', 'Two')])).toBe('2 cards')
  })
})
