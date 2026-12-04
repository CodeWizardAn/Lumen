import { describe, expect, it } from 'vitest'
import { describeAction, describeTyping } from './activityLabels'

describe('describeAction', () => {
  it('names a click by its button, a link by its site and an app by its name, never a path or a full address', () => {
    expect(describeAction({ kind: 'click', label: 'Share', box: { top: 0, left: 0, bottom: 1, right: 1 }, spokenCharsBefore: 0 })).toBe('Clicked "Share"')
    expect(describeAction({ kind: 'click', label: 'Open', box: { top: 0, left: 0, bottom: 1, right: 1 }, double: true, spokenCharsBefore: 0 })).toBe('Double-clicked "Open"')
    expect(describeAction({ kind: 'click', label: '', box: { top: 0, left: 0, bottom: 1, right: 1 }, spokenCharsBefore: 0 })).toBe('Clicked on screen')
    expect(describeAction({ kind: 'open-url', url: 'https://www.github.com/trending?since=daily', spokenCharsBefore: 0 })).toBe('Opened github.com')
    expect(describeAction({ kind: 'open-url', url: 'not a url', spokenCharsBefore: 0 })).toBe('Opened a page')
    const opened = describeAction({ kind: 'open-app', name: 'VS Code', target: '/Users/me/secret-project', spokenCharsBefore: 0 })
    expect(opened).toBe('Opened VS Code')
    expect(opened).not.toContain('secret-project')
    expect(describeAction({ kind: 'scroll', direction: 'down', spokenCharsBefore: 0 })).toBe('Scrolled down')
    expect(describeAction({ kind: 'new-tab', spokenCharsBefore: 0 })).toBe('Opened a new tab')
    expect(describeAction({ kind: 'new-tab', url: 'https://www.linkedin.com', spokenCharsBefore: 0 })).toBe('Opened new tab to linkedin.com')
  })

  it('says only that text was selected, not which', () => {
    expect(describeAction({ kind: 'select', find: 'my password manager notes', spokenCharsBefore: 0 })).toBe('Selected text')
  })
})

describe('describeTyping', () => {
  it('gives a length, never the words', () => {
    expect(describeTyping('text', 212)).toBe('Typed 212 characters')
    expect(describeTyping(undefined, 1)).toBe('Typed 1 character')
    expect(describeTyping('code', 40)).toBe('Wrote 40 characters of code')
    expect(describeTyping('replace', 12)).toBe('Changed text (12 characters)')
  })
})

describe('a step as it happens', () => {
  it('is said in the present, for the caption, in the same words as the history', () => {
    expect(describeAction({ kind: 'click', label: 'Submit', box: { top: 0, left: 0, bottom: 1, right: 1 }, spokenCharsBefore: 0 }, 'doing')).toBe('Clicking "Submit"')
    expect(describeAction({ kind: 'press-in-page', text: 'Easy Apply', spokenCharsBefore: 0 }, 'doing')).toBe('Pressing "Easy Apply" on the page')
    expect(describeTyping('code', 223, 'doing')).toBe('Writing the code')
    expect(describeTyping('code', 223)).toBe('Wrote 223 characters of code')
  })
})
