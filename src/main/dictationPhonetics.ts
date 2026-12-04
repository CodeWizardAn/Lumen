/**
 * Local consonant skeleton folding, dynamic vocabulary prompt priming,
 * and Levenshtein sound-alike proper noun rescuer for client-side execution.
 */

export const SOUND_CLASSES: Record<string, string> = {
  w: 'v', v: 'v', f: 'v', // "wiser" / "visor" / "fiser"
  z: 's', s: 's', c: 's', k: 's', q: 's', x: 's', // "VZS" / "VS", "knox" / "knocks"
  d: 't', t: 't',
  b: 'p', p: 'p', // "buy" / "by"
  g: 'j', j: 'j',
  m: 'n', n: 'n',
  l: 'l', r: 'r', h: 'h', y: 'y'
}

/** Canonical technical and brand proper nouns always preserved in transcripts */

/**
 * A word's consonants with look-alike sounds folded and adjacent duplicate sounds collapsed.
 * Preserves digits and non-Latin characters; strips Latin vowels and diacritics.
 * Duplicate adjacent consonants are only collapsed when not separated by intervening vowels.
 */
export function skeleton(word: string): string {
  if (!word) return ''
  // Normalize digraphs like "ph" -> "f"
  const normalized = word.toLowerCase().replace(/ph/g, 'f')
  let result = ''
  let lastConsonantSound = ''

  for (const letter of normalized.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) {
    if (/[^\p{L}\p{N}]/u.test(letter)) {
      // Non-alphanumeric resets adjacent consonant tracking
      lastConsonantSound = ''
      continue
    }

    if (/[aeiou]/.test(letter)) {
      // Vowel resets adjacent consonant tracking
      lastConsonantSound = ''
      continue
    }

    const sound = SOUND_CLASSES[letter] || letter

    // If identical consonant sound is directly adjacent with no intervening vowel, collapse it
    if (sound === lastConsonantSound) {
      continue
    }

    result += sound
    lastConsonantSound = sound
  }

  return result
}

/**
 * Strips accents, spaces, and non-alphanumeric punctuation for literal letter comparison.
 */
export function plainLetters(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * Bounded Levenshtein edit distance between strings a and b up to limit.
 * Uses non-allocating typed array rows for performance.
 */
export function editDistance(a: string, b: string, limit: number): number {
  const aLen = a.length
  const bLen = b.length
  if (Math.abs(aLen - bLen) > limit) return limit + 1

  let prev = new Int32Array(bLen + 1)
  let curr = new Int32Array(bLen + 1)
  for (let j = 0; j <= bLen; j++) prev[j] = j

  for (let i = 1; i <= aLen; i++) {
    curr[0] = i
    let minInRow = i
    const aChar = a.charCodeAt(i - 1)

    for (let j = 1; j <= bLen; j++) {
      const cost = aChar === b.charCodeAt(j - 1) ? 0 : 1
      const val = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost
      )
      curr[j] = val
      if (val < minInRow) minInRow = val
    }

    if (minInRow > limit) return limit + 1
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[bLen]!
}

export interface MatchScore {
  letterDist: number
  skelDist: number
  score: number
}

/**
 * Evaluates whether heard speech matches a target proper noun phonetically.
 * Returns null if distance exceeds threshold, or a MatchScore for ranking.
 */
export function evaluateSoundAlikeMatch(heard: string, wanted: string): MatchScore | null {
  const heardLetters = plainLetters(heard)
  const wantedLetters = plainLetters(wanted)
  if (!heardLetters || !wantedLetters) return null
  if (heardLetters === wantedLetters) return { letterDist: 0, skelDist: 0, score: 0 }

  const heardWords = heard.trim().split(/\s+/).filter(Boolean)
  const wantedWords = wanted.trim().split(/\s+/).filter(Boolean)

  // Short words (<= 4 letters) or single short heard words require exact match to prevent false positives
  if (wantedLetters.length <= 4 || (wantedWords.length === 1 && heardLetters.length <= 4)) {
    return heardLetters === wantedLetters ? { letterDist: 0, skelDist: 0, score: 0 } : null
  }

  // Word count cannot diverge by more than 2
  if (Math.abs(heardWords.length - wantedWords.length) > 2) return null

  // Allowed letter edit distance scaled by length
  const lettersAllowed =
    wantedLetters.length <= 4
      ? 0
      : wantedLetters.length <= 7
        ? 2
        : wantedLetters.length <= 11
          ? 3
          : Math.min(6, Math.max(4, Math.ceil(wantedLetters.length * 0.22)))

  const letterDist = editDistance(heardLetters, wantedLetters, lettersAllowed)
  if (letterDist > lettersAllowed) return null

  const heardSkeleton = skeleton(heard)
  const wantedSkeleton = skeleton(wanted)
  if (!wantedSkeleton || !heardSkeleton) return null

  // First consonant sound class must match
  if (heardSkeleton[0] !== wantedSkeleton[0]) return null

  // For multi-sound terms (>=3 consonants), last consonant sound class must match
  if (wantedSkeleton.length >= 3) {
    if (heardSkeleton[heardSkeleton.length - 1] !== wantedSkeleton[wantedSkeleton.length - 1]) {
      return null
    }
  }

  const soundsAllowed =
    wantedSkeleton.length <= 3
      ? 0
      : wantedSkeleton.length <= 6
        ? 1
        : Math.max(2, Math.ceil(wantedSkeleton.length * 0.20))

  const skelDist = editDistance(heardSkeleton, wantedSkeleton, soundsAllowed)
  if (skelDist > soundsAllowed) return null

  return { letterDist, skelDist, score: skelDist * 3 + letterDist }
}

/**
 * Backwards compatibility alias for soundsLike boolean check.
 */
export function soundsLike(heard: string, wanted: string): boolean {
  return evaluateSoundAlikeMatch(heard, wanted) !== null
}

/**
 * Finds word boundaries and character offsets in text, accounting for apostrophes.
 */
function wordPositions(text: string): Array<{ word: string; start: number; end: number }> {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)?/gu)].map((match) => ({
    word: match[0],
    start: match.index!,
    end: match.index! + match[0].length
  }))
}

/**
 * Restores proper nouns, brand names, and technical terms in transcripts using
 * variable-length n-gram sliding window scanning and consonant skeleton matching.
 */
export function rescueProperNouns(rawTranscript: string, targetTerms: string[] = []): string {
  if (!rawTranscript || !rawTranscript.trim()) return rawTranscript

  const transcript = rawTranscript

  // Only what the caller was given by a source that knows this speaker and this screen.
  // Phrases that had once been misheard used to be repaired by name here, one regular
  // expression each, which could only ever fix the misses somebody had already seen.
  const terms = Array.from(new Set(targetTerms))
    .map((term) => ({
      term,
      parts: term.trim().split(/\s+/).filter(Boolean),
      wantedLetters: plainLetters(term),
      wantedSkeleton: skeleton(term)
    }))
    .filter((candidate) => candidate.parts.length > 0 && candidate.wantedSkeleton.length > 0)
    // Sort descending by word count, then term length (longer compound phrases match first)
    .sort((a, b) => b.parts.length - a.parts.length || b.term.length - a.term.length)

  if (terms.length === 0) return transcript

  const positions = wordPositions(transcript)
  if (positions.length === 0) return transcript

  const posSkeletons = positions.map((p) => skeleton(p.word))

  // Index terms by their initial consonant sound class for linear fast lookup
  const termsBySound = new Map<string, typeof terms>()
  for (const t of terms) {
    const sound = t.wantedSkeleton[0]!
    const list = termsBySound.get(sound) ?? []
    list.push(t)
    termsBySound.set(sound, list)
  }

  const replacements: Array<{ start: number; end: number; term: string }> = []
  let i = 0

  while (i < positions.length) {
    const firstSound = posSkeletons[i]![0]
    if (!firstSound) {
      i++
      continue
    }

    const candidateTerms = termsBySound.get(firstSound)
    if (!candidateTerms || candidateTerms.length === 0) {
      i++
      continue
    }

    let matched = false

    for (const item of candidateTerms) {
      const { term, parts, wantedSkeleton } = item
      const W = parts.length
      const minL = Math.max(1, W - 1)
      const maxL = Math.min(positions.length - i, W + 2)
      const wantedLastSound = wantedSkeleton[wantedSkeleton.length - 1]!
      const lastWord = parts[parts.length - 1]!

      let bestMatch: MatchScore | null = null
      let bestL = 0

      for (let L = maxL; L >= minL; L--) {
        // Fast anchor guard: last word must end with wantedLastSound
        if (wantedSkeleton.length >= 3) {
          const lastWordSkel = posSkeletons[i + L - 1]!
          const lastSound = lastWordSkel[lastWordSkel.length - 1]
          if (lastSound && lastSound !== wantedLastSound) {
            continue
          }
        }

        const startPos = positions[i]!.start
        const endPos = positions[i + L - 1]!.end
        const heard = transcript.slice(startPos, endPos)

        // Exact match with proper casing: skip replacement
        if (heard === term) {
          bestMatch = { letterDist: 0, skelDist: 0, score: -1 }
          bestL = L
          break
        }

        const match = evaluateSoundAlikeMatch(heard, term)
        if (match) {
          if (!bestMatch || match.score < bestMatch.score) {
            bestMatch = match
            bestL = L
          }
        }
      }

      if (bestMatch && bestL > 0) {
        let finalEnd = positions[i + bestL - 1]!.end
        let nextIdx = i + bestL
        while (nextIdx < positions.length) {
          const nextWord = positions[nextIdx]!.word
          if (skeleton(nextWord) === skeleton(lastWord) || evaluateSoundAlikeMatch(nextWord, lastWord)) {
            finalEnd = positions[nextIdx]!.end
            nextIdx++
            bestL++
          } else {
            break
          }
        }

        if (bestMatch.score !== -1) {
          replacements.push({
            start: positions[i]!.start,
            end: finalEnd,
            term
          })
        }
        i += bestL
        matched = true
        break
      }
    }

    if (!matched) {
      i++
    }
  }

  if (replacements.length === 0) return transcript

  let result = ''
  let cursor = 0
  for (const rep of replacements.sort((a, b) => a.start - b.start)) {
    result += transcript.slice(cursor, rep.start) + rep.term
    cursor = rep.end
  }
  return result + transcript.slice(cursor)
}

/**
 * A few terms, not a glossary. Measured over fixtures/dictation: 52 terms as a bare list scored 29.7%
 * word error rate, worse than no prompt at all (25.7%), because Whisper leans towards emitting what it
 * is shown and words on screen get written down that nobody said. A dozen terms behind the style
 * sentence scored 18.1%. The sentence does the work; these only fix spelling.
 */
const MAX_PROMPT_CHARS = 180
const MAX_PROMPT_TERMS = 12

/**
 * Builds a dynamic vocabulary priming prompt for Whisper decoding by combining
 * custom vocabulary, active application terms, screen OCR words, and canonical proper nouns.
 * Enforces deduplication and character/token budget limits.
 */
export function buildPrimingPrompt(
  customWords: string[] = [],
  appTerms: string[] = [],
  screenWords: string[] = []
): string {
  const seen = new Set<string>()
  const terms: string[] = []
  let totalLength = 0

  const addTerm = (term: string): boolean => {
    const trimmed = term.trim()
    if (!trimmed || trimmed.length < 2) return true
    const key = trimmed.toLowerCase()
    if (seen.has(key)) return true

    const termCost = trimmed.length + (terms.length > 0 ? 2 : 0)
    if (totalLength + termCost > MAX_PROMPT_CHARS || terms.length >= MAX_PROMPT_TERMS) {
      return false
    }

    seen.add(key)
    terms.push(trimmed)
    totalLength += termCost
    return true
  }

  // Priority 1: User's custom words
  for (const word of customWords) {
    if (!addTerm(word)) break
  }

  // Priority 2: Active application terms
  for (const word of appTerms) {
    if (!addTerm(word)) break
  }

  // Priority 3: Screen OCR vocabulary
  for (const word of screenWords) {
    if (!addTerm(word)) break
  }

  // Nothing is primed here that the speaker has no reason to say. Whisper leans towards writing
  // down what it is shown, so a name from a built-in list gets written down whether or not anyone
  // said it. The prompt carries only the speaker's own words and what is on their screen, which
  // are the names they might really be about to say (see dictationVocabulary).

  return terms.join(', ')
}
