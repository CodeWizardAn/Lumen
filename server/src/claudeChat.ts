/**
 * Claude answering a question through the same loop every other provider uses.
 *
 * The answer loop (tools, look-again, cards, narration) is written against the chat-completions
 * shape, and it already works. Rather than a second copy of that loop for Claude, the request it builds is
 * translated into a Claude request here, and Claude's reply is translated back into the chunks the loop
 * already reads. Nothing above this file knows which provider answered.
 */
import Anthropic from '@anthropic-ai/sdk'
import { MODELS_WITH_DEFAULT_FALLBACKS, type VisionEndpoint } from './visionProviders'
import { claudeUsage } from './tokenUsage'

/** The chat-completions request as the answer loop builds it. */
export interface ChatCompletionBody {
  model: string
  messages: unknown[]
  /** OpenAI-style definitions: { type: 'function', function: { name, description, parameters } }. */
  tools?: readonly unknown[]
  tool_choice?: 'auto' | 'required' | 'none'
  stream?: boolean
  max_tokens?: number
}

type ClaudeParams = Anthropic.Beta.MessageCreateParams
type ClaudeBlock = Anthropic.Beta.BetaContentBlockParam
type ClaudeMessage = Anthropic.Beta.BetaMessageParam

/** The effort levels Claude takes; any other value (a Gemini one, like "minimal") leaves Claude on its own. */
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high'])

/**
 * Claude's own turns, exactly as it wrote them, by the id of the first tool it called in each.
 *
 * The loop keeps only the words and the calls of a turn. Claude's reasoning between tools comes back as
 * signed blocks that must be sent back unchanged with the tool results, so the whole turn is kept here
 * and put back in place of the loop's copy. Held only until that next step is sent.
 */
const turnsByFirstToolId = new Map<string, Anthropic.Beta.BetaContentBlock[]>()
const MAX_HELD_TURNS = 64

function holdTurn(content: Anthropic.Beta.BetaContentBlock[]): void {
  const firstTool = content.find((block) => block.type === 'tool_use')
  if (!firstTool || firstTool.type !== 'tool_use') return
  turnsByFirstToolId.set(firstTool.id, content)
  // A step that was never sent (the answer stopped) must not hold its turn forever.
  while (turnsByFirstToolId.size > MAX_HELD_TURNS) turnsByFirstToolId.delete(turnsByFirstToolId.keys().next().value!)
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (part && typeof part === 'object' && (part as { type?: string }).type === 'text' ? String((part as { text?: unknown }).text ?? '') : ''))
    .filter(Boolean)
    .join('\n')
}

/** A user message's parts: words stay words, a data-URL picture becomes an image block. */
function userBlocks(content: unknown): ClaudeBlock[] {
  if (typeof content === 'string') return content.trim() ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const blocks: ClaudeBlock[] = []
  for (const part of content as Array<Record<string, unknown>>) {
    if (part?.['type'] === 'text' && typeof part['text'] === 'string' && part['text'].trim()) {
      blocks.push({ type: 'text', text: part['text'] })
    } else if (part?.['type'] === 'image_url') {
      const url = (part['image_url'] as { url?: string } | undefined)?.url ?? ''
      const picture = /^data:([^;]+);base64,(.*)$/s.exec(url)
      if (picture) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: picture[1] as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: picture[2]! }
        })
      }
    }
  }
  return blocks
}

function assistantBlocks(message: { content?: unknown; tool_calls?: Array<{ id: string; function: { name: string; arguments?: string } }> }): ClaudeBlock[] {
  const calls = message.tool_calls ?? []
  const held = calls[0] ? turnsByFirstToolId.get(calls[0].id) : undefined
  if (held) {
    turnsByFirstToolId.delete(calls[0]!.id)
    // Only the calls that were carried out: one past the answer's limit gets no result, and a call left without
    // one would have the next step refused.
    const kept = new Set(calls.map((call) => call.id))
    return held.filter((block) => block.type !== 'tool_use' || kept.has(block.id)) as unknown as ClaudeBlock[]
  }
  const text = textOf(message.content).trimEnd()
  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...calls.map((call) => ({ type: 'tool_use' as const, id: call.id, name: call.function.name, input: parseArguments(call.function.arguments) }))
  ]
}

function parseArguments(argumentsText: string | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(argumentsText || '{}') as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * The chat-completions request as a Claude request. System lines go to `system`; a tool's result goes back
 * inside the next user turn; turns by the same speaker are joined, since Claude takes them alternating.
 */
export function toClaudeParams(body: ChatCompletionBody, endpoint: Pick<VisionEndpoint, 'model' | 'reasoningEffort'>): ClaudeParams {
  const system: string[] = []
  const messages: ClaudeMessage[] = []
  const add = (role: 'user' | 'assistant', blocks: ClaudeBlock[]): void => {
    if (!blocks.length) return
    const last = messages.at(-1)
    if (last?.role === role && Array.isArray(last.content)) last.content.push(...blocks)
    else messages.push({ role, content: blocks })
  }
  for (const raw of body.messages as Array<Record<string, unknown>>) {
    const role = raw['role']
    if (role === 'system') {
      const text = textOf(raw['content'])
      if (text.trim()) system.push(text)
    } else if (role === 'user') {
      add('user', userBlocks(raw['content']))
    } else if (role === 'assistant') {
      add('assistant', assistantBlocks(raw as Parameters<typeof assistantBlocks>[0]))
    } else if (role === 'tool') {
      add('user', [{ type: 'tool_result', tool_use_id: String(raw['tool_call_id'] ?? ''), content: textOf(raw['content']) || '(done)' }])
    }
  }
  // A tool result must sit at the front of its user turn, before any words or picture sent with it.
  for (const message of messages) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue
    message.content.sort((a, b) => Number(b.type === 'tool_result') - Number(a.type === 'tool_result'))
  }
  const tools = ((body.tools ?? []) as Array<{ function: { name: string; description?: string; parameters?: unknown } }>).map((definition) => ({
    name: definition.function.name,
    description: definition.function.description ?? '',
    input_schema: (definition.function.parameters ?? { type: 'object', properties: {} }) as Anthropic.Beta.BetaTool.InputSchema
  }))
  const effort = endpoint.reasoningEffort && CLAUDE_EFFORTS.has(endpoint.reasoningEffort) ? endpoint.reasoningEffort : undefined
  return {
    model: endpoint.model,
    max_tokens: body.max_tokens ?? 2048,
    // The first system text is Wiser's rules, the same for every question: cached on its own (with the tools ahead of
    // it), so a new question reuses it instead of paying for and waiting on it again. What follows changes each time.
    ...(system.length
      ? {
          system: system.map((text, index) => ({
            type: 'text' as const,
            text,
            ...(index === 0 && system.length > 1 ? { cache_control: { type: 'ephemeral' as const } } : {})
          }))
        }
      : {}),
    messages,
    // "Required" is not a choice these models take: the only tool offered then is the one wanted, and the
    // request that offers it says so in words.
    // "None": the tools stay defined (the steps already taken refer to them) but this turn only speaks.
    ...(tools.length ? { tools, tool_choice: { type: body.tool_choice === 'none' ? ('none' as const) : ('auto' as const) } } : {}),
    ...(effort ? { output_config: { effort: effort as 'low' | 'medium' | 'high' } } : {}),
    // The instructions, tools and screen are the same from one step of an answer to the next: read once, reused.
    cache_control: { type: 'ephemeral' }
  } as ClaudeParams
}

const FINISH_REASONS: Record<string, string> = { tool_use: 'tool_calls', max_tokens: 'length', end_turn: 'stop', stop_sequence: 'stop', refusal: 'stop' }

/**
 * Asks Claude and hands back a Response in the chat-completions shape: an event stream of chunks when
 * streaming, one completion otherwise, or the error status Claude gave so the caller moves on as usual.
 * `startTimeoutMs` gives up on a model that hasn't begun; once it has, it runs as long as it needs.
 */
export async function requestClaudeAnswer(endpoint: VisionEndpoint, body: ChatCompletionBody, startTimeoutMs: number): Promise<Response | null> {
  const claude = new Anthropic({ apiKey: endpoint.apiKey, maxRetries: 0 })
  const params = toClaudeParams(body, endpoint)
  const withFallbacks = MODELS_WITH_DEFAULT_FALLBACKS.has(endpoint.model)
  const fallbackOptions = withFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}
  const startTimeout = new AbortController()
  const startTimer = setTimeout(() => startTimeout.abort(), startTimeoutMs)
  const failed = (error: unknown): Response | null => {
    clearTimeout(startTimer)
    if (error instanceof Anthropic.APIError && typeof error.status === 'number') return new Response(error.message, { status: error.status })
    return null
  }

  if (body.stream === false) {
    try {
      const message = await claude.beta.messages.create({ ...params, ...fallbackOptions, stream: false } as Anthropic.Beta.MessageCreateParamsNonStreaming, { signal: startTimeout.signal })
      clearTimeout(startTimer)
      return Response.json(toCompletion(message, body.model))
    } catch (error) {
      return failed(error)
    }
  }

  const stream = claude.beta.messages.stream({ ...params, ...fallbackOptions } as Anthropic.Beta.MessageCreateParamsStreaming, { signal: startTimeout.signal })
  const events = stream[Symbol.asyncIterator]()
  let first: IteratorResult<Anthropic.Beta.BetaRawMessageStreamEvent>
  try {
    first = await events.next()
  } catch (error) {
    return failed(error)
  }
  clearTimeout(startTimer)

  const encoder = new TextEncoder()
  const id = `chatcmpl-${crypto.randomUUID()}`
  const created = Math.floor(Date.now() / 1000)
  const chunk = (delta: Record<string, unknown>, finishReason: string | null = null): Uint8Array =>
    encoder.encode(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: body.model, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`)
  const translator = new ChunkTranslator()
  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for (let next = first; !next.done; next = await events.next()) {
          for (const piece of translator.push(next.value)) controller.enqueue(chunk(piece.delta, piece.finishReason))
        }
        const message = await stream.finalMessage()
        holdTurn(message.content)
        // Claude's counts in the shape the other providers use, so the answer's tokens are read the same way (tokenUsage.ts).
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: body.model, choices: [], usage: claudeUsage(message.usage) })}\n\n`))
      } catch (error) {
        // Broke off part way: what was said so far stands, as with any other provider.
        console.error(`chat: ${endpoint.model} stopped early: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!translator.finished) controller.enqueue(chunk({}, 'stop'))
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return new Response(readable, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

/**
 * Claude's stream events as chat-completion deltas. Only words and tool calls are passed on; reasoning is
 * kept out of what is spoken. Nothing goes out before the first real piece, so "first chunk" still means
 * the moment the answer began.
 */
export class ChunkTranslator {
  finished = false
  private toolIndexByBlock = new Map<number, number>()
  private hasStarted = false

  push(event: Anthropic.Beta.BetaRawMessageStreamEvent): Array<{ delta: Record<string, unknown>; finishReason: string | null }> {
    const out: Array<{ delta: Record<string, unknown>; finishReason: string | null }> = []
    const opening = (): Record<string, unknown> => {
      if (this.hasStarted) return {}
      this.hasStarted = true
      return { role: 'assistant' }
    }
    if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
      const index = this.toolIndexByBlock.size
      this.toolIndexByBlock.set(event.index, index)
      out.push({ delta: { ...opening(), tool_calls: [{ index, id: event.content_block.id, type: 'function', function: { name: event.content_block.name, arguments: '' } }] }, finishReason: null })
    } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text) {
      out.push({ delta: { ...opening(), content: event.delta.text }, finishReason: null })
    } else if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
      const index = this.toolIndexByBlock.get(event.index)
      if (index !== undefined && event.delta.partial_json) out.push({ delta: { tool_calls: [{ index, function: { arguments: event.delta.partial_json } }] }, finishReason: null })
    } else if (event.type === 'message_delta' && event.delta.stop_reason) {
      this.finished = true
      out.push({ delta: {}, finishReason: FINISH_REASONS[event.delta.stop_reason] ?? 'stop' })
    }
    return out
  }
}

/** A whole Claude reply as one chat completion. */
export function toCompletion(message: Anthropic.Beta.BetaMessage, model: string): unknown {
  holdTurn(message.content)
  const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
  const calls = message.content.flatMap((block) =>
    block.type === 'tool_use' ? [{ id: block.id, type: 'function', function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) } }] : []
  )
  return {
    id: `chatcmpl-${crypto.randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) },
        finish_reason: FINISH_REASONS[message.stop_reason ?? 'end_turn'] ?? 'stop'
      }
    ]
  }
}

