import { describe, expect, it } from 'vitest'
import { emptyResurfaceState, isResurfaceTime, pickResurfaced, reminderText, RESURFACE_REPEAT_MS } from './resurface'
import type { ScrapItem } from './scraps'

const HOUR = 3_600_000
const now = new Date(2026, 10, 12, 9, 30).getTime()
const scrap = (id: string, hoursAgo: number, extra: Partial<ScrapItem> = {}): ScrapItem => ({ id, at: now - hoursAgo * HOUR, category: 'idea', title: `Title ${id}`, note: `Note ${id}`, ...extra })

describe('when the reminder may appear', () => {
  it('waits for the morning', () => {
    expect(isResurfaceTime(new Date(2026, 10, 12, 8, 59), emptyResurfaceState())).toBe(false)
    expect(isResurfaceTime(new Date(2026, 10, 12, 9, 0), emptyResurfaceState())).toBe(true)
    expect(isResurfaceTime(new Date(2026, 10, 12, 22, 0), emptyResurfaceState())).toBe(true)
  })

  it('shows at most one a day', () => {
    const state = { lastShownDay: '2026-11-12', shown: {} }
    expect(isResurfaceTime(new Date(2026, 10, 12, 15, 0), state)).toBe(false)
    expect(isResurfaceTime(new Date(2026, 10, 13, 9, 5), state)).toBe(true)
  })
})

describe('what comes back', () => {
  it('is nothing when everything was saved today', () => {
    expect(pickResurfaced([scrap('a', 2), scrap('b', 19)], emptyResurfaceState(), now)).toBeNull()
  })

  it('skips what was shown in the last two weeks, and never-shown scraps go first', () => {
    const state = { lastShownDay: null, shown: { a: now - 3 * 24 * HOUR } }
    expect(pickResurfaced([scrap('a', 90), scrap('b', 60)], state, now)?.id).toBe('b')
  })

  it('picks at random among scraps never shown, not always the oldest', () => {
    const scraps = [scrap('a', 90), scrap('b', 60), scrap('c', 30)]
    expect(pickResurfaced(scraps, emptyResurfaceState(), now, () => 0)?.id).toBe('a')
    expect(pickResurfaced(scraps, emptyResurfaceState(), now, () => 0.99)?.id).toBe('c')
  })

  it('brings back the one shown longest ago once everything has had its turn', () => {
    const state = { lastShownDay: null, shown: { a: now - RESURFACE_REPEAT_MS - 5 * HOUR, b: now - RESURFACE_REPEAT_MS - 50 * HOUR } }
    expect(pickResurfaced([scrap('a', 900), scrap('b', 900)], state, now)?.id).toBe('b')
  })

  it('"show one now" ignores the age and the repeat rules', () => {
    expect(pickResurfaced([scrap('a', 1)], emptyResurfaceState(), now, Math.random, true)?.id).toBe('a')
    expect(pickResurfaced([], emptyResurfaceState(), now, Math.random, true)).toBeNull()
  })
})

describe('the notification', () => {
  it('leads with the title, says when it was saved, and quotes what they said', () => {
    const text = reminderText(scrap('a', 3 * 24, { title: 'Apartment tool library', said: 'startup idea, a tool library for apartment buildings' }), now)
    expect(text.title).toBe('Apartment tool library')
    expect(text.body).toBe('You saved this 3 days ago. “startup idea, a tool library for apartment buildings”')
  })

  it("falls back to Wiser's note, and cuts a long one at a word", () => {
    const long = 'word '.repeat(60)
    const text = reminderText(scrap('a', 30, { note: long }), now)
    expect(text.body.startsWith('You saved this yesterday. word word')).toBe(true)
    expect(text.body.endsWith('…')).toBe(true)
    expect(text.body.length).toBeLessThan(160)
  })

  it('has no emoji', () => {
    expect(reminderText(scrap('a', 30), now).body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
  })
})
