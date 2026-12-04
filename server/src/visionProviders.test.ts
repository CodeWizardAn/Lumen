import { describe, expect, it } from 'vitest'
import { callableModels, MODELS_WITH_DEFAULT_FALLBACKS, visionEndpoint, type VisionProviderEnv } from './visionProviders'

const ENV: VisionProviderEnv = {
  VISION_BASE_URL: 'https://models.example/v1/',
  VISION_API_KEY: 'vision-key',
  VISION_REASONING_EFFORT: 'none',
  GROQ_API_KEY: 'groq-key',
  ANTHROPIC_API_KEY: 'claude-key',
  ANTHROPIC_REASONING_EFFORT: 'low'
}

describe('where a model is served', () => {
  it('sends a plain name to the main provider, in the chat-completions shape', () => {
    expect(visionEndpoint('gemini-3.5-flash-lite', ENV)).toMatchObject({
      model: 'gemini-3.5-flash-lite',
      url: 'https://models.example/v1/chat/completions',
      apiKey: 'vision-key',
      protocol: 'chat-completions',
      isTokenLimited: false
    })
  })

  it('sends groq: to Groq, still in the chat-completions shape', () => {
    expect(visionEndpoint('groq:some-model', ENV)).toMatchObject({ model: 'some-model', apiKey: 'groq-key', protocol: 'chat-completions', isTokenLimited: true })
  })

  it('sends anthropic: to Claude, with the prefix taken off the model name', () => {
    expect(visionEndpoint('anthropic:claude-sonnet-5-5', ENV)).toMatchObject({
      model: 'claude-sonnet-5-5',
      url: 'https://api.anthropic.com/v1/messages',
      apiKey: 'claude-key',
      protocol: 'anthropic',
      isTokenLimited: false
    })
  })

  it("gives Claude its own effort and never the one passed in, which is a Gemini value Claude would refuse", () => {
    expect(visionEndpoint('anthropic:claude-sonnet-5-5', ENV, 'none')?.reasoningEffort).toBe('low')
  })

  it('has no Claude endpoint without a key, the same as Groq', () => {
    expect(visionEndpoint('anthropic:claude-sonnet-5-5', { ...ENV, ANTHROPIC_API_KEY: undefined })).toBeNull()
    expect(visionEndpoint('groq:some-model', { ...ENV, GROQ_API_KEY: undefined })).toBeNull()
  })
})

describe('which models a caller may be handed', () => {
  const LISTED = ['gemini-3.5-flash-lite', 'groq:some-model', 'anthropic:claude-sonnet-5-5']

  it('leaves Claude out by default, so a caller that only speaks chat-completions is never sent it', () => {
    expect(callableModels(LISTED, ENV)).toEqual(['gemini-3.5-flash-lite', 'groq:some-model'])
  })

  it('includes Claude only for a caller that says it can talk to it', () => {
    expect(callableModels(LISTED, ENV, ['chat-completions', 'anthropic'])).toEqual(LISTED)
  })

  it('still leaves out a model whose key is missing', () => {
    expect(callableModels(LISTED, { ...ENV, ANTHROPIC_API_KEY: undefined }, ['chat-completions', 'anthropic'])).toEqual(['gemini-3.5-flash-lite', 'groq:some-model'])
  })
})

describe('refusal fallbacks', () => {
  it('knows the Claude models that take server-side fallback', () => {
    expect(MODELS_WITH_DEFAULT_FALLBACKS.has('claude-sonnet-5-5')).toBe(true)
    expect(MODELS_WITH_DEFAULT_FALLBACKS.has('gemini-3.5-flash-lite')).toBe(false)
  })
})
