import { afterEach, describe, expect, it, vi } from 'vitest'
import { judgeTopic, readVerdict } from './topicJudge'

const env = { VISION_BASE_URL: 'https://example.test/v1', VISION_API_KEY: 'k', TOPIC_JUDGE_MODEL: 'model-a,model-b' }
const turns = [
  { role: 'user' as const, text: 'how do I insert a table?', atMs: 1 },
  { role: 'assistant' as const, text: 'Open Insert, top left.', atMs: 2 }
]
const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })

afterEach(() => vi.unstubAllGlobals())

describe('telling a new subject from a follow-up', () => {
  it("reads the model's one word, however it wrote it", () => {
    expect(readVerdict('New.')).toBe('new')
    expect(readVerdict('**same**')).toBe('same')
    expect(readVerdict('same or new')).toBeNull()
    expect(readVerdict('newer')).toBeNull()
  })

  it('asks the next model when one fails, and says nothing when none can', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('busy', { status: 503 })).mockResolvedValueOnce(reply('new'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(judgeTopic(env, turns, "what is Bernoulli's equation?", null)).resolves.toBe('new')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const body = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as { model: string; messages: Array<{ content: string }> }
    expect(body.model).toBe('model-b')
    expect(body.messages[1]!.content).toContain('Them: how do I insert a table?')

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(judgeTopic(env, turns, 'make it 3 by 3', 'Insert a table')).resolves.toBeNull()
  })

  it('is not asked with nothing before the question', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(judgeTopic(env, [], 'hello', null)).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
