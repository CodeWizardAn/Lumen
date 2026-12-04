import { describe, expect, it } from 'vitest'
import { activityStats, DAY_MS, groupByDay, matchesFilter, matchesSearch, threadsOf, wordCount, type ActivityEntry } from './activity'

const now = new Date(2026, 10, 9, 15, 0, 0).getTime()
const at = (daysAgo: number, hour = 10): number => new Date(2026, 10, 9 - daysAgo, hour, 0, 0).getTime()
const ask = (id: string, when: number, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ id, at: when, kind: 'ask', via: 'voice', heard: 'a question', said: 'an answer', ...extra })

describe('groupByDay', () => {
  it('puts the newest first under Today, Yesterday and then dated headings', () => {
    const groups = groupByDay([ask('old', at(5)), ask('a', at(0, 9)), ask('b', at(0, 14)), ask('y', at(1))], now)
    expect(groups.map((group) => group.label).slice(0, 2)).toEqual(['Today', 'Yesterday'])
    expect(groups[0]!.entries.map((entry) => entry.id)).toEqual(['b', 'a'])
    expect(groups).toHaveLength(3)
    expect(groups[2]!.label).not.toMatch(/Today|Yesterday/)
  })

  it('has no groups for an empty history', () => {
    expect(groupByDay([], now)).toEqual([])
  })
})

describe('matchesSearch', () => {
  const entry = ask('1', at(0), { heard: 'Draw how a stack works', cards: [{ kind: 'diagram', title: 'LIFO stack', steps: ['Push adds on top', 'Pop takes from the top'], svg: '' }], did: ['Opened Notes'] })

  it('looks at the question, the answer, the card and what was done, whatever the case', () => {
    expect(matchesSearch(entry, 'STACK')).toBe(true)
    expect(matchesSearch(entry, 'an answer')).toBe(true)
    expect(matchesSearch(entry, 'lifo pop')).toBe(true)
    expect(matchesSearch(entry, 'notes')).toBe(true)
  })

  it('needs every word, and an empty search matches everything', () => {
    expect(matchesSearch(entry, 'stack banana')).toBe(false)
    expect(matchesSearch(entry, '   ')).toBe(true)
  })

  it('filters by kind', () => {
    expect(matchesFilter(entry, 'all')).toBe(true)
    expect(matchesFilter(entry, 'ask')).toBe(true)
    expect(matchesFilter(entry, 'dictation')).toBe(false)
  })
})

describe('activityStats', () => {
  it('counts the last seven days and nothing older', () => {
    const entries: ActivityEntry[] = [
      ask('1', at(0)),
      ask('2', at(2), { cards: [{ kind: 'scene', title: 'Engine', steps: ['x'], objects: [] }] }),
      { id: '3', at: at(1), kind: 'dictation', heard: 'one two three four' },
      { id: '4', at: at(3), kind: 'action', did: ['Opened Notes', 'Clicked Share'] },
      ask('5', at(6), { did: ['Typed 40 characters'] }),
      ask('old', at(7)),
      { id: 'older', at: now - 30 * DAY_MS, kind: 'dictation', heard: 'ignored words here' }
    ]
    expect(activityStats(entries, now)).toEqual({ questions: 3, pictures: 1, dictatedWords: 4, actions: 3 })
  })
})

describe('wordCount', () => {
  it('counts words, and none in blank text', () => {
    expect(wordCount(' a  b\nc ')).toBe(3)
    expect(wordCount('   ')).toBe(0)
  })
})

describe('threadsOf', () => {
  it('makes each conversation one item, oldest question first, newest conversation first', () => {
    const entries: ActivityEntry[] = [
      { id: 'a', at: 1, kind: 'ask', heard: 'first' },
      { id: 'd', at: 2, kind: 'dictation', heard: 'typed words' },
      { id: 'b', at: 3, kind: 'ask', heard: 'second', thread: 'a' },
      { id: 'c', at: 4, kind: 'ask', heard: 'unrelated' }
    ]
    expect(threadsOf(entries).map((thread) => thread.map((entry) => entry.id))).toEqual([['c'], ['a', 'b'], ['d']])
  })
})
