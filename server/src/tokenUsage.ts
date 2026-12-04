import type { TokenLedger } from './tokenLedger'

/**
 * What every model call really used, in tokens, as the provider reports it: the numbers Wiser's prices are worked
 * out from (scripts/token-report.mjs). Each call is added to one tally per UTC day (TokenLedger), by what it was for
 * and which model did it: an answer, a diagram or 3D model drawn, a topic check, a dictation tidied.
 *
 * Providers report usage in their own places: OpenAI-style `usage` (Gemini, when the stream asks for it with
 * stream_options), Groq's `x_groq.usage` on its last chunk, and Claude's own counts, which claudeChat.ts turns into a
 * `usage` chunk. Thinking is billed as output; some providers leave it out of completion_tokens and count it only in
 * total_tokens, so output is whichever is larger.
 */

export interface TokenCount {
  /** Model calls (an answer with steps is several). */
  calls: number
  input: number
  /** Of the input, how much was read from the provider's cache (billed lower). */
  cachedInput: number
  output: number
}

/** What a call was for: answers and pictures are what a question costs; the rest are the extras around it. */
export type TokenPurpose = 'answer' | 'diagram' | 'scene' | 'topic' | 'dictation'

export interface TokenUsageEnv {
  TOKENS?: DurableObjectNamespace<TokenLedger>
}

export const NO_TOKENS: TokenCount = { calls: 0, input: 0, cachedInput: 0, output: 0 }

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/** The usage a chunk or completion reports, or null when it reports none. */
export function usageOf(chunk: unknown): TokenCount | null {
  if (!chunk || typeof chunk !== 'object') return null
  const record = chunk as { usage?: unknown; x_groq?: { usage?: unknown } }
  const usage = (record.usage ?? record.x_groq?.usage) as
    | { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } }
    | null
    | undefined
  if (!usage || typeof usage !== 'object') return null
  const input = count(usage.prompt_tokens)
  const output = Math.max(count(usage.completion_tokens), count(usage.total_tokens) - input)
  if (!input && !output) return null
  return { calls: 1, input, cachedInput: Math.min(input, count(usage.prompt_tokens_details?.cached_tokens)), output }
}

export function addTokens(a: TokenCount, b: TokenCount): TokenCount {
  return { calls: a.calls + b.calls, input: a.input + b.input, cachedInput: a.cachedInput + b.cachedInput, output: a.output + b.output }
}

/** Whether an SSE data chunk carries only usage, with no choice in it (the last chunk with stream_options). */
function isUsageOnly(chunk: unknown): boolean {
  const choices = (chunk as { choices?: unknown[] } | null)?.choices
  return !Array.isArray(choices) || choices.length === 0
}

/**
 * Passes a chat-completions stream through, noting the usage it reports at the end (`onUsage`, once, when the stream
 * is done; null when it reported none). A chunk that carries only usage is taken out, so what reads the stream after
 * this sees the same chunks it always has.
 */
export function tokenTap(onUsage: (usage: TokenCount | null) => void): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let pending = ''
  let usage: TokenCount | null = null
  const read = (event: string): string | null => {
    const trimmed = event.trim()
    if (!trimmed.startsWith('data:') || trimmed.includes('[DONE]')) return event
    try {
      const chunk = JSON.parse(trimmed.slice(5))
      const reported = usageOf(chunk)
      if (reported) usage = reported
      return reported && isUsageOnly(chunk) ? null : event
    } catch {
      return event
    }
  }
  return new TransformStream({
    transform(bytes, controller) {
      pending += decoder.decode(bytes, { stream: true })
      const events = pending.split('\n\n')
      pending = events.pop() ?? ''
      for (const event of events) {
        const kept = read(event)
        if (kept !== null) controller.enqueue(encoder.encode(`${kept}\n\n`))
      }
    },
    flush(controller) {
      pending += decoder.decode()
      if (pending) {
        const kept = read(pending)
        if (kept !== null) controller.enqueue(encoder.encode(kept))
      }
      onUsage(usage)
    }
  })
}

/** Today's day, as the ledger is kept: one tally per UTC day. */
export const ledgerDay = (at: number): string => new Date(at).toISOString().slice(0, 10)

/**
 * Adds a call's tokens to today's tally. Never fails the answer: a ledger that can't be reached costs only the count.
 * `uses`: how many questions or pictures this was (an answer's several steps are one question).
 */
export function recordTokens(env: TokenUsageEnv, purpose: TokenPurpose, model: string, tokens: TokenCount | null, uses = 1): Promise<void> {
  if (!env.TOKENS || !tokens || (!tokens.input && !tokens.output)) return Promise.resolve()
  const ledger = env.TOKENS.get(env.TOKENS.idFromName(`tokens:${ledgerDay(Date.now())}`))
  return ledger.add(`${purpose}|${model}`, tokens, uses).catch((error: unknown) => {
    console.error('tokens: could not record', error instanceof Error ? error.message : error)
  })
}

/** The provider's request field that makes a streamed chat completion report its usage at the end. */
export const STREAM_USAGE_OPTION = { stream_options: { include_usage: true } }

/** Claude's usage as chat-completions usage: everything read counts as input, the part read from the cache as cached. */
export function claudeUsage(usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null | undefined): {
  prompt_tokens: number
  completion_tokens: number
  prompt_tokens_details: { cached_tokens: number }
} {
  const cached = usage?.cache_read_input_tokens ?? 0
  return {
    prompt_tokens: (usage?.input_tokens ?? 0) + cached + (usage?.cache_creation_input_tokens ?? 0),
    completion_tokens: usage?.output_tokens ?? 0,
    prompt_tokens_details: { cached_tokens: cached }
  }
}
