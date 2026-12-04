import { evaluateSoundAlikeMatch } from './dictationPhonetics'
import {
  SPOKEN_COMMANDS,
  SPOKEN_SYMBOLS,
  type CommandOperation,
  type SpokenCommand
} from '../shared/dictationCommandVocabulary'

/**
 * Carrying out what was said, rather than writing it down.
 *
 * "Open the settings page, scratch that, the activity page" should leave one instruction
 * behind, not three clauses and an apology. This finds the commands in a dictation, applies
 * each to the words before it, and takes the command itself out of the text.
 *
 * Nothing here knows any English. Every phrase comes from the table in
 * shared/dictationCommandVocabulary, and this reads the `operation` on the row that matched.
 * Adding a command, or translating one, never touches this file.
 */

export interface CommandResult {
  text: string
  /** Which operations ran, for the log; never the words themselves, which are the user's. */
  applied: string[]
}

/** A phrase as it is matched: lower case, single spaces, no punctuation to trip over. */
function spoken(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface Candidate {
  phrase: string
  words: number
  operation: CommandOperation
}

/** Longest phrases first, so "scratch all of that" is not read as "scratch that". */
function byLongestPhrase(commands: readonly SpokenCommand[]): Candidate[] {
  const candidates: Candidate[] = []
  for (const command of commands) {
    for (const say of command.say) {
      const phrase = spoken(say)
      if (phrase) candidates.push({ phrase, words: phrase.split(' ').length, operation: command.operation })
    }
  }
  return candidates.sort((a, b) => b.words - a.words || b.phrase.length - a.phrase.length)
}

function removeLastWord(words: string[]): void {
  words.pop()
}

/** Back to the last sentence end, so "scratch that" takes back the thought and not the dictation. */
function removeLastSentence(words: string[]): void {
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (/[.!?]$/.test(words[index]!)) {
      words.length = index + 1
      return
    }
  }
  words.length = 0
}

function recase(word: string, mode: 'upper' | 'lower' | 'title'): string {
  if (mode === 'upper') return word.toUpperCase()
  if (mode === 'lower') return word.toLowerCase()
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function applyCase(words: string[], mode: 'upper' | 'lower' | 'title', scope: 'word' | 'sentence'): void {
  if (words.length === 0) return
  let from = words.length - 1
  if (scope === 'sentence') {
    from = 0
    for (let index = words.length - 1; index >= 0; index -= 1) {
      if (/[.!?]$/.test(words[index]!)) {
        from = index + 1
        break
      }
    }
  }
  for (let index = from; index < words.length; index += 1) {
    words[index] = recase(words[index]!, mode)
  }
}

function apply(words: string[], operation: CommandOperation): void {
  switch (operation.kind) {
    case 'remove':
      if (operation.scope === 'word') removeLastWord(words)
      else if (operation.scope === 'sentence') removeLastSentence(words)
      else words.length = 0
      return
    case 'case':
      applyCase(words, operation.mode, operation.scope)
      return
    case 'insert':
      words.push(operation.text)
      return
  }
}

/**
 * The dictation with its commands carried out and removed.
 *
 * Words are walked once, in the order they were said, so a command always acts on what came
 * before it and two commands in a row each act in turn.
 */
export function applySpokenCommands(
  text: string,
  commands: readonly SpokenCommand[] = SPOKEN_COMMANDS
): CommandResult {
  if (!text || !text.trim()) return { text, applied: [] }
  const candidates = byLongestPhrase(commands)
  if (candidates.length === 0) return { text, applied: [] }

  const said = text.trim().split(/\s+/)
  const kept: string[] = []
  const applied: string[] = []
  let index = 0

  while (index < said.length) {
    let matched: Candidate | null = null
    for (const candidate of candidates) {
      if (index + candidate.words > said.length) continue
      if (spoken(said.slice(index, index + candidate.words).join(' ')) === candidate.phrase) {
        matched = candidate
        break
      }
    }
    if (matched) {
      apply(kept, matched.operation)
      applied.push(matched.operation.kind === 'insert' ? 'insert' : `${matched.operation.kind}:${'scope' in matched.operation ? matched.operation.scope : ''}`)
      index += matched.words
      continue
    }
    kept.push(said[index]!)
    index += 1
  }

  // An inserted line break should not be left with spaces around it.
  const joined = kept.join(' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ').trim()
  return { text: joined, applied }
}

/**
 * Spoken symbols turned into the literal they name, but only where that builds something the
 * speaker is actually looking at.
 *
 * "src slash main slash whisper server daemon dot ts" is a file path; "the dot com era" and
 * "a slash in the budget" are ordinary speech, and no amount of pattern writing tells them
 * apart reliably. So nothing is guessed: a span of words joined by spoken symbols is only
 * kept as a literal when the result matches a term the vocabulary already knows, which means
 * it is on their screen or in their own word list. Everything else stays exactly as spoken.
 */
/**
 * Below this many letters, a run of words is too short for sounding alike to mean anything,
 * and "dot com" must never find a term it merely rhymes with.
 */
const LEAST_SOUNDALIKE_LETTERS = 8
/** A term this much longer or shorter than what was heard is a different term. */
const LETTERS_APART = 4
/**
 * How many letters of a whole literal may be wrong. An absolute budget, not a share of the
 * length: the sound-alike matcher scales what it allows with the length of the term, which
 * over a long path is loose enough to read "whisper server monitor" as whisperServerDaemon.
 * Two letters covers a word misheard ("daman" for daemon, "future" for feature) and stops
 * well short of a different word.
 */
const LETTERS_WRONG = 2

export function resolveSpokenLiterals(
  text: string,
  vocabulary: readonly string[],
  symbols: readonly SpokenCommand[] = SPOKEN_SYMBOLS
): string {
  if (!text || !text.trim() || vocabulary.length === 0) return text

  const symbolFor = new Map<string, string>()
  let longestSymbol = 1
  for (const symbol of symbols) {
    if (symbol.operation.kind !== 'insert') continue
    for (const say of symbol.say) {
      const phrase = spoken(say)
      if (!phrase) continue
      symbolFor.set(phrase, symbol.operation.text)
      longestSymbol = Math.max(longestSymbol, phrase.split(' ').length)
    }
  }
  if (symbolFor.size === 0) return text

  // A term is recognised by its letters and digits alone, so spoken words can be run
  // together and compared without caring about case or separators.
  const known = new Map<string, string>()
  for (const term of vocabulary) {
    const key = term.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    if (key) known.set(key, term)
  }

  /**
   * The term this spells, exactly or by sound.
   *
   * Exact letters alone were not enough: a real dictation of
   * whisperServerDaemon.ts came back with "daemon" heard as "daman", which spells a
   * different string and so matched nothing, and the path was left as loose words. Sounding
   * close is safe here in a way it is not elsewhere, because a match still has to be a term
   * the vocabulary already holds — something on their screen or in their own word list — so
   * the worst case is a file they can see rather than an invented one.
   */
  const termSpelled = (built: string): string | null => {
    const key = built.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    if (!key) return null
    const exact = known.get(key)
    if (exact) return exact
    // Too short to tell apart by sound; the matcher refuses these anyway.
    if (key.length < LEAST_SOUNDALIKE_LETTERS) return null
    let best: string | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const [candidateKey, term] of known) {
      if (Math.abs(candidateKey.length - key.length) > LETTERS_APART) continue
      const match = evaluateSoundAlikeMatch(key, candidateKey)
      if (match && match.letterDist <= LETTERS_WRONG && match.score < bestScore) {
        bestScore = match.score
        best = term
      }
    }
    return best
  }

  const said = text.split(/(\s+)/)
  const words: Array<{ raw: string; at: number }> = []
  said.forEach((piece, at) => {
    if (piece.trim()) words.push({ raw: piece, at })
  })

  const symbolAt = (start: number): { text: string; words: number } | null => {
    for (let length = Math.min(longestSymbol, words.length - start); length >= 1; length -= 1) {
      const phrase = spoken(words.slice(start, start + length).map((word) => word.raw).join(' '))
      const found = symbolFor.get(phrase)
      if (found) return { text: found, words: length }
    }
    return null
  }

  const replaced = new Map<number, string>()
  const dropped = new Set<number>()

  let start = 0
  while (start < words.length) {
    // A span has to contain a spoken symbol to be a candidate at all.
    let end = start
    let holdsSymbol = false
    let built = ''
    let bestEnd = -1
    let bestTerm = ''

    while (end < words.length) {
      const symbol = symbolAt(end)
      if (symbol) {
        built += symbol.text
        holdsSymbol = true
        end += symbol.words
      } else {
        const plain = words[end]!.raw.replace(/[^\p{L}\p{N}]/gu, '')
        if (!plain) break
        built += plain
        end += 1
      }
      if (holdsSymbol) {
        const term = termSpelled(built)
        if (term) {
          bestEnd = end
          bestTerm = term
        }
      }
    }

    if (bestEnd > start) {
      replaced.set(words[start]!.at, bestTerm)
      for (let index = start + 1; index < bestEnd; index += 1) dropped.add(words[index]!.at)
      start = bestEnd
      continue
    }
    start += 1
  }

  if (replaced.size === 0) return text

  const out: string[] = []
  for (let at = 0; at < said.length; at += 1) {
    if (replaced.has(at)) {
      out.push(replaced.get(at)!)
      continue
    }
    if (dropped.has(at)) {
      // Drop the whitespace that preceded a swallowed word too.
      if (out.length > 0 && !out[out.length - 1]!.trim()) out.pop()
      continue
    }
    out.push(said[at]!)
  }
  return out.join('').replace(/[ \t]{2,}/g, ' ')
}
