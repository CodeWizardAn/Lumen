import type { AnswerCard, CardReference } from './answerCards'
import type { SpeechEventBody } from './elevenLabsSpeech'
import type { SpokenTextFilter, TypedTextKind, TypingTarget } from './typedText'
import type { ToolCallCollector } from './screenTools'

/**
 * Live screen annotations, like a tutor's pen. While answering, the model marks
 * what it's talking about with silent tags, right after naming the thing:
 *
 *   "Upar right mein Sign in [[30,880,62,960|Sign in]] dabao."
 *   "Ye term [[underline 210,350,240,520|]] dekho, yahan [[note 210,560,240,700|u = 2x+1]] rakho."
 *
 * Kinds: circle (the default when none is given), underline, arrow (points at
 * the box, with the text written at its tail) and note (handwritten text beside
 * the box). Box is [ymin, xmin, ymax, xmax] on the screenshot, each 0-1000
 * (Gemini's native grounding format). The tags are cut out of the text Wiser
 * speaks and sent to the app, which draws each one when the voice reaches it.
 *
 * A 3D model on Wiser's own card is not in the screenshot (the card is on top of their screen), so its parts are
 * pointed at by number instead, "the spark plug [[part 5]]": the card holds that part up when the voice reaches it.
 *
 * Actions (clicks, typing, shortcuts) are native tool calls, not tags: see screenTools.ts.
 */

export type ScreenMarkKind = 'circle' | 'underline' | 'arrow' | 'note'

export interface ScreenMark {
  /** 1-based, in the order the user should use them. */
  index: number
  kind: ScreenMarkKind
  /** Circle label, arrow note or handwritten note; may be empty for underlines. */
  label: string
  /** Fractions of the screenshot, 0..1. */
  box: { top: number; left: number; bottom: number; right: number }
  /** How many characters of the answer are spoken before this mark: lets the app draw it in time with the voice. */
  spokenCharsBefore: number
  /** A mistake or bug: drawn in red instead of marker yellow. */
  tone?: 'mistake'
  /** The box is the Mac's measurement of a thing on the screen map, not the model's estimate: drawn as it is. */
  measured?: true
}

/**
 * Something Wiser does on the user's screen (screenTools.ts); the app runs them in order. `askFirst` is the question
 * the model asks before a step that can't be taken back (sending, paying, deleting): the app waits for their yes.
 */
export type ScreenAction = { askFirst?: string } & (
  | { kind: 'click'; label: string; box: ScreenMark['box']; double: boolean; spokenCharsBefore: number; measured?: true }
  | { kind: 'open-url'; url: string; spokenCharsBefore: number }
  /** Bring the browser tab whose page is called this (or is from there) to the front. */
  | { kind: 'switch-tab'; text: string; spokenCharsBefore: number }
  /** Press the thing on the web page called this, through the page itself (src/main/browserPage.ts). */
  | { kind: 'press-in-page'; text: string; spokenCharsBefore: number }
  | { kind: 'press-control'; text: string; spokenCharsBefore: number }
  | { kind: 'press-on-screen'; text: string; spokenCharsBefore: number }
  /** Find this text in the focused app and leave it selected. */
  | { kind: 'select'; find: string; spokenCharsBefore: number }
  /** A shortcut like "cmd+b"; cmd means Command on macOS and Ctrl elsewhere. */
  | { kind: 'keys'; keys: string; spokenCharsBefore: number }
  /** Plan a tidy of one of the user's folders: the app shows the plan as a card, and moves nothing until they confirm. */
  | { kind: 'organize-folder'; folder: 'downloads' | 'desktop' | 'documents'; spokenCharsBefore: number }
  | { kind: 'open-app'; name: string; target?: string; spokenCharsBefore: number }
  /** Scroll the active page or window in a direction. */
  | { kind: 'scroll'; direction: 'down' | 'up' | 'top' | 'bottom'; amount?: 'page' | 'half' | 'line'; spokenCharsBefore: number }
  /** Open a new tab in the browser, optionally navigating to url. */
  | { kind: 'new-tab'; url?: string; spokenCharsBefore: number }
)

/**
 * Server → app, over the device's WebSocket. `answerId` ties an event to one
 * answer: a newer answer can replace one still arriving, so the app ignores events from answers that aren't the latest.
 */
export type ScreenEvent = { answerId: string } & ScreenEventBody

export type ScreenEventBody =
  | { type: 'answer-start' }
  /** A free device asked for a picture past today's free ones: not drawn, and the app offers Pro. */
  | { type: 'picture-limit'; kind: 'diagram' | 'scene'; limit: number }
  /**
   * Where the answer's first turn spent its time, in ms from the question coming in: waiting for the screenshot, then
   * its map, the model starting (fallbacks included), its first chunk and its turn done (each from asking the model).
   */
  | { type: 'answer-timing'; model: string; screenWaitMs: number; mapWaitMs: number; modelStartedMs: number; firstChunkMs: number | null; modelDoneMs: number; totalMs: number }
  /** What the answer used in tokens, all its steps together (src/tokenUsage.ts), for the log. */
  | { type: 'answer-tokens'; model: string; calls: number; input: number; cachedInput: number; output: number }
  | { type: 'mark'; mark: ScreenMark }
  /** `id` + `isLive`: a picture still being drawn; each newer version (and the finished one) replaces it in place. */
  | { type: 'card'; card: AnswerCard & { id?: string; isLive?: boolean; reference?: CardReference } }
  | { type: 'action'; action: ScreenAction }
  /** Take a new screenshot once the actions sent so far are done: the next step is decided from what the screen shows then. */
  | { type: 'look-again' }
  /** One line about what the user and Wiser just did, for the buddy's memory (kept on their Mac). */
  | { type: 'remember'; note: string }
  /** Save a scrap to the user's local second-brain scrapbook. */
  | { type: 'save-scrap'; category: 'idea' | 'inspo' | 'to-read' | 'to-do' | 'fix' | 'quote'; title: string; note: string; keepVisual: boolean }
  /** Pull up one of the user's locally saved scraps beside the cursor. */
  | { type: 'recall-scrap'; scrapId: string; note?: string }
  /** Show again the last card of one of their past conversations (the app's history). */
  | { type: 'recall-conversation'; conversationId: string; note?: string }
  /** A step of the plan being done is finished (1-based): ticked off on its card. */
  | { type: 'plan-step'; step: number }
  /** Hold up this part (its index in the card's objects) of the 3D model on the card they asked about, when the voice reaches it. */
  | { type: 'card-part'; part: number; label: string; spokenCharsBefore: number }
  /** Text to type at the user's cursor (server/src/typedText.ts), when the voice reaches it. */
  | { type: 'type-text'; text: string; spokenCharsBefore: number; kind: TypedTextKind; target: TypingTarget | null; find?: string; all?: boolean }
  /**
   * A walkthrough's next step: the control to light up on their real screen, which Wiser never presses. `goal` is the
   * question this answer was asked as (the app keeps the first one's as the walkthrough's goal).
   */
  | { type: 'guide-step'; step: GuideStep; goal: string; turn?: number }
  /** The walkthrough is finished: their screen shows what they wanted is done. */
  | { type: 'guide-done'; say: string; turn?: number }
  /** Wiser's voice for this answer, streamed chunks or whole sentences (server/src/elevenLabsStream.ts, elevenLabsSpeech.ts). */
  | SpeechEventBody

/** One step of a walkthrough (guide_step in screenTools.ts), as the app lights it. */
export interface GuideStep {
  /** The control's name as it reads on screen, shown beside the light. */
  label: string
  /** Where it is, in fractions of the screenshot; null when the model named nothing on the screen (the line alone is said). */
  box: { top: number; left: number; bottom: number; right: number } | null
  /** The box is the Mac's own measurement (a thing on the screen map), not the model's estimate. */
  measured?: true
  /** This step's number, from 1. */
  step: number
  /** The model's estimate of how many steps the whole task takes, or null when it gave none. */
  of: number | null
  /** The control sends, pays, publishes or deletes: lit in red, and never handed over with "Do it for me". */
  caution?: true
  /** A walkthrough was going on and they asked about something else: this step starts a new one. */
  newTask?: true
  /** The control the model expects next, as it will read once this step is done: the app lights it from its own map of the new screen, before the next answer. */
  then?: string
}

export const MAX_MARKS_PER_ANSWER = 5
/** Strokes from one annotate_screen call are drawn one after another, about 0.7 s apart at the voice's pace. */
const ANNOTATION_STAGGER_CHARS = 10

/**
 * Words from the spoken sentence that weaker models sometimes circle as if they
 * were on screen ("pehle", "ko", "mein"). A label made only of these is not a
 * thing on the screen, so the mark is dropped.
 */
const SPOKEN_FILLER_WORDS = new Set(
  'pehle phir fir ko ke ki ka mein me se hai hain tha diya diye kar karo karke karna dete hain dekho dekh yahan yaha wahan isko isme iska iski uska ye yeh wo woh aur bhi to toh ab chala chalao lagao lo de do hi na here there this that it'.split(' ')
)
/** A mark covering mostly the same area as an earlier one is a repeat. */
const DUPLICATE_OVERLAP = 0.6
/**
 * Words a sentence can't end on. One right before a tag means the model put the thing's name inside the tag
 * ("It's about [[circle …|The Halden Canal]], which…") instead of saying it, so the voice would say "It's about, which".
 */
const DANGLING_WORD =
  /(?:^|[\s,;:])(?:about|of|to|in|on|at|for|with|by|from|and|or|but|that|which|who|is|are|was|were|called|named|like|as|than|the|a|an|this|these|those|its|their|ka|ki|ke|ko|se|mein|par|pe|ye|yeh|wo|woh)\s*$/i
/**
 * A label that is part of a sentence, not a name on screen: four words or more, two of them the little words
 * a sentence is held together by ("jo upper valley ke grain farms ko Marrow se jodta hai"). Hinglish answers
 * slip whole clauses into circles this way, and the voice is left saying "Yeh page ke bare mein hai, aur."
 */
function isClause(label: string): boolean {
  const words = label.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean)
  return words.length >= 4 && words.filter((word) => SPOKEN_FILLER_WORDS.has(word)).length >= 2
}
/** How much of the sentence so far to look through for a name that is already there. */
const RECENT_SPOKEN_CHARACTERS = 80

/** [[kind box|label]]; models sometimes write it <<kind box|label>>, borrowing the typing tags' brackets. */
const MARK_TAG_PATTERN =
  /(?:\[\[|<<)\s*(?:(circle|underline|arrow|note)\s+)?(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\|([^\]>]{0,80})(?:\]\]|>>)/i
/** [[kind #12|label]]: a thing on the screen map by its number; its measured box is looked up (screenMap.ts). */
const MARK_ITEM_TAG_PATTERN = /(?:\[\[|<<)\s*(?:(circle|underline|arrow|note)\s+)?#(\d{1,4})\s*\|([^\]>]{0,80})(?:\]\]|>>)/i

/** [[part N|label]]: part N (1-based) of the 3D model on the card the question is about. */
const PART_TAG_PATTERN = /(?:\[\[|<<)\s*part\s+(\d{1,3})\s*(?:\|([^\]>]{0,80}))?(?:\]\]|>>)/i

/** A part tag as a mark-like reading, for the name it may stand in for in the sentence. */
function readPartTag(tag: string): { part: number; label: string } | null {
  const byPart = PART_TAG_PATTERN.exec(tag)
  return byPart ? { part: Number(byPart[1]), label: (byPart[2] ?? '').trim() } : null
}

/** The 3D model on the card the question is about: how many parts it has, and where a pointed-at one goes. */
export interface CardParts {
  count: number
  onPart: (part: { part: number; label: string; spokenCharsBefore: number }) => void
}

/** A mark tag's parts, whichever way it names the place. */
function readTag(tag: string): { kind: ScreenMarkKind; label: string; box: ScreenMark['box'] | null; item: number | null } | null {
  const byItem = MARK_ITEM_TAG_PATTERN.exec(tag)
  if (byItem) return { kind: (byItem[1]?.toLowerCase() ?? 'circle') as ScreenMarkKind, label: (byItem[3] ?? '').trim(), box: null, item: Number(byItem[2]) }
  const byBox = MARK_TAG_PATTERN.exec(tag)
  if (!byBox) return null
  const [top, left, bottom, right] = byBox.slice(2, 6).map((value) => Math.min(1, Math.max(0, Number(value) / 1000))) as [number, number, number, number]
  const box = bottom > top && right > left ? { top, left, bottom, right } : null
  return { kind: (byBox[1]?.toLowerCase() ?? 'circle') as ScreenMarkKind, label: (byBox[6] ?? '').trim(), box, item: null }
}

/** "[[show_card|…" or "<<click …": a tool's name where a mark's kind would be, so the model wrote a call as text. */
const WRITTEN_TOOL_CALL =
  /^(?:\[\[|<<)\s*(?:show_card|annotate_screen|propose_plan|click|type_text|replace_text|select_text|press_keys|write_code|open_url|open_app|organize_folder|step_done|save_scrap|recall_scrap)\b/i
/** How long to hold a written tool call while waiting for its end; past this it's dropped, never spoken. */
const MAX_WRITTEN_TOOL_CALL_LENGTH = 8_000
/** Where a tag opens, and how it closes. */
const TAG_BRACKETS = [
  ['[[', ']]'],
  ['<<', '>>']
] as const
/** A tag longer than this isn't one of ours; speak it as text rather than hold the stream. */
const MAX_TAG_LENGTH = 120

/**
 * Splits streamed text into what to speak and the marks inside it. Text is fed
 * in arbitrary chunks, so a tag can arrive split across several of them; a
 * possible tag start is held back until it completes.
 */
export class ScreenMarkExtractor implements SpokenTextFilter {
  private heldText = ''
  private marksFound = 0
  private markedBoxes: Array<Pick<ScreenMark, 'kind' | 'box'>> = []
  /**
   * A trailing space is held until the next chunk: a removed tag can leave
   * "Q15 " in one chunk and ", the" in the next, which would be spoken "Q15 , the".
   */
  private hasPendingSpace = false
  private spokenCharacterCount = 0
  /** The end of what has been spoken, to see what a tag stands in for. */
  private recentSpoken = ''

  constructor(
    private readonly onMark: (mark: ScreenMark) => void,
    /** The measured box of thing #n on the screen map, for tags that name a thing by its number. */
    private readonly boxOfItem: (id: number) => ScreenMark['box'] | null = () => null,
    /** A 3D model on the card asked about, whose parts [[part N]] points at; without one, those tags are dropped. */
    private readonly cardParts: CardParts | null = null
  ) {}

  /** Returns the text that is safe to speak now. */
  push(text: string): string {
    this.heldText += text
    let spokenText = ''

    while (this.heldText) {
      const openings = TAG_BRACKETS.map(([open, close]) => ({ start: this.heldText.indexOf(open), close })).filter(({ start }) => start !== -1)
      const opening = openings.sort((first, second) => first.start - second.start)[0]
      if (!opening) {
        // A lone trailing "[" or "<" may be the first half of a tag.
        const keepsTrailingBracket = this.heldText.endsWith('[') || this.heldText.endsWith('<')
        spokenText += keepsTrailingBracket ? this.heldText.slice(0, -1) : this.heldText
        this.heldText = keepsTrailingBracket ? this.heldText.slice(-1) : ''
        break
      }

      const tagStart = opening.start
      spokenText += this.heldText.slice(0, tagStart)
      this.heldText = this.heldText.slice(tagStart)
      const tagEnd = this.heldText.indexOf(opening.close)
      // A tool call written out as text ("[[show_card|{kind: …}]]") is never spoken, however long it runs.
      const isWrittenToolCall = WRITTEN_TOOL_CALL.test(this.heldText)
      if (isWrittenToolCall && tagEnd !== -1) {
        console.log('chat: model wrote a tool call as text; not spoken')
        this.heldText = this.heldText.slice(tagEnd + 2)
        continue
      }
      if (tagEnd === -1) {
        if (this.heldText.length <= (isWrittenToolCall ? MAX_WRITTEN_TOOL_CALL_LENGTH : MAX_TAG_LENGTH)) break
        if (isWrittenToolCall) {
          this.heldText = ''
          break
        }
        // Not a tag after all.
        spokenText += this.heldText.slice(0, 2)
        this.heldText = this.heldText.slice(2)
        continue
      }

      const tag = this.heldText.slice(0, tagEnd + 2)
      // A name the model left in the tag is said, so the sentence isn't left with a hole in it.
      const leftOut = this.nameLeftOutOf(tag, this.recentSpoken + spokenText)
      if (leftOut) spokenText += `${(spokenText ? !/\s$/.test(spokenText) : !this.hasPendingSpace) ? ' ' : ''}${leftOut}`
      // A clause in the label was meant to be said, not written on their screen: the circle goes up bare.
      this.handleTag(leftOut && isClause(leftOut) ? tag.replace(/\|[^\]>]*((?:\]\]|>>))$/, '|$1') : tag, this.spokenCharacterCount + spokenText.length)
      this.heldText = this.heldText.slice(tagEnd + 2)
    }

    return this.spoken(spokenText)
  }

  /** End of the answer: whatever is still held back is plain text. */
  flush(): string {
    const remainingText = this.heldText.startsWith('[[') || this.heldText.startsWith('<<') ? '' : this.heldText
    this.heldText = ''
    return this.spoken(remainingText)
  }

  private spoken(text: string): string {
    let tidyText = tidySpacing(text)
    if (!tidyText) return ''
    if (this.hasPendingSpace) {
      tidyText = tidyText.replace(/^ +/, '')
      if (tidyText && !/^[.,!?।;:]/.test(tidyText)) tidyText = ` ${tidyText}`
      this.hasPendingSpace = tidyText === ''
    }
    if (tidyText.endsWith(' ')) {
      tidyText = tidyText.trimEnd()
      this.hasPendingSpace = true
    }
    this.spokenCharacterCount += tidyText.length
    this.recentSpoken = (this.recentSpoken + tidyText).slice(-RECENT_SPOKEN_CHARACTERS)
    return tidyText
  }

  /**
   * The label of a circle or underline when the sentence breaks off before the tag and doesn't say it
   * afterwards: the words it stands in for. Notes and arrows carry text of their own, never part of the sentence.
   */
  private nameLeftOutOf(tag: string, spokenSoFar: string): string {
    const part = readPartTag(tag)
    const match = part ? { kind: 'circle' as const, label: part.label } : readTag(tag)
    const kind = match?.kind ?? 'circle'
    const label = match?.label ?? ''
    if (!match || (kind !== 'circle' && kind !== 'underline') || !label || !(DANGLING_WORD.test(spokenSoFar) || isClause(label))) return ''
    const labelWords = label.toLowerCase().split(/[^a-z]+/).filter(Boolean)
    if (labelWords.length > 0 && labelWords.every((word) => SPOKEN_FILLER_WORDS.has(word))) return ''
    // "Sign in [[…|Sign in]]": the name is already said, only the word before happens to be one a sentence can't end on.
    return spokenSoFar.toLowerCase().includes(label.toLowerCase()) ? '' : label
  }

  /**
   * Strokes from the annotate_screen tool: drawn from where the voice is now, one after another.
   * A drawing that arrives before any words waits for the voice that explains it.
   */
  addAnnotations(marks: Array<Pick<ScreenMark, 'kind' | 'label' | 'box' | 'tone' | 'measured'>>): void {
    let strokesDrawn = 0
    for (const mark of marks) {
      if (this.addMark({ ...mark, spokenCharsBefore: this.spokenCharacterCount + strokesDrawn * ANNOTATION_STAGGER_CHARS })) strokesDrawn += 1
    }
  }

  private handleTag(tag: string, spokenCharsBefore: number): void {
    const part = readPartTag(tag)
    if (part) {
      // A part of the model on the card, never a place on the screen; one that isn't on the model is dropped.
      if (this.cardParts && part.part >= 1 && part.part <= this.cardParts.count) this.cardParts.onPart({ part: part.part - 1, label: part.label, spokenCharsBefore })
      return
    }
    const match = readTag(tag)
    // Malformed tags, and numbers that aren't on the map, are dropped silently: never read coordinates aloud.
    if (!match) return
    const measured = match.item !== null ? this.boxOfItem(match.item) : null
    const box = measured ?? match.box
    if (!box) return
    this.addMark({ kind: match.kind, label: match.label, box, spokenCharsBefore, ...(measured ? { measured: true as const } : {}) })
  }

  /** Every mark, from a tag or the tool, passes the same checks and shares one numbering. Returns whether it's drawn. */
  private addMark(mark: Omit<ScreenMark, 'index'>): boolean {
    if (this.marksFound >= MAX_MARKS_PER_ANSWER) return false
    const labelWords = mark.label.toLowerCase().split(/[^a-z]+/).filter(Boolean)
    if (labelWords.length > 0 && labelWords.every((word) => SPOKEN_FILLER_WORDS.has(word))) return false
    // A note or arrow can sit on the same thing as a circle; only the same kind twice is a repeat.
    if (this.markedBoxes.some((marked) => marked.kind === mark.kind && overlapFraction(mark.box, marked.box) > DUPLICATE_OVERLAP)) return false

    this.marksFound += 1
    this.markedBoxes.push({ kind: mark.kind, box: mark.box })
    this.onMark({ index: this.marksFound, ...mark })
    return true
  }
}

/** Shared area as a fraction of the smaller box: 1 when one sits inside the other. */
function overlapFraction(first: ScreenMark['box'], second: ScreenMark['box']): number {
  const width = Math.min(first.right, second.right) - Math.max(first.left, second.left)
  const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
  if (width <= 0 || height <= 0) return 0
  const area = (box: ScreenMark['box']): number => (box.right - box.left) * (box.bottom - box.top)
  return (width * height) / Math.min(area(first), area(second))
}

/** Removing a tag leaves "button  dabao" or "button ." behind. */
function tidySpacing(text: string): string {
  return text.replace(/ {2,}/g, ' ').replace(/ ([.,!?।])/g, '$1')
}

/**
 * Rewrites an OpenAI-style SSE stream: silent tags (marks, typed text) are cut
 * out of every content delta before it is spoken. Anything held back at the end is released with the
 * final chunk.
 */
/**
 * With `round`, the stream is one model turn of an answer that may have more: its end ([DONE], the
 * finish reason) is held back for the caller to send, and the turn's raw text is kept in `round.text`.
 */
export function stripSilentTagsFromChatStream(
  extractor: SpokenTextFilter,
  toolCalls?: ToolCallCollector,
  round?: { text: string }
): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let pendingSse = ''

  const rewriteEvent = (sseEvent: string): string => {
    const dataPrefix = 'data: '
    if (sseEvent === 'data: [DONE]') return round ? '' : sseEvent
    if (!sseEvent.startsWith(dataPrefix)) return sseEvent
    try {
      const chunk = JSON.parse(sseEvent.slice(dataPrefix.length)) as {
        choices?: Array<{ delta?: { content?: string | null; tool_calls?: unknown[] }; finish_reason?: string | null }>
      }
      const choice = chunk.choices?.[0]
      if (!choice) return sseEvent
      // Actions are handed to the app as they complete; whoever reads the stream only gets the words.
      if (choice.delta?.tool_calls) {
        toolCalls?.push(choice.delta.tool_calls as Parameters<ToolCallCollector['push']>[0])
        delete choice.delta.tool_calls
      }
      if (choice.finish_reason) toolCalls?.flush()
      if (choice.finish_reason === 'tool_calls') choice.finish_reason = 'stop'
      if (round) choice.finish_reason = null
      if (!choice.delta) return round ? '' : dataPrefix + JSON.stringify(chunk)
      if (round && typeof choice.delta.content === 'string') round.text += choice.delta.content
      let content = typeof choice.delta.content === 'string' ? extractor.push(choice.delta.content) : ''
      if (choice.finish_reason) content += extractor.flush()
      if (typeof choice.delta.content === 'string' || content) choice.delta.content = content
      return dataPrefix + JSON.stringify(chunk)
    } catch {
      return sseEvent
    }
  }

  return new TransformStream({
    transform(bytes, controller) {
      pendingSse += decoder.decode(bytes, { stream: true })
      const completeEvents = pendingSse.split('\n\n')
      pendingSse = completeEvents.pop() ?? ''
      for (const sseEvent of completeEvents) {
        const rewritten = rewriteEvent(sseEvent.trim())
        if (rewritten) controller.enqueue(encoder.encode(`${rewritten}\n\n`))
      }
    },
    flush(controller) {
      const rewritten = pendingSse.trim() ? rewriteEvent(pendingSse.trim()) : ''
      if (rewritten) controller.enqueue(encoder.encode(`${rewritten}\n\n`))
      // A stream that ended without a finish reason: the last call is still complete.
      toolCalls?.flush()
    }
  })
}
