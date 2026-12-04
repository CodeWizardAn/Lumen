import type { AnswerCard, DictationEvent, DictationLanguagePreference, VoiceCommand } from '../shared/ipc'
import type { FocusedField } from './focusedField'
import type { CursorOverlayContent } from './overlayWindows'
import type { HumanTypist, TypingOptions } from './typeAtCursor'
import { daemonClient, DaemonClient } from './daemonClient'
import { DictationFormatter } from './dictationFormat'
import { looksHinglish, tidyModeFor, type DictationContext, type TidyMode } from './dictationTidy'
import {
  enhanceDictatedText,
  calculateTextDiff,
  type EnhanceOptions,
  type TextDiff
} from './dictationEnhance'
import { insertTextInBackground } from './axWriter'
import { transcribeDictation } from './wiserServer'
import { sanitizeStreamingPhrase } from './streamingSanitizer'
import { collapseRepetitions, destutterTranscript } from './dictationDestutter'
import { rescueProperNouns } from './dictationPhonetics'
import { collectVocabulary } from './dictationVocabulary'
import { applySpokenCommands, resolveSpokenLiterals } from './dictationCommands'
import { defaultWhisperModelManager } from './whisperModelManager'
import { transcribeAudio } from './localWhisper'
import { whisperServerDaemon } from './whisperServerDaemon'
import { expandSpokenShortcut, type SpokenShortcut } from '../shared/spokenShortcuts'

/**
 * How long a stopped dictation waits with nothing happening before closing itself (the reply normally takes well under
 * a second). While phrases are still being turned into words (a long dictation on a slow network or on this Mac's own
 * model), it keeps waiting: closing then threw away everything that had been said.
 */
const FINISH_WAIT_MS = 15_000
/** However busy, a stopped dictation is closed after this long, so one can never hang every press after it. */
const FINISH_WAIT_LIMIT_MS = 180_000
/** Two taps of right Option this close together start hands-free dictation. */
const DOUBLE_TAP_MS = 400
/** Hands-free stops by itself after this long with nothing said, so a forgotten mic doesn't stay open. */
const HANDS_FREE_IDLE_STOP_MS = 60_000
/** The live caption shows the end of what's been said, about what fits beside the buddy. */
const CAPTION_CHARACTERS = 46
const DICTATION_KEY_NAME = process.platform === 'darwin' ? 'right ⌥' : 'right Alt'
/** How often, while dictating, to ask whether they have left the app the words are going into (lsappinfo, ~20 ms). */
const AWAY_CHECK_MS = 500

/** The app a dictation was spoken to. */
/** How long a finished dictation waits for the window's words, if they are still being read. */
const WINDOW_WORDS_WAIT_MS = 1_500
/** Names and terms from the screen sent with a dictation (the server takes no more). */
const MAX_DICTATION_SCREEN_WORDS = 40

export interface DictationOrigin {
  bundleId: string
  /** As it is called on screen ("Apple Notes"), for the caption while they are away from it. */
  appName: string
  /** The window title when dictation started. */
  windowTitle?: string | null
  /** Front app name or bundle identifier override. */
  frontApp?: string | null
  /** Optional pre-selected text in the active window. */
  selectedText?: string | null
  /** Salient technical tokens harvested from active window/screen. */
  screenWords?: string[] | null
  /**
   * The same from the window's whole text (names in the chat or email being answered, terms in the open file), read
   * while they speak: reading it can take half a second, so it never holds up the origin, which says where words land.
   */
  screenWordsSoon?: Promise<string[]>
  /** Its process, for writing into its focused field (ax-writer). */
  pid?: number
}

export interface LastTypedInfo {
  text: string
  length: number
  at: number
}

interface DictationSession {
  handsFree: boolean
  /** Finished phrases as heard, for the caption. */
  phrases: string[]
  partial: string
  /** Shapes lists and line breaks as phrases arrive. */
  formatter: DictationFormatter
  /** Formatted text waiting to be typed (held mode types it all on release). */
  untypedText: string
  hasTyped: boolean
  lastTypedText: string
  isLiveFailed: boolean
  isStopping: boolean
  /** Where the words go: the app's text field, a card at the cursor when there's nowhere to type, or both when unsure. */
  target: Promise<'paste' | 'card' | 'both'>
  /** The app being spoken to, caught as the dictation starts, so the words land there even if the user moves on. */
  origin: Promise<DictationOrigin | null>
  /** They changed apps since the last dictation: the words may have been meant for the one they came from. */
  switchedApp: boolean
  /** The app the words are going into while they are in another one, for the caption; null while they are in it. */
  awayFrom: string | null
  cardId: string
  cardText: string
  /** Everything dictated this time, for Recent dictations. */
  allText: string
  /** Text goes out in order, once the target is known. */
  delivered: Promise<void>
  /** Hands-free phrases being written as English go through one at a time, so they still arrive in the order they were said. */
  phraseQueue: Promise<void>
  /**
   * The server's tidy model already read these words with the screen's context (cloud dictation). Nothing here
   * second-guesses it then: a second tidy only added a wait, and matching screen words by sound turned "cloud"
   * into Claude whenever Claude was on screen, after the model had decided by meaning.
   */
  cleanedByModel?: boolean
}

/**
 * Dictation, two ways:
 * - Hold right Option: words show beside the cursor as they're spoken, and go
 *   into the app on release (nothing can be typed while Option is held: the
 *   paste shortcut would become Cmd+Option+V).
 * - Double-tap right Option: hands-free. Each phrase is typed into the app as
 *   soon as the speaker pauses; a tap stops it.
 * With nowhere to type (the desktop, a file list, a video), the words fill a
 * draft card at the cursor instead, with Insert and Copy, so nothing is lost.
 */
export class DictationController {
  private session: DictationSession | null = null
  private lastTapAt = 0
  /** The app the last dictation went to: a different one this time means they have moved, and may mean either. */
  private lastDictationApp: string | null = null
  private idleStopTimer: NodeJS.Timeout | null = null
  private awayCheckTimer: NodeJS.Timeout | null = null
  private dictationCount = 0
  public lastTypedInfo: LastTypedInfo | null = null
  private lastOrigin: DictationOrigin | null = null

  constructor(
    private readonly deviceId: string,
    private readonly showContent: (content: CursorOverlayContent) => void,
    private readonly showError: (caption: string) => void,
    private readonly sendToVoiceWindow: (command: VoiceCommand) => void,
    private readonly typist: HumanTypist,
    private readonly log: (message: string) => void,
    private readonly checkFocusedField: () => Promise<FocusedField>,
    private readonly showCard: (card: AnswerCard) => void,
    /** Each finished dictation's text, for Recent dictations and Hub history. */
    private readonly onDictated: (text: string, audio?: { bytes: Uint8Array; mediaType: string; durationMs: number }) => void,
    /** The words as heard, tidied by a model (a spoken correction applied, or written as English), or null to paste them as heard. */
    private readonly tidy: (heardText: string, mode: TidyMode, context?: DictationContext | null) => Promise<string | null> = async () => null,
    /** Whether Hindi and Hinglish are typed as spoken or written as English. */
    private readonly dictationLanguage: () => DictationLanguagePreference = () => 'as-spoken',
    /** The app in front as a dictation starts: the one the words belong to. Null off macOS, or when it can't tell. */
    private readonly captureOrigin: () => Promise<DictationOrigin | null> = async () => null,
    /** Which app is in front right now, asked while dictating to say where the words are going. Null: can't tell. */
    private readonly frontApp: () => Promise<string | null> = async () => null,
    /** Tells the server which app this dictation is going into, so Whisper is primed for it. */
    private readonly setDictationApp: (bundleId: string | null) => void = () => undefined,
    private readonly daemon: DaemonClient = daemonClient,
    /** Dictation stays on this Mac (Settings → Dictation): asked each time, so a change applies at once. */
    private readonly isOnDevice: () => boolean = () => true,
    /** The words the user declared in Settings: their own spellings, which outrank the screen's. */
    private readonly customWords: () => string[] = () => [],
    /** Their spoken shortcuts (Settings → Voice), read each time so a new one works on the next dictation. */
    private readonly spokenShortcuts: () => SpokenShortcut[] = () => []
  ) {}

  /**
   * The spellings to try putting back into this dictation. No list is written here; see
   * dictationVocabulary for where each term comes from and why.
   */
  /**
   * What the speaker asked for, done: a taken-back sentence removed, a named symbol turned
   * into the path it spells. Both read their phrases from shared/dictationCommandVocabulary,
   * and a literal is only built when it matches something the vocabulary already knows.
   */
  private carryOutCommands(heardText: string, context: DictationContext): string {
    const { text, applied } = applySpokenCommands(heardText)
    if (applied.length > 0) this.log(`dictation: carried out ${applied.join(', ')}`)
    return resolveSpokenLiterals(text, this.vocabularyFor(context))
  }

  private vocabularyFor(context: DictationContext): string[] {
    return collectVocabulary({ customWords: this.customWords(), screenWords: context.screenWords ?? [] })
  }

  /**
   * Right Alt went down and may become a held dictation. The microphone opens now rather than when the hold
   * is confirmed, so the first syllable is already recorded by then. A right Alt pressed during hands-free
   * dictation is not a new one: that session owns the microphone and must not be interrupted.
   */
  /** A dictation began (true) or is over (false): for the notch, which shows it while it lasts. */
  onActiveChange: (isActive: boolean) => void = () => undefined

  armed(): void {
    if (this.session) return
    this.sendToVoiceWindow({ type: 'dictation-arm' })
  }

  /** It never became a dictation: the microphone opened on the keydown closes and its audio is dropped. */
  disarmed(): void {
    if (this.session) return
    this.sendToVoiceWindow({ type: 'dictation-disarm' })
  }

  holdStarted(): void {
    // Holding the key during hands-free does nothing; a tap stops it.
    if (this.session) return
    this.start(false)
  }

  holdEnded(): void {
    if (this.session && !this.session.handsFree) this.stop()
  }

  /** Right Option turned out to be part of a shortcut or a character. */
  holdCancelled(): void {
    if (!this.session || this.session.handsFree) return
    this.session = null
    this.onActiveChange(false)
    this.clearAwayCheck()
    this.showContent({ kind: 'idle' })
    this.sendToVoiceWindow({ type: 'dictation-cancel' })
  }

  tapped(): void {
    if (this.session?.handsFree) {
      this.stop()
      return
    }
    const now = Date.now()
    if (now - this.lastTapAt < DOUBLE_TAP_MS && !this.session) {
      this.lastTapAt = 0
      this.start(true)
      return
    }
    this.lastTapAt = now
  }

  /** A question is starting: it needs the microphone. */
  stopHandsFree(): void {
    if (this.session?.handsFree) this.stop()
  }

  handleEvent(event: DictationEvent): void {
    const session = this.session
    if (event.kind === 'finished') {
      void this.finish(session, event.fallbackRecording, event.recording ?? null)
      return
    }
    if (!session) return
    if (event.kind === 'partial') {
      session.partial = event.text
      if (event.text) this.restartIdleStop()
    } else if (event.kind === 'committed') {
      session.partial = ''
      this.restartIdleStop()

      // Cleaned by the server's model already: typed as it came. The sanitizer is for this Mac's own Whisper, whose
      // made-up "Thank you." it drops; on cloud text it deleted a dictated "Thank you!" and matched screen words by sound.
      const sanitized = session.cleanedByModel
        ? { text: event.text.trim() || null, reason: 'empty' as const }
        : sanitizeStreamingPhrase(event.text, this.dictationLanguage() === 'english' ? 'en' : this.dictationLanguage(), this.lastOrigin?.screenWords ?? [])
      if (!sanitized.text) {
        this.log(`dictation: dropped phrase (${sanitized.reason})`)
        return
      }
      const phraseText = sanitized.text
      session.phrases.push(phraseText)
      if (session.handsFree && this.dictationLanguage() === 'english') {
        session.phraseQueue = session.phraseQueue.then(() => this.typeHandsFreePhrase(session, phraseText))
      } else {
        const formattedText = session.formatter.push(phraseText)
        if (session.handsFree) this.type(session, formattedText)
        else session.untypedText += formattedText
      }
    } else {
      // The recording goes the slow way at the end instead; keep listening.
      this.log(`live dictation unavailable (${event.reason}); transcribing when it ends`)
      session.isLiveFailed = true
    }
    // Once stopping, the buddy shows it's finishing up; late words go in without the caption.
    if (!session.isStopping) this.showLiveCaption(session)
  }

  private start(handsFree: boolean): void {
    this.log(`dictation started${handsFree ? ' (hands-free)' : ''}`)
    const session = this.newSession(handsFree)
    this.session = session
    this.onActiveChange(true)
    this.showLiveCaption(session)
    this.sendToVoiceWindow({ type: 'dictation-down' })
    this.watchForLeavingTheApp(session)
    if (handsFree) this.restartIdleStop()
  }

  private stop(): void {
    if (!this.session || this.session.isStopping) return
    this.session.isStopping = true
    this.log('dictation stopped')
    this.clearIdleStop()
    this.clearAwayCheck()
    this.showContent({ kind: 'buddy', tone: 'thinking', caption: null })
    this.sendToVoiceWindow({ type: 'dictation-up' })
    // The voice window always answers a stop with "finished". If that answer is ever lost, this dictation would
    // stay open forever and every later press would be ignored: after a generous wait it is finished with what
    // was heard live, and the next press works.
    const session = this.session
    const stoppedAt = Date.now()
    const check = (): void => {
      if (this.session !== session) return
      const isBusy = this.phrasesInFlight > 0 || Date.now() - this.lastPhraseActivityMs < FINISH_WAIT_MS
      if (isBusy && Date.now() - stoppedAt < FINISH_WAIT_LIMIT_MS) {
        setTimeout(check, FINISH_WAIT_MS)
        return
      }
      this.log(`dictation: no word from the voice window ${Math.round((Date.now() - stoppedAt) / 1000)} s after stopping; finishing with what was heard`)
      void this.finish(session, null)
    }
    setTimeout(check, FINISH_WAIT_MS)
  }

  /** Phrases being turned into words right now, and when one last started or finished. */
  private phrasesInFlight = 0
  private lastPhraseActivityMs = 0

  /**
   * Runs one phrase's transcription, so a stopped dictation waits for it instead of closing without its words. The
   * work gets the dictation's context to send with it, and says when a model has cleaned the words up.
   */
  async whilePhraseIsHeard<T>(work: (phrase: { context: Promise<DictationContext>; cleanedByModel: () => void }) => Promise<T>): Promise<T> {
    const session = this.session
    this.phrasesInFlight += 1
    this.lastPhraseActivityMs = Date.now()
    try {
      return await work({
        context: this.contextFor(session),
        cleanedByModel: () => {
          if (session) session.cleanedByModel = true
        }
      })
    } finally {
      this.phrasesInFlight -= 1
      this.lastPhraseActivityMs = Date.now()
    }
  }

  /** The voice window is done: type what's left, or transcribe the recording if the live stream failed. */
  private async finish(
    session: DictationSession | null,
    fallbackRecording: { audio: ArrayBuffer; mimeType: string } | null,
    recording: { audio: ArrayBuffer; mimeType: string; durationMs: number } | null = null
  ): Promise<void> {
    if (session === this.session) {
      this.session = null
      this.onActiveChange(false)
    }
    this.clearIdleStop()
    this.clearAwayCheck()
    const recordingToTranscribe = fallbackRecording ?? (session && session.phrases.length === 0 && !session.untypedText && recording && recording.durationMs > 400 ? recording : null)
    if (recordingToTranscribe) {
      const duration = recording ? Math.round(recording.durationMs) : 0
      this.log(`dictation: transcribing full utterance recording (${duration} ms) directly`)
      await this.transcribeRecording(recordingToTranscribe, session, recording)
      return
    }
    this.showContent({ kind: 'idle' })
    if (!session) return
    await session.phraseQueue
    const formattedText = session.untypedText + session.formatter.flush()
    // Hands-free has typed its phrases already; a held dictation is whole here, so a spoken correction can be applied to it.
    // Cleaned by the server's model already: only spoken commands are carried out (see cleanedByModel).
    if (session.cleanedByModel && !session.handsFree) {
      const remainingText = formattedText ? this.carryOutCommands(formattedText, await this.contextFor(session)) : formattedText
      this.log(`dictation: ${session.phrases.length} phrases, ${remainingText.length} characters typed at the end`)
      this.type(session, remainingText)
      this.endDictation(session, recording)
      return
    }
    let remainingText = session.handsFree ? formattedText : ((await this.tidied(session)) ?? formattedText)
    if (remainingText && !session.handsFree) {
      const context = await this.contextFor(session)
      remainingText = rescueProperNouns(destutterTranscript(remainingText).cleanText, this.vocabularyFor(context))
    }
    // Lengths only: what the user dictates is theirs.
    this.log(`dictation: ${session.phrases.length} phrases, ${remainingText.length} characters typed at the end`)
    this.type(session, remainingText)
    this.endDictation(session, recording)
  }

  private async contextFor(session: DictationSession | null): Promise<DictationContext> {
    const origin = await session?.origin
    // The window's own words, when they have been read by now; a dictation never waits long for them.
    const fromWindow = origin?.screenWordsSoon
      ? await Promise.race([origin.screenWordsSoon.catch(() => []), new Promise<string[]>((resolve) => setTimeout(() => resolve([]), WINDOW_WORDS_WAIT_MS))])
      : []
    const screenWords = [...new Set([...(origin?.screenWords ?? []), ...fromWindow])].slice(0, MAX_DICTATION_SCREEN_WORDS)
    return {
      frontApp: origin?.frontApp ?? origin?.appName ?? origin?.bundleId ?? null,
      windowTitle: origin?.windowTitle ?? null,
      ...(origin?.selectedText ? { selectedText: origin.selectedText } : {}),
      ...(screenWords.length > 0 ? { screenWords } : {})
    }
  }

  /**
   * A held dictation with a spoken correction or filler (or Hindi, when they want it written as English), tidied and
   * shaped like the rest; null when there's nothing to tidy or it didn't come back in time.
   */
  private async tidied(session: DictationSession): Promise<string | null> {
    const context = await this.contextFor(session)
    const heardText = this.carryOutCommands(session.phrases.join(' '), context)
    const mode = tidyModeFor(heardText, this.dictationLanguage(), !this.isOnDevice())
    if (!mode) return null
    const startedAt = Date.now()
    const tidiedText = await this.tidy(heardText, mode, context)
    if (!tidiedText) {
      this.log('dictation: pasted as heard (the tidy-up was slow or unavailable)')
      return null
    }
    this.log(`dictation: ${mode === 'english' ? 'written in English' : 'tidied'} ${heardText.length} → ${tidiedText.length} characters in ${Date.now() - startedAt} ms`)
    const formatter = new DictationFormatter()
    return formatter.push(tidiedText) + formatter.flush()
  }

  /** A hands-free phrase, written as English first when it sounds like Hindi; typed as heard if that is slow or unavailable. */
  private async typeHandsFreePhrase(session: DictationSession, heardText: string): Promise<void> {
    const context = await this.contextFor(session)
    const spoken = this.carryOutCommands(heardText, context)
    if (session.cleanedByModel) {
      this.type(session, session.formatter.push(spoken))
      return
    }
    const english = looksHinglish(spoken) ? await this.tidy(spoken, 'english', context) : null
    let candidate = english ?? spoken
    candidate = collapseRepetitions(candidate).cleanText
    // Hands-free used to be typed with no cleanup at all, so the same sentence came out
    // differently depending on whether dictation was held or started hands-free. It gets the
    // same treatment as a held one; 'local' when a model has already written it in English.
    const mode = english ? 'local' : tidyModeFor(candidate, this.dictationLanguage(), !this.isOnDevice())
    if (mode) candidate = (await this.tidy(candidate, mode, context)) ?? candidate
    candidate = destutterTranscript(candidate).cleanText
    candidate = rescueProperNouns(candidate, this.vocabularyFor(context))
    this.type(session, session.formatter.push(candidate))
  }

  private async transcribeRecording(
    recording: { audio: ArrayBuffer; mimeType: string },
    session: DictationSession | null,
    savedAudio: { audio: ArrayBuffer; mimeType: string; durationMs: number } | null = null
  ): Promise<void> {
    const startedAt = Date.now()
    let rawText: string | null = null

    if (this.isOnDevice()) {
      // STRICT ZERO-CLOUD PATH: 100% On-Device
      const bestModel = defaultWhisperModelManager.getBestReadyModel()
      if (bestModel) {
        const wavBuffer = Buffer.from(recording.audio)
        const typingSession = session ?? this.newSession(false)
        const context = await this.contextFor(typingSession)
        // Terms only: passing these as the whole prompt used to replace the style sentence, which is
        // what taught Whisper to write in comma-separated fragments instead of sentences.
        const promptTerms = context.screenWords && context.screenWords.length > 0 ? context.screenWords.join(', ') : undefined
        // What they chose in Settings, so Whisper is told the language instead of guessing it per clip.
        const language = this.dictationLanguage() === 'english' ? 'en' : undefined

        // 1. Warm in-memory daemon attempt
        if (bestModel === 'large-v3-turbo' || bestModel === 'distil-large-v3') {
          try {
            if (whisperServerDaemon.getStatus().running && (await whisperServerDaemon.isHealthy())) {
              const daemonRes = await whisperServerDaemon.transcribe(wavBuffer, { modelName: bestModel, promptTerms, language, screenWords: context.screenWords ?? [] })
              if (daemonRes.text && daemonRes.text.trim()) {
                rawText = daemonRes.text.trim()
                this.log(`dictation recording (daemon ${bestModel}): ${rawText.length} chars in ${Date.now() - startedAt}ms`)
              }
            }
          } catch (daemonErr) {
            this.log(`daemon transcribe error: ${daemonErr instanceof Error ? daemonErr.message : String(daemonErr)}`)
          }
        }

        // 2. Local whisper-cli fallback
        if (!rawText) {
          try {
            const cliRes = await transcribeAudio(wavBuffer, { modelName: bestModel, promptTerms, language, screenWords: context.screenWords ?? [] })
            if (cliRes.text && cliRes.text.trim()) {
              rawText = cliRes.text.trim()
              this.log(`dictation recording (cli ${bestModel}): ${rawText.length} chars in ${Date.now() - startedAt}ms`)
            }
          } catch (cliErr) {
            this.log(`local whisper-cli error: ${cliErr instanceof Error ? cliErr.message : String(cliErr)}`)
          }
        }
      }

      if (!rawText) {
        this.log(`[zero-cloud] dictation recording failed locally; cloud fallback blocked.`)
        this.showError(!bestModel ? 'Local model not ready. Check Settings' : "Couldn't transcribe audio locally")
        this.showContent({ kind: 'idle' })
        return
      }
    } else {
      const result = await transcribeDictation(this.deviceId, recording.audio, recording.mimeType)
      if ('text' in result && result.text) {
        rawText = result.text
      } else {
        const bestModel = defaultWhisperModelManager.getBestReadyModel()
        if (bestModel) {
          try {
            const localResult = await transcribeAudio(Buffer.from(recording.audio), { modelName: bestModel })
            if (localResult.text && localResult.text.trim()) {
              rawText = localResult.text.trim()
              this.log(`dictation recording (local metal fallback ${bestModel}): ${rawText.length} characters in ${Date.now() - startedAt} ms`)
            }
          } catch (localErr) {
            this.log(`local whisper recording fallback error: ${localErr instanceof Error ? localErr.message : String(localErr)}`)
          }
        }
      }

      if (!rawText) {
        if ('error' in result) {
          this.log(`dictation failed: ${result.error.code}: ${result.error.message}`)
          this.showError(result.error.code === 'rate_limited' ? result.error.message : "Couldn't type that, try again")
        } else {
          this.showError("Couldn't type that, try again")
        }
        return
      }
    }

    this.log(`dictation (recording): ${Math.round(recording.audio.byteLength / 1024)} KB → ${rawText.length} characters in ${Date.now() - startedAt} ms`)
    this.showContent({ kind: 'idle' })
    // Hands-free may have typed phrases before the live stream failed; this continues after them.
    const typingSession = session ?? this.newSession(false)
    const context = await this.contextFor(typingSession)

    // Sanitize finalized fallback recording transcript through hardening pipeline
    const targetLang = this.dictationLanguage() === 'english' ? 'en' : this.dictationLanguage()
    const sanitized = sanitizeStreamingPhrase(rawText, targetLang, context.screenWords ?? [])
    if (!sanitized.text) return
    let textToUse = sanitized.text
    textToUse = destutterTranscript(textToUse).cleanText
    textToUse = rescueProperNouns(textToUse, this.vocabularyFor(context))

    // The server tidied the recording but left Hindi as spoken; writing it as English is a second step.
    const english = this.dictationLanguage() === 'english' && looksHinglish(textToUse) ? await this.tidy(textToUse, 'english', context) : null
    const finalRecordingText = english ? rescueProperNouns(collapseRepetitions(english).cleanText, this.vocabularyFor(context)) : textToUse
    this.type(typingSession, typingSession.formatter.push(finalRecordingText) + typingSession.formatter.flush())
    const audioPayload = savedAudio ?? { audio: recording.audio, mimeType: recording.mimeType, durationMs: Date.now() - startedAt }
    this.endDictation(typingSession, audioPayload)
  }

  /** Formatted text to its target; the formatter already put the spaces and line breaks between phrases. */
  private type(session: DictationSession, spokenText: string): void {
    if (!spokenText) return
    // Said as a whole, a shortcut's phrase is written as its text (spokenShortcuts.ts).
    const shortcut = expandSpokenShortcut(spokenText, this.spokenShortcuts())
    if (shortcut.expanded) this.log('dictation: a spoken shortcut was written out')
    const text = shortcut.text
    session.allText += text
    session.delivered = session.delivered.then(async () => {
      const target = await session.target
      if (target !== 'paste') {
        session.cardText += text
        this.showDictationCard(session, target === 'both')
        if (target === 'card') return
      }
      this.typist.enqueuePaste(text, await this.whereItWasSpoken(session))
      session.hasTyped = true
      session.lastTypedText = text
      this.lastTypedInfo = {
        text: session.allText,
        length: session.allText.length,
        at: Date.now()
      }
    })
  }

  /**
   * A trailing space, so the next dictation doesn't run into this one (not
   * after a line break, and not in a card); then it's kept for Recent dictations.
   */
  private endDictation(session: DictationSession, audio: { audio: ArrayBuffer; mimeType: string; durationMs: number } | null = null): void {
    session.delivered = session.delivered.then(async () => {
      if (session.hasTyped && !/\s$/.test(session.lastTypedText)) this.typist.enqueuePaste(' ', await this.whereItWasSpoken(session))
      if (session.cardText) void session.target.then((target) => this.showDictationCard(session, target === 'both'))
      const text = session.allText.trim()
      if (session.hasTyped && text) {
        this.lastTypedInfo = {
          text,
          length: text.length,
          at: Date.now()
        }
      }
      if (text) {
        const audioInfo = audio ? { bytes: new Uint8Array(audio.audio), mediaType: audio.mimeType, durationMs: audio.durationMs } : undefined
        this.onDictated(text, audioInfo)
      }
    })
  }

  /**
   * How to deliver to the app the words were spoken to: its bundle id, so nothing lands in a window the
   * user has since switched to, and a background write for when they have (see axWriter.ts).
   */
  private async whereItWasSpoken(session: DictationSession): Promise<TypingOptions> {
    const origin = await session.origin
    if (origin) this.lastOrigin = origin
    if (!origin) return {}
    return {
      targetApp: origin.bundleId,
      targetPid: origin.pid,
      backgroundWrite: async (text) => {
        if (process.platform === 'win32') return false
        try {
          const res = await this.daemon.insertText(text, origin.pid, 'ax')
          if (res && res.success) {
            this.log(`wrote ${text.length} characters into ${origin.bundleId} via daemon (AX)`)
            return true
          }
        } catch {
          // fall through to legacy helper
        }
        return insertTextInBackground(origin.pid, origin.bundleId, text, this.log)
      }
    }
  }

  /** `alsoTyped`: the words went to the app too, and the card is there in case they didn't land. */
  private showDictationCard(session: DictationSession, alsoTyped: boolean): void {
    const isStillListening = session.handsFree && !session.isStopping
    const title = isStillListening
      ? 'Dictating…'
      : alsoTyped
        ? // It did land, in the app they started in; this card is for putting it in the app they came from.
          session.switchedApp
          ? 'Dictation · Insert it in another app'
          : "Dictation · copy it if it didn't land"
        : 'Dictation'
    this.showCard({ id: session.cardId, kind: 'draft', title, text: session.cardText.trim(), isLive: isStillListening })
  }

  private newSession(handsFree: boolean): DictationSession {
    this.dictationCount += 1
    const origin = this.captureOrigin().catch(() => null)
    const appLastTime = this.lastDictationApp
    // The app they are dictating into primes Whisper for what it is about to hear: an editor expects
    // "commit" and "handshake", a chat window expects neither (see server/src/vocabulary.ts). Set before the
    // phrases start going out, and cleared at the end so a later request never carries the wrong app.
    this.setDictationApp(appLastTime)
    void origin.then((where) => {
      if (where) {
        this.lastOrigin = where
        this.lastDictationApp = where.bundleId
        this.setDictationApp(where.bundleId)
      }
    })
    const session: DictationSession = {
      handsFree,
      phrases: [],
      partial: '',
      formatter: new DictationFormatter(),
      untypedText: '',
      hasTyped: false,
      lastTypedText: '',
      isLiveFailed: false,
      isStopping: false,
      // Both are set just below, as the dictation starts: by the time words arrive, the answers are in.
      target: Promise.resolve('paste'),
      // Caught now, for the same reason: once a phrase comes back, the app in front may not be the one spoken to.
      origin,
      switchedApp: false,
      awayFrom: null,
      cardId: `dictation-${this.dictationCount}`,
      cardText: '',
      allText: '',
      delivered: Promise.resolve(),
      phraseQueue: Promise.resolve()
    }
    /**
     * Where the words go. Nowhere to type: a card. The app can't say whether there is: both. Otherwise the
     * app being spoken to gets them, and, when it isn't the app the last dictation went to, a card offers
     * them to the one they came from as well: they have moved since they last spoke, so the words were as
     * likely meant for where they were. Either way the app they started in is the one typed into, never
     * whichever window happens to be in front by the time the words come back.
     */
    session.target = Promise.all([this.checkFocusedField(), origin]).then(([focusedField, where]) => {
      if (focusedField === 'not-editable') return 'card'
      if (focusedField === 'unsure') return 'both'
      if (where === null || appLastTime === null || where.bundleId === appLastTime) return 'paste'
      session.switchedApp = true
      this.log(`dictating in ${where.bundleId}, not ${appLastTime} as last time: a card offers the words to it too`)
      return 'both'
    })
    return session
  }

  private showLiveCaption(session: DictationSession): void {
    // Hands-free phrases are already in the app; only the one being spoken is shown.
    const heardText = [...(session.handsFree ? [] : session.phrases), session.partial].filter(Boolean).join(' ')
    const words = heardText.length > CAPTION_CHARACTERS ? `…${heardText.slice(-CAPTION_CHARACTERS).trimStart()}` : heardText
    let caption: string
    if (session.isLiveFailed) caption = 'still listening…'
    // In another app: the words are going somewhere they cannot see, so the caption says where rather than what.
    else if (session.awayFrom) caption = `typing in ${session.awayFrom}…`
    else if (heardText) caption = words
    else caption = session.handsFree ? `listening · tap ${DICTATION_KEY_NAME} to stop` : 'dictating…'
    this.showContent({ kind: 'buddy', tone: 'listening', caption })
  }

  /**
   * While dictating, says in the caption when the words are going into an app they have left ("typing in
   * Apple Notes…"), and stops saying it the moment they are back in it: beside the cursor, which is where
   * they are looking, and the one sign that the words are landing somewhere off screen.
   */
  private watchForLeavingTheApp(session: DictationSession): void {
    const check = async (): Promise<void> => {
      if (this.session !== session) return
      const [where, front] = await Promise.all([session.origin, this.frontApp()])
      if (this.session !== session) return
      // Can't tell which app is in front: say nothing rather than name the wrong one.
      const awayFrom = where && front && front !== where.bundleId ? where.appName : null
      if (awayFrom !== session.awayFrom) {
        session.awayFrom = awayFrom
        if (!session.isStopping) this.showLiveCaption(session)
      }
      this.awayCheckTimer = setTimeout(() => void check(), AWAY_CHECK_MS)
    }
    void check()
  }

  private clearAwayCheck(): void {
    if (this.awayCheckTimer) clearTimeout(this.awayCheckTimer)
    this.awayCheckTimer = null
  }

  private restartIdleStop(): void {
    if (!this.session?.handsFree) return
    this.clearIdleStop()
    this.idleStopTimer = setTimeout(() => {
      this.log('hands-free dictation stopped: nothing said for a minute')
      this.stop()
    }, HANDS_FREE_IDLE_STOP_MS)
  }

  private clearIdleStop(): void {
    if (this.idleStopTimer) clearTimeout(this.idleStopTimer)
    this.idleStopTimer = null
  }

  /** Returns the last typed dictation metadata, if any. */
  getLastTypedInfo(): LastTypedInfo | null {
    return this.lastTypedInfo
  }

  /**
   * Enhances the last typed dictation (strips fillers, formats lists/emails, fixes grammar),
   * calculates diff/replacement, and inserts the enhanced text cleanly via
   * daemonClient.insertText (AX) or HumanTypist find/replace.
   */
  async polishLastDictation(options?: EnhanceOptions): Promise<{
    success: boolean
    originalText: string
    enhancedText: string
    appliedRules: string[]
    diff: TextDiff
  } | null> {
    if (!this.lastTypedInfo || !this.lastTypedInfo.text.trim()) {
      this.log('polishLastDictation: no last typed text to enhance')
      return null
    }

    const originalText = this.lastTypedInfo.text.trim()
    const context: DictationContext = {
      frontApp: this.lastOrigin?.frontApp ?? this.lastOrigin?.appName ?? this.lastOrigin?.bundleId ?? null,
      windowTitle: this.lastOrigin?.windowTitle ?? null,
      ...(this.lastOrigin?.selectedText ? { selectedText: this.lastOrigin.selectedText } : {}),
      ...(this.lastOrigin?.screenWords && this.lastOrigin.screenWords.length > 0 ? { screenWords: this.lastOrigin.screenWords } : {})
    }

    const { enhancedText, appliedRules } = await enhanceDictatedText(originalText, context, options)
    const diff = calculateTextDiff(originalText, enhancedText)

    if (enhancedText === originalText) {
      this.log('polishLastDictation: text already enhanced; no changes needed')
      return {
        success: true,
        originalText,
        enhancedText,
        appliedRules,
        diff
      }
    }

    let inserted = false
    const targetPid = this.lastOrigin?.pid

    // Tier 1: Try daemonClient direct injection
    if (this.daemon) {
      try {
        const res = await this.daemon.insertText(enhancedText, targetPid, 'auto')
        if (res && res.success) {
          inserted = true
          this.log(`polishLastDictation: replaced text via daemon (${res.methodUsed}) [${originalText.length} → ${enhancedText.length} chars]`)
        }
      } catch {
        // Fall back to typist replacement
      }
    }

    // Tier 2: Typist replacement or paste
    if (!inserted && this.typist) {
      if (typeof (this.typist as any).enqueue === 'function') {
        (this.typist as any).enqueue(enhancedText, 'replace', {
          find: originalText,
          targetApp: this.lastOrigin?.bundleId,
          targetPid: this.lastOrigin?.pid
        })
        inserted = true
        this.log('polishLastDictation: queued replacement via typist find/replace')
      } else if (typeof this.typist.enqueuePaste === 'function') {
        this.typist.enqueuePaste(enhancedText, {
          targetApp: this.lastOrigin?.bundleId,
          targetPid: this.lastOrigin?.pid
        })
        inserted = true
        this.log('polishLastDictation: queued paste via typist')
      }
    }

    if (inserted) {
      this.lastTypedInfo = {
        text: enhancedText,
        length: enhancedText.length,
        at: Date.now()
      }
    }

    return {
      success: inserted,
      originalText,
      enhancedText,
      appliedRules,
      diff
    }
  }
}
