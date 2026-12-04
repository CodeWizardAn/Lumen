import { describe, expect, it } from 'vitest'
import { buildFallbackThread, SCRAP_CATEGORY_META, type ScrapItem } from './scraps'

const HOUR = 3_600_000
const now = Date.UTC(2026, 10, 12, 9)
const scrap = (id: string, hoursAgo: number, category: ScrapItem['category'], title: string): ScrapItem => ({ id, at: now - hoursAgo * HOUR, category, title, note: `${title} note` })
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u

describe("the thread shown before the server's", () => {
  it('is nothing when nothing is saved', () => {
    expect(buildFallbackThread([], now)).toBeNull()
  })

  it('names the one scrap and when it was saved', () => {
    const thread = buildFallbackThread([scrap('a', 3, 'idea', 'Tool library')], now)!
    expect(thread.title).toBe('Tool library')
    expect(thread.summary).toBe('You saved this 3 hours ago.')
    expect(thread.scrapIds).toEqual(['a'])
  })

  it('pairs the newest with one from another category, in plain words', () => {
    const thread = buildFallbackThread([scrap('a', 26, 'inspo', 'Paper hero'), scrap('b', 30, 'inspo', 'Grain'), scrap('c', 40, 'to-do', 'Film the reel')], now)!
    expect(thread.summary).toBe('You saved this yesterday. It might go with "Film the reel".')
    expect(thread.scrapIds).toEqual(['a', 'c'])
    expect(`${thread.title} ${thread.summary}`).not.toMatch(EMOJI)
  })
})

describe('scrap categories', () => {
  it('are labelled in words, not emoji', () => {
    for (const meta of Object.values(SCRAP_CATEGORY_META)) expect(`${meta.label} ${meta.singular}`).not.toMatch(EMOJI)
  })
})
