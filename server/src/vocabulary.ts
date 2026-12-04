/**
 * Every word Wiser ships knowing how to spell, in one place.
 *
 * There were three lists before this: the names in `ALWAYS_SPELLED` (soundAlike.ts), the jargon tail of the
 * dictation prompt (dictation.ts), and the terms in the question prompt. They overlapped without matching —
 * "handshake" was added to one of them and stayed missing from the others — which is the usual fate of a
 * list kept in three files. They are all built from `SEED_TERMS` now.
 *
 * Where a word belongs, in order of preference:
 *
 *  1. The user's own list (Settings → "Words Wiser should spell right"). This needs no deploy, applies only
 *     to the person who asked for it, and is where a name, a employer, a library or a side project belongs.
 *     It is the right answer for almost every word, and the first thing to reach for.
 *  2. `EXTRA_SPELLINGS`, a comma-separated Worker variable. Editable in the Cloudflare dashboard without
 *     shipping anything, for a word that turns out to be universal after launch and should not wait for a
 *     release. Everyone gets it.
 *  3. `SEED_TERMS` below, which means editing this file and deploying. Only for words every single user
 *     says: Wiser's own name, the tools nobody can dictate around.
 *
 * `inPrompt` is a separate and much scarcer thing. Whisper's prompt holds 224 tokens and only honours a hint
 * or two before the rest stops making any difference (measured: see customWords.ts), so a term earns a place
 * in the prompt only if being written wrongly costs more than a post-fix can recover. Everything else is
 * fixed afterwards by soundAlike.ts, where a list of forty works exactly as well as a list of one.
 */

/**
 * The kind of app the words are being dictated into, as far as it changes what Whisper should expect to
 * hear. Sent by the app in `x-wiser-app`; anything unrecognised (a browser, above all) primes neutrally,
 * because a browser is a text editor and a chat window on alternate minutes.
 */
export type AppKind = 'code' | 'chat' | 'writing'

export interface SeedTerm {
  term: string
  /**
   * Where the term is worth prompt tokens: 'everywhere', or the kinds of app it belongs in. Priming a
   * WhatsApp message with "GitHub, TypeScript" biases it towards words nobody is saying there, which is a
   * cost, not a saving. Omitted means it is never in the prompt and is fixed afterwards instead.
   */
  primes?: AppKind[] | 'everywhere'
  /** Why it is shipped for everybody rather than left to a user's own list. */
  because: string
}

export const SEED_TERMS: readonly SeedTerm[] = [
  // Wiser's own name is the one spelling nobody should have to ask for: every user says it out loud all day
  // and none of them ever type it.
  { term: 'Wiser', primes: 'everywhere', because: "its own name, said by every user and typed by none" },
  { term: 'VS Code', primes: ['code'], because: 'heard as "VZS code"; the app most users dictate code into' },
  { term: 'GitHub', primes: ['code'], because: 'said constantly and split into two words when misheard' },
  { term: 'TypeScript', primes: ['code'], because: 'said constantly by the people dictating code' },
  { term: 'handshake', primes: ['code'], because: 'heard as "handshut"; said by anyone explaining a protocol' },
  { term: 'Supabase', because: 'heard as "super base" every time' },
  { term: 'Obsidian', because: 'a note app people dictate into' },
  { term: 'Linear', because: 'a common word as well as a product; the post-fix handles the ambiguity' },
  { term: 'ChatGPT', because: 'leading AI model, frequently misheard or split into chat gpt' },
  { term: 'Claude', because: 'leading AI model, frequently misheard as cloud or clod' },
  { term: 'Gemini', because: 'leading AI model, said constantly' },
  { term: 'Cursor', because: 'AI code editor, said frequently when dictating code' },
  { term: 'Anthropic', because: 'AI lab and maker of Claude' },
  { term: 'OpenAI', because: 'AI lab, said frequently and split into open ai' },
  { term: 'LLM', because: 'acronym frequently misheard as elem or lm' },
  { term: 'API', because: 'acronym said constantly in software development' },
  { term: 'Next.js', because: 'leading React framework, heard as next js' },
  { term: 'Prisma', because: 'database ORM, frequently misheard as prism' }
]

/** Names and core tools always spelled right, whatever is in a user's own list. */
export const ALWAYS_SPELLED: readonly string[] = SEED_TERMS.map((seed) => seed.term)

/** The few worth a place in Whisper's prompt for an app of this kind, where room is measured in tokens. */
export function promptTermsFor(kind: AppKind | null): string[] {
  return SEED_TERMS.filter(
    (seed) => seed.primes === 'everywhere' || (kind !== null && Array.isArray(seed.primes) && seed.primes.includes(kind))
  ).map((seed) => seed.term)
}

/**
 * Which kind of app a bundle id is, by the apps people actually dictate into. A prefix match, so every
 * JetBrains IDE and every Cursor build is covered without listing them: `com.jetbrains.` catches the lot.
 * An app that is not here primes neutrally, which is what it did before any of this existed.
 */
const APP_KIND_PREFIXES: ReadonlyArray<readonly [string, AppKind]> = [
  ['com.microsoft.vscode', 'code'],
  ['com.vscodium', 'code'],
  ['com.todesktop', 'code'], // Cursor and the other Electron editors built on it
  ['com.jetbrains.', 'code'],
  ['com.google.android.studio', 'code'],
  ['com.apple.dt.xcode', 'code'],
  ['com.sublimetext', 'code'],
  ['com.apple.terminal', 'code'],
  ['com.googlecode.iterm2', 'code'],
  ['dev.warp.', 'code'],
  ['co.zeit.hyper', 'code'],
  ['com.github.githubclient', 'code'],
  ['com.tinyspeck.slackmacgap', 'chat'],
  ['net.whatsapp.', 'chat'],
  ['com.apple.mobilesms', 'chat'],
  ['com.hnc.discord', 'chat'],
  ['org.telegram.', 'chat'],
  ['ru.keepcoder.telegram', 'chat'],
  ['com.microsoft.teams', 'chat'],
  ['com.apple.notes', 'writing'],
  ['com.apple.mail', 'writing'],
  ['com.apple.textedit', 'writing'],
  ['com.apple.iwork.pages', 'writing'],
  ['md.obsidian', 'writing'],
  ['notion.id', 'writing'],
  ['com.microsoft.word', 'writing'],
  ['com.literatureandlatte.scrivener', 'writing']
]

/** The kind of app that bundle id is, or null when it is one we have nothing particular to say about. */
export function appKindFor(bundleId: string | null | undefined): AppKind | null {
  const id = (bundleId ?? '').trim().toLowerCase()
  if (!id) return null
  for (const [prefix, kind] of APP_KIND_PREFIXES) if (id.startsWith(prefix)) return kind
  return null
}

/**
 * The words added by the `EXTRA_SPELLINGS` variable, which exists so a universal mishearing found after
 * launch can be fixed from the dashboard instead of waiting for a release. Parsed as forgivingly as a
 * hand-edited setting deserves: split on commas, trimmed, blanks and duplicates dropped.
 */
export function extraSpellings(env: { EXTRA_SPELLINGS?: string } | undefined): string[] {
  const words: string[] = []
  const seen = new Set(ALWAYS_SPELLED.map((term) => term.toLowerCase()))
  for (const part of (env?.EXTRA_SPELLINGS ?? '').split(',')) {
    const word = part.replace(/\s+/g, ' ').trim()
    const key = word.toLowerCase()
    if (!word || seen.has(key)) continue
    seen.add(key)
    words.push(word)
  }
  return words
}
