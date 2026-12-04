/**
 * Type in place. When the user asks Wiser to write something ("isko formal
 * bana ke likh do"), the model puts the text to type between tags:
 *
 *   "Ye lo. <<type>>Dear Sir, ...<</type>> Likh diya."
 *
 * The tagged text is cut out of what Wiser speaks and sent to the app, which
 * pastes it wherever the user's cursor is.
 *
 * Code for the editor on screen goes between <<code ymin,xmin,ymax,xmax>> and
 * <</code>> instead, the box being where that editor is on the screenshot (0 to
 * 1000). The app clicks into the editor there and replaces everything in it,
 * because typing code at a cursor fights the editor's auto-closing brackets
 * and auto-indent.
 */

/** text: typed at the cursor. code: replaces the editor. replace: finds existing text on screen and types over it. */
export type TypedTextKind = 'text' | 'code' | 'replace'

/** Where on the screenshot to click before writing, in fractions of the image. */
export interface TypingTarget {
  top: number
  left: number
  bottom: number
  right: number
}

/**
 * Open tags are matched by their start ("<<code") and run to the next ">"
 * (or ">>"), so they can carry a box. Models sometimes write the HTML-style
 * tags instead; those work too.
 */
// Flash-Lite sometimes closes with "<//type>>"; missing it typed the rest of the answer into the user's document.
const TAGS: Record<TypedTextKind, { opens: string[]; closes: string[] }> = {
  text: { opens: ['<<type', '<type'], closes: ['<</type>>', '<//type>>', '</type>'] },
  code: { opens: ['<<code', '<code'], closes: ['<</code>>', '<//code>>', '</code>'] },
  // Models sometimes echo the "all" in the close tag too.
  replace: { opens: ['<<replace', '<replace'], closes: ['<</replace all>>', '<//replace all>>', '<</replace>>', '<//replace>>', '</replace all>', '</replace>'] }
}
/** Inside <<replace>>: the old text, this separator, then the new text. */
const REPLACE_SEPARATOR = /<<with>>|<with>/
/** What may follow an open tag's name: an optional box (or "all", for a replace), then ">" or ">>". */
const OPEN_TAG_REST_PATTERN = /^(?:\s+(all|[\d.\s,]{0,40}))?\s*>>?/
/** An open tag still missing its ">" after this many characters isn't one. */
const MAX_OPEN_TAG_REST_LENGTH = 48
/** Longer than any reasonable reply; an unclosed tag can't swallow a whole answer forever. */
const MAX_TYPED_LENGTH = 6000

/** Anything that removes silent parts from streamed text before it's spoken. */
export interface SpokenTextFilter {
  /** Returns the text that is safe to speak now. */
  push(text: string): string
  /** End of the answer: returns whatever was held back that should be spoken. */
  flush(): string
}

export class TypedTextExtractor implements SpokenTextFilter {
  private heldText = ''
  /** Which tag we're inside, or null while the text is spoken. */
  private insideKind: TypedTextKind | null = null
  private typedText = ''
  private spokenCharacterCount = 0
  private spokenCharsBeforeBlock = 0
  /** Models write "<</type>>>" or "<<type>>>": extra ">" right after a tag (maybe in the next chunk) would be spoken or typed. */
  private isRightAfterTag = false
  private blockTarget: TypingTarget | null = null
  private isReplaceAll = false

  constructor(
    /** `find` is set for a replace: the existing text to type over; `all` replaces every occurrence. */
    private readonly onTypedText: (
      text: string,
      spokenCharsBefore: number,
      kind: TypedTextKind,
      target: TypingTarget | null,
      find?: string,
      all?: boolean
    ) => void
  ) {}

  push(text: string): string {
    this.heldText += text
    let spokenText = ''

    while (this.heldText) {
      if (this.isRightAfterTag) {
        this.heldText = this.heldText.replace(/^>+/, '')
        if (!this.heldText) break
        this.isRightAfterTag = false
      }
      // Inside a block, only its own close tag ends it; outside, whichever open tag comes first.
      const candidateTags = this.insideKind
        ? TAGS[this.insideKind].closes.map((tag) => ({ tag, kind: this.insideKind! }))
        : (Object.keys(TAGS) as TypedTextKind[]).flatMap((kind) => TAGS[kind].opens.map((tag) => ({ tag, kind })))
      const found = candidateTags
        .map((candidate) => ({ ...candidate, start: this.heldText.indexOf(candidate.tag) }))
        .filter((candidate) => candidate.start !== -1)
        .sort((first, second) => first.start - second.start)[0]
      if (!found) {
        // Hold back a tail that could be the start of a tag split across chunks.
        const heldTailLength = Math.max(...candidateTags.map(({ tag }) => longestSuffixThatStarts(this.heldText, tag)))
        const settledText = this.heldText.slice(0, this.heldText.length - heldTailLength)
        if (this.insideKind) this.typedText += settledText
        else spokenText += settledText
        this.heldText = this.heldText.slice(this.heldText.length - heldTailLength)
        if (this.typedText.length > MAX_TYPED_LENGTH) this.finishTypedText()
        break
      }

      if (this.insideKind) {
        // "</code>" can be the middle of "<</code>>" whose last ">" hasn't arrived: take the
        // brackets around it as part of the tag, or the code ends in "<" and ">" is spoken.
        let closeStart = found.start
        let closeEnd = found.start + found.tag.length
        if (!found.tag.startsWith('<<') && this.heldText[closeStart - 1] === '<') {
          if (closeEnd === this.heldText.length) break
          closeStart -= 1
          if (this.heldText[closeEnd] === '>') closeEnd += 1
        }
        this.typedText += this.heldText.slice(0, closeStart)
        this.finishTypedText()
        this.heldText = this.heldText.slice(closeEnd)
        this.isRightAfterTag = true
        continue
      }

      const restOfTag = this.heldText.slice(found.start + found.tag.length)
      const restMatch = OPEN_TAG_REST_PATTERN.exec(restOfTag)
      if (!restMatch) {
        if (!restOfTag.includes('>') && restOfTag.length < MAX_OPEN_TAG_REST_LENGTH) {
          // The rest of the open tag hasn't arrived yet.
          spokenText += this.heldText.slice(0, found.start)
          this.heldText = this.heldText.slice(found.start)
          break
        }
        // "<typescript" or similar: just text.
        spokenText += this.heldText.slice(0, found.start + found.tag.length)
        this.heldText = restOfTag
        continue
      }
      spokenText += this.heldText.slice(0, found.start)
      this.insideKind = found.kind
      this.blockTarget = parseTarget(restMatch[1])
      this.isReplaceAll = restMatch[1]?.trim() === 'all'
      this.spokenCharsBeforeBlock = this.spokenCharacterCount + spokenText.length
      // The block leaves the speech; a space keeps the sentences either side of it apart ("hain. Acceleration").
      spokenText += ' '
      this.heldText = restOfTag.slice(restMatch[0].length)
      this.isRightAfterTag = true
    }

    this.spokenCharacterCount += spokenText.length
    return spokenText
  }

  flush(): string {
    if (this.insideKind) {
      // An unclosed tag at the end: the user still wanted it typed (minus a close tag cut short).
      this.typedText += this.heldText.replace(/<?<\/(?:code|type|replace)>?>?\s*$/, '')
      this.finishTypedText()
      this.heldText = ''
      return ''
    }
    const remainingText = this.heldText
    this.heldText = ''
    return remainingText
  }

  private finishTypedText(): void {
    const kind = this.insideKind ?? 'text'
    if (kind === 'replace') {
      // Anything tag-like left inside is never typed into the document.
      const [oldText = '', newText] = this.typedText.split(REPLACE_SEPARATOR).map((part) => part.split(/<<|<\//)[0]!)
      const target = this.blockTarget
      this.typedText = ''
      this.insideKind = null
      this.blockTarget = null
      // Without both halves there's nothing safe to do: never type over a guess.
      if (oldText.trim() && newText?.trim()) this.onTypedText(newText.trim(), this.spokenCharsBeforeBlock, kind, target, oldText.trim(), this.isReplaceAll)
      return
    }
    // Code keeps its own indentation, minus any the model added to the whole block; blank lines around it go.
    const text = kind === 'code' ? dedent(this.typedText.replace(/^\s*\n/, '').trimEnd()) : this.typedText.trim()
    const target = this.blockTarget
    this.typedText = ''
    this.insideKind = null
    this.blockTarget = null
    if (text) this.onTypedText(text, this.spokenCharsBeforeBlock, kind, target)
  }
}

/** "120,540,900,990" (ymin,xmin,ymax,xmax out of 1000) → a box in fractions, or null. */
function parseTarget(boxText: string | undefined): TypingTarget | null {
  const values = (boxText ?? '').split(',').map((value) => Number(value.trim()))
  if (values.length !== 4 || values.some((value) => !Number.isFinite(value))) return null
  const [top, left, bottom, right] = values.map((value) => Math.min(1, Math.max(0, value / 1000))) as [number, number, number, number]
  return bottom > top && right > left ? { top, left, bottom, right } : null
}

/** Runs text through several filters in order, e.g. typed text first, then screen marks. */
export function chainSpokenTextFilters(...filters: SpokenTextFilter[]): SpokenTextFilter {
  return {
    push: (text) => filters.reduce((filteredText, filter) => filter.push(filteredText), text),
    flush: () =>
      filters.reduce((heldText, filter) => {
        const releasedByThisFilter = heldText ? filter.push(heldText) : ''
        return releasedByThisFilter + filter.flush()
      }, '')
  }
}

/** Length of the longest end of `text` that is a beginning of `tag` (e.g. "...<<ty" for "<<type>>"). */
function longestSuffixThatStarts(text: string, tag: string): number {
  for (let length = Math.min(tag.length - 1, text.length); length > 0; length--) {
    if (tag.startsWith(text.slice(-length))) return length
  }
  return 0
}

/** Removes the indentation every non-blank line shares (models often indent the whole block inside the tag). */
export function dedent(code: string): string {
  const lines = code.split('\n')
  const indents = lines.filter((line) => line.trim() !== '').map((line) => /^[ \t]*/.exec(line)![0].length)
  const sharedIndent = indents.length ? Math.min(...indents) : 0
  return sharedIndent ? lines.map((line) => line.slice(Math.min(sharedIndent, /^[ \t]*/.exec(line)![0].length))).join('\n') : code
}

/**
 * Drops the $ around LaTeX math in spoken text ("$x^2$" was read out as
 * "dollar x squared dollar"). A $ touching a letter, backslash or bracket is
 * math; "$5" and "costs $20" are money and stay. A trailing $ waits for the
 * next chunk, which decides what it is.
 */
export class MathDollarFilter implements SpokenTextFilter {
  private heldDollar = false
  private previousCharacter = ''

  push(text: string): string {
    const input = (this.heldDollar ? '$' : '') + text
    this.heldDollar = input.endsWith('$')
    const readyText = this.heldDollar ? input.slice(0, -1) : input
    let spoken = ''
    for (let index = 0; index < readyText.length; index += 1) {
      const character = readyText[index]!
      if (character === '$') {
        const before = index > 0 ? readyText[index - 1]! : this.previousCharacter
        const after = readyText[index + 1] ?? ''
        if (/[A-Za-z\\({]/.test(after) || /[A-Za-z0-9})]/.test(before)) continue
      }
      spoken += character
    }
    if (readyText) this.previousCharacter = readyText[readyText.length - 1]!
    return spoken
  }

  flush(): string {
    const held = this.heldDollar && !/[A-Za-z0-9})]/.test(this.previousCharacter) ? '$' : ''
    this.heldDollar = false
    return held
  }
}
