import type { AnswerCard } from '../shared/ipc'
import type { ScrapCategory } from '../shared/scraps'
import { getWiserServerUrl } from './wiserServer'

/** Something the AI pointed at while answering (server/src/screenMarks.ts). */
/** A tutor's pen strokes: see server/src/screenMarks.ts. */
export type ScreenMarkKind = 'circle' | 'underline' | 'arrow' | 'note'

export interface ScreenMark {
  /** 1-based, in the order the user should use them. */
  index: number
  kind: ScreenMarkKind
  /** Circle label, arrow note or handwritten note; may be empty for underlines. */
  label: string
  /** Fractions of the screenshot, 0..1. */
  box: { top: number; left: number; bottom: number; right: number }
  /** Characters of the answer spoken before this mark, to draw it in time with the voice. */
  spokenCharsBefore: number
  /** A mistake or bug: drawn in red. */
  tone?: 'mistake'
  /** The box is the Mac's own measurement (a thing on the screen map, src/main/screenMap.ts), not the model's estimate. */
  measured?: true
}

/**
 * Something Wiser does on screen (server/src/screenTools.ts); run in order with typing. `askFirst` is the model's
 * question before a step that can't be taken back: nothing runs until they say yes.
 */
export type ScreenAction = { askFirst?: string } & (
  | { kind: 'click'; label: string; box: ScreenBox; double?: boolean; spokenCharsBefore: number; measured?: true }
  | { kind: 'open-url'; url: string; spokenCharsBefore: number }
  /** Bring the browser tab whose page is called this (or is from there) to the front. */
  | { kind: 'switch-tab'; text: string; spokenCharsBefore: number }
  /** Press what the page calls this, asking the page itself rather than aiming at a picture of it. */
  | { kind: 'press-in-page'; text: string; spokenCharsBefore: number }
  /** Press what the app itself calls this (a toolbar button, a tab, a menu item), asking the app for it. */
  | { kind: 'press-control'; text: string; spokenCharsBefore: number }
  /** Press where these words are written on screen, macOS having read the picture and measured them. */
  | { kind: 'press-on-screen'; text: string; spokenCharsBefore: number }
  /** Find this text in the focused app and leave it selected. */
  | { kind: 'select'; find: string; spokenCharsBefore: number }
  /** A shortcut like "cmd+b"; cmd is Command on macOS, Ctrl elsewhere. */
  | { kind: 'keys'; keys: string; spokenCharsBefore: number }
  /** Plan a tidy of one of the user's folders; it shows as a card, and nothing moves until they press Apply. */
  | { kind: 'organize-folder'; folder: 'downloads' | 'desktop' | 'documents'; spokenCharsBefore: number }
  /** Open (or bring forward) an app by name, optionally with a file or folder target. */
  | { kind: 'open-app'; name: string; target?: string; spokenCharsBefore: number }
  /** Scroll the active page or window in a direction. */
  | { kind: 'scroll'; direction: 'down' | 'up' | 'top' | 'bottom'; amount?: 'page' | 'half' | 'line'; spokenCharsBefore: number }
  /** Open a new tab in the browser, optionally navigating to url. */
  | { kind: 'new-tab'; url?: string; spokenCharsBefore: number }
)

/**
 * `answerId` ties an event to one answer: a newer answer can replace one still
 * arriving, and its events must not mix with the old one's.
 */
/** One step of a walkthrough, as the server sends it (server/src/screenMarks.ts GuideStep). */
export interface GuideStep {
  /** The control as it reads on screen. */
  label: string
  /** Where it is on the screenshot; null when there is nothing to light. */
  box: ScreenBox | null
  /** Measured by this Mac (the screen map), not estimated by the model. */
  measured?: true
  step: number
  of: number | null
  /** It sends, pays, publishes or deletes. */
  caution?: true
  /** A walkthrough was going on and they asked about something else: this starts a new one. */
  newTask?: true
  /** The control the model expects next, as it will read once this step is done: lit from the new screen's map before the next answer. */
  then?: string
}

/** A box on the screenshot, in fractions of its width and height. */
export interface ScreenBox {
  top: number
  left: number
  bottom: number
  right: number
}

/** "text" is typed at the cursor; "code" replaces everything in the focused code editor. */
/** text: typed at the cursor. code: replaces the editor. replace: finds `find` on screen and types over it. */
export type TypedTextKind = 'text' | 'code' | 'replace'

export type ScreenEvent = { answerId: string } & (
  | { type: 'answer-start' }
  /** A picture past today's free ones (server/src/payments.ts): not drawn, so Pro is offered instead. */
  | { type: 'picture-limit'; kind: 'diagram' | 'scene'; limit: number }
  /** Where the server's answer spent its time (server/src/screenMarks.ts), for the log. */
  | { type: 'answer-timing'; model: string; screenWaitMs: number; mapWaitMs: number; modelStartedMs: number; firstChunkMs: number | null; modelDoneMs: number; totalMs: number }
  /** What the answer used in tokens, all its steps together (server/src/tokenUsage.ts), for the log. */
  | { type: 'answer-tokens'; model: string; calls: number; input: number; cachedInput: number; output: number }
  | { type: 'mark'; mark: ScreenMark }
  /** Take a new screenshot once the queued steps are done; Wiser decides its next step from it. */
  | { type: 'look-again' }
  /** One line about what the user and Wiser just did, for the buddy's memory. */
  | { type: 'remember'; note: string }
  /** Save a scrap to the local second-brain scrapbook. */
  | { type: 'save-scrap'; category: ScrapCategory; title: string; note: string; keepVisual: boolean }
  /** Pull up one of the user's locally saved scraps beside the cursor. */
  | { type: 'recall-scrap'; scrapId: string; note?: string }
  /** Show again the last card of one of their past conversations (the app's history). */
  | { type: 'recall-conversation'; conversationId: string; note?: string }
  /** A step of the plan being done is finished (1-based): tick it off on the card. */
  | { type: 'plan-step'; step: number }
  /** Hold up this part (its index in the card's objects) of the 3D model on the card, when the voice reaches it. */
  | { type: 'card-part'; part: number; label: string; spokenCharsBefore: number }
  /** A walkthrough's next step, to light on their screen and never press (server/src/screenTools.ts guide_step). */
  | { type: 'guide-step'; step: GuideStep; goal: string; turn?: number }
  /** The walkthrough is finished. */
  | { type: 'guide-done'; say: string; turn?: number }
  | { type: 'card'; card: AnswerCard }
  | { type: 'action'; action: ScreenAction }
  /** Text the user asked Wiser to write, to paste at their cursor. */
  /** For code, `target` is where the editor is on the screenshot (fractions), to click into first. */
  | { type: 'type-text'; text: string; spokenCharsBefore: number; kind?: TypedTextKind; target?: ScreenBox | null; find?: string; all?: boolean }
  /** Wiser's ElevenLabs voice for this answer: numbered MP3 sentences (base64), then the count. */
  | { type: 'speech'; index: number; audio: string; format?: string; timing?: { voice: string; firstSentenceMs: number; firstSoundMs: number } }
  | { type: 'speech-end'; count: number }
)

/**
 * A WebSocket to this device's slot on the Wiser server, open only while a call
 * is: the server pushes screen marks and solution cards through it as the AI speaks. Opened on the
 * hotkey press, so it's connected well before the first answer.
 */
/** After an unexpected drop, how soon to reconnect, and how many times before waiting for the next key press. */
const RECONNECT_DELAY_MS = 500
const MAX_RECONNECT_ATTEMPTS = 5

export class ScreenMarksChannel {
  private socket: WebSocket | null = null
  private reconnectAttempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly deviceId: string,
    private readonly onScreenEvent: (screenEvent: ScreenEvent) => void,
    private readonly log: (message: string) => void
  ) {}

  open(): void {
    this.reconnectAttempts = 0
    this.connect()
  }

  private connect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    if (this.socket && (this.socket.readyState === WebSocket.CONNECTING || this.socket.readyState === WebSocket.OPEN)) return

    const eventsUrl = `${getWiserServerUrl().replace(/^http/, 'ws')}/v1/devices/${this.deviceId}/events`
    const socket = new WebSocket(eventsUrl)
    this.socket = socket
    socket.addEventListener('open', () => {
      this.reconnectAttempts = 0
    })
    socket.addEventListener('message', (message) => {
      try {
        this.onScreenEvent(JSON.parse(String(message.data)) as ScreenEvent)
      } catch {
        this.log('screen marks: ignored a malformed event')
      }
    })
    socket.addEventListener('error', () => this.log('screen marks: connection error'))
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return
      this.socket = null
      // Dropped while in use (not by close()): marks and cards sent meanwhile would be lost, so come back.
      if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return
      this.reconnectAttempts += 1
      this.reconnectTimer = setTimeout(() => this.connect(), RECONNECT_DELAY_MS)
    })
  }

  close(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    const socket = this.socket
    // Cleared first, so the close handler sees a deliberate close and doesn't reconnect.
    this.socket = null
    socket?.close()
  }
}
