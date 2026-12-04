import { readFileSync, statSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { containsRedaction } from './secretScan'

/**
 * Changes to a saved file, made on disk instead of typed into its editor. They need no focus, so they
 * carry on while the user is in another app; editors reload a saved file that changes on disk. Only
 * the file Wiser read for this question (src/main/targetAnchor.ts), never one with unsaved edits.
 */

/** A replace-all stops here, like the typist's. */
const MAX_REPLACEMENTS = 20
const MAX_FILE_BYTES = 200_000
/** The files read for a question this session: the only ones a change (or a card's Undo) may write. */
const editableFiles = new Set<string>()

export function allowEditsTo(filePath: string): void {
  editableFiles.add(filePath)
}

/** Replaces `find` with `replacement` in the file (`all`: every occurrence); the number changed, 0 if it wasn't there. */
export async function replaceInFile(filePath: string, find: string, replacement: string, all: boolean): Promise<number> {
  // A masked secret in what the model wrote would end up in the file in place of the real one.
  if (!find || containsRedaction(replacement) || !editableFiles.has(filePath) || (await stat(filePath)).size > MAX_FILE_BYTES) return 0
  const text = await readFile(filePath, 'utf8')
  const pattern = findPattern(text, find, /^\s/.test(replacement))
  if (!pattern) return 0
  let count = 0
  const changed = text.replace(new RegExp(pattern, all ? 'g' : ''), (match) => {
    if (count >= MAX_REPLACEMENTS) return match
    count += 1
    return replacement
  })
  if (count > 0) await writeFile(filePath, changed, 'utf8')
  return count
}

/**
 * Replaces the whole file (a write_code into its editor), giving back what it held, for the card's Undo.
 * Null if Wiser may not write it, or it's gone.
 */
export async function writeWholeFile(filePath: string, text: string): Promise<string | null> {
  if (!editableFiles.has(filePath) || containsRedaction(text)) return null
  const previous = await readFile(filePath, 'utf8').catch(() => null)
  if (previous === null || (await stat(filePath)).size > MAX_FILE_BYTES) return null
  await writeFile(filePath, text.endsWith('\n') || !previous.endsWith('\n') ? text : `${text}\n`, 'utf8')
  return previous
}

/** Whether the file has the text now (read synchronously, so a step can pick its file without losing its place in line). */
export function fileHolds(filePath: string, find: string): boolean {
  try {
    return Boolean(find) && editableFiles.has(filePath) && statSync(filePath).size <= MAX_FILE_BYTES && findPattern(readFileSync(filePath, 'utf8'), find, false) !== null
  } catch {
    return false
  }
}

/**
 * The text as the model wrote it, or, failing that, with the "12: " line numbers it was shown stripped
 * and any run of spaces matching any other (indentation copied from a screenshot is rarely exact).
 */
function findPattern(text: string, find: string, replacementIsIndented: boolean): string | null {
  const exact = escapeRegExp(find)
  if (text.includes(find)) return exact
  const unnumbered = find.replace(/^\s*\d+: ?/gm, '')
  // An indented replacement brings its own indentation, so the line's old one goes with the match.
  const loose = (replacementIsIndented ? '[ \\t]*' : '') + unnumbered.trim().split(/\s+/).map(escapeRegExp).join('\\s+')
  return loose && new RegExp(loose).test(text) ? loose : null
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
