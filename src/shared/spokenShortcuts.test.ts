import { describe, expect, it } from 'vitest'
import { expandSpokenShortcut, MAX_SPOKEN_SHORTCUTS, normalizeSpokenShortcuts } from './spokenShortcuts'

const shortcuts = normalizeSpokenShortcuts([
  { say: 'my sign-off', write: 'Thanks,\nYash' },
  { say: 'my address', write: '12 MG Road, Bengaluru' }
])

describe('spoken shortcuts', () => {
  it('write the text when the whole dictation is the phrase, however the tidy model punctuated it', () => {
    expect(expandSpokenShortcut('My sign off.', shortcuts)).toEqual({ text: 'Thanks,\nYash', expanded: true })
    expect(expandSpokenShortcut('MY SIGN-OFF', shortcuts).expanded).toBe(true)
    // A hands-free phrase keeps the space that joins it to the one before.
    expect(expandSpokenShortcut(' My address.', shortcuts).text).toBe(' 12 MG Road, Bengaluru')
  })

  it('leave the phrase alone inside a sentence, and anything that is not a phrase', () => {
    expect(expandSpokenShortcut('I changed my sign-off yesterday.', shortcuts)).toEqual({ text: 'I changed my sign-off yesterday.', expanded: false })
    expect(expandSpokenShortcut('...', shortcuts).expanded).toBe(false)
    expect(expandSpokenShortcut('my sign-off', []).expanded).toBe(false)
  })

  it('keep only whole shortcuts, once per phrase, within the limit', () => {
    expect(normalizeSpokenShortcuts([{ say: 'x', write: '' }, { say: '', write: 'y' }, { say: 'A b', write: 'one' }, { say: 'a-b', write: 'two' }, 'junk'])).toEqual([{ say: 'A b', write: 'one' }])
    expect(normalizeSpokenShortcuts(Array.from({ length: 60 }, (_, index) => ({ say: `p${index}`, write: 'w' })))).toHaveLength(MAX_SPOKEN_SHORTCUTS)
    expect(normalizeSpokenShortcuts('not a list')).toEqual([])
  })
})
