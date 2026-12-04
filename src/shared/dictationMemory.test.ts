import { describe, expect, it } from 'vitest'
import { DICTATION_MEMORY_WINDOW_MS, MAX_DICTATION_EXCERPTS, MAX_EXCERPT_CHARACTERS, dictationExcerpts } from './dictationMemory'

const NOW = Date.parse('2026-11-16T10:00:00Z')
const HOUR = 60 * 60 * 1000
const said = (hoursAgo: number, heard: string, kind: 'dictation' | 'ask' = 'dictation') => ({ at: NOW - hoursAgo * HOUR, kind, heard })

describe('dictationExcerpts', () => {
  it('keeps what they dictated, newest first', () => {
    const excerpts = dictationExcerpts([said(30, 'the budget for the autumn campaign is forty thousand'), said(2, 'remind me to send the deck to Priya by Friday')], NOW)
    expect(excerpts.map((excerpt) => excerpt.text)).toEqual(['remind me to send the deck to Priya by Friday', 'the budget for the autumn campaign is forty thousand'])
  })

  it('leaves out questions, short scraps of speech, and anything older than two weeks', () => {
    const excerpts = dictationExcerpts(
      [
        said(1, 'what is the capital of France and why is it there', 'ask'),
        said(1, 'ok thanks'),
        said((DICTATION_MEMORY_WINDOW_MS / HOUR) + 1, 'a long ago dictation about something quite old indeed'),
        said(3, 'a recent dictation about the launch plan for next week')
      ],
      NOW
    )
    expect(excerpts).toHaveLength(1)
    expect(excerpts[0]?.text).toContain('launch plan')
  })

  it('masks what looks like a secret before anything is kept', () => {
    const excerpts = dictationExcerpts([said(1, 'the key is sk-test-1234567890abcdef for the staging server today')], NOW, (text) => text.replace(/sk-\S+/, '[REDACTED]'))
    expect(excerpts[0]?.text).toBe('the key is [REDACTED] for the staging server today')
  })

  it('drops repeats, and cuts long ones at a word', () => {
    const long = `${'planning the quarterly review with the whole team '.repeat(10)}end`
    const excerpts = dictationExcerpts([said(1, long), said(2, long), said(3, 'Planning the quarterly review with the whole team ' + 'x'.repeat(0) + 'end')], NOW)
    expect(excerpts.length).toBeGreaterThanOrEqual(1)
    const first = excerpts[0]!.text
    expect(first.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARACTERS + 1)
    expect(first.endsWith('…')).toBe(true)
    expect(first.slice(0, -1).endsWith(' ')).toBe(false)
    expect(new Set(excerpts.map((excerpt) => excerpt.text.toLowerCase())).size).toBe(excerpts.length)
  })

  it('sends at most thirty', () => {
    const entries = Array.from({ length: 50 }, (_, index) => said(index + 1, `dictation number ${index} about something different each time`))
    expect(dictationExcerpts(entries, NOW)).toHaveLength(MAX_DICTATION_EXCERPTS)
  })
})
