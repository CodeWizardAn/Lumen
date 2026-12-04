import { describe, expect, it } from 'vitest'
import type { ActivityEntry } from './activity'
import { lookBack } from './lookBack'

const DAY = 86_400_000
const now = Date.UTC(2026, 10, 29, 12)
const everything = { conversations: true, dictations: true }

let next = 0
const ask = (heard: string, said: string, daysAgo: number, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ id: `a${++next}`, at: now - daysAgo * DAY, kind: 'ask', via: 'voice', heard, said, ...extra })
const dictation = (heard: string, daysAgo: number): ActivityEntry => ({ id: `d${++next}`, at: now - daysAgo * DAY, kind: 'dictation', heard })

/** Months of ordinary use, none of it about invoices or fluids. */
const everyday: ActivityEntry[] = Array.from({ length: 40 }, (_, index) =>
  index % 2
    ? ask(`What does this error on my screen mean, number ${index}?`, 'It means the file was not found where the app looked for it.', 20 + index)
    : dictation(`Hey, just checking in about the meeting tomorrow and what time we should start it ${index}`, 20 + index)
)

describe('looking back through everything on this Mac', () => {
  it('finds an old dictation by what it was about, among months of others', () => {
    const entries = [...everyday, dictation('Please send the October invoice for the Acme design work to accounts by Friday', 70)]
    const found = lookBack('what did I dictate about the invoice for Acme?', entries, now, everything)
    expect(found?.dictations[0]?.text).toContain('October invoice')
    expect(found?.conversations).toEqual([])
  })

  it('finds a past conversation from months ago, with its id to show it again', () => {
    const bernoulli = ask("What is Bernoulli's equation?", 'Pressure plus kinetic plus potential energy per volume stays the same along a streamline.', 90, {
      cards: [{ kind: 'steps', title: "Bernoulli's principle", steps: ['a'], answer: 'b' }]
    })
    const found = lookBack('what did we work out about Bernoulli last time', [...everyday, bernoulli], now, everything)
    expect(found?.conversations[0]).toMatchObject({ id: bernoulli.id, title: expect.stringContaining('Bernoulli') })
  })

  it('sends nothing for a question that matches nothing in particular', () => {
    expect(lookBack('what is on my screen right now?', everyday, now, everything)).toBeNull()
    expect(lookBack('how are you', everyday, now, everything)).toBeNull()
  })

  it('leaves out what they switched off, the newest dictations (they go anyway) and the conversation being had', () => {
    const recent = dictation('Please send the October invoice for the Acme design work to accounts by Friday', 3)
    expect(lookBack('the invoice for Acme', [...everyday, recent], now, everything)).toBeNull()
    const old = dictation('Please send the October invoice for the Acme design work to accounts by Friday', 70)
    expect(lookBack('the invoice for Acme', [...everyday, old], now, { conversations: true, dictations: false })).toBeNull()
    const current = ask('Explain the Acme invoice totals', 'They add up to 4,200.', 0)
    expect(lookBack('the Acme invoice', [...everyday, current], now, everything, current.id)).toBeNull()
  })
})
