import { describe, expect, it } from 'vitest'
import {
  buildPrimingPrompt,
  editDistance,
  evaluateSoundAlikeMatch,
  plainLetters,
  rescueProperNouns,
  skeleton,
  soundsLike
} from './dictationPhonetics'

describe('dictationPhonetics', () => {
  /**
   * What a vocabulary source would hand in. The app carries no list of its own, so these
   * tests say which spellings they are assuming rather than inheriting them from the source.
   */
  const VOCABULARY = [
    'Samsung Galaxy Security by Knox',
    'Samsung Galaxy',
    'Security by Knox',
    'VS Code',
    'GitHub Copilot',
    'PostgreSQL',
    'Kubernetes',
    'ChatGPT',
    'Claude',
    'Gemini',
    'Cursor',
    'Anthropic'
  ]
  describe('Consonant Skeleton & Normalization', () => {
    it('spells nothing it was not given', () => {
      // No vocabulary, no rescue. A list of names written into the app could only fix the
      // misses someone had already seen, and primed Whisper towards writing down names
      // nobody said. Terms come from the speaker and their screen; see dictationVocabulary.
      expect(rescueProperNouns('Some sung galaxy security by knocks')).toBe('Some sung galaxy security by knocks')
      expect(rescueProperNouns('I switched to VZS code')).toBe('I switched to VZS code')
    })

    it('evaluates sound-alike match scores', () => {
      const match = evaluateSoundAlikeMatch('Some sung galaxy security by knocks', 'Samsung Galaxy Security by Knox')
      expect(match).not.toBeNull()
      expect(match?.skelDist).toBe(0)
    })

    it('collapses duplicate adjacent consonants correctly', () => {
      // knocks -> s-n-s-s-s -> sns
      expect(skeleton('knocks')).toBe('sns')
      expect(skeleton('Knox')).toBe('sns')
      expect(skeleton('Knox')).toBe(skeleton('knocks'))
    })

    it('collapses split words: Some sung vs Samsung', () => {
      expect(skeleton('Some sung')).toBe('snsnj')
      expect(skeleton('Samsung')).toBe('snsnj')
      expect(skeleton('Some sung')).toBe(skeleton('Samsung'))
    })

    it('folds sound-alike consonant classes (w/v, s/z/c/k, d/t, b/p, m/n)', () => {
      expect(skeleton('visor')).toBe(skeleton('Wiser'))
      expect(skeleton('VZS code')).toBe(skeleton('VS Code'))
      expect(skeleton('buy knocks')).toBe(skeleton('by Knox'))
    })

    it('handles digraphs like ph -> f', () => {
      expect(skeleton('phone')).toBe('vn')
      expect(skeleton('fone')).toBe('vn')
    })

    it('preserves digits and non-Latin alphabetic scripts', () => {
      expect(skeleton('Wi-Fi 7')).toBe('vv7')
      expect(skeleton('iPhone 15 Pro')).toBe('vn15pr')
      expect(skeleton('हिंदी')).toContain('ह')
    })

    it('plainLetters strips accents and punctuation cleanly', () => {
      expect(plainLetters('Café & Resumé!')).toBe('caferesume')
      expect(plainLetters('Wi-Fi 7')).toBe('wifi7')
      expect(plainLetters("O'Reilly")).toBe('oreilly')
    })
  })

  describe('Levenshtein Distance & Match Scoring', () => {
    it('calculates bounded edit distance accurately', () => {
      expect(editDistance('abc', 'abc', 2)).toBe(0)
      expect(editDistance('abc', 'abd', 2)).toBe(1)
      expect(editDistance('abc', 'xyz', 2)).toBe(3) // exceeds limit
    })

    it('protects short words (<= 4 chars) from false positive sound-alikes', () => {
      expect(soundsLike('bat', 'Bot')).toBe(false)
      expect(soundsLike('cat', 'Cot')).toBe(false)
      expect(soundsLike('rat', 'Rot')).toBe(false)
      expect(soundsLike('bot', 'Bot')).toBe(true)
    })

    it('enforces anchor consonant matching (first and last sound)', () => {
      // First consonant mismatch
      expect(soundsLike('banana', 'Knox')).toBe(false)
      // Last consonant mismatch: "Some sung galaxy security by" lacks trailing Knox 's'
      expect(soundsLike('Some sung galaxy security by', 'Samsung Galaxy Security by Knox')).toBe(false)
    })
  })

  describe('Proper Noun Rescuer (rescueProperNouns)', () => {
    it('headline requirement: rescues "Some sung galaxy security by knocks" to "Samsung Galaxy Security by Knox"', () => {
      const raw = 'Some sung galaxy security by knocks'
      const rescued = rescueProperNouns(raw, VOCABULARY)
      expect(rescued).toBe('Samsung Galaxy Security by Knox')
    })

    it('preserves surrounding punctuation, commas, quotes, and exclamation marks', () => {
      const raw = 'We evaluated "Some sung galaxy security by knocks", and it passed!'
      const rescued = rescueProperNouns(raw, VOCABULARY)
      expect(rescued).toBe('We evaluated "Samsung Galaxy Security by Knox", and it passed!')
    })

    it('preserves question marks and sentence structure', () => {
      const raw = 'Did you see Some sung galaxy security by knocks?'
      const rescued = rescueProperNouns(raw, VOCABULARY)
      expect(rescued).toBe('Did you see Samsung Galaxy Security by Knox?')
    })

    it('rescues 5-word phonetic variant "Samsung galaxy security buy knocks"', () => {
      const raw = 'deploying Samsung galaxy security buy knocks across devices'
      const rescued = rescueProperNouns(raw, VOCABULARY)
      expect(rescued).toBe('deploying Samsung Galaxy Security by Knox across devices')
    })

    it('leaves a name alone when what was heard is too far from it to be sure', () => {
      // "Tanton" for "Samsung" is past what matching by sound can honestly claim, and used
      // to be repaired by a regular expression naming this phrase. Guessing here would put
      // words in the speaker's mouth, so it is left as heard. Matching reaches compound
      // identifiers reliably, which is the case worth having; see the test below.
      expect(rescueProperNouns('Tanton Galaxy Security by Nauts', VOCABULARY)).toBe('Tanton Galaxy Security by Nauts')
    })

    it('spells a compound identifier from the vocabulary, even with a word misheard', () => {
      expect(rescueProperNouns('whisper server demn', ['whisperServerDaemon'])).toBe('whisperServerDaemon')
    })

    it('rescues chunked phrases (chunk 1: Samsung Galaxy, chunk 2: Security by Knox)', () => {
      const chunk1 = rescueProperNouns('samsung galaxy', VOCABULARY)
      const chunk2 = rescueProperNouns('security buy knocks', VOCABULARY)
      expect(chunk1).toBe('Samsung Galaxy')
      expect(chunk2).toBe('Security by Knox')
    })

    it('rescues developer tools and acronyms (VS Code, GitHub Copilot, PostgreSQL, Kubernetes)', () => {
      expect(rescueProperNouns('I switched to VZS code', VOCABULARY)).toBe('I switched to VS Code')
      expect(rescueProperNouns('pair programming with github copilot', VOCABULARY)).toBe('pair programming with GitHub Copilot')
      expect(rescueProperNouns('connecting to postgresql and kubernetes', VOCABULARY)).toBe('connecting to PostgreSQL and Kubernetes')
    })

    it('rescues AI labs and models (ChatGPT, Claude, Gemini, Cursor, Anthropic)', () => {
      expect(rescueProperNouns('ask chatgpt about the code', VOCABULARY)).toBe('ask ChatGPT about the code')
      expect(rescueProperNouns('try running cloud three point five', VOCABULARY)).toBe('try running Claude three point five')
      expect(rescueProperNouns('ask jemini for ideas', VOCABULARY)).toBe('ask Gemini for ideas')
      expect(rescueProperNouns('open it in curser', VOCABULARY)).toBe('open it in Cursor')
      expect(rescueProperNouns('models by antropic', VOCABULARY)).toBe('models by Anthropic')
    })

    it('handles overlapping vocabulary: longer compound wins (Fort Knox vs Knox)', () => {
      const text = 'visiting fort knox with samsung knox'
      const rescued = rescueProperNouns(text, ['Fort Knox', 'Samsung Knox', 'Knox'])
      expect(rescued).toBe('visiting Fort Knox with Samsung Knox')
    })

    it('preserves alphanumeric and hyphenated terms (Wi-Fi 7, iPhone 15 Pro, O\'Reilly)', () => {
      const text = "upgrading to wifi 7 on iphone 15 pro with oreilly media"
      const rescued = rescueProperNouns(text, ['Wi-Fi 7', 'iPhone 15 Pro', "O'Reilly"])
      expect(rescued).toBe("upgrading to Wi-Fi 7 on iPhone 15 Pro with O'Reilly media")
    })

    it('leaves ordinary English speech completely untouched', () => {
      expect(rescueProperNouns('the water is cold', VOCABULARY)).toBe('the water is cold')
      expect(rescueProperNouns('the cat sat on the mat', ['Bot'])).toBe('the cat sat on the mat')
      expect(rescueProperNouns('an open source project', VOCABULARY)).toBe('an open source project')
    })

    it('leaves Hinglish natural speech untouched without false triggers', () => {
      const hinglish = 'haan bhai main kal tak bhej dunga theek hai'
      expect(rescueProperNouns(hinglish, VOCABULARY)).toBe(hinglish)
    })

    it('handles empty strings and whitespace-only transcripts gracefully', () => {
      expect(rescueProperNouns('')).toBe('')
      expect(rescueProperNouns('   \n\t  ')).toBe('   \n\t  ')
    })

    it('benchmark: processes 5,000 words in under 150 ms', () => {
      const baseSentence = 'We tested Some sung galaxy security by knocks with VS Code and PostgreSQL. '
      const longText = baseSentence.repeat(500)
      const t0 = performance.now()
      const result = rescueProperNouns(longText, VOCABULARY)
      const elapsed = performance.now() - t0
      expect(elapsed).toBeLessThan(150)
      expect(result).toContain('Samsung Galaxy Security by Knox')
    })
  })

  describe('Dynamic Prompt Priming (buildPrimingPrompt)', () => {
    it('merges custom words, app terms and screen words, and primes no name of its own', () => {
      const prompt = buildPrimingPrompt(['Supabase'], ['VS Code'], ['react'])
      expect(prompt).toContain('Supabase')
      expect(prompt).toContain('VS Code')
      expect(prompt).toContain('react')
      // Names written into the source are not primed: Whisper writes down what it is shown, so one
      // would be typed whether or not it was said. They still correct a mishearing afterwards.
      expect(prompt).not.toContain('Samsung Galaxy Security by Knox')
    })

    it('deduplicates terms case-insensitively while preserving primary casing', () => {
      const prompt = buildPrimingPrompt(['VS Code', 'vs code', 'Vs Code'], ['vs code'], [])
      const occurrences = prompt.split(', ').filter((t) => t.toLowerCase() === 'vs code')
      expect(occurrences.length).toBe(1)
      expect(occurrences[0]).toBe('VS Code')
    })

    it('prioritizes user custom words over lower tiers', () => {
      const prompt = buildPrimingPrompt(['MyCustomApp'], ['Slack'], [])
      expect(prompt.startsWith('MyCustomApp')).toBe(true)
    })

    it('filters empty strings, single letters, and whitespace tokens', () => {
      const prompt = buildPrimingPrompt(['', '  ', 'a', 'ValidWord'], [], [])
      expect(prompt).toContain('ValidWord')
      expect(prompt).not.toContain(', a,')
      expect(prompt).not.toContain(', ,')
    })

    it('enforces character budget cap (< 800 chars) for Groq/Whisper safety', () => {
      const longList = Array.from({ length: 200 }, (_, i) => `CustomIdentifierNumber${i}`)
      const prompt = buildPrimingPrompt(longList, [], [])
      expect(prompt.length).toBeLessThanOrEqual(800)
    })
  })
})
