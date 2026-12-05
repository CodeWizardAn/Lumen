import { MAX_SCREEN_WORDS, parseCustomWords, withQuestionWords } from './customWords'
import { withoutEchoedPrompt } from './promptEcho'
import { deepgramListenUrl, heardFromStream, mintListenToken, transcribeWithDeepgram } from './deepgram'
import type { AnswerCard } from './answerCards'
import { lookBackPrompt, parseLookBack, type WalkthroughStepEnd } from './buddyContext'
import type { OpenAiChatRequest } from './conversation'
import { CONVERSATION_GAP_MS, type ConversationTurn } from './conversationMemory'
import type { ElevenLabsSpeechEnv } from './elevenLabsSpeech'
import { isEnglishFirst, isInTheirLanguages, parseSpokenLanguages, replyLanguageFor, speechSetupFor, type SpeechSetup, type SpokenLanguage } from './languages'
import type { ScreenStore } from './screenStore'
import { judgeTopic, type TopicJudgeEnv, type TopicVerdict } from './topicJudge'
import { consumeFreeQuestion, type PaymentsEnv } from './payments'
import { MAX_PLAN_STEPS } from './screenTools'
import type { UsageLimiter } from './usageLimiter'
import { withoutDrawing } from './visuals'

/**
 * A spoken question. The app records while the key is held and posts the audio
 * here when it's released. Groq's Whisper turns it into text (ElevenLabs Scribe
 * if Groq fails), and the answer pipeline (voice, marks, typing, card)
 * runs on it, all delivered over the device's event socket.
 */

export interface DirectQuestionEnv extends ElevenLabsSpeechEnv, TopicJudgeEnv, PaymentsEnv {
  SCREENS: DurableObjectNamespace<ScreenStore>
  USAGE: DurableObjectNamespace<UsageLimiter>
  QUESTIONS_PER_DEVICE_PER_HOUR: string
  QUESTIONS_PER_NETWORK_PER_HOUR: string
  QUESTIONS_PER_DAY: string
  /** Groq Whisper: free and faster than Scribe; Scribe is the fallback. */
  GROQ_API_KEY?: string
  /** Deepgram, heard first when set (npx wrangler secret put DEEPGRAM_API_KEY). */
  DEEPGRAM_API_KEY?: string
  /** The Deepgram Flux Hindi voice for Hindi and Hinglish answers, for a picked voice without one of its own ("flux-nikhil-hi"). */
  DEEPGRAM_HINGLISH_VOICE?: string
  /** "off": Aura-2 voices are asked a sentence at a time instead of streamed over one socket per answer. */
  DEEPGRAM_STREAMING?: string
}

/** Runs one chat request through the screen-answer pipeline. */
export type AnswerPipeline = (chatRequest: OpenAiChatRequest) => Promise<Response>

/** A held key is seconds of speech; this is several minutes of compressed audio. */
export const MAX_AUDIO_BYTES = 5_000_000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const WHISPER_MODEL = 'whisper-large-v3-turbo'
/** Past this, Scribe gets the question instead (Scribe itself takes ~0.6-0.9 s). */
const WHISPER_TIMEOUT_MS = 5_000
/**
 * Whisper copies the style of its prompt: this primes Whisper for natural voice questions to Wiser.
 */
const WHISPER_PROMPT = 'Hello Wiser, can you help me with this? What is on my screen right now?'
/** Whisper's confidence that a stretch is silence; above this, the words in it are made up. */
const WHISPER_NO_SPEECH_CUTOFF = 0.6
/** What Whisper writes for silence or noise (learned from subtitles), checked when the whole question is just this. */
const WHISPER_SILENCE_PHRASES = /^(thank you|thanks for watching|thank you for watching|you|bye|okay|subscribe|please subscribe)[.!]?$/i
/** Who Wiser is, ahead of the rules every answer follows. */
const DIRECT_MODE_PROMPT = `You are Wiser, a friendly AI buddy that lives on the user's computer. Keep every answer short, because it is spoken out loud. If you don't know something, say so honestly.`

/** Typed, where they can't talk out loud: the answer is read, not heard. */
const SILENT_MODE_PROMPT = `You are Wiser, a friendly AI buddy that lives on the user's computer. They typed this question because they can't talk or listen right now (an office, a library): your words are shown as text on a card beside their cursor, never spoken. Keep it short and scannable: two to four sentences, or a card when the answer has shape. If you don't know something, say so honestly.`
/** A chat in the Wiser Hub, usually carrying on a past conversation shown above it there. */
const HUB_CHAT_PROMPT = `You are Wiser, a friendly AI buddy that lives on the user's computer. They are chatting with you in the Wiser Hub, Wiser's own window, often to carry on a conversation you two had earlier (its turns come before this question). Their screen is not in front of you here and you can't act on it; if they ask for something on their screen, tell them to ask with the keys (Control and Option) from where it is. Write the way a smart friend writes in a chat: clear and to the point, short paragraphs or a short list. When a picture, a worked solution or a table would help, show it with show_card or show_visual: it appears in the chat.`
const MAX_TYPED_QUESTION_LENGTH = 1_000
/** How much of a past conversation comes with a Hub chat message. */
const MAX_HUB_TURNS = 24
const MAX_HUB_TURN_LENGTH = 2_000

/** The card still on screen, as JSON for the model to read; long ones are cut. A picture comes without its drawing (the drawing call gets that). */
const MAX_FOLLOW_UP_CARD_LENGTH = 4_000
/**
 * A spoken follow-up works on the card shown this recently (the app's own window for typed ones): as long as the
 * conversation it belongs to is open. At 2 minutes, "explain step 2 of that" found no picture to explain.
 */
export const FOLLOW_UP_WINDOW_MS = CONVERSATION_GAP_MS
/** How much of what was shown is kept with the answer in the conversation: its title and its first steps. */
const MAX_SHOWN_STEPS = 6
const MAX_SHOWN_STEP_LENGTH = 120

/** What was on screen with an answer, in a line: "(Shown with this answer: a picture, "Two Sum": 1. ... 2. ...)". */
export function shownLine(card: Pick<AnswerCard, 'kind' | 'title'> & { steps?: unknown; points?: unknown }): string {
  const steps: unknown[] = Array.isArray(card.steps) ? card.steps : Array.isArray(card.points) ? card.points : []
  const kind = card.kind === 'diagram' || card.kind === 'scene' ? 'a picture' : `a ${card.kind} card`
  const listed = steps
    .slice(0, MAX_SHOWN_STEPS)
    .map((step, index) => `${index + 1}. ${String(step).replace(/\s+/g, ' ').slice(0, MAX_SHOWN_STEP_LENGTH)}`)
    .join(' ')
  return `(Shown with this answer: ${kind}, "${card.title}"${listed ? `: ${listed}` : ''})`
}

interface HubChat {
  /** The conversation so far, oldest first, as the Hub shows it. */
  history: Array<{ role: 'user' | 'assistant'; text: string }>
  buddy: unknown
}

function readTypedQuestion(
  json: unknown
): {
  text: string
  followUpCard: string | null
  plan: { title: string; steps: string[] } | null
  hub: HubChat | null
  part: PicturePart | null
  cardParts: CardPartList | null
  walkthrough: WalkthroughTurn | null
} | null {
  const body = json as { text?: unknown; card?: unknown; plan?: unknown; hub?: unknown; part?: unknown; walkthrough?: unknown } | null
  // A walkthrough's next turn is what they just did, put in words here: the app sends no question of its own.
  const walkthrough = parseWalkthroughTurn(body?.walkthrough)
  if (walkthrough) {
    return { text: walkthroughTurnText(walkthrough), followUpCard: null, plan: null, hub: null, part: null, cardParts: null, walkthrough }
  }
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_TYPED_QUESTION_LENGTH) : ''
  if (!text) return null
  const card = body?.card && typeof body.card === 'object' ? JSON.stringify(withoutDrawing(body.card)).slice(0, MAX_FOLLOW_UP_CARD_LENGTH) : null
  return { text, followUpCard: card, plan: parsePlan(body?.plan), hub: parseHubChat(body?.hub), part: picturePart(body?.card, body?.part), cardParts: cardPartList(body?.card), walkthrough: null }
}

/**
 * The next turn of a walkthrough (src/main/walkthrough.ts): what ended the lit step, and the walkthrough's goal and
 * that step's name. Everything else about it (the steps before) comes with the buddy's context (buddyContext.ts).
 */
export interface WalkthroughTurn {
  /** How the lit step ended, or `hand-over`: they pressed "Do it for me". */
  ended: WalkthroughStepEnd | 'hand-over'
  goal: string
  /** The lit step's control. */
  label: string
  /** What they clicked instead, when the screen map could name it. */
  clicked: string | null
  /** Started by a typed question: answered on screen, not spoken. */
  silent: boolean
  /** The app's count of its looks at their screen: sent back with the step, so the app knows an answer that came late. */
  turn: number | null
}

const WALKTHROUGH_TURN_ENDS = new Set(['clicked', 'clicked-elsewhere', 'window-changed', 'pressed-return', 'pressed-next', 'hand-over'])

/** The title of a card sent as JSON (a typed question's card on screen), for telling a follow-up about it. */
function cardTitleOf(cardJson: string): string | null {
  try {
    const title = (JSON.parse(cardJson) as { title?: unknown }).title
    return typeof title === 'string' && title.trim() ? title.trim() : null
  } catch {
    return null
  }
}

export function parseWalkthroughTurn(value: unknown): WalkthroughTurn | null {
  const input = value as Record<string, unknown> | null
  if (!input || typeof input !== 'object' || typeof input['ended'] !== 'string' || !WALKTHROUGH_TURN_ENDS.has(input['ended'])) return null
  const words = (raw: unknown, length: number): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, length) : '')
  const goal = words(input['goal'], 300)
  if (!goal) return null
  const clicked = words(input['clicked'], 60)
  const turn = typeof input['turn'] === 'number' && Number.isInteger(input['turn']) && input['turn'] > 0 ? input['turn'] : null
  return { ended: input['ended'] as WalkthroughTurn['ended'], goal, label: words(input['label'], 60), clicked: clicked || null, silent: input['silent'] === true, turn }
}

/**
 * What they did, as their turn in the conversation. It quotes the goal in their own words, which also keeps the answer
 * in the language they asked in (conversation.ts isSpeakingHinglish reads the last turn).
 */
export function walkthroughTurnText(turn: WalkthroughTurn): string {
  const quoted = (text: string): string => `"${text.replace(/"/g, "'")}"`
  const lit = turn.label ? quoted(turn.label) : 'the step you lit'
  const what =
    turn.ended === 'hand-over'
      ? 'do the rest for me'
      : turn.ended === 'clicked'
        ? `I clicked ${lit}`
        : turn.ended === 'clicked-elsewhere'
          ? `I clicked ${turn.clicked ? quoted(turn.clicked) : 'something else'} instead of ${lit}, and my screen changed`
          : turn.ended === 'pressed-return'
            ? 'I pressed Return'
            : turn.ended === 'pressed-next'
              ? `I did ${lit} and pressed Next`
              : 'my window changed'
  return `(Walking me through ${quoted(turn.goal)}: ${what}.)`
}

/** Told with a walkthrough's next turn: how to carry it on from their new screen. */
export function walkthroughTurnPrompt(turn: WalkthroughTurn): string {
  if (turn.ended === 'hand-over') {
    return 'They pressed "Do it for me" during the walkthrough: do the rest of it yourself now, with your tools, from their screen as it is, and say in a few words what you are doing. A step that cannot be taken back still waits for their yes (ask_first).'
  }
  return 'This turn carries the walkthrough on. Their screenshot is their screen now, after what they just did: call guide_step for the next step, counting on from the steps taken, or guide_done if this screen shows the task is done. If it shows they went somewhere else, light the way back. Say only that step\'s line.'
}

/** The parts of a 3D model on a card, numbered for [[part N]] (screenMarks.ts): how Wiser points into its own card. */
export interface CardPartList {
  /** How many parts the model has: N runs from 1 to this. */
  count: number
  /** For the model: each part's number and what it is, and how to point at one. */
  prompt: string
}

/** A scene card's parts as a numbered list (by their place in its objects), or null for any other card. */
export function cardPartList(card: unknown): CardPartList | null {
  const scene = card as { kind?: unknown; objects?: unknown } | null
  if (!scene || typeof scene !== 'object' || scene.kind !== 'scene' || !Array.isArray(scene.objects) || scene.objects.length === 0) return null
  const lines = scene.objects.slice(0, MAX_OTHER_PARTS + 1).flatMap((object: unknown, index: number) => {
    const line = partLine(object)
    return line ? [`${index + 1}. ${line}`] : []
  })
  if (lines.length === 0) return null
  return {
    count: scene.objects.length,
    prompt: [
      'The 3D model on that card, part by part (number, then what it is):',
      ...lines,
      'To point at one of its parts while you talk about it, write [[part N]] right after you name it, N from this list ("the spark plug [[part 5]] fires the fuel"): the card holds that part up as you say it, wherever they have moved the card.'
    ].join('\n')
  }
}

/** A part of a 3D model they clicked on its card, as the model is told about it. */
export interface PicturePart {
  /** The model's title. */
  title: string
  /** The part they clicked, as JSON: its name if it has one, its shape, colour, place and size. */
  part: string
  /** Each of the model's other parts the same way, so an unnamed part can be told by where it sits among them. */
  others: string[]
}

const MAX_PART_LABEL_LENGTH = 80
const MAX_PART_TITLE_LENGTH = 120
/** A scene has at most a few dozen parts; past this the rest add little. */
const MAX_OTHER_PARTS = 40

/** One part in a line of JSON: only what says what it is, with its numbers rounded. */
function partLine(value: unknown): string | null {
  const object = value as Record<string, unknown> | null
  if (!object || typeof object !== 'object' || Array.isArray(object)) return null
  const text = (field: unknown, limit: number): string | undefined => (typeof field === 'string' && field.trim() ? field.trim().slice(0, limit) : undefined)
  const vector = (field: unknown): number[] | undefined =>
    Array.isArray(field) && field.length === 3 && field.every((number) => typeof number === 'number' && Number.isFinite(number))
      ? field.map((number: number) => Math.round(number * 100) / 100)
      : undefined
  const shape = text(object['shape'], 20)
  if (!shape) return null
  return JSON.stringify({
    label: text(object['label'], MAX_PART_LABEL_LENGTH) ?? null,
    shape,
    color: text(object['color'], 20),
    position: vector(object['position']),
    size: vector(object['size']),
    finish: text(object['finish'], 20)
  })
}

/** The part clicked on a scene card, or null when this isn't one (no scene, no such part). */
export function picturePart(card: unknown, index: unknown): PicturePart | null {
  const scene = card as { kind?: unknown; title?: unknown; objects?: unknown } | null
  if (!scene || typeof scene !== 'object' || scene.kind !== 'scene' || !Array.isArray(scene.objects)) return null
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= scene.objects.length) return null
  const part = partLine(scene.objects[index])
  if (!part) return null
  const others = scene.objects
    .flatMap((object: unknown, at: number) => (at === index ? [] : [partLine(object)]))
    .filter((line): line is string => line !== null)
    .slice(0, MAX_OTHER_PARTS)
  const title = typeof scene.title === 'string' ? scene.title.trim().slice(0, MAX_PART_TITLE_LENGTH) : ''
  return { title, part, others }
}

/** What the model is told when they click a part: which one, among the rest, and that its words go on the card. */
export function picturePartPrompt(part: PicturePart, card: string | null): string {
  return [
    `They clicked one part of the 3D model you showed them${part.title ? `, "${part.title}"` : ''}, to find out what it is. The part they clicked: ${part.part}`,
    part.others.length ? `The model's other parts, one per line:\n${part.others.join('\n')}` : '',
    card ? `The card the model is on (JSON): ${card}` : '',
    "In two or three short sentences, tell them what this part is and what it does in this model, in plain words; your words appear on the card, under the model, so end there: no question or offer after them. If it has no label, work out what it is from its shape, size and place among the others, and name it. Don't read its colour or shape back to them."
  ]
    .filter(Boolean)
    .join('\n')
}

/** A Hub chat's history, checked: only turns with a role and words, the newest MAX_HUB_TURNS. */
export function parseHubChat(value: unknown): HubChat | null {
  const hub = value as { history?: unknown; buddy?: unknown } | null
  if (!hub || typeof hub !== 'object' || !Array.isArray(hub.history)) return null
  const history = hub.history
    .filter((turn): turn is { role: 'user' | 'assistant'; text: string } => (turn?.role === 'user' || turn?.role === 'assistant') && typeof turn?.text === 'string')
    .map((turn) => ({ role: turn.role, text: turn.text.trim().slice(0, MAX_HUB_TURN_LENGTH) }))
    .filter((turn) => turn.text)
    .slice(-MAX_HUB_TURNS)
  return { history, buddy: hub.buddy ?? null }
}

/**
 * A spoken question the app already heard while it was being asked (its live stream, see startQuestionListening):
 * `{ heard: { text, language, confidence } }`. Only the words come; it is treated as spoken, not typed.
 */
function readStreamedQuestion(json: unknown): { text: string; language: string | null; confidence: number | null } | null {
  const heard = (json as { heard?: { text?: unknown; language?: unknown; confidence?: unknown } } | null)?.heard
  const text = typeof heard?.text === 'string' ? heard.text.trim().slice(0, MAX_TYPED_QUESTION_LENGTH) : ''
  if (!text) return null
  const language = typeof heard?.language === 'string' && /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(heard.language) ? heard.language : null
  const confidence = typeof heard?.confidence === 'number' && heard.confidence >= 0 && heard.confidence <= 1 ? heard.confidence : null
  return { text, language, confidence }
}

/** The plan they pressed Go on, as the card showed it. */
function parsePlan(value: unknown): { title: string; steps: string[] } | null {
  const plan = value as { title?: unknown; steps?: unknown } | null
  if (!plan || typeof plan.title !== 'string' || !Array.isArray(plan.steps)) return null
  const steps = plan.steps.filter((step): step is string => typeof step === 'string' && step.trim().length > 0).map((step) => step.slice(0, 160)).slice(0, MAX_PLAN_STEPS)
  return steps.length ? { title: plan.title.slice(0, 80), steps } : null
}

/** Doing a plan they approved: every step, checked on the screen, ticked off as it's done. */
function planRunPrompt(plan: { title: string; steps: string[] }): string {
  return [
    `They approved this plan and pressed Go: "${plan.title}". Do it now, step by step, with your tools:`,
    ...plan.steps.map((step, index) => `${index + 1}. ${step}`),
    'After each action you get a new screenshot. When it shows a step really worked, call step_done with its number in the same response as the next step\'s first action (for the last step, with your closing sentence). Use open_app to move to another app. If a step can\'t be done (something missing, a login, anything that pays, deletes or sends that the plan didn\'t say), stop there and say why in one sentence. When every step is done, say what you did in one short sentence, with any number they will want (a total, a count).'
  ].join('\n')
}

export async function answerDirectQuestion(
  request: Request,
  env: DirectQuestionEnv,
  executionContext: ExecutionContext,
  deviceId: string,
  answerPipeline: AnswerPipeline
): Promise<Response> {
  const startedAt = Date.now()
  const contentType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? ''
  const json: unknown = contentType === 'application/json' ? await request.json().catch(() => null) : null
  // Spoken, and already heard by the app's live stream while it was asked: only the words came.
  const streamed = readStreamedQuestion(json)
  // Silent mode: a typed question, answered on screen only (no voice).
  const typed = json !== null && !streamed ? readTypedQuestion(json) : null
  if (contentType === 'application/json' && !typed && !streamed) return questionError(400, 'bad_question', 'Expected { "text": "..." }')
  if (!typed && !streamed && !contentType.startsWith('audio/')) return questionError(415, 'bad_audio', 'Expected an audio recording')
  if (!typed && !streamed && !env.GROQ_API_KEY && !env.ELEVENLABS_API_KEY) {
    return questionError(503, 'not_configured', 'Speech recognition is not set up on the server')
  }
  const audio = typed || streamed ? new ArrayBuffer(0) : await request.arrayBuffer()
  if (!typed && !streamed && (audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES)) return questionError(413, 'bad_audio', 'Recording is empty or too long')

  // Limits and speech-to-text side by side. The limits' counters are slow to wake (~2 s for the first
  // question in a while), so the answer never waits for them: a device over its limit is still
  // counted now and stopped on its next question.
  const audioReadMs = Date.now() - startedAt
  let limitError: Response | null = null
  let deviceUsage: QuestionUsage | null = null
  // A walkthrough is one question: its next steps, and a plan's steps being done, are not counted against the free day.
  const isFreeQuestion = !typed?.walkthrough && !typed?.plan
  const limitsChecked = consumeQuestionAllowance(request, env, deviceId, undefined, (usage) => (deviceUsage = usage)).then(async (error) => {
    limitError = error
    if (!error && isFreeQuestion) {
      const free = await consumeFreeQuestion(env, deviceId).catch(() => null)
      // The free day is the count worth showing them; a Pro device just says so.
      if (free?.pro) deviceUsage = deviceUsage ? { ...deviceUsage, pro: true } : null
      else if (free) {
        deviceUsage = { used: free.used, limit: free.limit, resetsInMinutes: free.resetsInMinutes, period: 'day' }
        if (!free.allowed) {
          console.log(`direct: today's ${free.limit} free questions are used up`)
          limitError = questionError(402, 'free_limit', `That's today's ${free.limit} free questions; more in ${Math.ceil(free.resetsInMinutes / 60)} h`)
        }
      }
    }
    console.log(`direct: limits checked after ${Date.now() - startedAt} ms`)
  })
  executionContext.waitUntil(limitsChecked)
  // What the model is told besides the question doesn't depend on it, so it is read while the speech is turned into text
  // (the database wake-up took 0.3 to 0.6 s after the question was known).
  const screenStore = env.SCREENS.get(env.SCREENS.idFromName(deviceId))
  const historyRead = screenStore.readConversation()
  const rememberedCardRead = typed ? null : screenStore.readRememberedCard(FOLLOW_UP_WINDOW_MS)
  // Used only if a question is heard; a failure with nothing to answer is nobody's business (and not an unhandled rejection).
  historyRead.catch(() => undefined)
  rememberedCardRead?.catch(() => undefined)
  const spokenLanguages = parseSpokenLanguages(request.headers.get('x-wiser-languages'))
  // Their own words and the names on their screen, so "what does Supabase say here" is heard as Supabase.
  const questionSetup = withQuestionWords(
    questionSpeechSetup(spokenLanguages),
    parseCustomWords(request.headers.get('x-wiser-words')),
    parseCustomWords(request.headers.get('x-wiser-screen-words'), MAX_SCREEN_WORDS)
  )
  const heard = typed ? null : streamed ? heardFromStream(streamed, questionSetup) : await transcribeHeard(audio, contentType, env, questionSetup, true)
  // Heard live as a language or script they don't speak: misheard. The app sends the recording instead, which
  // Whisper hears with its own checks. Never answered (or acted on) as it stands.
  if (streamed && heard && !isInTheirLanguages(heard, questionSetup)) {
    console.log(`direct: heard live as ${heard.language ?? 'an unnamed language'}, outside the chosen ones; asking for the recording`)
    return questionError(422, 'heard_unsure', 'Heard in a language you did not choose')
  }
  const rawQuestion = typed ? typed.text : (heard?.text ?? null)
  const question = rawQuestion && !typed && !streamed ? withoutEchoedPrompt(rawQuestion, questionSetup.prompt) : rawQuestion
  // A language beyond English and Hinglish, spoken by somebody who chose it: the answer is in it too.
  const replyLanguage = replyLanguageFor(heard?.language, spokenLanguages)
  if (limitError) return limitError
  if (question === null) return questionError(502, 'speech_failed', "Couldn't understand the recording")
  console.log(
    typed?.walkthrough
      ? `direct: walkthrough, ${typed.walkthrough.ended === 'hand-over' ? 'handed over to do the rest' : `the lit step ended (${typed.walkthrough.ended})`}`
      : typed
      ? `direct: typed question, ${question.length} characters${typed.part ? ', about a part of a 3D model' : ''}`
      : streamed
        ? `direct: heard live on the device, ${question.length} characters`
        : `direct: heard ${question.length} characters in ${Date.now() - startedAt} ms (audio ${audio.byteLength} bytes read in ${audioReadMs} ms)`
  )
  if (!question) return Response.json({ question: '', answer: '' })

  // Nothing was made out: answer that, and keep this turn away from the stored conversation entirely, so a
  // garbled press neither gets the last subject's answer nor becomes context for the next question.
  const garbled = !typed && typeof heard?.confidence === 'number' && heard.confidence < DID_NOT_CATCH_IT
  if (garbled) {
    console.log(`direct: did not catch the question (Whisper confidence ${heard!.confidence!.toFixed(2)}); asking them to say it again`)
    const answerResponse = await answerPipeline({
      model: 'wiser-vision',
      stream: true,
      ...(replyLanguage ? { wiser_reply_language: replyLanguage } : {}),
      messages: [
        { role: 'system', content: `${DIRECT_MODE_PROMPT}\n[wiser_device: ${deviceId}]` },
        {
          role: 'user',
          content:
            'The microphone picked up speech but none of it could be made out. Say in one short sentence that you did not catch that and ask them to say it again. Do not guess at what they wanted, do not mention anything from earlier, and do not look at their screen.'
        }
      ]
    })
    const answer = await readSpokenAnswer(answerResponse)
    await limitsChecked
    return Response.json({ question: '', answer, ...(deviceUsage ? { usage: deviceUsage } : {}) })
  }

  const earlierTurns = await historyRead
  // Typed questions bring the card on screen with them; a spoken one gets the card the server just sent.
  const rememberedCard = rememberedCardRead ? await rememberedCardRead : null
  // Does it carry on that conversation or start another? Asked beside the answer, never in front of it. A walkthrough's
  // next turn, a plan being carried out and a part of the picture on screen always carry on; a Hub chat says which itself.
  const carriesOnByItself = Boolean(typed?.walkthrough || typed?.plan || typed?.part || typed?.hub)
  const topicJudged: Promise<TopicVerdict | null> =
    earlierTurns.length && !carriesOnByItself
      ? judgeTopic(env, earlierTurns, question, typed?.followUpCard ? cardTitleOf(typed.followUpCard) : rememberedCard ? (rememberedCard as { title?: string }).title ?? null : null).catch(() => null)
      : Promise.resolve(null)
  const quickTopic = earlierTurns.length && !carriesOnByItself
    ? await Promise.race([topicJudged, new Promise<null>((resolve) => setTimeout(() => resolve(null), 350))])
    : null
  const activeEarlierTurns = quickTopic === 'new' ? [] : earlierTurns.slice(-4)
  const lookedBack = typed?.hub || typed?.part || typed?.walkthrough || typed?.plan ? null : parseLookBack((json as { lookBack?: unknown } | null)?.lookBack)
  if (lookedBack) console.log(`direct: looked back: ${lookedBack.conversations.length} past conversations, ${lookedBack.dictations.length} dictations`)
  const followUpCard = typed?.followUpCard ?? (rememberedCard ? JSON.stringify(withoutDrawing(rememberedCard)).slice(0, MAX_FOLLOW_UP_CARD_LENGTH) : null)
  const hub = typed?.hub ?? null
  const part = typed?.part ?? null
  // A 3D model on the card on their screen: its parts can be pointed at. Not in the Hub, where the card isn't on their screen.
  const cardParts = hub || part ? null : typed ? typed.cardParts : cardPartList(rememberedCard)
  const chatRequest: OpenAiChatRequest = {
    model: 'wiser-vision',
    stream: true,
    // A walkthrough is spoken or shown, like the question that started it.
    ...(typed && (!typed.walkthrough || typed.walkthrough.silent) ? { wiser_silent: true } : {}),
    ...(typed?.walkthrough
      ? {
          wiser_walkthrough: typed.walkthrough.ended === 'hand-over' ? ('hand-over' as const) : ('next' as const),
          wiser_walkthrough_goal: typed.walkthrough.goal,
          ...(typed.walkthrough.turn !== null ? { wiser_walkthrough_turn: typed.walkthrough.turn } : {})
        }
      : {}),
    ...(part ? { wiser_about_picture: true } : {}),
    ...(cardParts ? { wiser_card_parts: cardParts.count } : {}),
    ...(hub ? { wiser_hub: true, wiser_buddy_context: hub.buddy } : {}),
    ...(typed?.plan ? { wiser_plan: typed.plan } : {}),
    ...(replyLanguage ? { wiser_reply_language: replyLanguage } : {}),
    messages: [
      // The device line is how the pipeline finds this device's screenshot.
      { role: 'system', content: `${hub ? HUB_CHAT_PROMPT : typed && (!typed.walkthrough || typed.walkthrough.silent) ? SILENT_MODE_PROMPT : DIRECT_MODE_PROMPT}\n[wiser_device: ${deviceId}]` },
      // A follow-up on the card still on screen: the model iterates on its own work.
      ...(part
        ? [{ role: 'system', content: picturePartPrompt(part, followUpCard) }]
        : followUpCard
        ? [
            {
              role: 'system',
              content: `The card you showed them last (JSON): ${followUpCard}\nIf this question is about it ("make it case-insensitive", "explain step 2", "shorter", "now in 3D", "zoom in on the engine", "label the parts"), work on that card: answer about it, or show the updated card with show_card; to change a picture, call show_visual with changes_picture true and a brief of just the change (the illustrator has the picture as it is). If it's a new question, ignore it.\nThe card is Wiser's own, shown on top of their screen: it is not in the screenshot, so never circle or mark anything on it as if it were on their screen.${cardParts ? `\n${cardParts.prompt}` : ''}`
            }
          ]
        : []),
      ...(typed?.plan ? [{ role: 'system', content: planRunPrompt(typed.plan) }] : []),
      ...(typed?.walkthrough ? [{ role: 'system', content: walkthroughTurnPrompt(typed.walkthrough) }] : []),
      // What the app found in their older history for these words (src/shared/lookBack.ts): rarely anything.
      ...(lookedBack ? [{ role: 'system', content: lookBackPrompt(lookedBack, Date.now()) }] : []),
      // A Hub chat carries the conversation it continues; the spoken one kept here is another.
      ...(hub
        ? hub.history.map((turn) => ({ role: turn.role, content: turn.text }))
        : activeEarlierTurns.length
          ? [
              ...activeEarlierTurns.map((turn) => ({ role: turn.role, content: turn.text })),
              { role: 'system' as const, content: 'Answer ONLY the user\'s latest message below. Only use the earlier turns above if the latest message is clearly a follow-up to them; otherwise ignore them completely.' }
            ]
          : []),
      { role: 'user', content: question }
    ]
  }

  // Read the answer to the end: that's what drives the voice, marks and card, and what we remember.
  const answerResponse = await answerPipeline(chatRequest)
  const answer = await readSpokenAnswer(answerResponse)
  // What it showed (a card, a picture) is part of what it said: only the newest is kept as the card itself, so an
  // earlier picture in the same conversation lives on here, in a line beside the words that went with it.
  if (hub) {
    console.log(`direct: Hub chat answered in ${Date.now() - startedAt} ms (${hub.history.length} earlier turns)`)
    await limitsChecked
    return Response.json({ question, answer, continues: true, ...(deviceUsage ? { usage: deviceUsage } : {}) })
  }
  const shownNow = await screenStore.readRememberedCard(Date.now() - startedAt).catch(() => null)
  const thisTurn: ConversationTurn[] = [
    { role: 'user', text: question },
    { role: 'assistant', text: [answer, shownNow ? shownLine(shownNow) : ''].filter(Boolean).join('\n') }
  ]
  // Another subject: it begins a conversation of its own, so the next "explain that" is about this, not the last one.
  const isNewTopic = (await topicJudged) === 'new'
  if (isNewTopic) await screenStore.startConversation(thisTurn)
  else await screenStore.addToConversation(thisTurn)
  console.log(`direct: answered in ${Date.now() - startedAt} ms${isNewTopic ? ' (a new subject: a new conversation)' : ''}`)
  await limitsChecked
  // Whether this question was answered as part of the conversation before it: the app's history keeps them as one item.
  return Response.json({ question, answer, continues: earlierTurns.length > 0 && !isNewTopic, ...(deviceUsage ? { usage: deviceUsage } : {}) })
}

/**
 * How a question is heard: like dictation, English first (languages.ts isEnglishFirst), so Deepgram hears it as English
 * rather than as any of ten languages at once, which wrote English words less surely. Both the live stream and a
 * recording use this, so a streamed question and its recording are heard alike.
 */
export function questionSpeechSetup(languages: readonly SpokenLanguage[]): SpeechSetup {
  const setup = speechSetupFor(languages, WHISPER_PROMPT)
  // Told it is English, it is heard as English only: no second hearing as Hindi, which they did not choose.
  return isEnglishFirst(languages) ? { prompt: setup.prompt, language: 'en' } : setup
}

/**
 * Where the app streams a question while the keys are held (Deepgram's live speech-to-text), so it is already
 * written out when they're let go instead of being uploaded and heard then. Answered with the socket address,
 * built from the speaker's languages and words like a recording would be, and a token that opens it once: the
 * key stays here. `{ engine: 'upload' }` when there is no live stream, and the app uploads the recording as before.
 *
 * Minting is counted on its own counters, without waiting on them: the question itself is counted when it is asked.
 */
export async function startQuestionListening(request: Request, env: DirectQuestionEnv, executionContext: ExecutionContext, deviceId: string): Promise<Response> {
  if (!env.DEEPGRAM_API_KEY) return Response.json({ engine: 'upload' })
  let limitError: Response | null = null
  executionContext.waitUntil(
    consumeQuestionAllowance(request, env, deviceId, {
      counterPrefix: 'listen',
      perDevicePerHour: env.QUESTIONS_PER_DEVICE_PER_HOUR,
      perNetworkPerHour: env.QUESTIONS_PER_NETWORK_PER_HOUR,
      perDay: env.QUESTIONS_PER_DAY
    }).then((error) => void (limitError = error))
  )
  const setup = withQuestionWords(
    questionSpeechSetup(parseSpokenLanguages(request.headers.get('x-wiser-languages'))),
    parseCustomWords(request.headers.get('x-wiser-words')),
    parseCustomWords(request.headers.get('x-wiser-screen-words'), MAX_SCREEN_WORDS)
  )
  const token = await mintListenToken(env.DEEPGRAM_API_KEY)
  if (limitError) return limitError
  return token ? Response.json({ engine: 'stream', url: deepgramListenUrl(setup), token }) : Response.json({ engine: 'upload' })
}

/** Per device per hour, per network per hour, and for everyone per day. */
export interface UsageLimits {
  counterPrefix: string
  perDevicePerHour: string
  perNetworkPerHour: string
  perDay: string
}

/** This device's questions this hour, for the app to show ("12 / 120"). */
export interface QuestionUsage {
  used: number
  limit: number
  resetsInMinutes: number
  /** Which count this is: the hour's (abuse limits) or the free day's. */
  period?: 'hour' | 'day'
  /** Pro: no free-day count. */
  pro?: true
}

/** Counts one use against `limits` (a question's by default); a response to send back if one is used up. */
export async function consumeQuestionAllowance(
  request: Request,
  env: DirectQuestionEnv,
  deviceId: string,
  usageLimits: UsageLimits = {
    counterPrefix: 'question',
    perDevicePerHour: env.QUESTIONS_PER_DEVICE_PER_HOUR,
    perNetworkPerHour: env.QUESTIONS_PER_NETWORK_PER_HOUR,
    perDay: env.QUESTIONS_PER_DAY
  },
  onDeviceUsage?: (usage: QuestionUsage) => void
): Promise<Response | null> {
  // Cloudflare sets this header itself; clients can't spoof it.
  const networkAddress = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const { counterPrefix } = usageLimits
  const limits: Array<[counterName: string, limit: string, windowMs: number]> = [
    [`${counterPrefix}-device:${deviceId}`, usageLimits.perDevicePerHour, HOUR_MS],
    [`${counterPrefix}-network:${networkAddress}`, usageLimits.perNetworkPerHour, HOUR_MS],
    [`${counterPrefix}-day:${new Date().toISOString().slice(0, 10)}`, usageLimits.perDay, DAY_MS]
  ]
  for (const [counterName, limit, windowMs] of limits) {
    const usage = await env.USAGE.get(env.USAGE.idFromName(counterName)).tryConsume(Number(limit), windowMs)
    // The device's own counter comes first: that's the one worth showing them.
    if (counterName.startsWith(`${counterPrefix}-device:`)) onDeviceUsage?.({ used: usage.used, limit: Number(limit), resetsInMinutes: Math.ceil(usage.retryAfterSeconds / 60) })
    if (!usage.allowed) {
      console.log(`direct: limit reached for ${counterName.split(':')[0]}, retry in ${usage.retryAfterSeconds}s`)
      return questionError(429, 'rate_limited', `Too many ${counterPrefix === 'question' ? 'questions' : 'dictations'}, try again in ${Math.ceil(usage.retryAfterSeconds / 60)} min`)
    }
  }
  return null
}

/** What was said, and the language Whisper reports hearing ("english"), or null when only Scribe heard it. */
export interface Heard {
  text: string
  language: string | null
  /** How sure Whisper was of these words (see `confidenceOf`); null when it didn't say, or Scribe heard it. */
  confidence?: number | null
}

/** The speech as text, '' for silence, or null if speech-to-text failed. `whisperPrompt` sets Whisper's spelling and style. */
export async function transcribe(audio: ArrayBuffer, audioType: string, env: DirectQuestionEnv, whisperPrompt = WHISPER_PROMPT): Promise<string | null> {
  return (await transcribeHeard(audio, audioType, env, { prompt: whisperPrompt }))?.text ?? null
}

/** As `transcribe`, for a speaker of known languages (see languages.ts), and with the language that was heard. */
export async function transcribeHeard(
  audio: ArrayBuffer,
  audioType: string,
  env: DirectQuestionEnv,
  setup: SpeechSetup = { prompt: WHISPER_PROMPT },
  /** A question heard by Deepgram first (a noisy room, a distant voice). Dictation keeps Whisper: it was already right, and faster. */
  withDeepgram = false
): Promise<Heard | null> {
  const deepgramHeard = withDeepgram && env.DEEPGRAM_API_KEY ? await transcribeWithDeepgram(audio, audioType, env.DEEPGRAM_API_KEY, setup) : null
  // Misheard as a language they don't speak: Whisper, which hears it again in theirs when it guesses wrong.
  if (deepgramHeard !== null && isInTheirLanguages(deepgramHeard, setup)) return deepgramHeard
  if (deepgramHeard !== null) console.log(`direct: Deepgram heard ${deepgramHeard.language ?? 'an unnamed language'}, outside the chosen ones; asking Whisper`)
  const whisperHeard = env.GROQ_API_KEY ? await transcribeWithWhisper(audio, audioType, env.GROQ_API_KEY, setup) : null
  if (whisperHeard?.text.trim()) return whisperHeard
  const scribeText = env.ELEVENLABS_API_KEY ? await transcribeWithScribe(audio, audioType, env.ELEVENLABS_API_KEY) : null
  return scribeText === null ? null : { text: scribeText, language: null }
}

interface WhisperTranscript {
  text?: string
  language?: string
  segments?: Array<{ text: string; no_speech_prob: number; avg_logprob?: number }>
}

/**
 * How sure Whisper was of the words it wrote (its own average log probability, least sure segment first).
 * Null when it didn't say. Mishearing one language as another reads as a confident-looking sentence of
 * nonsense, and this is the one number that gives it away.
 */
function confidenceOf(transcript: WhisperTranscript): number | null {
  const scores = (transcript.segments ?? []).map((segment) => segment.avg_logprob).filter((score): score is number => typeof score === 'number')
  return scores.length === 0 ? null : Math.min(...scores)
}

/**
 * Below this, Whisper was guessing at the words. Hindi spoken by someone whose settings also list English
 * comes back labelled English surprisingly often, as English words that sound like what they said
 * ("visor" for "Wiser"), and it scores about here while real English sits well above it. It only decides
 * whether a second hearing is worth asking for: which of the two is kept is decided by comparing them.
 */
const UNSURE_OF_THE_WORDS = -0.6

/**
 * Below this Whisper did not hear a question at all: the key was held over a noisy room, or over speech in a
 * language it was not given, and what comes back is a sentence-shaped run of words nobody said (one real
 * example, from a user's log: "एवाईसर, रिपन तक देने वीचिवाद नोडिश नोडिवाद"). The old behaviour was to hand
 * that to the model, which quite reasonably answered the last thing it could make sense of — the question
 * from twenty minutes earlier. Saying "I didn't catch that" is the honest answer and the useful one.
 */
const DID_NOT_CATCH_IT = -0.75

/** One Groq Whisper request; null on any failure. `language` is told to Whisper, which otherwise guesses it. */
async function whisperRequest(audio: ArrayBuffer, audioType: string, apiKey: string, prompt: string, language: string | undefined, model = WHISPER_MODEL): Promise<WhisperTranscript | null> {
  const form = new FormData()
  form.append('model', model)
  // Segments carry no_speech_prob, to catch words made up from silence.
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  if (prompt) form.append('prompt', prompt)
  if (language) form.append('language', language)
  form.append('file', new Blob([audio], { type: audioType }), `question.${audioType.split('/')[1] ?? 'webm'}`)
  try {
    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(WHISPER_TIMEOUT_MS)
    })
    if (!response.ok) {
      console.error(`direct: Whisper failed, using Scribe: ${response.status} ${(await response.text()).slice(0, 200)}`)
      return null
    }
    return (await response.json()) as WhisperTranscript
  } catch (error) {
    console.error('direct: Whisper unreachable, using Scribe', error instanceof Error ? error.message : error)
    return null
  }
}

/** Groq Whisper; null on any failure (out of free quota, slow, down), so Scribe takes over. */
async function transcribeWithWhisper(audio: ArrayBuffer, audioType: string, apiKey: string, setup: SpeechSetup): Promise<Heard | null> {
  const transcribeStartedAt = Date.now()
  let transcript = await whisperRequest(audio, audioType, apiKey, setup.prompt, setup.language, setup.whisperModel)
  if (!transcript) return null
  // Whisper guessed a language they do not speak (short clips are often guessed wrong): hear it again as the one they use most.
  const guessed = (transcript.language ?? '').toLowerCase()
  if (setup.allowed && setup.fallback && guessed && !setup.allowed.has(guessed)) {
    const second = await whisperRequest(audio, audioType, apiKey, setup.prompt, setup.fallback, setup.whisperModel)
    if (second) {
      console.log('direct: Whisper heard a language outside the chosen ones; heard again as the first chosen')
      transcript = second
    }
  } else if (setup.unsureEnglishFallback && guessed === 'english') {
    // English is a language they do speak, so the guard above lets this through: someone who speaks both
    // English and Hinglish must have Roman-letter Hinglish (which Whisper usually calls English) left alone.
    // But Hindi misheard as English arrives the same way, as English words that merely sound like it, so the
    // one thing left to go on is how sure Whisper was. Unsure: ask again as Hindi, and keep whichever of the
    // two it was surer of, which needs no threshold to be right.
    const confidence = confidenceOf(transcript)
    if (confidence !== null && confidence < UNSURE_OF_THE_WORDS) {
      const second = await whisperRequest(audio, audioType, apiKey, setup.prompt, setup.unsureEnglishFallback, setup.whisperModel)
      const secondConfidence = second ? confidenceOf(second) : null
      if (second && secondConfidence !== null && secondConfidence > confidence) {
        console.log(`direct: Whisper was unsure of the English it heard (${confidence.toFixed(2)}); heard again as ${setup.unsureEnglishFallback} (${secondConfidence.toFixed(2)})`)
        transcript = second
      } else {
        console.log(`direct: Whisper was unsure of the English it heard (${confidence.toFixed(2)}), but no surer as ${setup.unsureEnglishFallback}; keeping the English`)
      }
    }
  }
  const spokenSegments = transcript.segments?.filter((segment) => segment.no_speech_prob < WHISPER_NO_SPEECH_CUTOFF)
  const text = (spokenSegments ? spokenSegments.map((segment) => segment.text).join('') : (transcript.text ?? '')).replace(/\s+/g, ' ').trim()
  console.log(`direct: speech-to-text (Whisper) took ${Date.now() - transcribeStartedAt} ms`)
  return {
    text: isMadeUpFromSilence(text, transcript) ? '' : text,
    language: transcript.language?.toLowerCase() ?? null,
    confidence: confidenceOf(transcript)
  }
}

/**
 * Whisper writes these over silence or noise (learned from subtitles), but people also really say them: a dictated
 * "Thank you!" was thrown away whole. So they are dropped only when Whisper itself doubts them: it thought the
 * stretch was likely not speech, or it was guessing at the words.
 */
const SILENCE_DOUBT = 0.2

function isMadeUpFromSilence(text: string, transcript: WhisperTranscript): boolean {
  if (!WHISPER_SILENCE_PHRASES.test(text)) return false
  const mostLikelySilence = Math.max(0, ...(transcript.segments ?? []).map((segment) => segment.no_speech_prob))
  const confidence = confidenceOf(transcript)
  return mostLikelySilence > SILENCE_DOUBT || (confidence !== null && confidence < UNSURE_OF_THE_WORDS)
}

/** ElevenLabs Scribe; the text, '' for silence, or null if it failed. */
async function transcribeWithScribe(audio: ArrayBuffer, audioType: string, apiKey: string): Promise<string | null> {
  const form = new FormData()
  form.append('model_id', 'scribe_v2')
  // No "umm"s, false starts or (background noise) tags: just what they asked.
  form.append('no_verbatim', 'true')
  form.append('tag_audio_events', 'false')
  form.append('file', new Blob([audio], { type: audioType }), 'question')
  const transcribeStartedAt = Date.now()
  try {
    const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
      signal: AbortSignal.timeout(15_000)
    })
    if (!response.ok) {
      console.error(`direct: speech-to-text failed: ${response.status} ${(await response.text()).slice(0, 200)}`)
      return null
    }
    const transcript = (await response.json()) as { text?: string }
    console.log(`direct: speech-to-text (Scribe) took ${Date.now() - transcribeStartedAt} ms`)
    return (transcript.text ?? '').trim()
  } catch (error) {
    console.error('direct: speech-to-text unreachable', error)
    return null
  }
}

/** The spoken text of a streamed chat answer. */
async function readSpokenAnswer(response: Response): Promise<string> {
  if (!response.body) return ''
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('event-stream')) {
    const completion = (await response.json()) as { choices?: Array<{ message?: { content?: string | null } }> }
    return completion.choices?.[0]?.message?.content?.trim() ?? ''
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  let answer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffered += value
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue
      try {
        const chunk = JSON.parse(line.slice(5)) as { choices?: Array<{ delta?: { content?: string } }> }
        answer += chunk.choices?.[0]?.delta?.content ?? ''
      } catch {
        // A partial or keep-alive line.
      }
    }
  }
  return answer.replace(/\s+/g, ' ').trim()
}

export function questionError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status })
}
