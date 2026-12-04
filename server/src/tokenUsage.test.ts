import { describe, expect, it, vi } from 'vitest'
import { claudeUsage, recordTokens, tokenTap, usageOf, type TokenUsageEnv } from './tokenUsage'

const sse = (chunk: unknown): string => `data: ${JSON.stringify(chunk)}\n\n`

async function through(stream: TransformStream<Uint8Array, Uint8Array>, text: string, pieceSize = 7): Promise<string> {
  const encoder = new TextEncoder()
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      // In small pieces, as the network hands them over: an event split across pieces must still be read whole.
      for (let at = 0; at < text.length; at += pieceSize) controller.enqueue(encoder.encode(text.slice(at, at + pieceSize)))
      controller.close()
    }
  })
  return new Response(source.pipeThrough(stream)).text()
}

describe('reading what a call used', () => {
  it("reads OpenAI-style usage, Groq's and Claude's, counting thinking left out of completion_tokens as output", () => {
    expect(usageOf({ usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } })).toEqual({ calls: 1, input: 1200, cachedInput: 0, output: 80 })
    // Gemini counts its thinking only in the total.
    expect(usageOf({ usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1500 } })?.output).toBe(300)
    expect(usageOf({ x_groq: { usage: { prompt_tokens: 900, completion_tokens: 40 } } })).toMatchObject({ input: 900, output: 40 })
    expect(usageOf({ usage: claudeUsage({ input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 50, output_tokens: 300 }) })).toEqual({
      calls: 1,
      input: 2150,
      cachedInput: 2000,
      output: 300
    })
    expect(usageOf({ choices: [] })).toBeNull()
    expect(usageOf(null)).toBeNull()
  })

  it('notes the usage at the end of a stream and takes out the chunk that only carried it', async () => {
    const seen = vi.fn()
    const words = sse({ choices: [{ index: 0, delta: { content: 'Hello there' } }] })
    const stop = sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
    const usageOnly = sse({ choices: [], usage: { prompt_tokens: 3000, completion_tokens: 25 } })
    const out = await through(tokenTap(seen), words + stop + usageOnly + 'data: [DONE]\n\n')
    expect(out).toBe(words + stop + 'data: [DONE]\n\n')
    expect(seen).toHaveBeenCalledWith({ calls: 1, input: 3000, cachedInput: 0, output: 25 })
  })

  it("keeps a chunk that has words as well as usage (Groq's last chunk), and says null when none was reported", async () => {
    const seen = vi.fn()
    const last = sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 10, completion_tokens: 2 } } })
    expect(await through(tokenTap(seen), last)).toBe(last)
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ input: 10 }))
    const none = vi.fn()
    await through(tokenTap(none), sse({ choices: [{ index: 0, delta: { content: 'hi' } }] }))
    expect(none).toHaveBeenCalledWith(null)
  })

  it('adds to the day under purpose and model, and does nothing without the ledger or without tokens', async () => {
    const add = vi.fn(async () => undefined)
    const env = { TOKENS: { idFromName: (name: string) => name, get: () => ({ add }) } } as unknown as TokenUsageEnv
    await recordTokens(env, 'scene', 'gemini-3.5-flash', { calls: 1, input: 500, cachedInput: 0, output: 4000 })
    expect(add).toHaveBeenCalledWith('scene|gemini-3.5-flash', { calls: 1, input: 500, cachedInput: 0, output: 4000 }, 1)
    await recordTokens(env, 'answer', 'x', null)
    await recordTokens({}, 'answer', 'x', { calls: 1, input: 1, cachedInput: 0, output: 1 })
    expect(add).toHaveBeenCalledTimes(1)
  })
})
