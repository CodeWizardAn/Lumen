import { describe, expect, it } from 'vitest'
import type { ActivityEntry } from './activity'
import { chatHistory, conversationsOf, conversationSummary, lastCardOf, shortened } from './conversations'

const ask = (id: string, at: number, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ id, at, kind: 'ask', via: 'voice', ...extra })

describe('conversations', () => {
  const entries: ActivityEntry[] = [
    ask('a', 1_000, { heard: 'Visualize this problem', said: 'Here it is.', cards: [{ kind: 'diagram', title: 'Two Sum hash map', steps: ['Walk the array', 'Look up target minus x'] } as never] }),
    { id: 'd', at: 2_000, kind: 'dictation', heard: 'some words' },
    ask('b', 3_000, { heard: 'Explain step 2 of that', said: 'Step 2 looks up the target.', thread: 'a' }),
    ask('c', 4_000, { heard: "What's the weather", said: 'Sunny.' }),
    ask('e', 5_000, { failed: "Couldn't get an answer" })
  ]

  it('are the asks of one thread, titled by the question that started it; dictations and empty asks are not one', () => {
    const found = conversationsOf(entries)
    expect(found.map((conversation) => [conversation.id, conversation.title, conversation.entries.map((entry) => entry.id)])).toEqual([
      ['c', "What's the weather", ['c']],
      ['a', 'Visualize this problem', ['a', 'b']]
    ])
    expect(found[1]).toMatchObject({ startedAt: 1_000, endedAt: 3_000 })
  })

  it('are summarised by their later questions, last words and what they showed, and bring back their last card', () => {
    const conversation = conversationsOf(entries).find((found) => found.id === 'a')!
    expect(conversationSummary(conversation)).toEqual({
      id: 'a',
      at: 3_000,
      title: 'Visualize this problem',
      count: 2,
      questions: ['Explain step 2 of that'],
      said: 'Step 2 looks up the target.',
      shown: ['Diagram “Two Sum hash map”']
    })
    expect(lastCardOf(conversation)).toMatchObject({ title: 'Two Sum hash map' })
  })

  it('shortens at a word, never mid-word', () => {
    expect(shortened('one two three four five', 12)).toBe('one two…')
    expect(shortened('short', 12)).toBe('short')
  })
})

describe('chatHistory', () => {
  it('turns a conversation into turns for the model, with a line for what Wiser showed', () => {
    const turns = chatHistory([
      ask('a', 1, { heard: 'Visualize this problem', said: 'Here it is.', cards: [{ kind: 'diagram', title: 'Two Sum hash map', steps: ['Walk the array'] } as never] }),
      ask('b', 2, { heard: 'Explain step 2', failed: "Couldn't get an answer" })
    ])
    expect(turns).toEqual([
      { role: 'user', text: 'Visualize this problem' },
      { role: 'assistant', text: 'Here it is.\n(Shown: Diagram "Two Sum hash map": Walk the array)' },
      { role: 'user', text: 'Explain step 2' },
      { role: 'assistant', text: "Couldn't get an answer" }
    ])
  })
})
