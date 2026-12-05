import type { EnglishVoiceName } from './voices'
import type { ActivityEntry } from './activity'
import type { MorningThread, ScrapCategory, ScrapItem } from './scraps'
import type { SpokenShortcut } from './spokenShortcuts'

/** Channel the main process uses to push overlay state to each overlay window. */
export const OVERLAY_STATE_CHANNEL = 'overlay:state'
/** Main → overlay: live voice loudness, so the buddy moves with whoever is talking. */
export const OVERLAY_VOICE_LEVEL_CHANNEL = 'overlay:voice-level'
/** Main → overlay: things the AI is pointing at on this display, drawn while it speaks. */
export const OVERLAY_SCREEN_MARK_CHANNEL = 'overlay:screen-mark'
/** Main → overlay: the answer card next to the cursor. */
export const OVERLAY_ANSWER_CARD_CHANNEL = 'overlay:answer-card'
/** Overlay → main (invoke): a card button was pressed. */
export const OVERLAY_CARD_ACTION_CHANNEL = 'overlay:card-action'
/** Overlay → main: whether this overlay should catch the mouse (only over the card). */
export const OVERLAY_POINTER_MODE_CHANNEL = 'overlay:pointer-mode'
/** Main → overlay: dismiss the front floating card (e.g. via global Escape). */
export const OVERLAY_DISMISS_CARD_CHANNEL = 'overlay:dismiss-card'

/**
 * 'pass-through': every click goes to the apps underneath (the normal state).
 * 'watch': clicks still pass through, but the overlay sees the pointer move, to
 *   notice when it reaches the card.
 * 'interactive': the pointer is over the card, which takes clicks, drags and scrolls.
 */
export type OverlayPointerMode = 'pass-through' | 'watch' | 'interactive'

/** Main → voice window: push-to-talk transitions. */
export const VOICE_COMMAND_CHANNEL = 'voice:command'
/** Voice window → main: what the voice is doing, for the overlay. */
export const VOICE_STATUS_CHANNEL = 'voice:status'
export const VOICE_ASK_DIRECT_CHANNEL = 'voice:ask-direct'
/** Voice window → main (invoke): where to stream a question while the keys are held, or null to upload it after. */
export const VOICE_QUESTION_LISTEN_CHANNEL = 'voice:question-listen'
/** Voice window → main (invoke): a question already heard while it was being asked; the recording goes with it for history only. */
export const VOICE_ASK_HEARD_CHANNEL = 'voice:ask-heard'
/** Voice window → main: live dictation words as they're heard, and the end of a dictation. */
export const VOICE_DICTATION_CHANNEL = 'voice:dictation'
/** Voice window → main (invoke): how to transcribe the next dictation (and its token, for live streaming). */
export const VOICE_DICTATION_TOKEN_CHANNEL = 'voice:dictation-token'
/** Voice window → main (invoke): one phrase of a dictation, cut at a pause, to transcribe. */
export const VOICE_DICTATION_PHRASE_CHANNEL = 'voice:dictation-phrase'
/** A whole dictation heard live (Deepgram while it was said), to be cleaned once before it is typed. */
export const VOICE_DICTATION_CLEAN_CHANNEL = 'voice:dictation-clean'
/** Names and terms in the window being dictated into, for the speech service to listen for. */
export const VOICE_DICTATION_WORDS_CHANNEL = 'voice:dictation-words'

/**
 * The server picks the engine: `phrases` (the app cuts speech at pauses and
 * sends each phrase to Whisper; cheap), `realtime` (word-by-word streaming
 * to ElevenLabs with a single-use token; about ten times the cost) or
 * `deepgram` (word-by-word streaming to Deepgram, with the socket's address).
 */
/** `onDevice`: heard by the model on this Mac (Settings → This Mac), which needs a long dictation cut into pieces. */
export type DictationStart = { engine: 'phrases'; onDevice?: boolean } | { engine: 'realtime'; token: string } | { engine: 'deepgram'; url: string; token: string }

/** A live speech-to-text stream for a question: the socket to open and the short-lived token that opens it. */
export interface QuestionListen {
  url: string
  token: string
}

/** A question as the live stream heard it: the words, the language code it reported, and its confidence (0 to 1). */
export interface HeardQuestion {
  text: string
  language: string | null
  confidence: number | null
}

/**
 * What a dictation reports. `partial` is the phrase being spoken (it may still
 * change); `committed` is a finished phrase. `finished` comes once at the end,
 * with the recording when the live connection failed and it must be transcribed
 * the slow way instead.
 */
export type DictationEvent =
  | { kind: 'partial'; text: string }
  | { kind: 'committed'; text: string }
  | { kind: 'live-failed'; reason: string }
  | {
      kind: 'finished'
      fallbackRecording: { audio: ArrayBuffer; mimeType: string } | null
      recording?: { audio: ArrayBuffer; mimeType: string; durationMs: number } | null
    }
/** Voice window → main: live voice loudness (~30/s while someone is talking). */
export const VOICE_LEVEL_CHANNEL = 'voice:level'
/** Study Vault (Knowledge Base) channels. */
export const STUDY_LIST_CHANNEL = 'study:list'
export const STUDY_INGEST_FILE_CHANNEL = 'study:ingest-file'
export const STUDY_INGEST_URL_CHANNEL = 'study:ingest-url'
export const STUDY_REMOVE_CHANNEL = 'study:remove'
export const STUDY_CHANGED_CHANNEL = 'study:changed'

export type StudySourceType = 'pdf' | 'slides' | 'notes' | 'handwritten' | 'webpage' | 'youtube'

export interface StudyMaterialSummary {
  id: string
  title: string
  headline?: string
  sourceType: StudySourceType
  sourceUrl?: string
  preview: string
  chunkCount: number
  charCount: number
  createdAt: number
}

export type StudyIngestResult = { ok: true; material: StudyMaterialSummary } | { ok: false; error: string }
/** Main → voice window: screen pixels to encode as WebP (Chromium can; Electron's main process only does JPEG/PNG). */
export const VOICE_ENCODE_IMAGE_CHANNEL = 'voice:encode-image'
/** Voice window → main: the encoded image, or null if it couldn't. */
export const VOICE_ENCODED_IMAGE_CHANNEL = 'voice:encoded-image'

/** `bgraPixels` are nativeImage.toBitmap(): blue, green, red, alpha. `quality` is 0..1. */
export interface ImageEncodeRequest {
  requestId: number
  width: number
  height: number
  bgraPixels: Uint8Array
  quality: number
}

/** The buddy's mood: drives its color and how it moves (see docs/PRODUCT.md, motion spec). */
export type BuddyTone = 'waking' | 'listening' | 'ready' | 'thinking' | 'speaking' | 'error'

/**
 * How loud someone is right now. `user` is the local mic while the key is held;
 * `agent` is Wiser's voice. `level` is raw RMS-like loudness, roughly 0..1.
 */
export interface VoiceLevel {
  source: 'user' | 'agent'
  level: number
}

/**
 * What the overlay on one display should show.
 * Coordinates are window-local DIPs (CSS pixels), already converted from screen
 * coordinates by the main process.
 */
export type OverlayState =
  | { kind: 'idle' }
  /** `caption` is a short hint shown only when words help ("keep holding"), else null. */
  /** `looking`: this answer has seen the screen (the companion shows its red dot). */
  | { kind: 'buddy'; tone: BuddyTone; caption: string | null; cursorX: number; cursorY: number; looking: boolean; buddyOpacity: number }

/**
 * One thing the AI pointed at, or a request to clear them all. Coordinates are
 * window-local DIPs, like OverlayState.
 */
export type ScreenMarkOverlayEvent =
  | {
      kind: 'mark'
      index: number
      /** circle, underline, arrow (pointing at the box) or note (handwritten text beside it). */
      markKind: 'circle' | 'underline' | 'arrow' | 'note'
      label: string
      /** A mistake or bug: red ink instead of marker yellow. `yours` is the ring you drew yourself,
       * in your own pale ink, so Wiser's marker answers can never be mistaken for your own circle. */
      tone?: 'mistake' | 'yours'
      x: number
      y: number
      width: number
      height: number
    }
  | { kind: 'clear' }
  /**
   * Wiser's own pointer (never the mouse): it flies to where Wiser is about to press and waits there (`aim`), shows
   * the press (`press`), then lifts off (`gone`). x, y are the exact spot, in the overlay's points.
   */
  | { kind: 'pointer'; phase: 'aim' | 'press' | 'gone'; x: number; y: number; label: string }
  /** Wiser points at a part (its index in the objects) of the 3D model on the newest card: the card holds it up. */
  | { kind: 'card-part'; part: number }
  /**
   * A walkthrough's step, lit on their real screen (src/main/walkthrough.ts): a soft light round the control with the
   * rest of the screen dimmed a little, and a bar at the top naming the step, with Stop and "Do it for me". `spot` is in
   * the overlay's points, null when the step has nothing to light (the bar alone). `phase`: lit; waiting (they took it
   * and Wiser is looking at their screen); nudge (lit a while and not clicked yet).
   */
  | {
      kind: 'guide'
      spot: { x: number; y: number; width: number; height: number } | null
      label: string
      step: number
      of: number | null
      caution: boolean
      /** "Do it for me" is offered: never for a step that can't be taken back. */
      canHandOver: boolean
      phase: 'lit' | 'waiting' | 'nudge'
    }
  /** The walkthrough is over (done, stopped or handed over): the light and the bar go. */
  | { kind: 'guide-end' }

/**
 * The card next to the cursor, in whatever shape the answer needs (server/src/answerCards.ts).
 * Text uses $...$ / $$...$$ for math and `backticks` for code.
 */
export type AnswerCard = (
  | { kind: 'steps'; title: string; steps: string[]; answer: string | null }
  | { kind: 'table'; title: string; columns: string[]; rows: string[][] }
  | { kind: 'chart'; title: string; chartType: 'bar' | 'line' | 'pie'; labels: string[]; series: Array<{ name: string; values: number[] }>; unit: string | null }
  | { kind: 'draft'; title: string; text: string }
  /** `applied`: the change is already made (Wiser did it), so the card offers Undo. `all`: every occurrence. `file`: made on disk, in this file. */
  | { kind: 'diff'; title: string; before: string; after: string; applied?: boolean; all?: boolean; file?: string }
  | { kind: 'notes'; title: string; points: string[]; flashcards: Array<{ front: string; back: string }> }
  /**
   * From propose_plan: a task's steps, none done until they press Go. While it runs, `done` steps are
   * ticked off; `result` is what Wiser said at the end (or why it stopped).
   */
  | { kind: 'plan'; title: string; steps: string[]; state: 'proposed' | 'running' | 'done' | 'stopped'; done: number; result?: string }
  /**
   * From show_visual (server/src/visuals.ts): a picture that explains, built up one step per caption.
   * A diagram's SVG is the model's own, sanitized before it is drawn (src/renderer/visualDiagram.ts),
   * or compiled on the client from a Penrose Substance spec (src/renderer/penroseDiagram.ts).
   */
  | { kind: 'diagram'; title: string; steps: string[]; svg: string; penrose?: PenroseDiagramSpec; mermaid?: string; shownStep?: number }
  | { kind: 'scene'; title: string; steps: string[]; objects: SceneObject[]; shownStep?: number }
  /** Made by the app: a typed (silent) question's answer, shown instead of spoken. */
  | {
      kind: 'reply'
      title: string
      text: string
      /** Waiting for an app to come back: a button brings it forward. */
      switchTo?: { appName: string; bundleId: string }
      /** Today's free questions are used up: a button opens the page to pay for Pro. */
      offersUpgrade?: true
    }
  /** Made by the app, not the model: a plan to tidy a folder, then what was done. */
  | {
      kind: 'organize'
      title: string
      planId: string
      folderLabel: string
      groups: Array<{ name: string; count: number; examples: string[] }>
      fileCount: number
      state: 'plan' | 'done' | 'undone'
      /** After Apply or Undo: what happened, in a few words. */
      result?: string
    }
  /** Kami-inspired personal scrap: saved or recalled beside the cursor. */
  | {
      kind: 'scrap'
      title: string
      category: ScrapCategory
      /** Wiser's take on it. */
      note: string
      /** What they said, word for word. */
      said?: string
      /** Their voice saying it, and how long it runs. */
      audioDataUrl?: string
      audioMs?: number
      savedAt?: number
      sourceApp?: string
      imageDataUrl?: string
      /** The page it was saved from; opened by the scrap's id, never by this text. */
      url?: string
      mode: 'saved' | 'recalled'
      scrapId?: string
    }
) & {
  /** A card shown again with the same id is updated where it is (live dictation), not stacked anew. */
  id?: string
  /** Still filling in: the rim keeps breathing until it's done. */
  isLive?: boolean
  /** The app and window the question came from ("Code · auth.ts"); changes to it are applied there. */
  source?: { appName: string; bundleId: string; label: string }
  /** Where the answer's facts came from (server/src/wikipedia.ts): a line at the bottom of the card, linked to it. */
  reference?: { site: string; title: string; url: string; licence?: string }
}

export type PenrosePackId = 'geometry' | 'vectors' | 'sets' | 'graphs'

export interface PenroseDiagramSpec {
  pack: PenrosePackId
  substance: string
  variation?: string
  /** 1-based step groups: stepTargets[0] = Substance identifiers revealed at step 1, etc. */
  stepTargets?: string[][]
}

export type SceneShape =
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'capsule'
  | 'tube'
  | 'arrow'
  | 'lathe'
  | 'extrude'
  | 'fan'
  | 'rounded-box'

export type CsgOperation = 'subtract' | 'union' | 'intersect'
export type SceneFinish = 'default' | 'matte' | 'metal' | 'glass'

export interface SceneCutout {
  op?: CsgOperation
  shape: 'box' | 'sphere' | 'cylinder' | 'cone' | 'capsule' | 'rounded-box'
  position: [number, number, number]
  size: [number, number, number]
  rotation?: [number, number, number]
  color?: string
}

/** One part of a 3D scene card (server/src/visuals.ts checks every field). */
export interface SceneObject {
  shape: SceneShape
  /** Centre; y is up. */
  position: [number, number, number]
  /** Width, height, depth (a tube or arrow: its thickness first). */
  size: [number, number, number]
  /** Degrees about x, y, z. */
  rotation: [number, number, number]
  color: string
  opacity: number
  label: string | null
  /** The step it appears in; 0 from the start. */
  step: number
  spin: 'x' | 'y' | 'z' | null
  /** A tube's path, or an arrow's [from, to]. */
  points: Array<[number, number, number]> | null
  /** A lathe's profile [radius, height] turned about its y axis, or an extrusion's flat outline [x, y]. */
  outline?: Array<[number, number]> | null
  /** A fan's blade count. */
  blades?: number | null
  /** Surface finish: 'default' | 'matte' | 'metal' | 'glass'. */
  finish?: SceneFinish
  /** Corner radius for 'rounded-box'. */
  radius?: number | null
  /** Boolean CSG cutouts/additions applied to this part (max 8). */
  cutouts?: SceneCutout[] | null
}

/** A card plus where the cursor is, window-local DIPs. */
export type AnswerCardOverlayEvent = AnswerCard & { cursorX: number; cursorY: number }

/** What a card's buttons ask the main process to do. */
export type CardAction =
  /** `html` too, so a table pastes as a table in Docs, Sheets and Notion. */
  | { kind: 'copy-text'; text: string; html?: string }
  | { kind: 'copy-image'; pngDataUrl: string }
  /** The card itself as a picture, for sharing: this rect of the overlay (window-local DIPs). */
  | { kind: 'copy-card-image'; rect: { x: number; y: number; width: number; height: number } }
  /** Saved to Downloads (no dialog: the overlay never takes focus). */
  | { kind: 'save-file'; fileName: string; text?: string; pngDataUrl?: string }
  /** Typed at the user's cursor, in the app they were using. */
  /** `paste`: in one go (a table into spreadsheet cells), not typed at a human pace. */
  | { kind: 'insert'; text: string; paste?: boolean }
  /** Finds `before` in the focused app and replaces it with `after`. */
  /** Replace `before` with `after` in the app (`all`: everywhere); on success the card redraws as `redraw` (Apply ↔ Undo). */
  | { kind: 'apply'; before: string; after: string; all?: boolean; redraw?: AnswerCard; inApp?: string; inFile?: string }
  /** Bring an app forward (a paused answer carries on there). */
  | { kind: 'focus-app'; bundleId: string }
  /** Opens the page to pay for Wiser Pro, in their browser. */
  | { kind: 'upgrade' }
  /** Do the plan on the card (Go), or stop the one running. */
  | { kind: 'run-plan'; card: Extract<AnswerCard, { kind: 'plan' }> }
  | { kind: 'stop-plan' }
  /** Tidy the folder as planned, or put the last tidy back. */
  | { kind: 'organize-apply'; planId: string }
  | { kind: 'organize-undo'; planId: string }
  /** Open the Wiser Hub straight to the Scrapbook pinboard. */
  | { kind: 'open-hub' }
  /** Open the article an answer's facts came from, in their browser (https only). */
  | { kind: 'open-source'; url: string }
  /** Open the page a saved scrap came from (looked up by its id in main). */
  | { kind: 'open-scrap-link'; scrapId: string }
  /** Inject active project context into focused AI surface. */
  | { kind: 'inject-context' }
  /**
   * They clicked a part of the 3D model on this card (`part`: its index in `card.objects`): Wiser is asked what it is,
   * with no screenshot, and answers in words only. The result's `message` is those words, or why there are none.
   */
  | { kind: 'ask-about-part'; card: Extract<AnswerCard, { kind: 'scene' }>; part: number }

export interface CardActionResult {
  ok: boolean
  /** Shown on the button for a moment, e.g. "Saved to Downloads". */
  message: string
  /** The card's new content (after tidying a folder: what was done, with Undo). */
  card?: AnswerCard
}

/** The mascot the user picked as their Wiser (src/renderer/buddies.ts). */
export type BuddyId = 'capybara' | 'panda' | 'pig' | 'cat' | 'bunny'
/** Welcome or tour window → main (invoke): the chosen buddy, or null before one is picked. */
export const BUDDY_GET_CHANNEL = 'buddy:get'
/** Welcome window → main (invoke): the user picked a buddy. */
export const BUDDY_SET_CHANNEL = 'buddy:set'

/** What the user mostly wants Wiser for, picked in the welcome window. */
export type ProfileUse = 'study' | 'code' | 'design' | 'work' | 'everything'

/** What the buddy knows about the user: told in the welcome window, kept on their Mac. */
export interface UserProfile {
  name: string | null
  use: ProfileUse | null
}

/** Welcome window ↔ main: read and save the user's name and main use. */
export const PROFILE_GET_CHANNEL = 'profile:get'
export const PROFILE_SET_CHANNEL = 'profile:set'

/** Main → tour window: a card just appeared (its kind), so the step that asked for it is done. */
export const TOUR_CARD_SHOWN_CHANNEL = 'tour:card-shown'
/** Tour window → main (invoke): the hotkey labels for this platform. */
export const TOUR_KEYS_CHANNEL = 'tour:keys'
/** Tour window → main: the tour is finished or skipped. */
export const TOUR_CLOSE_CHANNEL = 'tour:close'

export interface TourKeys {
  ask: string
  dictate: string
  handsFree: string
  /** The silent, typed way to ask, e.g. "⌃ Control + ⇧ Shift + Space". */
  silent: string
}

/** Main → overlays: the user is in another app while an answer works (marks hide, the buddy parks); null when back. */
export const OVERLAY_AWAY_CHANNEL = 'overlay:away'

/**
 * How much Wiser moves (tray → Motion): follow the system's Reduce motion setting,
 * always animate, or always keep still. Main → overlays, on load and on change.
 */
export type MotionPreference = 'system' | 'full' | 'reduced'
export const OVERLAY_MOTION_CHANNEL = 'overlay:motion'

/**
 * Main → overlays: Wiser just captured this display for the answer (true: the frame closes in round it and
 * says so), or the answer is over (false). Only the captured display gets true.
 */
export const OVERLAY_SCREEN_SEEN_CHANNEL = 'overlay:screen-seen'

/**
 * Circle to ask. Main → overlays: the pen is armed (the overlay catches the mouse and draws what they drag,
 * `once`: for a single stroke) or put away. Overlay → main: a stroke started, or ended with its box.
 */
export const OVERLAY_DRAW_CHANNEL = 'overlay:draw'
export const OVERLAY_CIRCLE_CHANNEL = 'overlay:circle'
/** Overlay → main: one short line about what the pen is seeing (the pointer arrived, the button went down), written to the log. */
export const OVERLAY_PEN_NOTE_CHANNEL = 'overlay:pen-note'
/** Overlay → main: a button on the walkthrough's bar was pressed. */
export const OVERLAY_GUIDE_ACTION_CHANNEL = 'overlay:guide-action'
export type GuideAction = 'stop' | 'next' | 'hand-over'

export interface OverlayDrawState {
  active: boolean
  once: boolean
}

/** A drawn stroke's bounding box, in the overlay's own pixels (it covers one display), and how far the pen travelled. */
export interface DrawnStroke {
  left: number
  top: number
  right: number
  bottom: number
  length: number
}

export type OverlayCircleReport =
  /** The pen has travelled far enough to be a drawing, not a click: the server should wait for its crop. */
  | { phase: 'drawing' }
  /** The stroke ended; null if it came to nothing. */
  | { phase: 'done'; stroke: DrawnStroke | null }

/** The silent ask pill: main → pill when it opens, pill → main to ask or to close. */
export const ASK_OPEN_CHANNEL = 'ask:open'
export const ASK_SUBMIT_CHANNEL = 'ask:submit'
export const ASK_CLOSE_CHANNEL = 'ask:close'
/** The pill's pen button: pill → main to arm or put away the pen (one stroke), main → pill with how it stands. */
export const ASK_PEN_CHANNEL = 'ask:pen'
export const ASK_PEN_STATE_CHANNEL = 'ask:pen-state'

export interface AskPenState {
  /** Waiting for them to draw. */
  armed: boolean
  /** They've circled something; it goes with the question. */
  hasCircle: boolean
}

export interface AskOpenInfo {
  buddy: BuddyId | null
  name: string | null
  /** A card still on screen: the pill offers a follow-up on it. */
  followUpTitle: string | null
  /** Optional starter text (e.g. exploring a Morning Thread from Hub). */
  prefill?: string
}

export interface WiserAskBridge {
  onOpen(listener: (info: AskOpenInfo) => void): () => void
  submit(text: string): void
  close(): void
  /** Arm the pen to circle something on the screen (armed: true), or put it away. */
  setPen(armed: boolean): void
  onPenState(listener: (state: AskPenState) => void): () => void
}

export interface WiserTourBridge {
  getBuddy(): Promise<BuddyId | null>
  onCardShown(listener: (cardKind: AnswerCard['kind']) => void): () => void
  getKeys(): Promise<TourKeys>
  close(): void
}

/** History window → main (invoke): the history and whether it is being kept; remove one entry; clear it all; keep it or not. */
export const DASHBOARD_LIST_CHANNEL = 'dashboard:list'
export const DASHBOARD_REMOVE_CHANNEL = 'dashboard:remove'
export const DASHBOARD_CLEAR_CHANNEL = 'dashboard:clear'
export const DASHBOARD_KEEPING_CHANNEL = 'dashboard:keeping'
/** History window → main (invoke): a question and the ones after it become their own conversation; or one joins the one before. */
export const DASHBOARD_SPLIT_CHANNEL = 'dashboard:split'
export const DASHBOARD_JOIN_CHANNEL = 'dashboard:join'
/** History window → main: show one of an entry's cards again, by the cursor. */
export const DASHBOARD_SHOW_CARD_CHANNEL = 'dashboard:show-card'
/** History window → main: put this text on the clipboard. */
export const DASHBOARD_COPY_CHANNEL = 'dashboard:copy'
/** Main → history window: the history changed. */
export const DASHBOARD_CHANGED_CHANNEL = 'dashboard:changed'
/** Hub window ↔ main: read and update profile, voice, overlay and appearance preferences. */
export const DASHBOARD_SETTINGS_GET_CHANNEL = 'dashboard:settings-get'
export const DASHBOARD_SETTINGS_SET_CHANNEL = 'dashboard:settings-set'
export const DASHBOARD_OPEN_TOUR_CHANNEL = 'dashboard:open-tour'
export const DASHBOARD_OPEN_SETUP_CHANNEL = 'dashboard:open-setup'
/** Main → Hub window: open straight into the Settings dialog. */
export const DASHBOARD_OPEN_SETTINGS_CHANNEL = 'dashboard:open-settings'
/** Main → Hub: show the Scrapbook (the menu bar's Open Scrapbook). */
export const DASHBOARD_OPEN_SCRAPBOOK_CHANNEL = 'dashboard:open-scrapbook'
export const DASHBOARD_OPEN_STUDY_CHANNEL = 'dashboard:open-study'
export const STUDY_QUIZ_GENERATE_CHANNEL = 'study:quiz-generate'
export const STUDY_QUIZ_SUBMIT_CHANNEL = 'study:quiz-submit'
export const STUDY_QUIZ_INSIGHTS_CHANNEL = 'study:quiz-insights'

export type QuizDifficulty = 'easy' | 'medium' | 'hard'

export interface StudyQuizQuestion {
  id: string
  difficulty: QuizDifficulty
  kind: 'mcq' | 'short'
  prompt: string
  options?: string[]
  correctAnswer: string
  explanation: string
  concept: string
  prerequisite?: string
}

export type StudyQuizGenerateResult =
  | { ok: true; materialId: string; materialTitle: string; questions: StudyQuizQuestion[] }
  | { ok: false; error: string }

export interface StudyQuizAnswerRecord {
  questionId: string
  difficulty: QuizDifficulty
  kind: 'mcq' | 'short'
  prompt: string
  concept: string
  prerequisite?: string
  correctAnswer: string
  userAnswer: string
  isCorrect: boolean
}

export interface StudyQuizGapAnalysis {
  materialId: string
  materialTitle: string
  score: number
  total: number
  peakDifficulty: QuizDifficulty
  weakConcepts: string[]
  missingPrerequisites: string[]
  gapSummary: string
  revisionRecommendations: string[]
  completedAt: number
}

export interface TopicMasterySummary {
  topic: string
  attempts: number
  correct: number
  accuracy: number
  currentDifficulty: QuizDifficulty
  weakConcepts: string[]
  missingPrerequisites: string[]
  lastReviewedAt: number
}

export interface QuizInsightsSnapshot {
  recentAttempts: StudyQuizGapAnalysis[]
  topics: TopicMasterySummary[]
  weakConcepts: string[]
}
/** Hub window ↔ main: Wiser's second-brain Scraps pinboard & Daily Thread. */
export const DASHBOARD_SCRAPS_LIST_CHANNEL = 'dashboard:scraps-list'
export const DASHBOARD_SCRAPS_ADD_CHANNEL = 'dashboard:scraps-add'
export const DASHBOARD_SCRAPS_REMOVE_CHANNEL = 'dashboard:scraps-remove'
export const DASHBOARD_SCRAPS_UPDATE_NOTE_CHANNEL = 'dashboard:scraps-update-note'
export const DASHBOARD_SCRAPS_SHOW_CHANNEL = 'dashboard:scraps-show'
export const DASHBOARD_SCRAPS_CHANGED_CHANNEL = 'dashboard:scraps-changed'
export const DASHBOARD_THREAD_REFRESH_CHANNEL = 'dashboard:thread-refresh'
export const DASHBOARD_THREAD_EXPLORE_CHANNEL = 'dashboard:thread-explore'
/** A message typed in the Hub's chat: carries on a conversation (or starts one), answered in the Hub. */
export const DASHBOARD_CHAT_CHANNEL = 'dashboard:chat'

/** How a Hub chat message went: the conversation it is now part of, or why it wasn't answered. */
export type HubChatResult = { ok: true; threadId: string | null } | { ok: false; message: string }
export const DASHBOARD_SCRAPS_OPEN_LINK_CHANNEL = 'dashboard:scraps-open-link'
/** Open the article an answer's facts came from (a card's reference), in their browser. */
export const DASHBOARD_OPEN_REFERENCE_CHANNEL = 'dashboard:open-reference'
export const DASHBOARD_SCRAPS_AUDIO_CHANNEL = 'dashboard:scraps-audio'
export const DASHBOARD_ENTRY_AUDIO_CHANNEL = 'dashboard:entry-audio'
export const DASHBOARD_SCRAPS_EXPORT_CHANNEL = 'dashboard:scraps-export'
export const DASHBOARD_SCRAPS_REVEAL_CHANNEL = 'dashboard:scraps-reveal'
export const DASHBOARD_REMINDER_NOW_CHANNEL = 'dashboard:reminder-now'
export const DASHBOARD_RECAP_NOW_CHANNEL = 'dashboard:recap-now'
export const DASHBOARD_VAULT_CHOOSE_CHANNEL = 'dashboard:vault-choose'
export const DASHBOARD_VAULT_STOP_CHANNEL = 'dashboard:vault-stop'
export const DASHBOARD_UPDATE_OPEN_CHANNEL = 'dashboard:update-open'
export const DASHBOARD_SIGN_IN_CHANNEL = 'dashboard:sign-in'
export const DASHBOARD_SIGN_OUT_CHANNEL = 'dashboard:sign-out'

export type { EnglishVoiceName }
export type CaptureCuePreference = 'brief' | 'off'
export type MorningReminderPreference = 'on' | 'off'
/** The once-a-week notification that looks back on what they kept. */
export type WeeklyRecapPreference = 'on' | 'off'
/** What dictation does with Hindi and Hinglish: type it as spoken (Roman letters), or write it as English. */
export type DictationLanguagePreference = 'as-spoken' | 'english'
/** Whether excerpts of their recent dictations go with a question, so they can ask what they dictated. Off until they switch it on. */
export type DictationMemoryPreference = 'on' | 'off'
/**
 * Whether Wiser can look through their past conversations: a short summary of each (its questions, Wiser's last words,
 * what it showed) is kept on Wiser's server for that. On until they switch it off; off, only this Mac keeps them.
 */
export type ConversationMemoryPreference = 'on' | 'off'
/** How long the history on this Mac is kept: forever unless they choose less (it is only text). */
export type HistoryKeepPreference = 'forever' | 'year' | 'quarter'
/** Whether the recording of each dictation is kept on this Mac, so they can play it back in the Hub. Off until they switch it on: audio cannot have secrets masked. */
export type DictationRecordingsPreference = 'on' | 'off'
/**
 * Where dictation is heard. `cloud`: streamed to the speech service as they speak (fastest, and the words go to the
 * cloud). `device`: heard by the model on this Mac, offline, and nothing leaves it (slower).
 */
export type DictationEnginePreference = 'cloud' | 'device'
/** Whether Wiser asks GitHub (about once a day) if a newer version is out. */
export type UpdateCheckPreference = 'on' | 'off'
export type ThemePreference = 'system' | 'light' | 'dark'
/** Guided Mastery / Socratic learning mode: gives step-by-step hints and check questions instead of dumping full answers. */
export type TutorModePreference = 'on' | 'off'

export interface DashboardSettings {
  name: string | null
  use: ProfileUse | null
  voice: EnglishVoiceName
  /** Saved audioinput deviceId or 'auto' (prefers Bluetooth headset/earpods on Windows). */
  microphone: string
  buddyOpacity: number
  motion: MotionPreference
  captureCue: CaptureCuePreference
  /** The once-a-day notification that brings back something they saved. */
  morningReminder: MorningReminderPreference
  weeklyRecap: WeeklyRecapPreference
  dictationLanguage: DictationLanguagePreference
  /** What they speak, most used first (ids from spokenLanguages.ts), at most three. */
  spokenLanguages: string[]
  /** Names, products and jargon to spell right when they dictate (src/shared/customWords.ts): at most 40, one line each. */
  customWords: string[]
  /** Phrases they say and the text written instead (src/shared/spokenShortcuts.ts). */
  spokenShortcuts: SpokenShortcut[]
  dictationMemory: DictationMemoryPreference
  conversationMemory: ConversationMemoryPreference
  historyKeep: HistoryKeepPreference
  dictationRecordings: DictationRecordingsPreference
  dictationEngine: DictationEnginePreference
  tutorMode: TutorModePreference
  /** The folder their scraps are written into as Markdown notes, or null. Set through chooseVaultFolder, never patched. */
  vaultFolder: string | null
  updateCheck: UpdateCheckPreference
  /** The newer version of Wiser that is out ("0.5.0"), or null. Read only. */
  updateAvailable: string | null
  /** Whether signing in is switched on (the server's SIGN_IN and Firebase config). Read only. */
  canSignIn: boolean
  /** Who this Mac is signed in as, or null. Read only: changed through signIn and signOut. */
  account: SignedInAccount | null
  theme: ThemePreference
  dictationKey: 'right-alt' | 'left-alt' | 'caps-lock' | 'right-ctrl' | 'f9'
  askKey: 'ctrl-alt' | 'f8'
  shortcuts: TourKeys
}

export type DashboardSettingsPatch = Partial<Omit<DashboardSettings, 'shortcuts' | 'vaultFolder' | 'updateAvailable' | 'canSignIn' | 'account'>>

/** The Google account a Mac is signed in to (server/src/account.ts). */
export interface SignedInAccount {
  email: string | null
  name: string | null
}

/** What choosing a vault folder came to: picked and in use, cancelled, or not usable (with why, to show them). */
export interface VaultChoice {
  status: 'chosen' | 'cancelled' | 'refused'
  reason?: string
}

export interface DashboardSnapshot {
  /** Newest first. */
  entries: ActivityEntry[]
  /** Whether new activity is being recorded. */
  keeping: boolean
}

export interface ScrapsSnapshot {
  /** Newest first, with hydrated local data URLs for thumbnails. */
  scraps: ScrapItem[]
  thread: MorningThread | null
  buddy: BuddyId | null
  userName: string | null
}

export interface AddScrapInput {
  note: string
  title?: string
  category?: ScrapCategory
}

export interface WiserDashboardBridge {
  list(): Promise<DashboardSnapshot>
  /** The recording of an entry's dictation, as a playable data URL. */
  entryAudio(entryId: string): Promise<string | null>
  remove(id: string): Promise<DashboardSnapshot>
  /** This question and the ones after it in its conversation become a conversation of their own. */
  splitConversation(entryId: string): Promise<DashboardSnapshot>
  /** The conversation this question is in joins the one before it. */
  joinConversation(entryId: string): Promise<DashboardSnapshot>
  clear(): Promise<DashboardSnapshot>
  setKeeping(keep: boolean): Promise<DashboardSnapshot>
  showCard(entryId: string, cardIndex: number): void
  copy(text: string): void
  onChanged(listener: () => void): () => void
  listScraps(): Promise<ScrapsSnapshot>
  addScrap(input: AddScrapInput): Promise<ScrapsSnapshot>
  removeScrap(id: string): Promise<ScrapsSnapshot>
  updateScrapNote(id: string, note: string): Promise<ScrapsSnapshot>
  showScrap(id: string): void
  /** Open the page the scrap was saved from. */
  openScrapLink(id: string): void
  /** Open the article an answer's facts came from (https only). */
  openReference(url: string): void
  /** Show a saved scrap as a notification now (Settings → Morning reminder); false when nothing is saved yet. */
  showMorningReminder(): Promise<boolean>
  /** Show this week's recap as a notification now (Settings → Weekly recap); false when they kept fewer than three things. */
  showWeeklyRecap(): Promise<boolean>
  /** The scrap's recording as a data URL, when it has one. */
  scrapAudio(id: string): Promise<string | null>
  /** Copy every scrap (Markdown + JSON, pictures, recordings) into a folder they pick; the folder's name, or null if cancelled. */
  exportScraps(): Promise<string | null>
  /** Shows the scrap's Markdown note in Finder (or the file manager); false when there is no note to show (no folder chosen, or not written yet). */
  revealScrap(id: string): Promise<boolean>
  /** Pick a folder to keep their scraps in as Markdown notes (Obsidian, Notes...), kept up to date as they save and delete. */
  chooseVaultFolder(): Promise<VaultChoice>
  /** Stop writing notes; what was written stays. */
  stopVault(): Promise<void>
  /** Opens the download page for the newer version, in the browser. */
  openUpdate(): void
  /** Opens the page to sign in with Google, in the browser; the account shows up in settings once it is done. */
  signIn(): void
  signOut(): void
  refreshThread(): Promise<MorningThread | null>
  exploreThread(prompt: string): void
  /** Carry on the conversation `threadId` (its first question's id), or start one (null), typed in the Hub. */
  chat(threadId: string | null, text: string): Promise<HubChatResult>
  onScrapsChanged(listener: () => void): () => void
  listStudyMaterials(): Promise<StudyMaterialSummary[]>
  ingestStudyFile(input: { fileName: string; base64: string }): Promise<StudyIngestResult>
  ingestStudyUrl(url: string): Promise<StudyIngestResult>
  removeStudyMaterial(id: string): Promise<StudyMaterialSummary[]>
  onStudyChanged(listener: () => void): () => void
  generateStudyQuiz(materialId: string): Promise<StudyQuizGenerateResult>
  submitStudyQuiz(input: {
    materialId: string
    materialTitle: string
    answers: StudyQuizAnswerRecord[]
    peakDifficulty: QuizDifficulty
  }): Promise<StudyQuizGapAnalysis>
  listQuizInsights(): Promise<QuizInsightsSnapshot>
  getSettings(): Promise<DashboardSettings>
  updateSettings(patch: DashboardSettingsPatch): Promise<DashboardSettings>
  openTour(): void
  openSetup(): void
  onOpenSettings(listener: () => void): () => void
  onOpenScrapbook(listener: () => void): () => void
  onOpenStudy(listener: () => void): () => void
}

/** Onboarding window → main (invoke): current setup state, polled every second. */
export const ONBOARDING_STATUS_CHANNEL = 'onboarding:status'
/** Onboarding window → main (invoke): do one setup step. */
export const ONBOARDING_ACTION_CHANNEL = 'onboarding:action'

export interface OnboardingStatus {
  platform: 'mac' | 'windows' | 'other'
  microphone: 'granted' | 'denied' | 'not-determined'
  /** macOS: needed for the global hotkey. Always true elsewhere. */
  accessibility: boolean
  /** macOS: needed to see the screen. Always true elsewhere. */
  screenRecording: boolean
  /** Wiser has answered a question since the window opened: the "try it" step worked. */
  hasAnswered: boolean
  pushToTalkLabel: string
}

export type OnboardingAction =
  | 'request-microphone'
  | 'open-microphone-settings'
  | 'open-sound-settings'
  | 'open-accessibility'
  | 'open-screen-recording'
  | 'restart'
  | 'finish'

export interface WiserOnboardingBridge {
  getStatus(): Promise<OnboardingStatus>
  perform(action: OnboardingAction): Promise<void>
  getBuddy(): Promise<BuddyId | null>
  setBuddy(buddy: BuddyId): Promise<void>
  getProfile(): Promise<UserProfile>
  setProfile(profile: UserProfile): Promise<void>
}

/** The server's reply to a direct question; the spoken answer itself arrives as events. */
/** This device's questions this hour, against the hourly limit. */
export interface QuestionUsage {
  used: number
  limit: number
  resetsInMinutes: number
  /** Which count this is: the hour's (abuse limits) or the free day's (server/src/payments.ts). */
  period?: 'hour' | 'day'
  /** A Pro device: no free-day count. */
  pro?: true
}

/** `continues`: the server answered it as part of the conversation before it (the history keeps them as one item). */
export type DirectAnswer = { question: string; answer: string; continues?: boolean; usage?: QuestionUsage } | { error: { code: string; message: string } }

export type VoiceCommand =
  | { type: 'push-to-talk-down' }
  | { type: 'push-to-talk-up' }
  /** Dictation (right Option held): record, then hand the audio back on release; cancel drops it. */
  /** Right Alt is down and may become a dictation: open the microphone and start capturing now. */
  | { type: 'dictation-arm' }
  /** It never became one: close that microphone and throw the audio away. */
  | { type: 'dictation-disarm' }
  | { type: 'dictation-down' }
  | { type: 'dictation-up' }
  | { type: 'dictation-cancel' }
  /** Stop Wiser's voice mid-answer (tray → Stop talking). */
  | { type: 'stop-speaking' }
  /** Active microphone preference changed in Hub Settings ('auto' or specific deviceId). */
  | { type: 'microphone-changed'; deviceId: string }
  /** A new answer began; its ElevenLabs voice arrives as numbered MP3 sentences. */
  | { type: 'answer-start'; answerId: string }
  /** MP3 bytes: a whole sentence, or (with `format`) a chunk of a streamed answer. */
  | { type: 'answer-speech'; answerId: string; index: number; audio: string; format?: string }
  | { type: 'answer-speech-end'; answerId: string; count: number }
  /** A short sound the main process asks for (the voice window has the speakers). */
  | { type: 'play-cue'; cue: 'card' | 'error' }

export type VoiceStatus =
  | { kind: 'listening' }
  /** User let go; waiting for the agent to start answering. */
  | { kind: 'thinking' }
  | { kind: 'speaking' }
  /** Nobody is talking. */
  | { kind: 'quiet' }
  | { kind: 'error'; code: string; message: string }

export interface WiserOverlayBridge {
  onOverlayState(listener: (state: OverlayState) => void): () => void
  onVoiceLevel(listener: (voiceLevel: VoiceLevel) => void): () => void
  /** The user is in another app while an answer works (a label), or back (null). */
  onAway(listener: (label: string | null) => void): () => void
  onMotionPreference(listener: (preference: MotionPreference) => void): () => void
  /** `announce`: the short "Seeing this screen" note comes with the corners (a setting); the corners and the dot always do. */
  onScreenSeen(listener: (seen: boolean, announce?: boolean) => void): () => void
  onScreenMark(listener: (screenMarkEvent: ScreenMarkOverlayEvent) => void): () => void
  onAnswerCard(listener: (answerCard: AnswerCardOverlayEvent) => void): () => void
  runCardAction(action: CardAction): Promise<CardActionResult>
  setPointerMode(pointerMode: OverlayPointerMode): void
  onDismissCard(listener: () => void): () => void
  onDrawState(listener: (state: OverlayDrawState) => void): () => void
  reportCircle(report: OverlayCircleReport): void
  notePen(note: string): void
  /** Stop the walkthrough, say the step is done (one that isn't a click), or have Wiser do the rest of it. */
  guideAction(action: GuideAction): void
}

export interface WiserVoiceBridge {
  onVoiceCommand(listener: (command: VoiceCommand) => void): () => void
  reportVoiceStatus(status: VoiceStatus): void
  reportVoiceLevel(voiceLevel: VoiceLevel): void
  /** Direct mode: sends the recorded question (via the main process) and resolves when it's answered. */
  /** `durationMs`: how long they spoke, kept with a saved thought's voice clip. */
  askDirect(audio: ArrayBuffer, mimeType: string, durationMs: number): Promise<DirectAnswer>
  /** Where to stream the question being asked right now; null when the server has no live stream (then askDirect). */
  questionListen(): Promise<QuestionListen | null>
  /** A question heard while it was asked; the recording is kept with history, not sent. */
  askHeard(heard: HeardQuestion, audio: ArrayBuffer, mimeType: string, durationMs: number): Promise<DirectAnswer>
  reportDictation(event: DictationEvent): void
  dictationStart(): Promise<DictationStart>
  /** A phrase as 16 kHz WAV; its text, or null if it couldn't be transcribed. */
  transcribePhrase(wav: ArrayBuffer): Promise<string | null>
  /** A whole dictation's words as heard live; the cleaned words, or null to type them as heard. */
  cleanDictation(text: string): Promise<string | null>
  /** Names and terms in the window being dictated into (empty when it can't be read in time). */
  dictationWords(): Promise<string[]>
  /** Encodes screenshots for the main process; `encode` resolves to WebP bytes, or null. */
  onEncodeImage(encode: (request: ImageEncodeRequest) => Promise<ArrayBuffer | null>): void
}
