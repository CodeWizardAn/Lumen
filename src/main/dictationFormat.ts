/**
 * Shapes dictated text the way it would have been typed, without a model (so
 * it's free and instant): spoken lists become real lists, "new line" and "new
 * paragraph" become breaks, and pause dots are joined back into sentences.
 *
 *   "I have three things today. First, buy milk. Second, call mom."
 *   → "I have three things today.\n1. Buy milk.\n2. Call mom."
 *
 * It runs phrase by phrase, so hands-free dictation can type each phrase as it
 * comes. "First," alone is common in prose, so a list that starts that way is
 * held back until a "Second," shows it really is one (or a few sentences pass
 * without one, and it goes in as prose).
 */

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10
}
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10
}
const ORDINAL_PATTERN = Object.keys(ORDINALS).join('|')
const NUMBER_PATTERN = `${Object.keys(NUMBER_WORDS).join('|')}|\\d{1,2}`
/**
 * "Second, …" / "Secondly: …" / "second the server…" at the start of a sentence, or "And third, …" when a
 * pause split the list into phrases. Whisper often drops the comma; "First time I…" is still safe, since
 * a first item waits for a second one.
 */
const ORDINAL_ITEM = new RegExp(`^(?:(?:and|then|also)\\s+)?(${ORDINAL_PATTERN})(?:ly)?(?:\\s*[,:]\\s*|\\s+)(.+)$`, 'is')
/** "Number two, …" / "Point three …" / "Step 4: …": explicit, no confirmation needed. */
const NUMBERED_ITEM = new RegExp(`^(?:number|point|step)\\s+(${NUMBER_PATTERN})\\b\\s*[,:.]?\\s*(.+)$`, 'is')
/** "Finally, …" / "Lastly, …" closes a numbered list with the next number. */
const LAST_ITEM = /^(?:finally|lastly)(?:\s*[,:]\s*|\s+)(.+)$/is
const BULLET_ITEM = /^(?:bullet(?:\s+point)?|next point|new point|another point)\s*[,:.]?\s*(.+)$/is
/** Whisper often runs a fast list into one sentence: "First, milk, second, eggs, and third, bread." */
const RUN_ON_ITEM_BOUNDARY = new RegExp(`,\\s*(?:and\\s+)?(?=(?:${ORDINAL_PATTERN}|finally|lastly)(?:ly)?\\b)`, 'gi')
/** …or with no commas at all, once it has said "first": "first the design is done second the server is up". */
const LATER_ITEM_WITHOUT_COMMA = new RegExp(`\\s+(?:and\\s+)?(?=(?:${ORDINAL_PATTERN.replace('first|', '')}|finally|lastly)(?:ly)?\\s)`, 'gi')
/** Sentences held after a lone "First," before deciding it isn't a list after all. */
const MAX_HELD_SENTENCES = 3
/** Words that keep their capital when pause dots are joined ("Thinking... That" → "thinking that"). */
const KEEP_CAPITALIZED = /^(I|I'm|I'll|I've|I'd|Wiser)$/

type ListItem = { kind: 'numbered'; number: number | null; text: string; isExplicit: boolean } | { kind: 'bulleted'; text: string }

export class DictationFormatter {
  private listKind: 'numbered' | 'bulleted' | null = null
  private lastNumber = 0
  private hasOutput = false
  private endsWithNewLine = false
  /** A lone "First, …" and what followed it, waiting for a second item. */
  private held: { number: number; sentences: string[] } | null = null

  /** Text to type for one finished phrase; '' while a possible list is held back. */
  push(phrase: string): string {
    return splitSentences(normalize(phrase))
      .map((sentence) => this.addSentence(sentence))
      .join('')
  }

  /** The end of the dictation: whatever is still held goes in as written. */
  flush(): string {
    const held = this.held
    this.held = null
    return held ? held.sentences.map((sentence) => this.prose(sentence)).join('') : ''
  }

  private addSentence(sentence: string): string {
    const item = parseListItem(sentence)
    if (this.held) {
      const held = this.held
      const isSecondItem = item?.kind === 'numbered' && (item.number === null || item.number === held.number + 1)
      if (isSecondItem) {
        this.held = null
        const [firstSentence, ...continuation] = held.sentences
        const firstItem = parseListItem(firstSentence!)!
        return [this.listItem('numbered', held.number, firstItem.text), ...continuation.map((text) => this.prose(text)), this.addSentence(sentence)].join('')
      }
      if (held.sentences.length < MAX_HELD_SENTENCES) {
        held.sentences.push(sentence)
        return ''
      }
      return this.flush() + this.addSentence(sentence)
    }

    if (item?.kind === 'bulleted') return this.listItem('bulleted', null, item.text)
    if (item?.kind === 'numbered') {
      const number = item.number ?? this.lastNumber + 1
      if (this.listKind === 'numbered' || item.isExplicit) return this.listItem('numbered', number, item.text)
      // "First, …" could be prose: wait for "Second, …".
      this.held = { number, sentences: [sentence] }
      return ''
    }
    return this.prose(sentence)
  }

  private listItem(kind: 'numbered' | 'bulleted', number: number | null, text: string): string {
    const marker = kind === 'numbered' ? `${number}. ` : '- '
    if (kind === 'numbered') this.lastNumber = number!
    this.listKind = kind
    return this.emit(`${this.hasOutput && !this.endsWithNewLine ? '\n' : ''}${marker}${capitalize(text)}`)
  }

  /** Plain text; inside a list it continues the current item, after a paragraph break it ends the list. */
  private prose(sentence: string): string {
    if (sentence.startsWith('\n\n')) this.listKind = null
    const separator = !this.hasOutput || this.endsWithNewLine || /^[\n,.;:!?)\]]/.test(sentence) ? '' : ' '
    return this.emit(separator + sentence)
  }

  private emit(text: string): string {
    if (text) {
      this.hasOutput = true
      this.endsWithNewLine = text.endsWith('\n')
    }
    return text
  }
}

/** Spoken commands, pause dots and run-on lists, before splitting into sentences. */
function normalize(text: string): string {
  return (
    text
      .trim()
      // "So I was... Thinking... That" → "So I was thinking that" (a pause, not a sentence end).
      .replace(/(?<=\w)\.{3}\s+([A-Z][\w']*)/g, (_match, word: string) => ` ${KEEP_CAPITALIZED.test(word) ? word : word.toLowerCase()}`)
      .replace(/\s*\bnew paragraph\b[.,]?\s*/gi, '\n\n')
      .replace(/\s*\b(?:new|next) line\b[.,]?\s*/gi, '\n')
      .replace(RUN_ON_ITEM_BOUNDARY, '. ')
      // Only once later items prove it's a list does a "first" mid-sentence start one ("at first" never does).
      .replace(/(?<!\bat)(^|[\s,]+)(first(?:ly)?\b[\s\S]*)/i, (whole, lead: string, fromFirst: string, offset: number, text: string) => {
        const items = fromFirst.replace(LATER_ITEM_WITHOUT_COMMA, '. ')
        if (items === fromFirst) return whole
        // A sentence that already ended ("Quick update. First…") needs no second full stop.
        return (offset > 0 && !/[.!?]$/.test(text.slice(0, offset)) ? '. ' : lead) + items
      })
  )
}

/** Sentences, each keeping its punctuation; line breaks stay at the start of the sentence after them. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|(?=\n)/)
    .map((sentence) => sentence.replace(/^ +| +$/g, ''))
    .filter((sentence) => sentence.trim() || sentence.includes('\n'))
}

function parseListItem(sentence: string): ListItem | null {
  const text = sentence.trim()
  const ordinal = ORDINAL_ITEM.exec(text)
  if (ordinal) return { kind: 'numbered', number: ORDINALS[ordinal[1]!.toLowerCase()]!, text: ordinal[2]!, isExplicit: false }
  const numbered = NUMBERED_ITEM.exec(text)
  if (numbered) {
    const spoken = numbered[1]!.toLowerCase()
    return { kind: 'numbered', number: NUMBER_WORDS[spoken] ?? Number(spoken), text: numbered[2]!, isExplicit: true }
  }
  const last = LAST_ITEM.exec(text)
  if (last) return { kind: 'numbered', number: null, text: last[1]!, isExplicit: false }
  const bullet = BULLET_ITEM.exec(text)
  if (bullet) return { kind: 'bulleted', text: bullet[1]! }
  return null
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
