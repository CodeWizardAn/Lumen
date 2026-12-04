import { describe, expect, it } from 'vitest'
import { cardButtons } from './cardBodies'
import type { AnswerCard } from '../shared/ipc'

describe('cardBodies', () => {
  it('renders "Inject (Tab)" and "Copy" buttons for context suggestion cards', async () => {
    const card: AnswerCard = {
      id: 'context-suggestion-proj-wisey',
      kind: 'reply',
      title: '💡 Context Available: [Wisey Project]',
      text: '📦 Stack: TypeScript\n\n[ Tab to Inject ]'
    }

    const buttons = cardButtons(card)
    expect(buttons.length).toBe(2)

    const injectBtn = buttons[0]!
    expect(injectBtn.label).toBe('Inject (Tab)')
    expect(injectBtn.isPrimary).toBe(true)
    expect(injectBtn.icon).toBe('insert')
    const action = await injectBtn.action()
    expect(action).toEqual({ kind: 'inject-context' })

    const copyBtn = buttons[1]!
    expect(copyBtn.label).toBe('Copy')
    const copyAction = await copyBtn.action()
    expect(copyAction).toEqual({ kind: 'copy-text', text: card.text })
  })
})
