/**
 * Changing text that is already selected needs no search. When the person has selected the text to change, and says
 * "change this to…", the old text is the selection itself: Wiser pastes over it directly, in any app that reports its
 * selection to the Accessibility API, instead of opening Find, typing into it and hoping it selects the same thing
 * (the Find route lost a simple edit about one time in two on 14 Nov: "nothing was selected"). Pure, so it's tested on its own.
 */

/** Text as Find matches it: any case, curly or straight quotes, any run of spaces. */
export function comparableText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[​-‍⁣﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** True when what is selected now is exactly the text to change (nothing selected, or a different selection, is false). */
export function selectionIsTheOldText(selected: string | null | undefined, oldText: string): boolean {
  if (!selected) return false
  const comparableSelection = comparableText(selected)
  return comparableSelection.length > 0 && comparableSelection === comparableText(oldText)
}

/** A single word: a double-click on screen selects exactly this much, so clicking can stand in for a search. */
export function isOneWord(text: string): boolean {
  const comparable = comparableText(text)
  return comparable.length > 0 && !/\s/.test(comparable)
}

/** The most a find box plausibly holds (the last search). Longer than this, a select-all was in the document. */
const FIND_BOX_MAX_CHARS = 300

/**
 * After Cmd+F, the find box is cleared with a select-all before the search text is pasted in. In an app with no find
 * box, Cmd+F does nothing and that select-all lands in the document instead, where the paste would replace everything
 * the person has written. This reads what the select-all actually caught: a find box holds a short previous query, a
 * document holds paragraphs, much more text, or the very text about to be searched for. Either of the last two and the
 * replace is abandoned untouched. A find box still holding the same query as last time is the same length as the text
 * to find, so it isn't mistaken for the document during a replace-everywhere.
 */
export function selectAllLandedInTheDocument(selected: string | null | undefined, oldText: string): boolean {
  if (!selected) return false
  const comparableSelection = comparableText(selected)
  const comparableOldText = comparableText(oldText)
  if (!comparableSelection) return false
  if (comparableSelection.length > comparableOldText.length && comparableSelection.includes(comparableOldText)) return true
  if (/\n[\s\S]*\n/.test(selected.trim())) return true
  return comparableSelection.length > Math.max(FIND_BOX_MAX_CHARS, comparableOldText.length * 2)
}
