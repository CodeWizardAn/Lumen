import { describe, expect, it } from 'vitest'
import type { ScrapItem } from './scraps'
import { countsSentence, emptyRecapState, isRecapTime, keptThisWeek, RECAP_MIN_SCRAPS, weekKey, weeklyRecap } from './weeklyRecap'

const HOUR = 3_600_000
// Thursday 12 November 2026, 10:00 local.
const NOW = new Date(2026, 10, 12, 10, 0).getTime()

function scrap(id: string, title: string, hoursAgo: number, category: ScrapItem['category'] = 'idea'): ScrapItem {
  return { id, at: NOW - hoursAgo * HOUR, category, title, note: `About ${title}` }
}

describe('the week it belongs to', () => {
  it('starts on a Monday, even from a Sunday', () => {
    expect(weekKey(new Date(2026, 10, 12, 10).getTime())).toBe('2026-11-09')
    expect(weekKey(new Date(2026, 10, 9, 0, 5).getTime())).toBe('2026-11-09')
    expect(weekKey(new Date(2026, 10, 15, 23, 50).getTime())).toBe('2026-11-09')
    expect(weekKey(new Date(2026, 10, 16, 8).getTime())).toBe('2026-11-16')
  })

  it('may show after 9, once a week', () => {
    expect(isRecapTime(new Date(2026, 10, 12, 8, 59), emptyRecapState())).toBe(false)
    expect(isRecapTime(new Date(2026, 10, 12, 9, 0), emptyRecapState())).toBe(true)
    expect(isRecapTime(new Date(2026, 10, 14, 9, 0), { lastShownWeek: '2026-11-09' })).toBe(false)
    expect(isRecapTime(new Date(2026, 10, 16, 9, 0), { lastShownWeek: '2026-11-09' })).toBe(true)
  })
})

describe('what they kept this week', () => {
  it('is the last seven days, newest first', () => {
    const scraps = [scrap('old', 'Old', 24 * 8), scrap('a', 'A', 30), scrap('b', 'B', 2), scrap('future', 'Clock skew', -3)]
    expect(keptThisWeek(scraps, NOW).map((item) => item.id)).toEqual(['b', 'a'])
  })

  it('counts by category, biggest first, in plain words', () => {
    const scraps = [scrap('1', 'a', 1, 'to-read'), scrap('2', 'b', 2, 'idea'), scrap('3', 'c', 3, 'idea'), scrap('4', 'd', 4, 'fix'), scrap('5', 'e', 5, 'idea'), scrap('6', 'f', 6, 'to-read')]
    expect(countsSentence(scraps)).toBe('3 ideas, 2 to read and 1 fix')
    expect(countsSentence([scrap('1', 'a', 1, 'quote')])).toBe('1 quote')
    expect(countsSentence([])).toBe('')
  })
})

describe('the recap', () => {
  it('stays quiet when they kept too little to look back on', () => {
    expect(RECAP_MIN_SCRAPS).toBe(3)
    expect(weeklyRecap([scrap('1', 'a', 1), scrap('2', 'b', 2)], NOW)).toBeNull()
    expect(weeklyRecap([scrap('1', 'a', 1), scrap('2', 'b', 2), scrap('3', 'c', 24 * 9)], NOW)).toBeNull()
  })

  it('says how many, and lists them on a card with when', () => {
    const recap = weeklyRecap([scrap('1', 'Tool library', 3, 'idea'), scrap('2', 'Jacket inspo', 30, 'inspo'), scrap('3', 'Fix the timeout', 50, 'fix')], NOW)!
    expect(recap.body).toBe('You kept 3 things this week: 1 idea, 1 inspiration and 1 fix. Open to see them.')
    expect(recap.card.points).toEqual([
      'You kept 3 things this week: 1 idea, 1 inspiration and 1 fix.',
      'Tool library (idea, 3 hours ago)',
      'Jacket inspo (inspiration, yesterday)',
      'Fix the timeout (fix, 2 days ago)'
    ])
    expect(recap.card.title).toBe('Your week in Wiser')
    expect(recap.card.flashcards).toEqual([])
  })

  it('cuts a long week to eight, and says how many more', () => {
    const scraps = Array.from({ length: 11 }, (_, index) => scrap(String(index), `Thing ${index}`, index + 1))
    const recap = weeklyRecap(scraps, NOW)!
    expect(recap.card.points).toHaveLength(1 + 8 + 1)
    expect(recap.card.points.at(-1)).toBe('And 3 more in your Scrapbook.')
  })

  it('keeps characters the card would read as maths or formatting out of a title', () => {
    const recap = weeklyRecap([scrap('1', 'Costs $5 and **bold** [link]', 1), scrap('2', 'b', 2), scrap('3', 'c', 3)], NOW)!
    expect(recap.card.points[1]).toBe('Costs 5 and bold link (idea, an hour ago)')
  })
})
