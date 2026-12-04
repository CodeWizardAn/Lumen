import { describe, expect, it } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { ChunkTranslator, toClaudeParams, toCompletion } from './claudeChat'

const endpoint = { model: 'claude-sonnet-5-5', reasoningEffort: 'low' }
const clickTool = { type: 'function', function: { name: 'click', description: 'Click it.', parameters: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } } }

describe('a chat-completions request asked of Claude', () => {
  it('puts the instructions in system and the screenshot in as an image', () => {
    const params = toClaudeParams(
      {
        model: 'x',
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: [{ type: 'text', text: 'What app is this?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }] }
        ]
      },
      endpoint
    )
    expect(params.system).toEqual([{ type: 'text', text: 'Be brief.' }])
    expect(params.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What app is this?' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }
        ]
      }
    ])
  })

  it('caches the rules on their own, ahead of what changes with each question', () => {
    const params = toClaudeParams(
      {
        model: 'x',
        messages: [
          { role: 'system', content: 'Wiser rules.' },
          { role: 'system', content: 'They are in VS Code.' },
          { role: 'user', content: 'What is this?' }
        ]
      },
      endpoint
    )
    expect(params.system).toEqual([
      { type: 'text', text: 'Wiser rules.', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'They are in VS Code.' }
    ])
  })

  it('sends a step’s tool results first in the next user turn, ahead of the new screenshot', () => {
    const params = toClaudeParams(
      {
        model: 'x',
        messages: [
          { role: 'user', content: 'Open banking' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'click', arguments: '{"label":"Banking"}' } }] },
          { role: 'tool', tool_call_id: 'call-1', content: 'Done.' },
          { role: 'user', content: [{ type: 'text', text: '(My screen now.)' }] }
        ]
      },
      endpoint
    )
    expect(params.messages[1]).toEqual({ role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: 'click', input: { label: 'Banking' } }] })
    expect(params.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'call-1', content: 'Done.' },
        { type: 'text', text: '(My screen now.)' }
      ]
    })
  })

  it('offers the tools with Claude’s schema field, and never a forced choice these models refuse', () => {
    const params = toClaudeParams({ model: 'x', messages: [{ role: 'user', content: 'hi' }], tools: [clickTool], tool_choice: 'required' }, endpoint)
    expect(params.tools).toEqual([{ name: 'click', description: 'Click it.', input_schema: clickTool.function.parameters }])
    expect(params.tool_choice).toEqual({ type: 'auto' })
  })

  it('keeps an effort Claude takes and drops one it does not', () => {
    expect(toClaudeParams({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }, endpoint).output_config).toEqual({ effort: 'low' })
    expect(toClaudeParams({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }, { ...endpoint, reasoningEffort: 'minimal' }).output_config).toBeUndefined()
  })

  it('sends back Claude’s own turn, reasoning and all, in place of the loop’s copy', () => {
    const turn = [
      { type: 'thinking', thinking: 'The tab is on the left.', signature: 'sig' },
      { type: 'tool_use', id: 'call-held', name: 'click', input: { label: 'Banking' } }
    ] as unknown as Anthropic.Beta.BetaContentBlock[]
    toCompletion({ content: turn, stop_reason: 'tool_use' } as Anthropic.Beta.BetaMessage, 'x')
    const params = toClaudeParams(
      {
        model: 'x',
        messages: [
          { role: 'user', content: 'Open banking' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'call-held', type: 'function', function: { name: 'click', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'call-held', content: 'Done.' }
        ]
      },
      endpoint
    )
    expect(params.messages[1]).toEqual({ role: 'assistant', content: turn })
  })

  it('leaves out a call from Claude’s turn that was never carried out, so every call sent back has its result', () => {
    const turn = [
      { type: 'tool_use', id: 'call-a', name: 'click', input: { label: 'One' } },
      { type: 'tool_use', id: 'call-b', name: 'click', input: { label: 'Two' } }
    ] as unknown as Anthropic.Beta.BetaContentBlock[]
    toCompletion({ content: turn, stop_reason: 'tool_use' } as Anthropic.Beta.BetaMessage, 'x')
    const params = toClaudeParams(
      {
        model: 'x',
        messages: [
          { role: 'user', content: 'Click both' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'call-a', type: 'function', function: { name: 'click', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'call-a', content: 'Done.' }
        ]
      },
      endpoint
    )
    expect(params.messages[1]).toEqual({ role: 'assistant', content: [turn[0]] })
  })
})

describe('Claude’s stream read as chat-completion chunks', () => {
  const event = (value: unknown): Anthropic.Beta.BetaRawMessageStreamEvent => value as Anthropic.Beta.BetaRawMessageStreamEvent

  it('passes words and tool calls on, keeps reasoning out, and ends with the right reason', () => {
    const translator = new ChunkTranslator()
    const pieces = [
      event({ type: 'message_start', message: {} }),
      event({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
      event({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Opening it.' } }),
      event({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'call-1', name: 'click', input: {} } }),
      event({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"label":' } }),
      event({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"Banking"}' } }),
      event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } })
    ].flatMap((piece) => translator.push(piece))
    expect(pieces).toEqual([
      { delta: { role: 'assistant', content: 'Opening it.' }, finishReason: null },
      { delta: { tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'click', arguments: '' } }] }, finishReason: null },
      { delta: { tool_calls: [{ index: 0, function: { arguments: '{"label":' } }] }, finishReason: null },
      { delta: { tool_calls: [{ index: 0, function: { arguments: '"Banking"}' } }] }, finishReason: null },
      { delta: {}, finishReason: 'tool_calls' }
    ])
    expect(translator.finished).toBe(true)
  })
})
