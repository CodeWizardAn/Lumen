import { describe, expect, it, vi } from 'vitest'

// The module reaches for the real clipboard and keyboard at import; only the text splitting is under test here.
vi.mock('electron', () => ({ clipboard: {}, ClipboardItem: class {} }))
vi.mock('uiohook-napi', () => ({ uIOhook: { keyTap: () => {} }, UiohookKey: {} }))

const { clauses } = await import('./typeAtCursor')

/** What the clipboard would be written with, and how many times. */
describe('clauses', () => {
  it('breaks a spoken answer after its punctuation, not after every word', () => {
    expect(clauses('Hello world, here is the thing. It works now!')).toEqual(['Hello world,', ' here is the thing.', ' It works now!'])
  })

  it('pastes a sixty-word answer a handful of times, not sixty', () => {
    const sentence = 'the quick brown fox jumps over the lazy dog again.'
    const pieces = clauses(Array.from({ length: 6 }, () => sentence).join(' '))
    expect(pieces).toHaveLength(6)
  })

  it('puts every line break at the start of its own piece, so the beat before a new line still happens', () => {
    expect(clauses('const a = 1\nconst b = 2\nreturn a + b')).toEqual(['const a = 1', '\nconst b = 2', '\nreturn a + b'])
  })

  it('keeps a clause whole when the punctuation is inside a quote or bracket', () => {
    expect(clauses('He said "stop." Then he left.')).toEqual(['He said "stop."', ' Then he left.'])
  })

  it('breaks on the danda, so dictated Hindi is not one long paste', () => {
    expect(clauses('मैं कल आऊंगा। आप तैयार रहिए।')).toEqual(['मैं कल आऊंगा।', ' आप तैयार रहिए।'])
  })

  it('joins back into exactly what was spoken, whitespace and all', () => {
    const text = '  Fix line 4,  then run the tests.\n\nThanks!  '
    expect(clauses(text).join('')).toBe(text.trimEnd())
  })

  it('has nothing to paste for silence', () => {
    expect(clauses('   ')).toEqual([])
  })
})
