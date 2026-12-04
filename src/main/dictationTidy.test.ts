import { describe, expect, it } from 'vitest'
import {
  createTidyRequest,
  formatTidyContext,
  formatTidyPrompt,
  looksHinglish,
  fitsAModel,
  looksLikeAnAnswer,
  tidyContextPrompt,
  tidyModeFor,
  type DictationContext
} from './dictationTidy'

describe('looksHinglish', () => {
  it('knows Hindi in Roman letters and in Devanagari', () => {
    expect(looksHinglish('haan bhai main kal tak bhej dunga')).toBe(true)
    expect(looksHinglish('kal bhejunga')).toBe(true)
    expect(looksHinglish('मैं कल भेजूंगा')).toBe(true)
  })

  it('leaves English alone, even with one Hindi word in it', () => {
    expect(looksHinglish('Can you send me the report by Friday?')).toBe(false)
    expect(looksHinglish('Thanks bhai, I will review it this afternoon.')).toBe(false)
    expect(looksHinglish('Please do the thing at the end of the day')).toBe(false)
  })
})

describe('tidyModeFor', () => {
  it('writes Hinglish as English only when they asked for that', () => {
    expect(tidyModeFor('haan bhai main kal tak bhej dunga', 'english', true)).toBe('english')
    // Still cleaned up, just not rewritten into English, which they did not ask for.
    expect(tidyModeFor('haan bhai main kal tak bhej dunga', 'as-spoken', true)).toBe('tidy')
  })

  it('asks a model about every dictation it can, however it was phrased', () => {
    expect(tidyModeFor('Send it Thursday, wait no, Friday please.', 'as-spoken', true)).toBe('tidy')
    expect(tidyModeFor('Send it Thursday, wait no, Friday please.', 'english', true)).toBe('tidy')
    // Plain English with nothing obviously wrong is cleaned up like everything else.
    expect(tidyModeFor('Can you send me the report by Friday?', 'english', true)).toBe('tidy')
  })

  it('prefers writing it as English when a Hinglish dictation also holds a correction', () => {
    expect(tidyModeFor('kal bhejunga nahi nahi parso bhejunga bhai', 'english', true)).toBe('english')
  })
})

describe('whether a model is worth asking', () => {
  it('sends a dictation of a workable size, and keeps a huge one on the device', () => {
    expect(fitsAModel('Send the deck to Sarah by Thursday, wait no, Friday.')).toBe(true)
    expect(fitsAModel('')).toBe(false)
    expect(fitsAModel('I mean to say this again and again. '.repeat(200))).toBe(false)
  })

  it('no longer decides by looking for cue words', () => {
    // The old list held "wait no" and "scratch that" but not a correction phrased any other
    // way, so "run it once, no, thrice" was pasted with no cleanup at all. Every dictation
    // is cleaned now, and the only question is whether a model is available for it.
    const correction = 'each dictation runs whisper once, no, thrice'
    expect(tidyModeFor(correction, 'as-spoken', true)).toBe('tidy')
    expect(tidyModeFor('Can you send me the report by Friday?', 'as-spoken', true)).toBe('tidy')
  })

  it('keeps everything on the device when no model may be used', () => {
    expect(tidyModeFor('Send it Thursday, wait no, Friday please.', 'as-spoken', false)).toBe('local')
    expect(tidyModeFor('haan bhai main kal tak bhej dunga', 'english', false)).toBe('local')
  })
})

describe('a model that answered instead of cleaning up', () => {
  it('catches an instruction being carried out rather than written down', () => {
    expect(
      looksLikeAnAnswer(
        'ask Claude to refactor the auth module',
        "I've refactored the auth module by extracting the token validation into a helper and adding tests for the expiry path."
      )
    ).toBe(true)
    expect(looksLikeAnAnswer('write a poem about the moon', 'Silver and silent, she walks the night sky alone.')).toBe(true)
  })

  it('lets an ordinary cleanup through', () => {
    expect(
      looksLikeAnAnswer('so um i think we should ship it on monday', 'I think we should ship it on Monday.')
    ).toBe(false)
    expect(
      looksLikeAnAnswer('send the deck to sarah by thursday wait no friday', 'Send the deck to Sarah by Friday.')
    ).toBe(false)
  })

  it('does not judge something too short to judge', () => {
    expect(looksLikeAnAnswer('hello there', 'Hello there.')).toBe(false)
  })
})

describe('dictation context formatting and requests', () => {
  it('formats context lines for prompt header cleanly', () => {
    expect(tidyContextPrompt(null)).toBe('')
    expect(tidyContextPrompt(undefined)).toBe('')
    expect(tidyContextPrompt({ frontApp: null, windowTitle: null })).toBe('')

    const context: DictationContext = {
      frontApp: 'Cursor',
      windowTitle: 'dictationTidy.ts',
      selectedText: 'const x = 1'
    }
    expect(tidyContextPrompt(context)).toBe(
      'Active application: Cursor\nWindow: dictationTidy.ts\nSelected text: const x = 1'
    )

    expect(tidyContextPrompt({ frontApp: 'Notes', windowTitle: null })).toBe('Active application: Notes')
    expect(tidyContextPrompt({ frontApp: null, windowTitle: 'Untitled - Document' })).toBe(
      'Window: Untitled - Document'
    )
  })

  it('formats context as a single summary string', () => {
    expect(formatTidyContext(null)).toBe('')
    expect(formatTidyContext(undefined)).toBe('')
    expect(formatTidyContext({ frontApp: 'Xcode', windowTitle: 'AppDelegate.swift' })).toBe(
      'Active application: Xcode, Window: AppDelegate.swift'
    )
    expect(
      formatTidyContext({
        frontApp: 'VS Code',
        windowTitle: 'index.ts',
        selectedText: 'console.log("hello")'
      })
    ).toBe('Active application: VS Code, Window: index.ts, Selected text: console.log("hello")')
  })

  it('prepends context to dictation prompt when context is present', () => {
    const raw = 'Can you refactor this function'
    expect(formatTidyPrompt(raw, null)).toBe(raw)
    expect(formatTidyPrompt(raw, { frontApp: null, windowTitle: null })).toBe(raw)

    const withContext = formatTidyPrompt(raw, { frontApp: 'Cursor', windowTitle: 'main.py' })
    expect(withContext).toBe('Active application: Cursor\nWindow: main.py\n\nCan you refactor this function')
  })

  it('builds structured tidy requests with optional context', () => {
    expect(createTidyRequest('hello world')).toEqual({
      text: 'hello world',
      mode: 'tidy'
    })

    expect(createTidyRequest('hello world', 'english')).toEqual({
      text: 'hello world',
      mode: 'english'
    })

    const context: DictationContext = { frontApp: 'Terminal', windowTitle: 'zsh' }
    expect(createTidyRequest('run tests', 'tidy', context)).toEqual({
      text: 'run tests',
      mode: 'tidy',
      context: { frontApp: 'Terminal', windowTitle: 'zsh' }
    })
  })
})
