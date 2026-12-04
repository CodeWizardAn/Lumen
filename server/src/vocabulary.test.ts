import { describe, expect, it } from 'vitest'
import { ALWAYS_SPELLED, appKindFor, extraSpellings, promptTermsFor, SEED_TERMS } from './vocabulary'

describe('the shipped vocabulary', () => {
  it('spells Wiser right without anyone asking', () => {
    expect(ALWAYS_SPELLED).toContain('Wiser')
  })

  it('lists every seed term once, and says why each is shipped', () => {
    const lowercased = ALWAYS_SPELLED.map((term) => term.toLowerCase())
    expect(new Set(lowercased).size).toBe(lowercased.length)
    for (const seed of SEED_TERMS) expect(seed.because.length).toBeGreaterThan(0)
  })

  it('contains essential AI and developer tools in SEED_TERMS and ALWAYS_SPELLED', () => {
    const requiredTerms = [
      'ChatGPT',
      'Claude',
      'Gemini',
      'Cursor',
      'Anthropic',
      'OpenAI',
      'LLM',
      'API',
      'Next.js',
      'Prisma'
    ]
    for (const term of requiredTerms) {
      expect(ALWAYS_SPELLED).toContain(term)
      const entry = SEED_TERMS.find((s) => s.term === term)
      expect(entry).toBeDefined()
      expect(entry?.because).toBeTruthy()
      expect(entry?.because.length).toBeGreaterThan(0)
    }
  })

  it('spends prompt room on only a few of them, and only where they belong', () => {
    const everywhere = promptTermsFor(null)
    expect(everywhere).toEqual(['Wiser'])
    const inAnEditor = promptTermsFor('code')
    expect(inAnEditor).toContain('Wiser')
    expect(inAnEditor).toContain('handshake')
    expect(inAnEditor.length).toBeLessThanOrEqual(6)
    for (const term of inAnEditor) expect(ALWAYS_SPELLED).toContain(term)
    // What is said in a chat window is not what is said in a terminal.
    expect(promptTermsFor('chat')).not.toContain('GitHub')
  })
})

describe('extraSpellings', () => {
  it('reads a hand-edited variable forgivingly', () => {
    expect(extraSpellings({ EXTRA_SPELLINGS: 'Kubernetes, pnpm ,  Hono ' })).toEqual(['Kubernetes', 'pnpm', 'Hono'])
  })

  it('leaves out blanks, repeats and what is already shipped', () => {
    expect(extraSpellings({ EXTRA_SPELLINGS: 'Hono,,hono, wiser ,Hono' })).toEqual(['Hono'])
  })

  it('is empty when the variable is unset', () => {
    expect(extraSpellings(undefined)).toEqual([])
    expect(extraSpellings({})).toEqual([])
  })
})

describe('appKindFor', () => {
  it('knows the editors, the chat windows and the places people write', () => {
    expect(appKindFor('com.microsoft.VSCode')).toBe('code')
    expect(appKindFor('com.jetbrains.intellij')).toBe('code')
    expect(appKindFor('com.apple.Terminal')).toBe('code')
    expect(appKindFor('com.todesktop')).toBe('code')
    expect(appKindFor('com.vscodium')).toBe('code')
    expect(appKindFor('com.tinyspeck.slackmacgap')).toBe('chat')
    expect(appKindFor('net.whatsapp.WhatsApp')).toBe('chat')
    expect(appKindFor('md.obsidian')).toBe('writing')
  })

  it('says nothing about a browser, which is every kind of app by turns', () => {
    expect(appKindFor('com.google.Chrome')).toBeNull()
    expect(appKindFor('com.apple.Safari')).toBeNull()
  })

  it('is unbothered by a missing or odd header', () => {
    expect(appKindFor(null)).toBeNull()
    expect(appKindFor('')).toBeNull()
    expect(appKindFor('   ')).toBeNull()
  })
})
