import { describe, expect, it } from 'vitest'
import { comparableText, isOneWord, selectAllLandedInTheDocument, selectionIsTheOldText } from './selectionFirst'

describe('comparableText', () => {
  it('ignores case, curly quotes, dashes, odd spaces and invisible characters', () => {
    expect(comparableText('  Let’s meet  on Monday — 2 PM​ ')).toBe("let's meet on monday - 2 pm")
  })
})

describe('selectionIsTheOldText', () => {
  it('is true when the selection is exactly the text to change, however the quotes and spaces are written', () => {
    expect(selectionIsTheOldText('Let’s meet on Monday at 2 PM', "Let's meet on Monday at 2 PM")).toBe(true)
    expect(selectionIsTheOldText('GharSe - Team Summary & Action Plan\n', 'GharSe - Team Summary & Action Plan')).toBe(true)
  })

  it('is false for nothing selected, or for a different selection', () => {
    expect(selectionIsTheOldText(null, 'Monday at 2 PM')).toBe(false)
    expect(selectionIsTheOldText(undefined, 'Monday at 2 PM')).toBe(false)
    expect(selectionIsTheOldText('', 'Monday at 2 PM')).toBe(false)
    expect(selectionIsTheOldText('   ', '   ')).toBe(false)
    expect(selectionIsTheOldText('Monday', 'Monday at 2 PM')).toBe(false)
  })

  it('never takes a longer selection for a shorter text to change: only the whole selection is pasted over', () => {
    expect(selectionIsTheOldText('Meet on Monday at 2 PM in the office', 'Monday at 2 PM')).toBe(false)
  })
})

describe('isOneWord', () => {
  it('is true only for text a double-click would select whole', () => {
    expect(isOneWord('Supabase')).toBe(true)
    expect(isOneWord('  getUserById  ')).toBe(true)
    expect(isOneWord('Monday at 2 PM')).toBe(false)
    expect(isOneWord('')).toBe(false)
    expect(isOneWord('   ')).toBe(false)
  })
})

describe('selectAllLandedInTheDocument', () => {
  it('sees the document when the select-all caught more than the text to find, including it', () => {
    expect(selectAllLandedInTheDocument('Meeting is scheduled for Monday at 2 PM.', 'Monday at 2 PM')).toBe(true)
  })

  it('sees the document in paragraphs, or in much more text than the search', () => {
    expect(selectAllLandedInTheDocument('Dear Sir,\n\nThanks for your note.\n', 'Tuesday')).toBe(true)
    expect(selectAllLandedInTheDocument('x'.repeat(400), 'Tuesday')).toBe(true)
  })

  it('leaves a find box holding a previous search alone', () => {
    expect(selectAllLandedInTheDocument('Tuesday at 10 AM', 'Monday at 2 PM')).toBe(false)
    expect(selectAllLandedInTheDocument(null, 'Monday at 2 PM')).toBe(false)
    expect(selectAllLandedInTheDocument('', 'Monday at 2 PM')).toBe(false)
  })

  it('leaves a find box still holding the same search alone, so replacing everywhere carries on', () => {
    expect(selectAllLandedInTheDocument('Monday at 2 PM', 'Monday at 2 PM')).toBe(false)
    expect(selectAllLandedInTheDocument('monday at 2 pm', 'Monday at 2 PM')).toBe(false)
  })
})
