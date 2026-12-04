import type { DictationStart, VoiceCommand, VoiceStatus, WiserVoiceBridge } from '../shared/ipc'
import { AnswerSpeechPlayer } from './answerSpeechPlayer'
import { playSoundCue } from './soundCues'
import { finishMicrophoneCheck, startMicrophoneCheck } from './microphoneCheck'
import { QuestionRecorder } from './questionRecorder'
import { QuestionStream } from './questionStream'
import { LiveDictation, type LiveDictationHandlers } from './liveDictation'
import { PhraseDictation } from './phraseDictation'
import { DeepgramDictation } from './deepgramDictation'

declare global {
  interface Window {
    wiserVoice: WiserVoiceBridge
  }
}

/**
 * Echo cancellation off. On macOS it routes the mic through the system's voice
 * processing, which pushed the mic to near-silence whenever Wiser's voice was
 * playing (measured: 0.045 → 0.004 RMS). It isn't needed with push-to-talk:
 * Wiser stops talking the moment the key is held.
 */
const isWindows = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent || navigator.platform || '')

export const MICROPHONE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: true,
  autoGainControl: isWindows ? true : false
}

/**
 * The input Wiser listens on, when it isn't the Mac's default. Bluetooth headphones have to switch into their call
 * mode before their microphone records: about 1.9 s after the key on a soundcore R50i (log, 24 Nov), so the start of
 * every question was lost. When the default input is Bluetooth and the Mac has its own microphone, Wiser listens on
 * that instead, as Wispr Flow does; the headphones stay in their full-quality mode for Wiser's voice. The transport
 * ("Bluetooth", "Built-in") is the one macOS reports, which Chromium puts at the end of each input's name.
 */
let preferredInputId: string | undefined
let savedMicrophonePreference = 'auto'

async function choosePreferredInput(): Promise<void> {
  try {
    if (savedMicrophonePreference && savedMicrophonePreference !== 'auto') {
      preferredInputId = savedMicrophonePreference
      console.log(`microphone: using pinned device (${savedMicrophonePreference})`)
      return
    }
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput')
    if (isWindows) {
      const headset = inputs.find((d) =>
        d.deviceId !== 'default' && d.deviceId !== 'communications' && /headset|headphone|earbud|earpod|airpod|bluetooth|hands-free|wireless|rockerz/i.test(d.label)
      )
      const next = headset?.deviceId
      if (next !== preferredInputId) {
        console.log(next ? `microphone: preferring Windows headset/earpods "${headset!.label}"` : `microphone: listening on the default Windows input`)
      }
      preferredInputId = next
      return
    }
    const fallback = inputs.find((device) => device.deviceId === 'default') ?? inputs[0]
    const builtIn = inputs.find((device) => device.deviceId !== 'default' && /\(Built-in\)$/.test(device.label))
    const next = fallback && /\(Bluetooth\)$/.test(fallback.label) && builtIn ? builtIn.deviceId : undefined
    if (next !== preferredInputId) {
      console.log(next ? `microphone: the default input is Bluetooth, listening on "${builtIn!.label}", raised ×${QUIET_MIC_GAIN}` : `microphone: listening on the default input`)
    }
    preferredInputId = next
  } catch (error) {
    console.error('could not list the microphones:', error)
  }
}
void choosePreferredInput()
// Plugging in or pairing headphones changes the answer.
navigator.mediaDevices.addEventListener?.('devicechange', () => void choosePreferredInput())

function openMicrophone(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const audio = constraints.audio
  if (!preferredInputId || audio === false) return navigator.mediaDevices.getUserMedia(constraints)
  const asked = typeof audio === 'object' ? audio : {}
  if (isWindows) {
    return navigator.mediaDevices.getUserMedia({ ...constraints, audio: { ...asked, deviceId: { ideal: preferredInputId } } })
  }
  return navigator.mediaDevices.getUserMedia({ ...constraints, audio: { ...asked, deviceId: { exact: preferredInputId } } }).then(raisedForDistance)
}

/**
 * The Mac's own microphone, listened to in place of headphones (see preferredInputId), is further from the mouth than
 * the headset's: it heard the user about five times quieter (peak 0.05 against 0.3, 25 Nov), and short or soft
 * questions came back as nothing heard. So its sound is raised that much before anything hears it (the live stream,
 * the recording, dictation), through a limiter, so speaking up close never distorts.
 */
const QUIET_MIC_GAIN = 4

function raisedForDistance(microphone: MediaStream): MediaStream {
  try {
    const context = new AudioContext()
    // A context made without a click starts suspended, and a suspended one passes on silence.
    void context.resume().catch(() => undefined)
    const source = context.createMediaStreamSource(microphone)
    const gain = context.createGain()
    gain.gain.value = QUIET_MIC_GAIN
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.knee.value = 4
    limiter.ratio.value = 20
    limiter.attack.value = 0.002
    limiter.release.value = 0.15
    const raised = context.createMediaStreamDestination()
    source.connect(gain).connect(limiter).connect(raised)
    // Stopping the raised sound stops the microphone itself, and its context.
    for (const track of raised.stream.getAudioTracks()) {
      const stopRaised = track.stop.bind(track)
      track.stop = () => {
        stopRaised()
        microphone.getTracks().forEach((each) => each.stop())
        void context.close().catch(() => undefined)
      }
    }
    return raised.stream
  } catch (error) {
    console.error('could not raise the quiet microphone; using it as it is:', error)
    return microphone
  }
}

/**
 * The question's one microphone, opened on the key press. The recorder, the live stream and the level check each take
 * a clone of it (the same capture: the device opens once), and the key's release closes this original.
 */
let questionMicrophone: Promise<MediaStream> | null = null

function cloneOf(microphone: Promise<MediaStream>): Promise<MediaStream> {
  return microphone.then((stream) => stream.clone())
}

/** A spoken question, recorded while the keys are held: kept with history, and sent if the live stream couldn't hear it. */
const questionRecorder = new QuestionRecorder(MICROPHONE_CONSTRAINTS, (constraints) =>
  questionMicrophone ? cloneOf(questionMicrophone) : openMicrophone(constraints)
)
/** The same question streamed while it's asked, so it's already written out when the keys are let go. */
let questionStream: QuestionStream | null = null
/**
 * Dictation records separately, so it never picks up (or drops) a question's
 * recording. With live streaming, the recording is a fallback, sent if the
 * stream fails; the phrase engine needs none (each phrase is its own request).
 */
// It records from the dictation's own microphone (a clone of it), so pressing the key opens the device once.
const dictationRecorder = new QuestionRecorder(MICROPHONE_CONSTRAINTS, (constraints) =>
  dictationMicrophone ? dictationMicrophone.then((stream) => stream.clone()) : openMicrophone(constraints)
)
/** The dictation in progress, once the engine is known (Settings and the server decide; usually ready in advance). */
let dictationEngine: Promise<LiveDictation | PhraseDictation | DeepgramDictation | null> | null = null
let isDictationRecorded = false
/** The dictation's microphone is recording (see handleDictationArm), and the "listen" cue is waiting for it. */
let isDictationLive = false
let isListenCueWaiting = false
/**
 * The dictation's one microphone. The engine, the backup recording and the level check each take a clone of it
 * (a clone is the same capture, so the device isn't opened again). Opening it three times per press, and twice
 * over for a hands-free double tap, took 1.8 s to go live (log, 24 Nov).
 */
let dictationMicrophone: Promise<MediaStream> | null = null
let microphoneCloseTimer: ReturnType<typeof setTimeout> | null = null
/** Reused 16 kHz AudioContext so each dictation doesn't pay CoreAudio's cold-start penalty. */
let warmDictationAudioContext: AudioContext | null = null

function getWarmDictationAudioContext(): AudioContext {
  if (!warmDictationAudioContext || warmDictationAudioContext.state === 'closed') {
    warmDictationAudioContext = new AudioContext(isWindows ? {} : { sampleRate: 16_000 })
  }
  if (warmDictationAudioContext.state === 'suspended') {
    void warmDictationAudioContext.resume().catch(() => undefined)
  }
  return warmDictationAudioContext
}
/** A hands-free double tap arms, cancels and arms again within ~150 ms: the second arm takes over the first's microphone. */
const MICROPHONE_HANDOVER_MS = 400
/** Bumped by each new or cancelled dictation, so an engine that arrives late for one doesn't start. */
let dictationAttempt = 0
let hasLiveDictationFailed = false
/** Counts presses, so a slow answer doesn't overwrite the status of a newer question. */
let pressCount = 0
let isPushToTalkHeld = false
let isSpeaking = false
/**
 * The answer has begun and its voice is still on its way. The words often finish before the first sound, and the
 * capsule went quiet (hid) in between, then came back to speak: it stays thinking until the voice starts instead.
 */
let isVoiceOnItsWay = false
/** If the voice never arrives (or never says it won't), thinking ends anyway after this long. */
const VOICE_WAIT_LIMIT_MS = 15_000
let voiceWaitTimer: ReturnType<typeof setTimeout> | null = null

function stopWaitingForVoice(): void {
  isVoiceOnItsWay = false
  if (voiceWaitTimer) clearTimeout(voiceWaitTimer)
  voiceWaitTimer = null
}

const answerSpeechPlayer = new AnswerSpeechPlayer({
  onSpeakingChange: (speaking) => {
    isSpeaking = speaking
    if (speaking) stopWaitingForVoice()
    if (!isPushToTalkHeld) reportStatus({ kind: speaking ? 'speaking' : 'quiet' })
  },
  onLevel: (level) => {
    if (!isPushToTalkHeld) window.wiserVoice.reportVoiceLevel({ source: 'agent', level })
  }
})

let lastReportedStatusKind: VoiceStatus['kind'] | null = null

function reportStatus(status: VoiceStatus): void {
  // Levels arrive ~10x/second; only forward actual transitions.
  if (status.kind === lastReportedStatusKind && status.kind !== 'error') return
  lastReportedStatusKind = status.kind
  if (status.kind === 'error') playSoundCue('error')
  window.wiserVoice.reportVoiceStatus(status)
}

function reportUserLevel(rmsLevel: number): void {
  window.wiserVoice.reportVoiceLevel({ source: 'user', level: rmsLevel })
}

function handlePushToTalkDown(): void {
  isPushToTalkHeld = true
  pressCount += 1
  stopWaitingForVoice()
  // The user is talking over Wiser: stop its voice; the next answer starts fresh.
  answerSpeechPlayer.stop()
  const press = pressCount
  const pressedAt = performance.now()
  const microphone = openMicrophone({ audio: MICROPHONE_CONSTRAINTS, video: false })
  void questionMicrophone?.then(stopTracks, () => undefined)
  questionMicrophone = microphone
  // The cue means "speak now", so it waits until the microphone is really recording: what was said before it was lost.
  void microphone.then(
    () => {
      console.log(`question: microphone live ${Math.round(performance.now() - pressedAt)} ms after the key`)
      if (press === pressCount && isPushToTalkHeld) playSoundCue('listen')
    },
    () => undefined
  )
  questionRecorder.start()
  questionStream?.cancel()
  questionStream = new QuestionStream(() => cloneOf(microphone))
  void questionStream.start(window.wiserVoice.questionListen(), MICROPHONE_CONSTRAINTS)
  startMicrophoneCheck(reportUserLevel, microphone).catch((error: unknown) => console.error('mic check could not open the microphone:', error))
  reportStatus({ kind: 'listening' })
}

function handlePushToTalkUp(): void {
  isPushToTalkHeld = false
  playSoundCue('got-it')
  logMicrophoneCheck()
  // Still listening for a moment (askWiser), then the microphone goes.
  const microphone = questionMicrophone
  questionMicrophone = null
  void askWiser(pressCount, microphone)
}

/**
 * How long Wiser keeps listening after the keys are let go. People let go as they say the last word, and that word was
 * cut: "circle the share", "fixed the error in my" (25 Nov), and the model answered half a question. Everything heard
 * up to here goes with the question.
 */
const QUESTION_TAIL_MS = 350

/**
 * Sends the recorded question to the server. The answer's voice, marks and
 * card arrive as events while this waits; it settles once the answer is
 * complete, and only reports problems (or the end) for the latest press.
 */
async function askWiser(pressNumber: number, microphone: Promise<MediaStream> | null = null): Promise<void> {
  const stream = questionStream
  questionStream = null
  const isLatestPress = (): boolean => pressNumber === pressCount && !isPushToTalkHeld
  const startedAt = performance.now()
  // Thinking from the moment they let go; a recording too short to be a question says so right after.
  if (isLatestPress()) reportStatus({ kind: 'thinking' })
  // The last word, said as the keys came up, still reaches the stream and the recording.
  await new Promise((resolve) => setTimeout(resolve, QUESTION_TAIL_MS))
  // Both end together: the stream's last words arrive while the recording is being closed.
  const [question, heard] = await Promise.all([questionRecorder.finish(), stream ? stream.finish() : Promise.resolve(null)])
  // Every user of it held its own clone and has finished with it; the original can go.
  void microphone?.then(stopTracks, () => undefined)
  if (!question) {
    if (isLatestPress()) reportStatus({ kind: 'error', code: 'too_short', message: 'Hold the keys while you ask' })
    return
  }
  // Heard live: only the words go. Otherwise the recording is sent and heard on the server, as before.
  console.log(heard ? `question heard live, ${Math.round(performance.now() - startedAt)} ms after letting go` : 'question not heard live; sending the recording')
  const reply = heard
    ? await window.wiserVoice.askHeard(heard, question.audio, question.mimeType, question.durationMs)
    : await window.wiserVoice.askDirect(question.audio, question.mimeType, question.durationMs)
  if (!isLatestPress()) return
  if ('error' in reply) {
    console.error(`question failed: ${reply.error.code}: ${reply.error.message}`)
    reportStatus({ kind: 'error', code: reply.error.code, message: reply.error.message })
    return
  }
  // Lengths only: what the user asked is theirs.
  console.log(`asked: ${Math.round(question.durationMs)} ms of speech → ${reply.question.length} characters heard, answered in ${Math.round(performance.now() - startedAt)} ms`)
  if (!reply.question) {
    reportStatus({ kind: 'error', code: 'heard_nothing', message: "Didn't catch that. Hold the keys and ask again" })
    return
  }
  if (isSpeaking) return
  if (!isVoiceOnItsWay) {
    reportStatus({ kind: 'quiet' })
    return
  }
  // Still thinking, as far as anyone can see, until the voice starts.
  voiceWaitTimer ??= setTimeout(() => {
    stopWaitingForVoice()
    if (!isPushToTalkHeld && !isSpeaking) reportStatus({ kind: 'quiet' })
  }, VOICE_WAIT_LIMIT_MS)
}

/**
 * Dictation: the user's own words go to their cursor, streamed live as they
 * speak. Wiser stops talking so the mic hears only them.
 *
 * This runs on the right Alt keydown, a quarter of a second before the hold is confirmed, because that is
 * when people start speaking. Waiting for the confirmation cost the first syllable of every dictation, and
 * on the phrase engine it cost the server round trip that chooses the engine as well. If the press turns
 * out to be a tap or part of a shortcut, `handleDictationDisarm` throws all of it away.
 *
 * Which engine hears it (the cloud's live stream, or the phrase engine on this Mac) is their choice in Settings, so
 * it is asked each time; the main process keeps the answer ready ahead of the press, so asking costs no wait.
 */
function handleDictationArm(): void {
  answerSpeechPlayer.stop()
  void dictationEngine?.then((engine) => engine?.cancel())
  hasLiveDictationFailed = false
  isDictationRecorded = false
  const attempt = ++dictationAttempt
  const armedAt = performance.now()
  isDictationLive = false
  // The microphone opens now, while the engine is being chosen, not after: waiting for that first lost the start of
  // what was said (measured 0.5 to 1.7 s from the cue to the first audio). The engine is handed this same stream.
  const microphone = takeDictationMicrophone()
  const sameMicrophone = (): Promise<MediaStream> => microphone.then((stream) => stream.clone())
  const markLive = (): void => {
    if (attempt !== dictationAttempt || isDictationLive) return
    isDictationLive = true
    console.log(`dictation: microphone live ${Math.round(performance.now() - armedAt)} ms after the key`)
    if (isListenCueWaiting) {
      isListenCueWaiting = false
      playSoundCue('listen')
    }
  }
  dictationEngine = window.wiserVoice
    .dictationStart()
    .catch((error: unknown) => {
      // The server couldn't say; the phrase engine needs nothing from it to start.
      console.error('dictation engine unknown, using phrases:', error)
      return { engine: 'phrases' } as DictationStart
    })
    .then((start) => {
      // The microphone is closed by whoever ended this attempt (see releaseDictationMicrophone).
      if (attempt !== dictationAttempt) return null
      const handlers: LiveDictationHandlers = {
        onPartial: (text) => window.wiserVoice.reportDictation({ kind: 'partial', text }),
        onCommitted: (text) => window.wiserVoice.reportDictation({ kind: 'committed', text }),
        onFailed: (reason) => {
          console.error(`live dictation failed${isDictationRecorded ? ', the recording will be sent instead' : ''}: ${reason}`)
          hasLiveDictationFailed = true
          window.wiserVoice.reportDictation({ kind: 'live-failed', reason })
        }
      }
      if (start.engine === 'phrases') {
        // In the cloud the whole dictation is one recording, heard and tidied at the end: Whisper and the tidy model
        // each get it all as context. On this Mac a long one is cut at sentence pauses, which its model needs.
        const wholeRecording = start.onDevice ? {} : { longPieceMs: Infinity, runOnPieceMs: Infinity, sendUnprocessed: true }
        const engine = new PhraseDictation(handlers, window.wiserVoice.transcribePhrase, { openMicrophone: sameMicrophone, onLive: markLive, ...wholeRecording })
        void engine.start(MICROPHONE_CONSTRAINTS)
        return engine
      }
      if (start.engine === 'deepgram') {
        // Nothing typed while they speak; on release the whole dictation is cleaned once (see DeepgramDictation.finishWith).
        const engine = new DeepgramDictation(
          handlers,
          sameMicrophone,
          (heard) => window.wiserVoice.cleanDictation(heard),
          getWarmDictationAudioContext
        )
        void microphone.then(markLive, () => undefined)
        // Connect straight to Deepgram without injecting random on-screen words as key terms (which biases homophones like "cloud" → "Claude").
        void engine.start(Promise.resolve({ url: start.url, token: start.token }), MICROPHONE_CONSTRAINTS)
        return engine
      }
      const engine = new LiveDictation(handlers, sameMicrophone)
      void microphone.then(markLive, () => undefined)
      void engine.start(Promise.resolve(start.token), MICROPHONE_CONSTRAINTS)
      return engine
    })
  startMicrophoneCheck(reportUserLevel, microphone).catch((error: unknown) => console.error('mic check could not open the microphone:', error))
}

/**
 * The hold was confirmed. A held dictation has been recording since the keydown, so all that is left is the
 * cue; hands-free starts here with nothing armed (the tap that started it closed the armed microphone), and
 * opens its own.
 */
function handleDictationDown(): void {
  if (dictationEngine === null) handleDictationArm()
  // The cue says "speak now", so it waits until the microphone is really recording.
  if (isDictationLive) playSoundCue('listen')
  else isListenCueWaiting = true
}

/** The keydown never became a dictation (an accented character, or a shortcut): nothing said is kept. */
function handleDictationDisarm(): void {
  if (dictationEngine === null && !isDictationRecorded) return
  handleDictationCancel()
}

async function handleDictationUp(): Promise<void> {
  playSoundCue('got-it')
  logMicrophoneCheck()
  const finishingDictation = dictationEngine
  dictationEngine = null
  // Detached now, so a dictation started while this one finishes opens its own.
  const finishingMicrophone = dictationMicrophone
  dictationMicrophone = null
  try {
    const engine = await finishingDictation
    const recordingPromise = isDictationRecorded ? dictationRecorder.finish().catch(() => null) : Promise.resolve(null)
    const enginePromise = Promise.race([
      engine?.finish().catch((e: unknown) => {
        console.error('dictation engine finish error:', e)
        return null
      }) ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(() => {
        console.warn('dictation finish timed out waiting for engine; forcing completion')
        resolve()
      }, 4000))
    ])
    const [recording] = await Promise.all([recordingPromise, enginePromise])
    const fallbackRecording = hasLiveDictationFailed && recording ? { audio: recording.audio, mimeType: recording.mimeType } : null
    const recordedAudio = recording ? { audio: recording.audio, mimeType: recording.mimeType, durationMs: recording.durationMs } : null
    window.wiserVoice.reportDictation({ kind: 'finished', fallbackRecording, recording: recordedAudio })
  } catch (error) {
    console.error('handleDictationUp error:', error)
    window.wiserVoice.reportDictation({ kind: 'finished', fallbackRecording: null, recording: null })
  } finally {
    void finishingMicrophone?.then(stopTracks, () => undefined)
    isDictationRecorded = false
  }
}

function handleDictationCancel(): void {
  finishMicrophoneCheck()
  isListenCueWaiting = false
  dictationAttempt += 1
  void dictationEngine?.then((engine) => engine?.cancel())
  dictationEngine = null
  if (isDictationRecorded) void dictationRecorder.finish()
  isDictationRecorded = false
  releaseDictationMicrophone()
}

/** The open dictation microphone, or a new one. Taking it cancels a pending close (the second tap of a double tap). */
function takeDictationMicrophone(): Promise<MediaStream> {
  if (microphoneCloseTimer) clearTimeout(microphoneCloseTimer)
  microphoneCloseTimer = null
  if (!dictationMicrophone) {
    dictationMicrophone = openMicrophone({ audio: MICROPHONE_CONSTRAINTS, video: false })
    dictationMicrophone.catch(() => undefined)
  }
  return dictationMicrophone
}

/** Closes the dictation microphone unless another arm takes it over first. */
function releaseDictationMicrophone(): void {
  const microphone = dictationMicrophone
  if (!microphone) return
  if (microphoneCloseTimer) clearTimeout(microphoneCloseTimer)
  microphoneCloseTimer = setTimeout(() => {
    microphoneCloseTimer = null
    if (dictationMicrophone !== microphone) return
    dictationMicrophone = null
    void microphone.then(stopTracks, () => undefined)
  }, MICROPHONE_HANDOVER_MS)
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}

function logMicrophoneCheck(): void {
  const microphoneCheck = finishMicrophoneCheck()
  if (!microphoneCheck) return
  const verdict = microphoneCheck.peakLevel < 0.01 ? 'SILENT: no audio reached the app' : 'ok'
  console.log(`mic check: peak ${microphoneCheck.peakLevel} over ${microphoneCheck.heldForMs} ms on "${microphoneCheck.deviceLabel}" → ${verdict}`)
}

window.wiserVoice.onVoiceCommand((command: VoiceCommand) => {
  // Streamed voice arrives many times a second; logging each would bury everything else.
  if (command.type !== 'answer-speech') console.log(`command ${command.type}`)
  switch (command.type) {
    case 'push-to-talk-down':
      handlePushToTalkDown()
      break
    case 'push-to-talk-up':
      handlePushToTalkUp()
      break
    case 'dictation-arm':
      handleDictationArm()
      break
    case 'dictation-disarm':
      handleDictationDisarm()
      break
    case 'dictation-down':
      handleDictationDown()
      break
    case 'dictation-up':
      void handleDictationUp()
      break
    case 'dictation-cancel':
      handleDictationCancel()
      break
    case 'stop-speaking':
      answerSpeechPlayer.stop()
      break
    case 'microphone-changed':
      savedMicrophonePreference = command.deviceId || 'auto'
      void choosePreferredInput()
      break
    case 'answer-start':
      stopWaitingForVoice()
      isVoiceOnItsWay = true
      answerSpeechPlayer.startAnswer(command.answerId)
      break
    case 'answer-speech':
      answerSpeechPlayer.addAudio(command.answerId, command.index, command.audio, command.format)
      break
    case 'answer-speech-end':
      if (!answerSpeechPlayer.endAnswer(command.answerId, command.count) && isVoiceOnItsWay) {
        // No voice for this answer after all: done thinking.
        stopWaitingForVoice()
        if (!isPushToTalkHeld && !isSpeaking && lastReportedStatusKind === 'thinking') reportStatus({ kind: 'quiet' })
      }
      break
    case 'play-cue':
      playSoundCue(command.cue)
      break
  }
})
