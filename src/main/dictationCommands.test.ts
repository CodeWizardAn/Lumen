import { describe, expect, it } from 'vitest'
import { applySpokenCommands, resolveSpokenLiterals } from './dictationCommands'
import type { SpokenCommand } from '../shared/dictationCommandVocabulary'

/**
 * What one speaker declared, in their own wording. "Bin the last word" is deliberately not
 * a phrase this app ever shipped: these tests pass because the engine reads this table, not
 * because anything in the app knows what a command sounds like.
 */
const DECLARED: readonly SpokenCommand[] = [
  { say: ['scratch that'], operation: { kind: 'remove', scope: 'sentence' } },
  { say: ['bin the last word'], operation: { kind: 'remove', scope: 'word' } },
  { say: ['scratch all of that', 'start over'], operation: { kind: 'remove', scope: 'all' } },
  { say: ['all caps'], operation: { kind: 'case', mode: 'upper', scope: 'sentence' } },
  { say: ['cap that'], operation: { kind: 'case', mode: 'title', scope: 'word' } },
  { say: ['new paragraph'], operation: { kind: 'insert', text: '\n\n' } },
  { say: ['new line'], operation: { kind: 'insert', text: '\n' } }
]

describe('carrying out what was said', () => {
  it('takes back the thought a speaker abandoned', () => {
    const { text } = applySpokenCommands('Open the settings page. Open the inbox, scratch that, open the activity page.', DECLARED)
    expect(text).toBe('Open the settings page. open the activity page.')
  })

  it('takes back a single word', () => {
    const { text } = applySpokenCommands('deploy the staging branch bin the last word', DECLARED)
    expect(text).toBe('deploy the staging')
  })

  it('starts the whole dictation again', () => {
    const { text } = applySpokenCommands('this is all wrong start over here is the real message', DECLARED)
    expect(text).toBe('here is the real message')
  })

  it('applies two commands in a row, each in turn', () => {
    const { text } = applySpokenCommands('alpha beta gamma bin the last word bin the last word delta', DECLARED)
    expect(text).toBe('alpha delta')
  })

  it('changes case without being told which words', () => {
    expect(applySpokenCommands('ship it now. this is urgent all caps', DECLARED).text).toBe('ship it now. THIS IS URGENT')
    expect(applySpokenCommands('the name is wiser cap that', DECLARED).text).toBe('the name is Wiser')
  })

  it('puts in a line break where one was asked for', () => {
    expect(applySpokenCommands('first line new line second line', DECLARED).text).toBe('first line\nsecond line')
    expect(applySpokenCommands('one new paragraph two', DECLARED).text).toBe('one\n\ntwo')
  })

  it('reads the longest phrase, so one command is not mistaken for another', () => {
    // "scratch all of that" must not be heard as "scratch that".
    const { text } = applySpokenCommands('keep this. and this too, scratch all of that, only this remains', DECLARED)
    expect(text).toBe('only this remains')
  })

  it('knows no phrases of its own', () => {
    // The guard on the rule: every phrase comes from the table it is given.
    expect(applySpokenCommands('scratch that, this should survive', []).text).toBe(
      'scratch that, this should survive'
    )
  })

  it('takes its vocabulary from the table, in any language', () => {
    const hindi: SpokenCommand[] = [{ say: ['nahi nahi'], operation: { kind: 'remove', scope: 'sentence' } }]
    // No Hindi appears anywhere in the engine; the row supplies it.
    expect(applySpokenCommands('kal bhejunga. parso bhejunga nahi nahi agle hafte', hindi).text).toBe(
      'kal bhejunga. agle hafte'
    )
  })

  it('leaves a dictation with no commands in it exactly as it was', () => {
    const said = 'The quarterly numbers came in ahead of plan.'
    expect(applySpokenCommands(said).text).toBe(said)
  })
})

describe('spoken symbols', () => {
  const vocabulary = ['src/main/whisperServerDaemon.ts', 'README.md', 'feature/login-fix']

  it('builds a path the speaker is looking at', () => {
    expect(resolveSpokenLiterals('open src slash main slash whisper server daemon dot ts now', vocabulary)).toBe(
      'open src/main/whisperServerDaemon.ts now'
    )
  })

  it('spells it the way the file is spelled, not the way it was said', () => {
    // "whisper server daemon" was three words; the file says whisperServerDaemon.
    const out = resolveSpokenLiterals('src slash main slash whisper server daemon dot ts', vocabulary)
    expect(out).toContain('whisperServerDaemon')
  })

  it('leaves ordinary speech about dots and slashes completely alone', () => {
    // Nothing on screen is named "dotcom" or "a slash in the budget", so nothing is built.
    const prose = 'back in the dot com era there was a slash in the budget every quarter'
    expect(resolveSpokenLiterals(prose, vocabulary)).toBe(prose)
  })

  it('builds nothing at all when it has no vocabulary to check against', () => {
    const said = 'open src slash main slash whisper server daemon dot ts'
    expect(resolveSpokenLiterals(said, [])).toBe(said)
  })

  it('handles a branch name with a dash in it', () => {
    expect(resolveSpokenLiterals('check out feature slash login dash fix please', vocabulary)).toBe(
      'check out feature/login-fix please'
    )
  })

  it('does not invent a file that is close but not real', () => {
    const said = 'open src slash main slash whisper server monitor dot ts'
    expect(resolveSpokenLiterals(said, vocabulary)).toBe(said)
  })
})

describe('spoken symbols, when a word was misheard', () => {
  const vocabulary = ['src/main/whisperServerDaemon.ts', 'feature/login-fix']

  it('still builds the path when a word inside it came back wrong', () => {
    // From a real dictation: "daemon" was heard as "daman", which spells nothing.
    expect(resolveSpokenLiterals('open src slash main slash whisper server daman dot ts', vocabulary)).toBe(
      'open src/main/whisperServerDaemon.ts'
    )
  })

  it('still builds the branch when its first word came back wrong', () => {
    // "feature" was heard as "future".
    expect(resolveSpokenLiterals('switch to future slash login dash fix', vocabulary)).toBe(
      'switch to feature/login-fix'
    )
  })

  it('still refuses ordinary speech about dots and slashes', () => {
    const prose = 'back in the dot com era there was a slash in the budget every single quarter'
    expect(resolveSpokenLiterals(prose, vocabulary)).toBe(prose)
  })

  it('still refuses a file that does not exist, however close it sounds', () => {
    const said = 'open src slash main slash whisper server monitor dot ts'
    expect(resolveSpokenLiterals(said, vocabulary)).toBe(said)
  })
})
