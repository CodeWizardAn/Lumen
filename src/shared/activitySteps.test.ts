import { describe, expect, it } from 'vitest'
import { parseStep } from './activitySteps'
import { keyCombo, shortcutCaps } from './keycaps'
import { describeAction, describeTyping } from '../main/activityLabels'

describe('parseStep', () => {
  it('reads a click as the button it pressed', () => {
    expect(parseStep('Clicked "Share"')).toEqual({ kind: 'click', verb: 'Clicked', object: 'Share' })
    expect(parseStep('Double-clicked "Open"')).toEqual({ kind: 'click', verb: 'Double-clicked', object: 'Open' })
  })

  it('tells a site from an app', () => {
    expect(parseStep('Opened github.com')).toMatchObject({ kind: 'site', object: 'github.com' })
    expect(parseStep('Opened a page')).toMatchObject({ kind: 'app', object: 'a page' })
    expect(parseStep('Opened Sheets')).toMatchObject({ kind: 'app', object: 'Sheets' })
  })

  it('reads typing, code and replaced text', () => {
    expect(parseStep('Typed 38 characters')).toEqual({ kind: 'type', verb: 'Typed', object: '38 characters' })
    expect(parseStep('Typed 1 character')).toMatchObject({ kind: 'type', object: '1 character' })
    expect(parseStep('Wrote 120 characters of code')).toEqual({ kind: 'code', verb: 'Wrote', object: '120 characters', detail: 'of code' })
    expect(parseStep('Changed text (24 characters)')).toEqual({ kind: 'edit', verb: 'Changed text', detail: '24 characters' })
  })

  it('reads a key press into caps', () => {
    expect(parseStep('Pressed cmd+shift+.')).toEqual({ kind: 'keys', verb: 'Pressed', keys: ['⌘', '⇧', '.'] })
    expect(parseStep('Pressed cmd+s', false).keys).toEqual(['Ctrl', 'S'])
  })

  it('keeps selecting and tidying', () => {
    expect(parseStep('Selected text')).toEqual({ kind: 'select', verb: 'Selected text' })
    expect(parseStep('Planned a tidy of Downloads')).toEqual({ kind: 'folder', verb: 'Planned a tidy of', object: 'Downloads' })
  })

  it('keeps a line it does not know as it is', () => {
    expect(parseStep('Waved hello')).toEqual({ kind: 'other', verb: 'Waved hello' })
  })

  it('reads back every line the app itself writes', () => {
    const lines = [
      describeAction({ kind: 'click', label: 'Share', double: false } as never),
      describeAction({ kind: 'click', label: 'Open', double: true } as never),
      describeAction({ kind: 'open-url', url: 'https://www.github.com/x' } as never),
      describeAction({ kind: 'select' } as never),
      describeAction({ kind: 'keys', keys: 'cmd+b', spokenCharsBefore: 0 }),
      describeAction({ kind: 'open-app', name: 'Notes' } as never),
      describeTyping(undefined, 12),
      describeTyping('code', 1),
      describeTyping('replace', 5)
    ]
    for (const line of lines) expect(parseStep(line).kind, line).not.toBe('other')
  })
})

describe('keyCombo', () => {
  it('keeps a plus that is the key itself', () => {
    expect(keyCombo('cmd++', true)).toEqual(['⌘', '+'])
  })

  it('names the common keys', () => {
    expect(keyCombo('ctrl+alt+enter', true)).toEqual(['⌃', '⌥', '↵'])
    expect(keyCombo('ctrl+alt+enter', false)).toEqual(['Ctrl', 'Alt', 'Enter'])
    expect(keyCombo('f5', true)).toEqual(['F5'])
  })
})

describe('shortcutCaps', () => {
  it('shortens the Mac symbols to their caps', () => {
    expect(shortcutCaps('Hold ⌃ Control + ⌥ Option')).toEqual({ hint: 'Hold', keys: ['⌃', '⌥'] })
    expect(shortcutCaps('right ⌥ Option')).toEqual({ hint: null, keys: ['right ⌥'] })
    expect(shortcutCaps('Double-tap right ⌥ Option')).toEqual({ hint: 'Double-tap', keys: ['right ⌥'] })
    expect(shortcutCaps('⌃ Control + ⇧ Shift + Space')).toEqual({ hint: null, keys: ['⌃', '⇧', 'Space'] })
  })

  it('leaves the words of other platforms alone', () => {
    expect(shortcutCaps('Ctrl + Alt')).toEqual({ hint: null, keys: ['Ctrl', 'Alt'] })
    expect(shortcutCaps('Double-tap right Alt')).toEqual({ hint: 'Double-tap', keys: ['right Alt'] })
  })
})
