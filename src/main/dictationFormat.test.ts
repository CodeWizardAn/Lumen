import { describe, expect, it } from 'vitest'
import { DictationFormatter } from './dictationFormat'

/** Everything typed for a dictation said as these phrases, as the user would see it. */
function format(...phrases: string[]): string {
  const formatter = new DictationFormatter()
  return phrases.map((phrase) => formatter.push(phrase)).join('') + formatter.flush()
}

describe('DictationFormatter', () => {
  it('leaves ordinary prose alone', () => {
    expect(format('I will be there at five.')).toBe('I will be there at five.')
  })

  it('turns a spoken list into a numbered list', () => {
    expect(format('I have three things today. First, buy milk. Second, call mom.')).toBe('I have three things today.\n1. Buy milk.\n2. Call mom.')
  })

  it('splits a run-on list Whisper wrote as one sentence', () => {
    expect(format('First, milk, second, eggs, and third, bread.')).toBe('1. Milk.\n2. Eggs.\n3. Bread.')
  })

  it('splits a list said without any commas', () => {
    expect(format('Quick update. First the design is done second the server is deployed.')).toBe('Quick update.\n1. The design is done.\n2. The server is deployed.')
  })

  it('carries on the list when a pause starts the next phrase with "and third"', () => {
    expect(format('Quick update. First the design is done second the server is deployed.', 'And third, it is all working good.')).toBe(
      'Quick update.\n1. The design is done.\n2. The server is deployed.\n3. It is all working good.'
    )
    expect(format('First, milk.', 'Then second, eggs.')).toBe('1. Milk.\n2. Eggs.')
  })

  it('keeps numbering across phrases in hands-free dictation', () => {
    expect(format('First, buy milk.', 'Second, call mom.', 'Third, pay rent.')).toBe('1. Buy milk.\n2. Call mom.\n3. Pay rent.')
  })

  it('closes a list with "finally"', () => {
    expect(format('First, plan. Second, build. Finally, ship.')).toBe('1. Plan.\n2. Build.\n3. Ship.')
  })

  it('treats a lone "first" as prose once no second item comes', () => {
    expect(format('First, I want to say thanks. It was a great day.')).toBe('First, I want to say thanks. It was a great day.')
  })

  it('never starts a list at "at first"', () => {
    expect(format('At first it was slow, second guessing everything.')).not.toContain('1.')
  })

  it('numbers explicit items straight away', () => {
    expect(format('Step 1: open the app. Step 2: sign in.')).toBe('1. Open the app.\n2. Sign in.')
  })

  it('makes bullet points', () => {
    expect(format('Bullet point apples. Bullet point pears.')).toBe('- Apples.\n- Pears.')
  })

  it('turns "new line" and "new paragraph" into breaks', () => {
    expect(format('Hi Sam new line thanks for this new paragraph see you')).toBe('Hi Sam\nthanks for this\n\nsee you')
  })

  it('joins pause dots back into one sentence', () => {
    expect(format('So I was... Thinking... That we should go.')).toBe('So I was thinking that we should go.')
  })

  it('keeps "I" capitalised when joining pauses', () => {
    expect(format('Yesterday... I went home.')).toBe('Yesterday I went home.')
  })

  it('passes Hinglish through untouched', () => {
    expect(format('Kal meeting hai, please yaad rakhna.')).toBe('Kal meeting hai, please yaad rakhna.')
  })
})
