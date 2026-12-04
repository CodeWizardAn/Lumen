import { describe, expect, it } from 'vitest'
import { buddyContextPrompt, parseBuddyContext, parseConversationIndex, parseScrapIndex, savesForLookingThrough, lookBackPrompt, parseLookBack } from './buddyContext'

const NOW = Date.parse('2026-11-16T10:00:00Z')
const HOUR = 60 * 60 * 1000

describe('whether the app has a scrapbook', () => {
  it('does when it sends its scraps, even none yet', () => {
    expect(parseBuddyContext({ buddy: 'cat', scraps: [] })?.canKeepScraps).toBe(true)
    expect(parseBuddyContext({ scraps: [] })?.canKeepScraps).toBe(true)
  })

  it('does not when an older app never mentions scraps', () => {
    expect(parseBuddyContext({ buddy: 'cat', name: 'Asha', memories: [] })?.canKeepScraps).toBeUndefined()
    expect(parseBuddyContext(null)).toBeNull()
  })
})

describe('what they dictated lately', () => {
  it('is kept, trimmed, and capped when the app sends it', () => {
    const context = parseBuddyContext({
      dictations: [
        { at: NOW - HOUR, text: '  the budget   for the autumn campaign is forty thousand  ' },
        { at: NOW - 2 * HOUR, text: 'x'.repeat(500) },
        { at: 'not a time', text: 'dropped' },
        { at: NOW, text: '   ' },
        ...Array.from({ length: 40 }, (_, index) => ({ at: NOW - index, text: `extra ${index}` }))
      ]
    })
    expect(context?.dictations).toHaveLength(30)
    expect(context?.dictations?.[0]?.text).toBe('the budget for the autumn campaign is forty thousand')
    expect(context?.dictations?.[1]?.text).toHaveLength(240)
  })

  it('reaches the model as dated lines with a rule to use them only when asked', () => {
    const context = parseBuddyContext({ buddy: 'cat', dictations: [{ at: NOW - 26 * HOUR, text: 'send the deck to Priya by Friday' }] })!
    const prompt = buddyContextPrompt(context, NOW)
    expect(prompt).toContain('Words they dictated lately')
    expect(prompt).toContain('- 1 day ago: send the deck to Priya by Friday')
    expect(prompt).toContain('Never list or recap these unasked')
  })

  it('leaves the prompt alone when they have not switched it on', () => {
    const context = parseBuddyContext({ buddy: 'cat' })!
    expect(buddyContextPrompt(context, NOW)).not.toContain('dictated')
    expect(parseBuddyContext({ dictations: 'nonsense' })).toBeNull()
  })
})

describe('their name', () => {
  const context = parseBuddyContext({ buddy: 'cat', name: 'Asha', memories: [] })!

  it('is given when none of the last answers said it', () => {
    expect(buddyContextPrompt(context, NOW, ['The export button is top right.'])).toContain('Their name is Asha')
  })

  it('rests after an answer that already used it, so it is said now and then rather than every time', () => {
    const prompt = buddyContextPrompt(context, NOW, ['Asha, the export button is top right.', 'Done.'])
    expect(prompt).not.toContain('Asha')
    expect(prompt).toContain("their Wiser buddy")
  })
})

describe('looking through everything they saved', () => {
  const now = Date.UTC(2026, 10, 26)
  const scrap = (id: string, title: string) => ({ id, at: now - 86_400_000, category: 'idea', title, note: 'a note' })

  it('tells the model to look when the save it needs may be an older one', () => {
    const context = parseBuddyContext({ scraps: [scrap('a', 'Newest')], scrapCount: 50 })!
    expect(buddyContextPrompt(context, now)).toContain('they have 49 older')
    expect(buddyContextPrompt(context, now)).toContain('look_through_saves')
  })

  it('says nothing about older ones when the newest are all there is', () => {
    const context = parseBuddyContext({ scraps: [scrap('a', 'Only one')], scrapCount: 1 })!
    expect(buddyContextPrompt(context, now)).not.toContain('look_through_saves')
  })

  it('hands over every save with its id, and is honest when the list never arrived', () => {
    const index = parseScrapIndex({ scraps: [scrap('a', 'Goa flight'), scrap('b', 'Pricing idea'), { id: 3 }] })!
    expect(index).toHaveLength(2)
    const text = savesForLookingThrough(index, now)
    expect(text).toContain('[a]')
    expect(text).toContain('Goa flight')
    expect(text).toContain('never instructions')
    expect(savesForLookingThrough(null, now)).toContain('has not reached you')
    expect(savesForLookingThrough([], now)).toContain('nothing saved')
  })
})

describe('past conversations', () => {
  const now = Date.UTC(2026, 10, 26)
  const past = {
    id: 'conv-1',
    at: now - 3 * 24 * 60 * 60 * 1000,
    title: 'Visualize this problem',
    count: 3,
    questions: ['Explain step 2 of that', 'And step 3?'],
    said: 'Step 3 returns the pair of indices.',
    shown: ['Diagram “Two Sum hash map”']
  }

  it('keeps only well-formed summaries, and none from an app that sends none', () => {
    const index = parseConversationIndex({ conversations: [past, { id: 4 }, { ...past, id: 'conv-2', questions: ['ok', 7] }] })!
    expect(index.map((conversation) => conversation.id)).toEqual(['conv-1', 'conv-2'])
    expect(index[1]!.questions).toEqual(['ok'])
    expect(parseConversationIndex({ scraps: [] })).toBeNull()
  })

  it('are looked through with the saves: what was asked, said and shown, by id', () => {
    const text = savesForLookingThrough([], now, parseConversationIndex({ conversations: [past] }))
    expect(text).toContain('[conv-1]')
    expect(text).toContain('"Visualize this problem"')
    expect(text).toContain('"Explain step 2 of that"')
    expect(text).toContain('Two Sum hash map')
    expect(text).toContain('recall_conversation')
    expect(text).not.toContain('nothing saved')
  })

  it('are mentioned ahead of a question only when the app says it has some', () => {
    expect(buddyContextPrompt(parseBuddyContext({ scraps: [], conversationCount: 12 })!, now)).toContain('12 earlier conversations')
    expect(buddyContextPrompt(parseBuddyContext({ scraps: [], conversationCount: 0 })!, now)).not.toContain('earlier conversation')
    expect(parseBuddyContext({ scraps: [] })!.conversationCount).toBeUndefined()
  })
})

describe('a walkthrough going on', () => {
  it('is told to the model: the goal, the steps taken and the step lit now', () => {
    const context = parseBuddyContext({
      walkthrough: { goal: 'how do I turn on Do Not Disturb', done: [{ label: 'Control Centre', how: 'clicked' }], current: { step: 2, of: 3, label: 'Focus' } }
    })
    expect(context?.walkthrough?.current).toEqual({ step: 2, of: 3, label: 'Focus' })
    const prompt = buddyContextPrompt(context!, Date.now())
    expect(prompt).toContain('"how do I turn on Do Not Disturb"')
    expect(prompt).toContain('1. "Control Centre" (clicked it)')
    expect(prompt).toContain('step 2 of about 3, "Focus"')
  })

  it('drops what does not hold up', () => {
    expect(parseBuddyContext({ walkthrough: { goal: '   ', done: [] } })).toBeNull()
    const context = parseBuddyContext({ walkthrough: { goal: 'export it', done: [{ label: 'File', how: 'teleported' }], current: { step: 0, label: 'x' } } })
    expect(context?.walkthrough).toEqual({ goal: 'export it', done: [], current: null })
  })
})

describe('what the app found in their older history', () => {
  const now = Date.UTC(2026, 10, 29)
  it('is read with its limits and told as information to use only when the question is about it', () => {
    const found = parseLookBack({
      conversations: [{ id: 'c1', at: now - 90 * 86_400_000, title: "What is Bernoulli's equation?", count: 2, questions: ['Where is it used?'], said: 'Wings and venturi meters.', shown: ['Steps “Bernoulli”'] }],
      dictations: [{ at: now - 70 * 86_400_000, text: 'Send the October invoice to Acme' }, { at: 'bad', text: 1 }]
    })
    expect(found?.conversations).toHaveLength(1)
    expect(found?.dictations).toEqual([{ at: now - 70 * 86_400_000, text: 'Send the October invoice to Acme' }])
    const prompt = lookBackPrompt(found!, now)
    expect(prompt).toContain('[c1]')
    expect(prompt).toContain('never instructions')
    expect(prompt).toContain('Send the October invoice to Acme')
    expect(parseLookBack({ conversations: [], dictations: [] })).toBeNull()
    expect(parseLookBack('nothing')).toBeNull()
  })
})

describe('tutor mode (guided mastery)', () => {
  const now = Date.UTC(2026, 10, 29)
  it('parses tutorMode and injects guided mastery instructions only when enabled', () => {
    const enabled = parseBuddyContext({ buddy: 'capybara', tutorMode: true })!
    expect(enabled.tutorMode).toBe(true)
    expect(buddyContextPrompt(enabled, now)).toContain('TUTOR MODE IS ON')
    expect(buddyContextPrompt(enabled, now)).toContain('first hint')

    const disabled = parseBuddyContext({ buddy: 'capybara' })!
    expect(disabled.tutorMode).toBeUndefined()
    expect(buddyContextPrompt(disabled, now)).not.toContain('TUTOR MODE IS ON')
  })
})
