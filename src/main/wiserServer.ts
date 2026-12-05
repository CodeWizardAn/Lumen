import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, net } from 'electron'
import type { AnswerCard, BuddyId, ProfileUse, SignedInAccount } from '../shared/ipc'
import type { DictationStart, DirectAnswer, HeardQuestion, QuestionListen } from '../shared/ipc'
import { customWordsHeader, screenWordsHeader } from '../shared/customWords'
import type { ConversationSummary } from '../shared/conversations'
import type { DictationExcerpt } from '../shared/dictationMemory'
import type { LookBack } from '../shared/lookBack'
import type { ScrapSummary } from '../shared/scraps'
import { spokenLanguagesHeader } from '../shared/spokenLanguages'
import type { DictationContext } from './dictationTidy'
import type { EncodedScreenshot } from './screenCapture'
import type { WalkthroughSnapshot, WalkthroughTurn } from './walkthrough'

/**
 * A random id for this install, created once. It ties a question to this
 * device's screenshots on the Wiser server. It identifies nothing about the
 * user and is never shown.
 */
export function getDeviceId(): string {
  const deviceIdPath = join(app.getPath('userData'), 'device-id')
  try {
    const storedDeviceId = readFileSync(deviceIdPath, 'utf8').trim()
    if (/^[0-9a-f-]{36}$/.test(storedDeviceId)) return storedDeviceId
  } catch {
    // First launch: fall through and create one.
  }
  const newDeviceId = randomUUID()
  writeFileSync(deviceIdPath, newDeviceId)
  return newDeviceId
}

/** The public Wiser server; `WISER_SERVER_URL` overrides it (e.g. a local `wrangler dev`). */
const DEFAULT_WISER_SERVER_URL = 'https://wiser-server.wiser-server.workers.dev'

export function getWiserServerUrl(): string {
  const configuredUrl = process.env['WISER_SERVER_URL']?.trim() || DEFAULT_WISER_SERVER_URL
  return configuredUrl.replace(/\/+$/, '')
}

/** The page to pay for Wiser Pro on, for this Mac (server/src/payments.ts). */
export function upgradeUrl(deviceId: string): string {
  return `${getWiserServerUrl()}/pay?device=${encodeURIComponent(deviceId)}`
}

/** The page they sign in with Google on (server/src/account.ts), for this Mac. */
export function signInUrl(deviceId: string): string {
  return `${getWiserServerUrl()}/signin?device=${encodeURIComponent(deviceId)}`
}

/** Signs this Mac out of its account on the server; false if the server couldn't be reached. */
export async function unlinkAccount(deviceId: string): Promise<boolean> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/account/unlink`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: deviceId }) })
    return response.ok
  } catch {
    return false
  }
}

export interface Plan {
  pro: boolean
  /** When Pro ends (ms), or null when it isn't Pro. */
  proUntil: number | null
  freePerDay: number
  /** Whether Pro is on sale (the server's PAYMENTS switch and keys): nothing offers an upgrade until it is. */
  canBuy: boolean
  /** Whether signing in is switched on (the server's SIGN_IN and Firebase config). */
  canSignIn: boolean
  /** Who this Mac is signed in as, or null. */
  account: SignedInAccount | null
}

const accountFrom = (value: unknown): SignedInAccount | null => {
  if (!value || typeof value !== 'object') return null
  const { email, name } = value as { email?: unknown; name?: unknown }
  return { email: typeof email === 'string' ? email : null, name: typeof name === 'string' ? name : null }
}

/** Whether this Mac is Pro, from the server; null when it can't be reached. */
export async function fetchPlan(deviceId: string): Promise<Plan | null> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/plan`)
    if (!response.ok) return null
    const plan = (await response.json()) as Partial<Plan>
    return { pro: plan.pro === true, proUntil: typeof plan.proUntil === 'number' ? plan.proUntil : null, freePerDay: typeof plan.freePerDay === 'number' ? plan.freePerDay : 0, canBuy: plan.canBuy === true, canSignIn: plan.canSignIn === true, account: accountFrom(plan.account) }
  } catch {
    return null
  }
}

/** True if the Wiser server answers its health check within a few seconds. */
export async function checkWiserServerReachable(): Promise<boolean> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/`, { signal: AbortSignal.timeout(6_000) })
    return response.ok
  } catch {
    return false
  }
}

/** Told about every answer's usage count and every limit reached (tray counter, limit card). */
let usageListener: ((answer: DirectAnswer) => void) | null = null

export function onQuestionUsage(listener: (answer: DirectAnswer) => void): void {
  usageListener = listener
}

/** What the history needs to know about a question: when it is sent, and how it ended. */
export type AskEvent =
  /** `voice`: the recording (in memory only), kept on this Mac if the question turns out to save a thought. */
  | { phase: 'started'; via: 'voice' | 'typed'; voice?: { bytes: Uint8Array; mediaType: string; durationMs: number } }
  | { phase: 'finished'; via: 'voice' | 'typed'; typedText?: string; answer: DirectAnswer }
let askListener: ((event: AskEvent) => void) | null = null

export function onAsk(listener: (event: AskEvent) => void): void {
  askListener = listener
}

async function readDirectAnswer(response: Response): Promise<DirectAnswer> {
  const errorBody = response.ok ? null : ((await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)
  const answer: DirectAnswer = response.ok
    ? ((await response.json()) as DirectAnswer)
    : { error: { code: errorBody?.error?.code ?? 'server_error', message: errorBody?.error?.message ?? `status ${response.status}` } }
  usageListener?.(answer)
  return answer
}

/** What they chose about the languages they speak (Settings), read each time speech is sent so a change applies to the next word. */
export interface SpeechSettings {
  /** Ids from spokenLanguages.ts, most used first. */
  languages: readonly string[]
  /** Other languages are written as English. */
  writeAsEnglish: boolean
  /** Names and terms to spell right (src/shared/customWords.ts). */
  customWords: readonly string[]
}

let speechSettings: () => SpeechSettings = () => ({ languages: [], writeAsEnglish: false, customWords: [] })

export function setSpeechSettings(provider: () => SpeechSettings): void {
  speechSettings = provider
}

/** The headers for speech: the languages they speak, only when they chose some (nothing is sent about a default), and whether to write them as English. */
function speechHeaders(options: { writeAs?: boolean } = {}): Record<string, string> {
  const { languages, writeAsEnglish } = speechSettings()
  const header = spokenLanguagesHeader(languages)
  return { ...(header ? { 'x-wiser-languages': header } : {}), ...(options.writeAs && writeAsEnglish ? { 'x-wiser-write-as': 'english' } : {}) }
}

/** Their words to spell right, only when they added some. Only dictation uses them (a hint to Whisper, and a rule for the tidy model). */
/** The words on their screen as they asked, set when the question's window is read (index.ts). */
let questionScreenWords: readonly string[] = []

export function setQuestionScreenWords(words: readonly string[]): void {
  questionScreenWords = words
}

/** Longest window title and selection sent with a dictation: enough to say what it is about, never a document. */
const MAX_CONTEXT_TITLE = 200
const MAX_CONTEXT_SELECTION = 500

function dictationContextHeaders(context: DictationContext | null | undefined): Record<string, string> {
  if (!context) return {}
  const headers: Record<string, string> = {}
  if (context.frontApp) headers['x-wiser-front-app'] = encodeURIComponent(context.frontApp.slice(0, MAX_CONTEXT_TITLE))
  if (context.windowTitle) headers['x-wiser-window'] = encodeURIComponent(context.windowTitle.slice(0, MAX_CONTEXT_TITLE))
  if (context.selectedText) headers['x-wiser-selection'] = encodeURIComponent(context.selectedText.slice(0, MAX_CONTEXT_SELECTION))
  const screenWords = screenWordsHeader(context.screenWords ?? [])
  if (screenWords) headers['x-wiser-screen-words'] = screenWords
  return headers
}

function screenWordsHeaders(): Record<string, string> {
  const header = screenWordsHeader(questionScreenWords)
  return header ? { 'x-wiser-screen-words': header } : {}
}

function customWordsHeaders(): Record<string, string> {
  const header = customWordsHeader(speechSettings().customWords)
  return header ? { 'x-wiser-words': header } : {}
}

/**
 * The app the words are being dictated into, set when a dictation starts (dictationController). Whisper
 * writes what it expects to hear, and what is expected in a terminal is not what is expected in WhatsApp;
 * the server turns the bundle id into a kind of app and primes accordingly (server/src/vocabulary.ts).
 *
 * A bundle id, never a window title or any of its contents: the server learns which app someone dictates
 * into, and nothing about what they wrote there.
 */
let dictationAppBundleId: string | null = null

export function setDictationApp(bundleId: string | null): void {
  dictationAppBundleId = bundleId
}

function dictationAppHeaders(): Record<string, string> {
  return dictationAppBundleId ? { 'x-wiser-app': dictationAppBundleId } : {}
}

/**
 * Direct mode: sends a recorded question to the server, which transcribes and
 * answers it; the voice, marks and card arrive over the event socket meanwhile.
 * Resolves once the answer is complete. Errors come back as values to show.
 */
export async function askDirectQuestion(deviceId: string, audio: ArrayBuffer, mimeType: string, durationMs = 0): Promise<DirectAnswer> {
  askListener?.({ phase: 'started', via: 'voice', voice: { bytes: new Uint8Array(audio.slice(0)), mediaType: mimeType, durationMs } })
  const answer = await sendRecording(deviceId, audio, mimeType)
  askListener?.({ phase: 'finished', via: 'voice', answer })
  return answer
}

async function sendRecording(deviceId: string, audio: ArrayBuffer, mimeType: string): Promise<DirectAnswer> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/ask`, {
      method: 'POST',
      // Their own words and the screen's, so a question about what's in front of them is heard in its spelling.
      headers: { 'content-type': mimeType, ...speechHeaders(), ...customWordsHeaders(), ...screenWordsHeaders() },
      body: Buffer.from(audio)
    })
    return await readDirectAnswer(response)
  } catch (error) {
    return { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
}

/** How long the key press waits for a stream address; past this the question is simply uploaded when it's let go. */
const QUESTION_LISTEN_TIMEOUT_MS = 4_000

/**
 * Where to stream a question while the keys are held, so it is already written out when they're let go instead
 * of being uploaded and transcribed then (the slowest part of answering). Null whenever the server has no live
 * stream to offer or can't be reached: the question is uploaded after, as before. The token is short-lived and only
 * opens the stream; the server's key never reaches this Mac.
 */
export async function startQuestionListening(deviceId: string): Promise<QuestionListen | null> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/listen`, {
      method: 'POST',
      headers: { ...speechHeaders(), ...customWordsHeaders(), ...screenWordsHeaders() },
      signal: AbortSignal.timeout(QUESTION_LISTEN_TIMEOUT_MS)
    })
    if (!response.ok) return null
    const body = (await response.json()) as { url?: unknown; token?: unknown }
    return typeof body.url === 'string' && typeof body.token === 'string' ? { url: body.url, token: body.token } : null
  } catch {
    return null
  }
}

/** A question the live stream already heard: only its words go to the server. The recording stays here, for history. */
/** The past conversations and dictations on this Mac that a question's words match (src/shared/lookBack.ts); set by index.ts. */
let lookBackFor: (question: string) => LookBack | null = () => null

export function setLookBack(find: (question: string) => LookBack | null): void {
  lookBackFor = find
}

/** What goes with a question from the history on this Mac: only the few things it plainly matches, or nothing. */
function lookBackField(question: string): { lookBack?: LookBack } {
  try {
    const found = lookBackFor(question)
    return found ? { lookBack: found } : {}
  } catch {
    return {}
  }
}

export async function askHeardQuestion(deviceId: string, heard: HeardQuestion, audio: ArrayBuffer, mimeType: string, durationMs = 0): Promise<DirectAnswer> {
  askListener?.({ phase: 'started', via: 'voice', voice: { bytes: new Uint8Array(audio.slice(0)), mediaType: mimeType, durationMs } })
  let answer: DirectAnswer
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...speechHeaders() },
      body: JSON.stringify({ heard, ...lookBackField(heard.text) })
    })
    answer = await readDirectAnswer(response)
    // The live stream misheard it (a language they don't speak): the recording is heard again on the server.
    if ('error' in answer && answer.error.code === 'heard_unsure') answer = await sendRecording(deviceId, audio, mimeType)
  } catch (error) {
    answer = { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
  askListener?.({ phase: 'finished', via: 'voice', answer })
  return answer
}

/** Silent mode: a typed question, answered as a card and marks with no voice. */
/** `plan`: they pressed Go on it, so the answer does its steps. */
/** `part`: they clicked this part (its index in the card's objects) of the 3D model on `followUpCard`; answered in words only. */
export async function askTypedQuestion(
  deviceId: string,
  text: string,
  followUpCard: AnswerCard | null,
  plan?: { title: string; steps: string[] },
  part?: number
): Promise<DirectAnswer> {
  // A plan being run is not a new question: its steps join the history under the one that proposed it.
  if (!plan) askListener?.({ phase: 'started', via: 'typed' })
  let answer: DirectAnswer
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The card still on screen, so "make it case-insensitive" or "explain step 2" works on it.
      body: JSON.stringify({
        text,
        ...(followUpCard ? { card: followUpCard } : {}),
        ...(plan ? { plan } : {}),
        ...(part !== undefined ? { part } : {}),
        // A new question looks back through their history; a plan being run or a part of the picture does not.
        ...(!plan && part === undefined ? lookBackField(text) : {})
      })
    })
    answer = await readDirectAnswer(response)
  } catch (error) {
    answer = { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
  if (!plan) askListener?.({ phase: 'finished', via: 'typed', typedText: text, answer })
  return answer
}

/**
 * A walkthrough's next turn (src/main/walkthrough.ts): what ended the lit step, sent once their new screen is on its
 * way. Spoken, like the question that started it, and not a new question in their history: it carries that one on.
 */
export async function askWalkthroughTurn(deviceId: string, turn: WalkthroughTurn): Promise<DirectAnswer> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/ask`, {
      method: 'POST',
      // Their languages, so the next step is said in the one they asked in.
      headers: { 'content-type': 'application/json', ...speechHeaders() },
      body: JSON.stringify({ walkthrough: turn })
    })
    return await readDirectAnswer(response)
  } catch (error) {
    return { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
}

/**
 * A message typed in the Hub's chat, with the conversation it carries on (`history`) and the card it showed last, and
 * what the buddy knows (no key press saved that for it). Answered in words, and with cards that go to the Hub.
 */
export async function askInHub(
  deviceId: string,
  text: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  lastCard: AnswerCard | null,
  buddy: BuddyContext
): Promise<DirectAnswer> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, ...(lastCard ? { card: lastCard } : {}), hub: { history, buddy } })
    })
    if (!response.ok) {
      const errorBody = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
      // Said in the Hub: no limit card on their screen for a message typed here.
      return { error: { code: errorBody?.error?.code ?? 'server_error', message: errorBody?.error?.message ?? `status ${response.status}` } }
    }
    const answer = (await response.json()) as DirectAnswer
    if ('usage' in answer && answer.usage) usageListener?.(answer)
    return answer
  } catch (error) {
    return { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
}

/**
 * Dictation: the server's speech-to-text ('' for silence). A whole recording is
 * also tidied by a model; a `phrase` (cut at a pause) isn't, and carries the
 * text before it for context. Errors come back as values.
 */
/** How long a dictated phrase waits on the server before this Mac's own model hears it instead. */
const CLOUD_PHRASE_TIMEOUT_MS = 6_000
/** The same for a whole recording, sent at once when the live stream failed. */
const CLOUD_RECORDING_TIMEOUT_MS = 30_000

export async function transcribeDictation(
  deviceId: string,
  audio: ArrayBuffer,
  mimeType: string,
  phrase?: { isPhrase?: boolean; previousText?: string } | boolean,
  /** Where it is being dictated (the app, its window, what is selected and on screen), for the tidy model to read it by. */
  context?: DictationContext | null
): Promise<{ text: string; language?: string } | { error: { code: string; message: string } }> {
  try {
    const isPhrase = typeof phrase === 'boolean' ? phrase : (phrase?.isPhrase ?? Boolean(phrase))
    const previousText = typeof phrase === 'object' && phrase !== null ? phrase.previousText : undefined
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/dictate${isPhrase ? '?phrase=1' : ''}`, {
      method: 'POST',
      headers: {
        'content-type': mimeType,
        ...speechHeaders({ writeAs: true }),
        ...customWordsHeaders(),
        ...dictationAppHeaders(),
        ...dictationContextHeaders(context),
        ...(previousText ? { 'x-previous-text': encodeURIComponent(previousText) } : {})
      },
      body: Buffer.from(audio),
      // A phrase normally comes back in well under a second; on a network that has gone bad it never does, and the
      // Mac's own model is surer than waiting. A whole recording gets longer, being longer.
      signal: AbortSignal.timeout(isPhrase ? CLOUD_PHRASE_TIMEOUT_MS : CLOUD_RECORDING_TIMEOUT_MS)
    })
    if (response.ok) return (await response.json()) as { text: string; language?: string }
    const errorBody = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
    return { error: { code: errorBody?.error?.code ?? 'server_error', message: errorBody?.error?.message ?? `status ${response.status}` } }
  } catch (error) {
    return { error: { code: 'connect_failed', message: error instanceof Error ? error.message : String(error) } }
  }
}

/**
 * A dictation's words, tidied by a fast model (spoken corrections applied, fillers gone) or, in 'english' mode, also
 * written as English, or null when it's slow, over its limit or unreachable: the caller pastes what was heard.
 * Words only; no audio and no screen go with it.
 */
export async function tidyDictation(
  deviceId: string,
  text: string,
  timeoutMs: number,
  mode: 'tidy' | 'english' | 'dictation' = 'tidy',
  context?: DictationContext | null
): Promise<string | null> {
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/dictate/tidy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...speechHeaders(), ...customWordsHeaders() },
      body: JSON.stringify({ text, mode, ...(context ? { context } : {}) }),
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (!response.ok) return null
    const body = (await response.json().catch(() => null)) as { text?: unknown } | null
    return typeof body?.text === 'string' && body.text.trim() ? body.text : null
  } catch {
    return null
  }
}

/** Which engine the next dictation uses, with a single-use token for live streaming (the server holds the ElevenLabs key). */
export async function mintDictationToken(deviceId: string): Promise<DictationStart> {
  // Their languages and own words, so a live stream listens for the right languages and spells their names.
  const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/dictation-token`, {
    method: 'POST',
    headers: { ...speechHeaders({ writeAs: true }), ...customWordsHeaders() }
  })
  const body = (await response.json().catch(() => null)) as { engine?: string; token?: string; url?: string; error?: { code?: string; message?: string } } | null
  if (response.ok && body?.engine === 'phrases') return { engine: 'phrases' }
  if (response.ok && body?.engine === 'realtime' && body.token) return { engine: 'realtime', token: body.token }
  if (response.ok && body?.engine === 'deepgram' && body.token && body.url) return { engine: 'deepgram', url: body.url, token: body.token }
  throw new Error(`${body?.error?.code ?? 'server_error'}: ${body?.error?.message ?? `status ${response.status}`}`)
}

/** Who the user's buddy is and what it knows about them, sent with each question. */
export interface BuddyContext {
  buddy: BuddyId | null
  name: string | null
  use: ProfileUse | null
  memories: Array<{ at: number; note: string }>
  scraps?: ScrapSummary[]
  /** How many scraps they have in all; `scraps` is only the newest few. */
  scrapCount?: number
  /** Short excerpts of recent dictations, only when they switched that on (Settings → Data & Privacy). */
  dictations?: DictationExcerpt[]
  /** How many past conversations Wiser can look through; only while they let it remember conversations. */
  conversationCount?: number
  /** A walkthrough going on: what they asked to be shown, the steps taken, and the step lit now. */
  walkthrough?: WalkthroughSnapshot
  /** Guided Mastery / Tutor mode: teach with step-by-step hints instead of dumping full solutions. */
  tutorMode?: boolean
  /** Retrieved RAG snippets from the student's uploaded study materials. */
  studySnippets?: Array<{ title: string; sourceType: string; snippet: string }>
  /** Compact index of uploaded Study Vault materials so Wiser knows what notes exist. */
  studyVaultIndex?: Array<{ title: string; headline?: string }>
  /** Last few questions they asked (newest first), only when conversation memory is on. */
  recentQuestions?: Array<{ at: number; question: string }>
  /** Weak concepts flagged from past adaptive quizzes so Wiser can reinforce them. */
  weakConcepts?: string[]
}

export interface ServerMorningThread {
  title: string
  summary: string
  prompt: string
  scrapIds: string[]
}

/** Synthesizes one thoughtful Morning Thread card from recent scraps (null when unavailable). */
export async function fetchMorningThread(
  deviceId: string,
  buddyName: string | null,
  userName: string | null,
  scraps: ScrapSummary[]
): Promise<ServerMorningThread | null> {
  if (scraps.length === 0) return null
  try {
    const response = await net.fetch(`${getWiserServerUrl()}/v1/devices/${deviceId}/thread`, {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ buddyName, userName, scraps: scraps.slice(0, 12) })
    })
    if (!response.ok) return null
    const body = (await response.json().catch(() => null)) as { thread?: ServerMorningThread | null } | null
    return body?.thread ?? null
  } catch {
    return null
  }
}

/**
 * Tells the server a screenshot is on its way, so a question that arrives
 * before the image (slow connections) waits for it instead of using the last one.
 */
export async function markScreenshotPending(deviceId: string, voice: string, buddyContext: BuddyContext, parts = 2): Promise<void> {
  // Two parts are coming: the whole screen and the close-up around the cursor. The voice to answer in rides along,
  // and so does who the buddy is and what it knows about them (kept on the server only as long as the screenshot).
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}/pending?parts=${parts}&voice=${encodeURIComponent(voice)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buddyContext)
  })
  if (!response.ok) throw new Error(`screenshot pending mark failed (${response.status})`)
}

type ScreenRegion = { left: number; top: number; right: number; bottom: number }

/**
 * One short line for every scrap they have, so Wiser can look through all of them when asked about an older one
 * (server: look_through_saves). Sent on its own, never with a key press, which must stay a tiny request.
 */
/** Their saves, one line each, and a summary of each past conversation (an empty list: forget them). */
export async function uploadScrapIndex(deviceId: string, scraps: ScrapSummary[], conversations: ConversationSummary[]): Promise<void> {
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}/scrap-index`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scraps, conversations })
  })
  if (!response.ok) throw new Error(`scrap index not sent (${response.status})`)
}

/** They've started circling something: the server holds the question until its crop arrives (or `skipCircle`). */
export async function expectCircle(deviceId: string): Promise<void> {
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}/expect-circle`, { method: 'POST' })
  if (!response.ok) throw new Error(`circle expectation failed (${response.status})`)
}

/** What they started circling came to nothing: the question needn't wait for a crop. */
export async function skipCircle(deviceId: string): Promise<void> {
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}?part=circle&skip=1`, { method: 'PUT' })
  if (!response.ok) throw new Error(`circle skip failed (${response.status})`)
}

/** What came of one action the model asked for: the tool it came from, whether it worked, and what was there if not. */
export interface ActionOutcome {
  tool: string
  ok: boolean
  detail?: string
  /** declined: they said no when asked first. unconfirmed: pressed, but the window looked the same afterwards. */
  kind?: 'declined' | 'unconfirmed'
}

/**
 * Tells the server what really happened, so the model's next step is decided on it.
 *
 * Without this every tool was answered with one optimistic "done", whether or not it worked: a press that
 * found nothing was reported as a success, so the model believed it had acted and stopped with other routes
 * untried. Best effort — a question must never fail because its outcome could not be posted.
 */
export async function reportActionOutcomes(deviceId: string, answerId: string, outcomes: readonly ActionOutcome[]): Promise<void> {
  if (!outcomes.length) return
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}?part=outcome`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answerId, outcomes })
  })
  if (!response.ok) throw new Error(`action outcome upload failed (${response.status})`)
}

/** The app and window a question came from, with the open file or terminal output (null: none known). */
export async function uploadWindowContext(
  deviceId: string,
  windowContext: { appName: string; windowTitle: string | null; groundTruth: { kind: 'file' | 'terminal' | 'text'; label: string; text: string } | null
    /** What they had selected when they asked: what "this" means in "change this to Tuesday". */
    selection?: string | null
    away?: boolean
    /** Every tab the browser has open, as it names them: so a name need never be guessed to be a tab. */
    openTabs?: string[]
    otherWindows?: Array<{ appName: string; title: string; side: string; groundTruth: { kind: 'file' | 'terminal' | 'text'; label: string; text: string } | null }>
  } | null
): Promise<void> {
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}?part=context`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(windowContext ?? {})
  })
  if (!response.ok) throw new Error(`window context upload failed (${response.status})`)
}

/**
 * The screen map of the capture just sent (src/main/screenMap.ts): each thing's number and its box as fractions of
 * the screenshot, and the list as the model reads it. The server looks numbers up in it to mark or press exactly.
 */
export async function uploadScreenMap(
  deviceId: string,
  map: { items: Array<{ id: number; name: string; box: { top: number; left: number; bottom: number; right: number } }>; text: string }
): Promise<void> {
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}?part=map`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(map)
  })
  if (!response.ok) throw new Error(`screen map upload failed (${response.status})`)
}

/**
 * Sends the screen the user is looking at, so the AI can answer about it:
 * `full` is the whole display, `close-up` the sharp crop around the cursor
 * (with `region`, its place in the full image as fractions).
 */
export async function uploadScreenshot(
  deviceId: string,
  screenshot: EncodedScreenshot,
  part:
    | { kind: 'full' }
    | { kind: 'close-up'; region: ScreenRegion }
    /** A crop of what they circled with the pen: `region` is the crop, `box` the circled thing itself (both fractions of the full image). */
    | { kind: 'circle'; region: ScreenRegion; box: ScreenRegion }
): Promise<void> {
  const fractions = (region: ScreenRegion): string => [region.left, region.top, region.right, region.bottom].map((value) => value.toFixed(4)).join(',')
  const query =
    part.kind === 'full' ? 'part=full' : part.kind === 'close-up' ? `part=close-up&region=${fractions(part.region)}` : `part=circle&region=${fractions(part.region)}&box=${fractions(part.box)}`
  const response = await net.fetch(`${getWiserServerUrl()}/v1/screens/${deviceId}?${query}`, {
    method: 'PUT',
    headers: { 'content-type': screenshot.mediaType },
    body: new Uint8Array(screenshot.bytes)
  })
  if (!response.ok) throw new Error(`screenshot upload failed (${response.status})`)
}
