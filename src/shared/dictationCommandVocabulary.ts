/**
 * What a spoken command sounds like, and nothing that one does sound like.
 *
 * This file declares the *shape* of a spoken command and no command itself. The app ships
 * none, because an instruction said out loud has no fixed wording: "scratch that" is also
 * "strike that", "kill that", "scrap that", "forget that", "no not that", and a table of
 * them is never finished. Each miss would become another row, which is the edge case being
 * defined as a rule that was ruled out for this project.
 *
 * Two things carry that weight instead, and neither needs a list:
 *
 *   - the cleanup model, which understands a correction because it understands the
 *     language. "No wait, Friday" already worked with nothing here describing it;
 *   - the speaker's own words, which arrive through the same declared source as custom
 *     vocabulary and merge in the shape below. Someone who wants "scratch that" to work
 *     with no network says so once, in their own wording, in their own language.
 *
 * So SPOKEN_COMMANDS is empty by design, exactly as collectVocabulary({}) returns nothing:
 * the engine that reads it knows no English phrase and does nothing until something real
 * supplies one.
 */

/** What a command does to the words said before it. */
export type CommandOperation =
  /** Take back what was just said: the last word, the last sentence, or everything. */
  | { kind: 'remove'; scope: 'word' | 'sentence' | 'all' }
  /** Rewrite the case of what was just said. */
  | { kind: 'case'; mode: 'upper' | 'lower' | 'title'; scope: 'word' | 'sentence' }
  /** Put a literal in, in place of the words that named it. */
  | { kind: 'insert'; text: string }

export interface SpokenCommand {
  /**
   * The ways it can be said, in lower case, words separated by single spaces. Several
   * spellings of the same intent belong on one row so they share an operation.
   */
  readonly say: readonly string[]
  readonly operation: CommandOperation
}

/**
 * The commands this app declares: none. What a speaker declares is merged in at the call
 * site, so this stays the empty default rather than a table waiting to be extended.
 */
export const SPOKEN_COMMANDS: readonly SpokenCommand[] = []

/**
 * Symbols named out loud: the names of characters, which is a different thing from a
 * command and is why these stay while the commands above went.
 *
 * A command said out loud has no fixed wording and so no finite table. A character does:
 * "/" is a slash, and no new punctuation mark is going to be invented that this has to
 * keep up with. Nothing here is an instruction, either - these names are only ever used to
 * build a candidate that is then checked against a term the speaker can actually see, so
 * "the dot com era" and "a slash in the budget" survive untouched because no such term
 * exists. See resolveSpokenLiterals.
 */
export const SPOKEN_SYMBOLS: readonly SpokenCommand[] = [
  { say: ['slash', 'forward slash'], operation: { kind: 'insert', text: '/' } },
  { say: ['dot', 'point', 'full stop'], operation: { kind: 'insert', text: '.' } },
  { say: ['dash', 'hyphen'], operation: { kind: 'insert', text: '-' } },
  { say: ['underscore'], operation: { kind: 'insert', text: '_' } },
  { say: ['colon'], operation: { kind: 'insert', text: ':' } },
  { say: ['at', 'at sign'], operation: { kind: 'insert', text: '@' } },
  { say: ['hash', 'hashtag', 'pound sign'], operation: { kind: 'insert', text: '#' } }
]
