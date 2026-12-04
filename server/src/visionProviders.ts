/**
 * Where a model in the answer/card model lists is served. Plain names go to the
 * main vision provider (Gemini); "groq:<model>" goes to Groq, a fast free-tier
 * backup for when Gemini's daily quota runs out; "anthropic:<model>" goes to
 * Claude. Models whose key isn't set are left out of the list.
 *
 * Groq and Gemini speak the same chat-completions protocol, so any caller can use
 * them. Claude speaks its own (a top-level system prompt, content blocks, its own
 * stream events), and only a caller that has been taught it may be handed one:
 * callableModels leaves Claude out unless the caller says it can talk to it. That
 * way a Claude model listed somewhere it was never meant to go is skipped, rather
 * than sent a request in a shape it will refuse.
 */

export interface VisionProviderEnv {
  VISION_BASE_URL: string
  VISION_API_KEY?: string
  VISION_REASONING_EFFORT?: string
  GROQ_API_KEY?: string
  /** Optional reasoning_effort for Groq models (their values differ from Gemini's). */
  GROQ_REASONING_EFFORT?: string
  ANTHROPIC_API_KEY?: string
  /** Optional effort for Claude models: low, medium, high, xhigh or max. Not Gemini's values. */
  ANTHROPIC_REASONING_EFFORT?: string
}

/** The request and stream shape a provider speaks. */
export type VisionProtocol = 'chat-completions' | 'anthropic'

export interface VisionEndpoint {
  model: string
  url: string
  apiKey: string
  /** reasoning_effort to send, if any. */
  reasoningEffort: string | undefined
  /** A free tier counted in input tokens per minute (Groq: ~7000): send as little as possible. */
  isTokenLimited: boolean
  /** How to ask it, and how to read what comes back. */
  protocol: VisionProtocol
}

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1'
const GROQ_PREFIX = 'groq:'
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_PREFIX = 'anthropic:'

/**
 * Claude models that accept server-side fallback on a refusal, so a declined request is
 * re-run on another model inside the same call instead of coming back empty.
 */
export const MODELS_WITH_DEFAULT_FALLBACKS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-sonnet-5-5'])

/** The endpoint for one entry of a model list, or null when its provider has no key. */
export function visionEndpoint(listedModel: string, env: VisionProviderEnv, reasoningEffort = env.VISION_REASONING_EFFORT): VisionEndpoint | null {
  if (listedModel.startsWith(GROQ_PREFIX)) {
    if (!env.GROQ_API_KEY) return null
    return { model: listedModel.slice(GROQ_PREFIX.length), url: `${GROQ_BASE_URL}/chat/completions`, apiKey: env.GROQ_API_KEY, reasoningEffort: env.GROQ_REASONING_EFFORT, isTokenLimited: true, protocol: 'chat-completions' }
  }
  if (listedModel.startsWith(ANTHROPIC_PREFIX)) {
    if (!env.ANTHROPIC_API_KEY) return null
    // Its own effort, never the one passed in: that is a Gemini value, and Claude refuses those.
    return { model: listedModel.slice(ANTHROPIC_PREFIX.length), url: ANTHROPIC_URL, apiKey: env.ANTHROPIC_API_KEY, reasoningEffort: env.ANTHROPIC_REASONING_EFFORT, isTokenLimited: false, protocol: 'anthropic' }
  }
  return { model: listedModel, url: `${env.VISION_BASE_URL.replace(/\/+$/, '')}/chat/completions`, apiKey: env.VISION_API_KEY ?? '', reasoningEffort, isTokenLimited: false, protocol: 'chat-completions' }
}

/**
 * Entries of `models` that can be called with the keys this server has, and that speak a
 * protocol the caller understands. Chat-completions only unless the caller says otherwise.
 */
export function callableModels(
  models: string[],
  env: VisionProviderEnv,
  protocols: readonly VisionProtocol[] = ['chat-completions']
): string[] {
  return models.filter((model) => {
    const endpoint = visionEndpoint(model, env)
    return endpoint !== null && protocols.includes(endpoint.protocol)
  })
}
