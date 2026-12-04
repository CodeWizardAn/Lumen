import { DurableObject } from 'cloudflare:workers'
import type { AnswerCard } from './answerCards'
import type { BuddyContext, ConversationSummary, ScrapSummary } from './buddyContext'
import { conversationAfterScreenExpires, liveTurns, type ConversationTurn } from './conversationMemory'
import type { ScreenEvent } from './screenMarks'

/** Screenshots are only useful for the question being asked right now. */
export const SCREENSHOT_LIFETIME_MS = 2 * 60 * 1000
/** Durable Object storage deletes at most this many keys in one call. */
const MAX_KEYS_PER_DELETE = 128

export interface StoredImage {
  base64Data: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
  capturedAtMs: number
}

/** A sharp crop around the cursor from the same capture, so small text stays readable. */
export interface StoredCloseUp extends StoredImage {
  /** Where the crop sits in the full screenshot, as fractions 0..1. */
  region: { left: number; top: number; right: number; bottom: number }
  /** Set when the crop is of what they circled with the pen (circle to ask): that thing's box in the full screenshot, fractions 0..1. */
  circled?: { left: number; top: number; right: number; bottom: number }
}

export interface StoredScreenshot extends StoredImage {
  closeUp: StoredCloseUp | null
  /** What they circled, kept even when the close-up image isn't sent (a small backup model): their question is about it. */
  circled: StoredCloseUp['circled'] | null
}

export type ScreenshotPart = 'full' | 'close-up' | 'context' | 'circle'

/** The window a question was asked from, and what's behind its pixels (src/main/targetAnchor.ts). */
export interface WindowContext {
  appName: string
  windowTitle: string | null
  groundTruth: { kind: 'file' | 'terminal' | 'text'; label: string; text: string } | null
  /** What they had selected in that window when they asked: what "this" means in "change this to Tuesday". */
  selection?: string
  /** Sent instead of a screenshot when Wiser looks again while they're in another app: the file as it is now. */
  away?: boolean
  /** Other windows on screen beside it (split screen), nearest first; at most one has its file or terminal output. */
  openTabs?: string[]
  otherWindows?: Array<{ appName: string; title: string; side: string; groundTruth: WindowContext['groundTruth'] }>
}

const LATEST_SCREENSHOT_KEY = 'latest'
const LATEST_CLOSE_UP_KEY = 'close-up'
const VOICE_KEY = 'voice'
const CONVERSATION_KEY = 'conversation'
const BUDDY_CONTEXT_KEY = 'buddy-context'
/** One line for every scrap they have saved; replaced whenever the app sends a new one (look_through_saves). */
const SCRAP_INDEX_KEY = 'scrap-index'
/** Their past conversations, one summary each (buddyContext.ts ConversationSummary), kept like the scrap index. */
const CONVERSATION_INDEX_KEY = 'conversation-index'
const WINDOW_CONTEXT_KEY = 'window-context'
const LAST_CARD_KEY = 'last-card'
const ACTION_OUTCOMES_KEY = 'action-outcomes'
const SCREEN_MAP_KEY = 'screen-map'
/** More than any one answer's chain of steps, so a runaway cannot grow the storage. */
const MAX_KEPT_OUTCOMES = 24

/** What the app made of one action: the tool it came from, whether it worked, and what it could see if not. */
export interface ActionOutcome {
  tool: string
  ok: boolean
  /** The app's own words, already safe to read out: "nothing called that; it can see: Share, Export". */
  detail?: string
  /**
   * declined: they said no when asked first, so it was not done and must not be tried another way.
   * unconfirmed: it was pressed, but the window looked the same afterwards, so it may or may not have taken.
   */
  kind?: 'declined' | 'unconfirmed'
}

interface StoredActionOutcomes {
  answerId: string
  outcomes: ActionOutcome[]
}
/**
 * Everything on the screen the Mac could name, numbered, with exactly where each is (src/main/screenMap.ts): the
 * model names a thing by its number and its measured box is used, never a guess from the picture.
 */
export interface StoredScreenMap {
  /** Each numbered thing's box, as fractions 0..1 of the screenshot, like a mark's. */
  items: Array<{ id: number; box: { top: number; left: number; bottom: number; right: number }; name?: string }>
  /** The list as the model reads it: "#12 control button "Submit" at 49%,13%". */
  text: string
  savedAtMs: number
}

/** Direct-mode memory: enough turns for "next?" and "I didn't get it", not a transcript. */
const MAX_CONVERSATION_TURNS = 20

export type { ConversationTurn } from './conversationMemory'
/** A close-up belongs with the full screenshot uploaded within this long of it. */
const SAME_CAPTURE_WINDOW_MS = 15_000

/**
 * Holds the latest screenshot for one Wiser install (one Durable Object per
 * device id), and relays live screen marks to that install's app. Deletes the
 * screenshot after two minutes: Wiser promises users their screen isn't kept.
 */
export class ScreenStore extends DurableObject {
  /**
   * Set when the app says a new screenshot is on its way. Kept in memory only:
   * if this object is evicted in between, the question just uses what's stored.
   */
  private pendingCapture: { sinceMs: number; expectedParts: number; receivedParts: Set<ScreenshotPart>; isCircleExpected?: boolean } | null = null
  private pendingScreenshotWaiters: Array<() => void> = []
  private screenMapWaiters: Array<() => void> = []

  /** Called at push-to-talk press, before the (slower) image uploads start. */
  async markScreenshotPending(expectedParts: number, voice: string | null = null): Promise<void> {
    this.pendingCapture = { sinceMs: Date.now(), expectedParts, receivedParts: new Set() }
    // The English voice picked in the app; sent with every press, so clearing it with the screenshot is fine.
    if (voice) await this.ctx.storage.put(VOICE_KEY, voice)
    // The last question's close-up and window must never be paired with this capture.
    // …nor the last capture's map: its numbers point at the screen as it was then.
    await this.ctx.storage.delete([LATEST_CLOSE_UP_KEY, WINDOW_CONTEXT_KEY, SCREEN_MAP_KEY])
  }

  /** The map of the capture just taken; it's built while they speak, so it can follow the screenshot by a moment. */
  async saveScreenMap(map: Omit<StoredScreenMap, 'savedAtMs'>): Promise<void> {
    await this.ctx.storage.put<StoredScreenMap>(SCREEN_MAP_KEY, { ...map, savedAtMs: Date.now() })
    await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
    for (const wakeWaiter of this.screenMapWaiters.splice(0)) wakeWaiter()
  }

  /** The current capture's map, waiting up to `maxWaitMs` for it if it hasn't come yet; null without one. */
  async readScreenMap(maxWaitMs: number): Promise<StoredScreenMap | null> {
    const stored = await this.ctx.storage.get<StoredScreenMap>(SCREEN_MAP_KEY)
    if (stored || maxWaitMs <= 0) return stored ?? null
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, maxWaitMs)
      this.screenMapWaiters.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
    return (await this.ctx.storage.get<StoredScreenMap>(SCREEN_MAP_KEY)) ?? null
  }

  async saveScreenshotPart(part: ScreenshotPart, image: StoredImage | StoredCloseUp): Promise<void> {
    // The crop of what they circled can land before the cursor close-up that was sent at the key press: it keeps its place.
    if (part === 'close-up') {
      const existing = await this.ctx.storage.get<StoredCloseUp>(LATEST_CLOSE_UP_KEY)
      if (existing?.circled) {
        this.notePartReceived(part)
        return
      }
    }
    await this.ctx.storage.put(part === 'full' ? LATEST_SCREENSHOT_KEY : LATEST_CLOSE_UP_KEY, image)
    await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
    this.notePartReceived(part)
  }

  /**
   * The app says they have started circling something: the question waits for the crop of it, which
   * follows in a moment (or for a "nothing circled after all"). Safe to say twice, once per stroke.
   */
  expectCircle(): void {
    const pending = this.pendingCapture
    if (!pending) {
      this.pendingCapture = { sinceMs: Date.now(), expectedParts: 1, receivedParts: new Set(), isCircleExpected: true }
      return
    }
    if (pending.isCircleExpected) {
      // A second stroke replaces the first: the newer crop is awaited.
      pending.receivedParts.delete('circle')
      return
    }
    pending.expectedParts += 1
    pending.isCircleExpected = true
  }

  /** The sharp crop of what they circled, which takes the close-up's place for this question. */
  async saveCircledCloseUp(image: StoredCloseUp & Required<Pick<StoredCloseUp, 'circled'>>): Promise<void> {
    await this.ctx.storage.put(LATEST_CLOSE_UP_KEY, image)
    await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
    this.notePartReceived('circle')
  }

  /** The stroke came to nothing (a click, too small): the question needn't wait any longer. */
  skipCircle(): void {
    this.notePartReceived('circle')
  }

  /** The window the question came from, as one part of the capture. */
  async saveWindowContext(windowContext: WindowContext | null): Promise<void> {
    if (windowContext) await this.ctx.storage.put(WINDOW_CONTEXT_KEY, windowContext)
    await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
    this.notePartReceived('context')
  }

  async readWindowContext(): Promise<WindowContext | null> {
    return (await this.ctx.storage.get<WindowContext>(WINDOW_CONTEXT_KEY)) ?? null
  }

  /**
   * What really happened when the app ran an action.
   *
   * Every tool used to be answered with one optimistic sentence saying it was done, because nothing came
   * back from the app. A press that found nothing was reported to the model as a success, so it believed two
   * failed presses had worked and never tried a third way — the user watched it give up with routes left. The
   * app knows the truth, and the name it could not find, and what the window or page could see instead; this
   * carries that back so the next round is decided on it.
   */
  async saveActionOutcomes(answerId: string, outcomes: readonly ActionOutcome[]): Promise<void> {
    if (!outcomes.length) return
    const kept = (await this.ctx.storage.get<StoredActionOutcomes>(ACTION_OUTCOMES_KEY))?.answerId === answerId
      ? ((await this.ctx.storage.get<StoredActionOutcomes>(ACTION_OUTCOMES_KEY))?.outcomes ?? [])
      : []
    await this.ctx.storage.put<StoredActionOutcomes>(ACTION_OUTCOMES_KEY, { answerId, outcomes: [...kept, ...outcomes].slice(-MAX_KEPT_OUTCOMES) })
    await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
    // A step that didn't happen stops the steps after it, so no fresh screenshot is coming: whoever is waiting for
    // one is woken now with the miss, instead of after the full wait.
    if (outcomes.some((outcome) => !outcome.ok)) {
      this.pendingCapture = null
      for (const wakeWaiter of this.pendingScreenshotWaiters.splice(0)) wakeWaiter()
    }
  }

  /** Whether a step of this answer has already been reported as not done (a miss, or they said no). */
  async hasMissedAction(answerId: string): Promise<boolean> {
    const stored = await this.ctx.storage.get<StoredActionOutcomes>(ACTION_OUTCOMES_KEY)
    return stored?.answerId === answerId && stored.outcomes.some((outcome) => !outcome.ok)
  }

  /** The outcomes reported for this answer, and they are taken: a later round must not read them twice. */
  async takeActionOutcomes(answerId: string): Promise<ActionOutcome[]> {
    const stored = await this.ctx.storage.get<StoredActionOutcomes>(ACTION_OUTCOMES_KEY)
    if (!stored || stored.answerId !== answerId) return []
    await this.ctx.storage.delete(ACTION_OUTCOMES_KEY)
    return stored.outcomes
  }

  private notePartReceived(part: ScreenshotPart): void {
    // Wake waiting questions once every part of the pending capture is here.
    this.pendingCapture?.receivedParts.add(part)
    if (!this.pendingCapture || this.pendingCapture.receivedParts.size >= this.pendingCapture.expectedParts) {
      this.pendingCapture = null
      for (const wakeWaiter of this.pendingScreenshotWaiters.splice(0)) wakeWaiter()
    }
  }

  /**
   * On slow connections the question can reach us before the screenshot taken
   * at press time does. Answering with the previous screenshot describes the
   * wrong screen, so wait up to `maxWaitMs` for the pending one to land.
   */
  /**
   * The conversation is kept here, while it is open: what decides whether an old turn is still part of it is its
   * own age (conversationMemory.ts), and the alarm lets it go once it has lapsed (alarm()).
   */
  async readConversation(): Promise<ConversationTurn[]> {
    const stored = (await this.ctx.storage.get<ConversationTurn[]>(CONVERSATION_KEY)) ?? []
    const live = liveTurns(stored, Date.now())
    if (live.length !== stored.length) {
      console.log(`conversation: ${stored.length - live.length} of ${stored.length} turns were too old to be this question's context`)
      // Dropped for good, not just for this answer: nothing is gained by asking the same question again in
      // a minute, and leaving them there would have the next question re-decide it.
      if (live.length === 0) await this.ctx.storage.delete(CONVERSATION_KEY)
      else await this.ctx.storage.put(CONVERSATION_KEY, live)
    }
    return live
  }

  /** A question on another subject: the conversation before it is let go, and these turns begin the next one. */
  async startConversation(turns: ConversationTurn[]): Promise<void> {
    const saidAtMs = Date.now()
    await this.ctx.storage.put(CONVERSATION_KEY, turns.map((turn) => ({ ...turn, atMs: turn.atMs ?? saidAtMs })).slice(-MAX_CONVERSATION_TURNS))
  }

  async addToConversation(turns: ConversationTurn[]): Promise<void> {
    const saidAtMs = Date.now()
    const stamped = turns.map((turn) => ({ ...turn, atMs: turn.atMs ?? saidAtMs }))
    const conversation = [...(await this.readConversation()), ...stamped].slice(-MAX_CONVERSATION_TURNS)
    await this.ctx.storage.put(CONVERSATION_KEY, conversation)
  }

  /** The card or picture just shown, so a spoken follow-up can work on it; cleared with the screenshot. */
  async rememberCard(card: AnswerCard): Promise<void> {
    await this.ctx.storage.put(LAST_CARD_KEY, { card, shownAtMs: Date.now() })
    // Normally the screenshot's alarm is already set; never keep a card without one.
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SCREENSHOT_LIFETIME_MS)
  }

  /** The card shown within the last `maxAgeMs`, if any. */
  async readRememberedCard(maxAgeMs: number): Promise<AnswerCard | null> {
    const remembered = await this.ctx.storage.get<{ card: AnswerCard; shownAtMs: number }>(LAST_CARD_KEY)
    return remembered && Date.now() - remembered.shownAtMs < maxAgeMs ? remembered.card : null
  }

  /** Who the buddy is and what it knows about the user; sent with each press, cleared with the screenshot. */
  async saveBuddyContext(buddyContext: BuddyContext): Promise<void> {
    await this.ctx.storage.put(BUDDY_CONTEXT_KEY, buddyContext)
  }

  async saveScrapIndex(index: ScrapSummary[]): Promise<void> {
    await this.ctx.storage.put(SCRAP_INDEX_KEY, index)
  }

  async readScrapIndex(): Promise<ScrapSummary[] | null> {
    return (await this.ctx.storage.get<ScrapSummary[]>(SCRAP_INDEX_KEY)) ?? null
  }

  /** An empty list is how the app says to forget them (they turned remembering conversations off). */
  async saveConversationIndex(index: ConversationSummary[]): Promise<void> {
    if (index.length === 0) await this.ctx.storage.delete(CONVERSATION_INDEX_KEY)
    else await this.ctx.storage.put(CONVERSATION_INDEX_KEY, index)
  }

  async readConversationIndex(): Promise<ConversationSummary[] | null> {
    return (await this.ctx.storage.get<ConversationSummary[]>(CONVERSATION_INDEX_KEY)) ?? null
  }

  async readBuddyContext(): Promise<BuddyContext | null> {
    return (await this.ctx.storage.get<BuddyContext>(BUDDY_CONTEXT_KEY)) ?? null
  }

  async readVoice(): Promise<string | null> {
    return (await this.ctx.storage.get<string>(VOICE_KEY)) ?? null
  }

  async readFreshScreenshot(maxWaitMs: number): Promise<StoredScreenshot | null> {
    const pendingSinceMs = this.pendingCapture?.sinceMs ?? null
    if (pendingSinceMs !== null && Date.now() - pendingSinceMs < SCREENSHOT_LIFETIME_MS) {
      await new Promise<void>((resolve) => {
        const giveUpTimer = setTimeout(resolve, maxWaitMs)
        this.pendingScreenshotWaiters.push(() => {
          clearTimeout(giveUpTimer)
          resolve()
        })
      })
    }

    const screenshot = await this.ctx.storage.get<StoredImage>(LATEST_SCREENSHOT_KEY)
    if (!screenshot || Date.now() - screenshot.capturedAtMs > SCREENSHOT_LIFETIME_MS) return null
    const closeUp = (await this.ctx.storage.get<StoredCloseUp>(LATEST_CLOSE_UP_KEY)) ?? null
    // A circled crop belongs to this question however long they held the key before drawing (each key press clears the last one).
    const isSameCapture = closeUp !== null && (Boolean(closeUp.circled) || Math.abs(closeUp.capturedAtMs - screenshot.capturedAtMs) < SAME_CAPTURE_WINDOW_MS)
    return { ...screenshot, closeUp: isSameCapture ? closeUp : null, circled: isSameCapture ? (closeUp?.circled ?? null) : null }
  }

  /**
   * The app keeps a WebSocket open here while a call is active, to receive
   * live screen marks. Hibernatable: an idle socket costs nothing.
   */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('expected a WebSocket', { status: 426 })
    const [appSocket, serverSocket] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    this.ctx.acceptWebSocket(serverSocket)
    return new Response(null, { status: 101, webSocket: appSocket })
  }

  publishScreenEvent(screenEvent: ScreenEvent): void {
    const message = JSON.stringify(screenEvent)
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message)
      } catch {
        // A socket that just closed; the app reconnects on its next press.
      }
    }
  }

  // The app only sends keep-alive pings; nothing to do with them.
  async webSocketMessage(): Promise<void> {}

  async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    // 1005, 1006 and 1015 only describe how a socket went away (no code, dropped, failed handshake); none can be sent back.
    const describesOnly = code === 1005 || code === 1006 || code === 1015
    try {
      socket.close(describesOnly ? 1000 : code, reason)
    } catch {
      // Already closed from the other side.
    }
  }

  /**
   * Two minutes after the last press: everything of their screen goes (screenshots, the window's text, the map, who
   * they are). This used to delete everything, the conversation too, so a pause of two minutes made Wiser forget what
   * it had just said and shown (the LeetCode picture, 26 Nov). What was said now stays while the conversation is
   * open (conversationMemory.ts) and goes when it ends; the list of their saves stays (they send it, and replace it).
   */
  async alarm(): Promise<void> {
    const kept = new Set([CONVERSATION_KEY, LAST_CARD_KEY, SCRAP_INDEX_KEY, CONVERSATION_INDEX_KEY])
    const stored = await this.ctx.storage.list()
    const screenKeys = [...stored.keys()].filter((key) => !kept.has(key))
    for (let start = 0; start < screenKeys.length; start += MAX_KEYS_PER_DELETE) await this.ctx.storage.delete(screenKeys.slice(start, start + MAX_KEYS_PER_DELETE))
    const { keepTurns, keepCard, checkAgainAtMs } = conversationAfterScreenExpires(
      (stored.get(CONVERSATION_KEY) as ConversationTurn[] | undefined) ?? [],
      stored.get(LAST_CARD_KEY) as { shownAtMs: number } | undefined,
      Date.now()
    )
    if (!keepTurns) await this.ctx.storage.delete(CONVERSATION_KEY)
    if (!keepCard) await this.ctx.storage.delete(LAST_CARD_KEY)
    // Back once the conversation has gone quiet long enough to be over, to let it go.
    if (checkAgainAtMs !== null) await this.ctx.storage.setAlarm(checkAgainAtMs)
  }
}
