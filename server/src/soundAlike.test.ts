import { describe, expect, it } from 'vitest'
import { withSpellingsFixed } from './soundAlike'

describe("the spellings Whisper cannot hear", () => {
  it("puts Wiser's own name back, however it was heard", () => {
    expect(withSpellingsFixed('the whole dictation is done by visor')).toBe('the whole dictation is done by Wiser')
    expect(withSpellingsFixed('it misspelled wizer as visor')).toBe('it misspelled Wiser as Wiser')
    expect(withSpellingsFixed('Hey Visor, what is this?')).toBe('Hey Wiser, what is this?')
    // Already right, including the capital: left exactly as it is.
    expect(withSpellingsFixed('Wiser types what you say.')).toBe('Wiser types what you say.')
    expect(withSpellingsFixed('wiser')).toBe('Wiser')
  })

  it('fixes a term of several words', () => {
    expect(withSpellingsFixed('I switched to VZS code', ['VS Code'])).toBe('I switched to VS Code')
    expect(withSpellingsFixed('open vs code and the terminal', ['VS Code'])).toBe('open VS Code and the terminal')
  })

  it('writes their own words the way they wrote them', () => {
    expect(withSpellingsFixed('deploy it on super base', ['Supabase'])).toBe('deploy it on super base')
    expect(withSpellingsFixed('deploy it on supabes', ['Supabase'])).toBe('deploy it on Supabase')
    expect(withSpellingsFixed('wrap it in a try catch', ['try/catch'])).toBe('wrap it in a try catch')
    expect(withSpellingsFixed('send it to Shradha', ['Shraddha'])).toBe('send it to Shraddha')
  })

  it('keeps the punctuation and the lines around what it changes', () => {
    expect(withSpellingsFixed('Visor, come here.\nAnd visor again!')).toBe('Wiser, come here.\nAnd Wiser again!')
    expect(withSpellingsFixed('"visor"')).toBe('"Wiser"')
  })

  it('leaves ordinary speech alone', () => {
    // Nothing like it in its consonants, however close the vowels are.
    expect(withSpellingsFixed('the water is cold')).toBe('the water is cold')
    expect(withSpellingsFixed('she is wiser than me')).toBe('she is Wiser than me')
    // A short listed word has to be heard exactly: a near miss is a different word, not a mishearing.
    expect(withSpellingsFixed('the bat flew past', ['Bot'])).toBe('the bat flew past')
    expect(withSpellingsFixed('I sent the cat home', ['Cot'])).toBe('I sent the cat home')
    expect(withSpellingsFixed('haan bhai main kal tak bhej dunga', ['Supabase'])).toBe('haan bhai main kal tak bhej dunga')
  })

  it('has nothing to say about an empty transcript, or a list of nothing', () => {
    expect(withSpellingsFixed('')).toBe('')
    expect(withSpellingsFixed('   ')).toBe('   ')
    expect(withSpellingsFixed('nothing listed here', [])).toBe('nothing listed here')
    expect(withSpellingsFixed('spaces only', ['  '])).toBe('spaces only')
  })
})

describe('handshake', () => {
  it('writes the word people actually said, however it was heard', () => {
    expect(withSpellingsFixed('what is a three way handshut')).toBe('what is a three way handshake')
    expect(withSpellingsFixed('the three way handshakr failed')).toContain('handshake')
    // Heard as two words it stays two: a one-word spelling is never joined up from a pair (see withSpellingsFixed).
    expect(withSpellingsFixed('explain the 3-way hand shake')).toBe('explain the 3-way hand shake')
  })

  it('leaves a different word alone', () => {
    expect(withSpellingsFixed('the shop was shut')).toBe('the shop was shut')
  })
})

describe('AI and developer sound-alikes', () => {
  it('maps phonetic lookalikes of newly added AI terms correctly', () => {
    expect(withSpellingsFixed('ask chatgpt about the code')).toBe('ask ChatGPT about the code')
    expect(withSpellingsFixed('try running cloud three point five')).toBe('try running Claude three point five')
    // A w that ends a vowel is part of it: "Clawd" is heard "Claude", not a word with a w in it.
    expect(withSpellingsFixed('we cannot just bring the Clawd back')).toBe('we cannot just bring the Claude back')
    // Once a model has read the sentence, it decided cloud or Claude by meaning: Wiser's list is left out.
    expect(withSpellingsFixed('deploy it to the cloud', [], { withKnownNames: false })).toBe('deploy it to the cloud')
    // Their own words still win, wherever they sound alike: they asked for those.
    expect(withSpellingsFixed('ask nikil about it', ['Nikhil'], { withKnownNames: false })).toBe('ask Nikhil about it')
    expect(withSpellingsFixed('ask jemini for ideas')).toBe('ask Gemini for ideas')
    expect(withSpellingsFixed('ask gemini for ideas')).toBe('ask Gemini for ideas')
    expect(withSpellingsFixed('models by antropic')).toBe('models by Anthropic')
    expect(withSpellingsFixed('we call the openai endpoints')).toBe('we call the OpenAI endpoints')
    expect(withSpellingsFixed('train a custom llm')).toBe('train a custom LLM')
  })

  it('maps developer tools and frameworks correctly', () => {
    expect(withSpellingsFixed('open it in curser')).toBe('open it in Cursor')
    expect(withSpellingsFixed('open it in cursor')).toBe('open it in Cursor')
    expect(withSpellingsFixed('built with nextjs')).toBe('built with Next.js')
    expect(withSpellingsFixed('database migrations with prism')).toBe('database migrations with Prisma')
    expect(withSpellingsFixed('database migrations with prisma')).toBe('database migrations with Prisma')
    expect(withSpellingsFixed('connect to the backend api')).toBe('connect to the backend API')
  })

  it('preserves ordinary words without accidental truncation matches', () => {
    // "open" should not be replaced by "OpenAI"
    expect(withSpellingsFixed('open the window and open the file')).toBe('open the window and open the file')
    expect(withSpellingsFixed('an open source project')).toBe('an open source project')
    expect(withSpellingsFixed('the cat sat on the mat')).toBe('the cat sat on the mat')
  })
})
