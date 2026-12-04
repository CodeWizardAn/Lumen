/**
 * Puts the right spelling back into a transcript, for the handful of names that matter and never survive
 * being heard: "visor" and "wizer" become Wiser, "VZS code" becomes VS Code.
 *
 * Whisper's prompt is the usual way to ask for a spelling, and it works for a word or two: past that the
 * prompt is full, and the words at the end of it stop making any difference (measured: a hint holds for
 * one or two words, not six). So the prompt keeps the few it can carry, and this fixes the rest
 * afterwards, where a list of forty works exactly as well as a list of one.
 *
 * It is deliberately deaf to meaning and runs on every transcript, including the short phrases that skip
 * the tidy model entirely ("Hey Wiser" is two words; nothing else was ever going to fix it).
 *
 * How a mishearing is recognised: the consonants carry a word, and the ones Whisper swaps are the ones
 * that sound alike, so each word is reduced to its consonants with the look-alikes folded together
 * (v and w, s and z, c and k, d and t) and the vowels dropped. "Wiser" and "visor" are both wsr; "VZS
 * code" is vsscd against VS Code's vscd, one letter out. A word has to come that close to be changed,
 * which leaves ordinary speech alone.
 *
 * It is a bias, on purpose: someone who puts a word in the list (Settings → "Words Wiser should spell
 * right") has said they mean that word, so a sentence where they really did mean "visor" loses. Wiser's
 * own name is the one spelling nobody has to ask for: it is the word every user says to it, out loud,
 * all day, and the one they never type.
 */

/**
 * Names and core tools always spelled right, even if not explicitly in custom words. The list itself lives
 * in vocabulary.ts, which is also where the rules about what belongs in it are written down.
 */
export { ALWAYS_SPELLED } from './vocabulary'
import { ALWAYS_SPELLED as alwaysSpelled } from './vocabulary'

/**
 * Consonants that stand in for each other in speech, folded to one letter. Vowels carry too little to be
 * worth keeping: Whisper hears them differently every time (Wiser, weezer, wuhser).
 */
const SOUND_CLASSES: Record<string, string> = {
  w: 'v', v: 'v', f: 'v', // "wiser" / "visor" / "fiser"
  z: 's', s: 's', c: 's', k: 's', q: 's', x: 's', // "VZS" / "VS", "code" / "kode"
  d: 't', t: 't',
  b: 'p', p: 'p',
  g: 'j', j: 'j',
  m: 'n', n: 'n',
  l: 'l', r: 'r', h: 'h', y: 'y'
}

/** A word's consonants, look-alikes folded together: the part of it that survives being misheard. */
function skeleton(word: string): string {
  let result = ''
  const letters = [...word.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')].filter((letter) => !/[^\p{L}\p{N}]/u.test(letter))
  for (const [index, letter] of letters.entries()) {
    // W or y after a vowel and not before one is part of the vowel ("Clawd", "Claude"; "day", "dey"), not a consonant.
    if ((letter === 'w' || letter === 'y') && isVowel(letters[index - 1]) && !isVowel(letters[index + 1])) continue
    const sound = SOUND_CLASSES[letter]
    // A letter that is not a Latin consonant (a digit, Devanagari, Tamil) is kept as it is: those are
    // not misheard into each other, and folding them would match words that sound nothing alike.
    if (sound) result += sound
    else if (!/[aeiou]/.test(letter)) result += letter
  }
  return result
}

function isVowel(letter: string | undefined): boolean {
  return letter !== undefined && /[aeiou]/.test(letter)
}

/** How many single-letter changes turn `a` into `b`, counted no further than `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_unused, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    if (Math.min(...current) > limit) return limit + 1
    previous = current
  }
  return previous[b.length]!
}

/**
 * Whether `heard` is close enough to `wanted` to be it, misheard. Both are the whole term with its spaces
 * taken out, because a term of several words is misheard across them: "VZS code" has lost its gap, not a
 * word. Two measures have to agree, and each catches what the other lets through:
 *
 *  - the consonants, which is what survives a mishearing (Wiser, visor, wizer are all wsr);
 *  - the letters as written, which is what keeps dropping the vowels from going too far: "bat" and "bot"
 *    have the same consonants, so a listed "Bot" would otherwise rewrite every "bat".
 *
 * A short word has to be heard exactly, then, and only its capital is put right; the room for a slip
 * grows with the length, where Whisper tends to lose a syllable rather than the whole word.
 */
function soundsLike(heard: string, wanted: string): boolean {
  const heardLetters = plainLetters(heard)
  const wantedLetters = plainLetters(wanted)
  if (!heardLetters || !wantedLetters) return false
  if (wantedLetters.length <= 6 && wantedLetters.length - heardLetters.length >= 2) return false
  const lettersAllowed = wantedLetters.length <= 4 ? 0 : wantedLetters.length <= 7 ? 2 : 3
  if (editDistance(heardLetters, wantedLetters, lettersAllowed) > lettersAllowed) return false

  const heardSkeleton = skeleton(heard)
  const wantedSkeleton = skeleton(wanted)
  if (!wantedSkeleton || !heardSkeleton) return false
  // However it is spelled, a word with no consonants in common is a different word.
  if (heardSkeleton[0] !== wantedSkeleton[0]) return false
  const soundsAllowed = wantedSkeleton.length <= 3 ? 0 : wantedSkeleton.length <= 6 ? 1 : 2
  return editDistance(heardSkeleton, wantedSkeleton, soundsAllowed) <= soundsAllowed
}

/** The letters of a term, spaces and accents out of the way, for comparing it as it is written. */
function plainLetters(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
}

/** Where each word of the text is, so a replacement can keep everything around them (punctuation, line breaks). */
function wordPositions(text: string): Array<{ word: string; start: number; end: number }> {
  return [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}']*/gu)].map((match) => ({
    word: match[0],
    start: match.index,
    end: match.index + match[0].length
  }))
}

/**
 * `text` with anything that sounds like one of `words` (and Wiser's own name) written in that spelling.
 * Terms of several words are matched first, so "VS Code" wins over a listed "VS".
 */
export function withSpellingsFixed(text: string, words: readonly string[] = [], options: { withKnownNames?: boolean } = {}): string {
  if (!text.trim()) return text
  const terms = [...(options.withKnownNames === false ? [] : alwaysSpelled), ...words]
    .map((term) => ({ term, parts: term.trim().split(/\s+/).filter(Boolean) }))
    .filter((candidate) => candidate.parts.length > 0)
    .sort((a, b) => b.parts.length - a.parts.length)
  if (terms.length === 0) return text

  const positions = wordPositions(text)
  const replacements: Array<{ start: number; end: number; term: string }> = []
  const taken = new Set<number>()
  for (const { term, parts } of terms) {
    for (let index = 0; index + parts.length <= positions.length; index += 1) {
      const window = positions.slice(index, index + parts.length)
      if (window.some((_unused, offset) => taken.has(index + offset))) continue
      const heard = window.map((position) => position.word)
      // Already written that way: nothing to do (and nothing to log).
      if (heard.join(' ') === term) {
        window.forEach((_unused, offset) => taken.add(index + offset))
        continue
      }
      // Judged as one term, not word by word: a gap Whisper put in the wrong place is not a different word.
      if (!soundsLike(heard.join(' '), term)) continue
      replacements.push({ start: window[0]!.start, end: window[window.length - 1]!.end, term })
      window.forEach((_unused, offset) => taken.add(index + offset))
    }
  }
  if (replacements.length === 0) return text

  let result = ''
  let cursor = 0
  for (const replacement of replacements.sort((a, b) => a.start - b.start)) {
    result += text.slice(cursor, replacement.start) + replacement.term
    cursor = replacement.end
  }
  return result + text.slice(cursor)
}
