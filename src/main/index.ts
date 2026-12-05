import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, clipboard, dialog, globalShortcut, net, screen, shell, Tray, type NativeImage } from 'electron'
import type { AnswerCard, CardActionResult, DashboardSettings, DashboardSettingsPatch, HubChatResult, QuestionUsage, VoiceStatus } from '../shared/ipc'
import { AskWindow } from './askWindow'
import { ActivityLog } from './activityLog'
import { describeAction, describeTyping } from './activityLabels'
import { CardHistory } from './cardHistory'
import { DashboardWindow } from './dashboardWindow'
import { isBrowser, readBrowserLink } from './browserLink'
import { exportScraps } from './scrapExport'
import { ScrapVault } from './scrapVault'
import { ScrapStore } from './scrapStore'
import { cleanStudyPreview, deriveStudyHeading, extractPdfText, extractPptxText, KnowledgeBaseStore, looksGarbledPdfText, type StudyMaterial } from './knowledgeBase'
import { QuizStore } from './quizStore'
import { chatHistory, conversationsOf, conversationSummary, lastCardOf } from '../shared/conversations'
import { threadOf } from '../shared/activity'
import { dictationExcerpts, type DictationExcerpt } from '../shared/dictationMemory'
import { recordingToKeep } from '../shared/dictationRecordings'
import { buildFallbackThread, isScrapCategory, linkSite, localDayKey, scrapSignature, type MorningThread, type ScrapItem } from '../shared/scraps'
import { allowEditsTo, fileHolds, replaceInFile, writeWholeFile } from './fileEdits'
import {
  findRunningBrowser,
  howToTurnItOn,
  isNewTabRequest,
  locateInPage,
  openNewTab,
  openTabs,
  pressInPage,
  resolveToUrl,
  scrollPage,
  switchToTab,
  waitForPageReady
} from './browserPage'
import { verifyAction } from './actionVerify'
import { captureTargetAnchor, frontBundleId, observeWindow, onScreenWindows, readGroundTruth, readOtherWindows, readSelectedText, readSelectionForQuestion, readWindowMap, setTextReaderPath, type GroundTruth, type OtherWindow, type TargetAnchor } from './targetAnchor'
import { readPageMap } from './pageMap'
import { buildScreenMap, findNamedItem, formatScreenMap, type ScreenMap } from './screenMap'
import { writeLogLine } from './logFile'
import { loadDevelopmentEnvironmentFile } from './developmentEnvironment'
import { circledArea, type CircledArea } from './circleToAsk'
import { OverlayWindowManager, type CursorOverlayContent } from './overlayWindows'
import { hasAccessibilityPermission, hasScreenRecordingPermission } from './permissions'
import { PushToTalkMonitor, shortcutKeys } from './pushToTalk'
import { uIOhook, UiohookKey } from 'uiohook-napi'
import { captureScreenUnderCursor, cropCapture, encodeScreenshot, withRingOutline, type ScreenUnderCursorCapture } from './screenCapture'
import { ScreenMarksChannel, type GuideStep, type ScreenAction, type ScreenBox, type ScreenMark } from './screenMarksChannel'
import { buildTrayMenu, createTrayIcon } from './trayMenu'
import { SpeechTimeline } from './speechTimeline'
import { HumanTypist } from './typeAtCursor'
import { daemonClient, setDaemonBinaryPath } from './daemonClient'
import { setTextWriterPath } from './axWriter'
import { locateControlByName, pressControlByName, setControlPresserPath } from './axPress'
import { findTextOnScreen, listAllTextOnScreen, setScreenTextReaderPath, type DisplayBounds, type OcrScreenManifest } from './screenText'
import { cleanMarkLabel, groundScreenMark, groundScreenMarkWithBox } from './markGrounding'
import { ProjectCapsuleStore, extractCapsuleFromText, mergeCapsule } from './projectCapsuleStore'
import { wireContextInjection } from './contextInjectionBridge'
import { harvestScreenWords } from './screenWords'
import { MAX_SCREEN_WORDS } from '../shared/customWords'
import { collapseRepetitiveArtifacts, isMadeOfHints, setWhisperCliPath, transcribeAudio } from './localWhisper'
import { whisperServerDaemon } from './whisperServerDaemon'
import { defaultWhisperModelManager } from './whisperModelManager'
import { enhanceDictatedText } from './dictationEnhance'
import { looksLikeAnAnswer } from './dictationTidy'
import { OnboardingWindow } from './onboardingWindow'
import { TourWindow } from './tourWindow'
import {
  readCaptureCuePreference,
  readDictationLanguagePreference,
  readCustomWords,
  readSpokenShortcuts,
  saveSpokenShortcuts,
  readConversationMemoryPreference,
  readHistoryKeepPreference,
  HISTORY_KEEP_MS,
  readDictationMemoryPreference,
  readDictationRecordingsPreference,
  readDictationEnginePreference,
  readMorningReminderPreference,
  readThemePreference,
  readUpdateCheckPreference,
  readSpokenLanguages,
  readWeeklyRecapPreference,
  readTutorModePreference,
  saveCaptureCuePreference,
  saveDictationLanguagePreference,
  saveCustomWords,
  saveConversationMemoryPreference,
  saveHistoryKeepPreference,
  saveDictationMemoryPreference,
  saveDictationRecordingsPreference,
  saveDictationEnginePreference,
  saveMorningReminderPreference,
  saveSpokenLanguages,
  saveThemePreference,
  saveUpdateCheckPreference,
  saveWeeklyRecapPreference,
  saveTutorModePreference
} from './appearancePreference'
import { fetchLatestTag, LATEST_RELEASE_PAGE, UpdateCheck } from './updateCheck'
import { MorningReminder } from './morningReminder'
import { setUnseenNoticeKeeper } from './quietNotice'
import { WeeklyRecapNotice } from './weeklyRecapNotice'
import { handleBuddyPreference, readBuddyOpacity, readBuddyPreference, saveBuddyOpacity } from './buddyPreference'
import { readMotionPreference, saveMotionPreference } from './motionPreference'
import { handleProfile, readProfile, remember, updateProfile } from './profile'
import { ensureMicrophoneAccess, VoiceWindow } from './voiceWindow'
import { EncoderWindow } from './encoderWindow'
import { clickAt } from './clickAt'
import { ScreenActions } from './screenActions'
import { handleCardActions, organizeCard } from './cardActions'
import { FolderOrganizer } from './folderOrganizer'
import {
  askTypedQuestion,
  onAsk,
  checkWiserServerReachable,
  expectCircle,
  fetchMorningThread,
  getDeviceId,
  markScreenshotPending,
  onQuestionUsage,
  setDictationApp,
  setSpeechSettings,
  skipCircle,
  tidyDictation,
  transcribeDictation,
  uploadScreenMap,
  uploadScreenshot,
  reportActionOutcomes,
  setQuestionScreenWords,
  type ActionOutcome as ReportedOutcome,
  uploadWindowContext,
  uploadScrapIndex,
  askInHub,
  askWalkthroughTurn,
  setLookBack,
  getWiserServerUrl
} from './wiserServer'
import { lookBack } from '../shared/lookBack'
import { canBuyPro, canSignIn, currentPlan, onPlanChange, openSignIn, openUpgrade, refreshPlan, signOut } from './upgrade'
import { Notch } from './notch'
import type { Plan } from './wiserServer'
import { isInside, Walkthrough, type ScreenRect, type WalkthroughTurn } from './walkthrough'
import { DictationController } from './dictationController'
import { DictationTokens } from './dictationTokens'
import { checkFocusedField } from './focusedField'

/** Wiser's pointer: how long to look for a thing pressed by name, how long it rests there first, and after the press. */
const POINTER_LOCATE_WAIT_MS = 700
/** Reminders kept in the menu-bar menu when macOS didn't show them, at most. */
const MAX_WAITING_NOTICES = 3
/** A burst of scrap changes is sent as one index, this long after the last. */
const SCRAP_INDEX_SETTLE_MS = 1_500
/** Hub chat answers whose late cards are still routed to the Hub, at most. */
const MAX_HUB_ANSWERS_TRACKED = 4
/** The newest past conversations Wiser can look through (server/src/buddyContext.ts keeps as many). */
const MAX_REMEMBERED_CONVERSATIONS = 80
/** A conversation whose last question was this recent is the one being had (the server's own gap, conversationMemory.ts). */
const LIVE_CONVERSATION_MS = 10 * 60 * 1000
const POINTER_AIM_MS = 450
const POINTER_LINGER_MS = 600
/** How long marks stay after Wiser clicks: long enough to see what it clicked, gone before the new screen settles. */
/** How long a press has to show in its window before the model is told it may not have taken. */
const PRESS_CHECK_MS = 1_500
/** Reading a window starts a small helper each time, so the check looks a few times, not every frame. */
const PRESS_CHECK_EVERY_MS = 200
/** The tool each kind of step came from (server/src/screenTools.ts), so its outcome answers the right call. */
const TOOL_OF_ACTION: Record<ScreenAction['kind'], string> = {
  click: 'click',
  'open-url': 'open_url',
  'switch-tab': 'switch_tab',
  'press-in-page': 'press_in_page',
  'press-control': 'press_control',
  'press-on-screen': 'press_on_screen',
  select: 'select_text',
  keys: 'press_keys',
  'organize-folder': 'organize_folder',
  'open-app': 'open_app',
  scroll: 'scroll',
  'new-tab': 'new_tab'
}
const MARKS_AFTER_CLICK_MS = 600
/**
 * Silent mode's shortcut: Ctrl+Shift+Space everywhere. (It was ⌘⇧Space on macOS: it clashed with Siri in live testing,
 * and VS Code uses it for parameter hints.)
 */
const ASK_SHORTCUT = 'Control+Shift+Space'
/** A scrap of the whole screen is kept this wide at most: a page's text stays readable, the file stays a few hundred KB. */
const SCRAP_SCREEN_WIDTH_PX = 2_000
/** How long a scrap waits for the words of the question it was saved in. */
const SAID_WAIT_MS = 20_000
/** After the key is released, how long a dictation with a spoken correction waits to be tidied before it's pasted as heard. */
const DICTATION_TIDY_WAIT_MS = 1_800
/** A whole dictation's cleanup (a few hundred words at most), before it is typed as heard. */
const DICTATION_CLEAN_WAIT_MS = 12_000
/** How long the live stream waits for the window's names before it opens without them (its audio is held meanwhile). */
const WINDOW_WORDS_FOR_STREAM_MS = 700
/** The most names and terms from the window a dictation listens for. */
const MAX_WINDOW_WORDS = 40

/** Names and terms in the front window (title, open file, text), for a dictation heard live. Empty on any failure. */
async function windowWordsForDictation(): Promise<string[]> {
  const read = captureTargetAnchor()
    .then(async (anchor) => {
      // Never Wiser's own windows (the Hub, the capsule).
      if (anchor && WISER_BUNDLE_IDS.has(anchor.bundleId)) return []
      if (!anchor) return []
      const truth = await readGroundTruth(anchor, log, true).catch(() => null)
      return harvestScreenWords(anchor, truth?.text, { maxWords: MAX_WINDOW_WORDS })
    })
    .catch(() => [])
  return Promise.race([read, new Promise<string[]>((resolve) => setTimeout(() => resolve([]), WINDOW_WORDS_FOR_STREAM_MS))])
}
/** What to say when a limit stopped a question (its card says more), or null when something else did. */
function limitReachedLine(code: string): string | null {
  if (code === 'free_limit') return "Today's free questions are used up."
  if (code === 'rate_limited') return "This hour's limit is reached."
  return null
}

/** The menu's line on what this Mac has used: the free day's questions, or the hour's on Pro. */
function usageLabelFor(usage: QuestionUsage | null): string | null {
  if (!usage || usage.pro) return null
  return usage.period === 'day' ? `Free questions today: ${usage.used} / ${usage.limit}` : `Questions this hour: ${usage.used} / ${usage.limit}`
}

/** "Wiser Pro until 29 Dec", or null when this Mac isn't Pro (the menu offers Upgrade instead). */
function proLabelFor(plan: Plan | null): string | null {
  return plan?.pro && plan.proUntil ? `Wiser Pro until ${new Date(plan.proUntil).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : null
}

const ASK_SHORTCUT_LABEL = process.platform === 'darwin' ? '⌃⇧Space' : 'Ctrl+Shift+Space'
/** Screenshot, close-up, and the window it was asked from (macOS reads that; elsewhere two parts). */
const CAPTURE_PARTS = process.platform === 'darwin' ? 3 : 2
/** How long after a question Wiser keeps track of which app is in front. */
const ANSWER_ACTIVE_MS = 90_000
const FRONT_APP_POLL_MS = 400
/** Wiser itself (packaged, and Electron in development): never counts as switching away. */
const WISER_BUNDLE_IDS = new Set(['ai.wiser.desktop', 'com.github.Electron'])
const TYPED_CARD_GRACE_MS = 500
/** As long as a card stays on screen: within this, the pill offers a follow-up on it. */
const FOLLOW_UP_WINDOW_MS = 120_000
/** The key press's full-sharpness capture is kept in memory this long (what they circle is cut from it), as long as the server keeps screenshots. */
const PRESS_CAPTURE_KEPT_MS = 120_000
/** A whole-file rewrite keeping fewer lines than this share of the file has likely lost code: shown, not applied. */
const MIN_REWRITE_KEPT_FRACTION = 0.8
const TYPED_GIST_VISIBLE_MS = 6_000
/** After Wiser's last step, before it looks again: long enough for a menu to open or a page to start changing. */
const LOOK_AGAIN_SETTLE_MS = 500
import { containsRedaction, maskSecrets } from './secretScan'
import { readVoicePreference, saveVoicePreference } from './voicePreference'
import { readMicrophonePreference, saveMicrophonePreference } from './microphonePreference'
import { readHotkeyPreference, saveHotkeyPreference } from './hotkeyPreference'

const ACCESSIBILITY_POLL_INTERVAL_MS = 2000
const ERROR_MESSAGE_VISIBLE_MS = 4000
const ACTION_CAPTION_VISIBLE_MS = 3_000
/** Recent dictations kept for the tray menu: in memory only, gone when Wiser quits. */
const MAX_RECENT_DICTATIONS = 20
/** A memory guard on phrases kept to hear again: about 25 s each, so this holds several minutes of speech. */
const MAX_UNHEARD_PHRASES = 12

// Module scope so the tray icon is never garbage-collected out of the menu bar.
let tray: Tray | null = null

function log(message: string): void {
  writeLogLine(`[wiser] ${message}`)
}

if (!app.isPackaged) loadDevelopmentEnvironmentFile(app.getAppPath())

// Windows shows a notification only for an app with this id (the installer's shortcut carries the same one).
if (process.platform === 'win32') app.setAppUserModelId('ai.wiser.desktop')
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  void app.whenReady().then(startWiser)
}

/**
 * Turns a voice-window status into the buddy's mood. Captions only where words
 * help; the buddy's color and motion carry the rest.
 */
function overlayContentForVoiceStatus(status: VoiceStatus): CursorOverlayContent {
  switch (status.kind) {
    case 'listening':
      return { kind: 'buddy', tone: 'listening', caption: 'speak now' }
    case 'thinking':
      return { kind: 'buddy', tone: 'thinking', caption: null }
    case 'speaking':
      return { kind: 'buddy', tone: 'speaking', caption: null }
    case 'quiet':
      return { kind: 'idle' }
    case 'error':
      return { kind: 'buddy', tone: 'error', caption: describeVoiceError(status.code, status.message) }
  }
}

/** The middle of a box on the screenshot of `displayId`, in screen coordinates (the screenshot covers the whole display). */
function screenPointInBox(displayId: number | null, box: ScreenBox): { x: number; y: number } | null {
  const display = screen.getAllDisplays().find((candidate) => candidate.id === displayId)
  if (!display) return null
  const { x, y, width, height } = display.bounds
  return { x: x + ((box.left + box.right) / 2) * width, y: y + ((box.top + box.bottom) / 2) * height }
}

function describeVoiceError(errorCode: string, errorMessage: string): string {
  if (errorCode === 'microphone_denied') return 'microphone access is blocked'
  if (errorCode === 'connect_failed') return "couldn't reach Wiser server, check that it's running"
  if (errorCode === 'audio_path_failed') return "couldn't open the audio line, check your internet"
  return errorMessage
}

/**
 * Some home routers and ISPs never answer IPv6 (AAAA) lookups, so every request
 * waited seconds for DNS before connecting. Chromium's 'automatic' mode kept
 * using the broken resolver, so DNS goes over HTTPS ('secure'). Networks that
 * block DNS-over-HTTPS fall back to the system resolver.
 */
function useEncryptedDns(): void {
  app.configureHostResolver({
    enableBuiltInResolver: true,
    secureDnsMode: 'secure',
    secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query']
  })
  void checkWiserServerReachable().then((isReachable) => {
    if (isReachable) return
    log('encrypted DNS unavailable on this network; using the system DNS')
    app.configureHostResolver({ enableBuiltInResolver: true, secureDnsMode: 'off' })
  })
}

function startWiser(): void {
  // Wiser lives in the menu bar / system tray only.
  app.dock?.hide()

  useEncryptedDns()

  const wiserDeviceId = getDeviceId()
  const overlayWindowManager = new OverlayWindowManager()
  const pushToTalkMonitor = new PushToTalkMonitor()
  let hideErrorTimer: NodeJS.Timeout | null = null
  let currentVoiceKind: VoiceStatus['kind'] = 'quiet'
  let lastCaptureSummary: string | null = null
  // Marks are positions on the screenshot, so they're drawn on the display it was taken of.
  let lastCapturedDisplayId: number | null = null

  const tourWindow = new TourWindow()
  const onboardingWindow = new OnboardingWindow(() => tourWindow.show())
  const isWelcomeOrTour = (sender: Electron.WebContents): boolean => onboardingWindow.isOwnWindow(sender) || tourWindow.isOwnWindow(sender)
  // The cursor shows the companion; the picked mascot only dresses the welcome and tour windows now.
  handleBuddyPreference(isWelcomeOrTour, log, () => undefined)
  handleProfile(isWelcomeOrTour, log)
  // The window-text reader ships beside the app (electron-builder extraResources); in development it's built into build/native.
  const nativeHelperPath = (helper: string): string | null =>
    process.platform === 'darwin' ? (app.isPackaged ? join(process.resourcesPath, helper) : join(app.getAppPath(), 'build', 'native', helper)) : null
  setTextReaderPath(nativeHelperPath('ax-reader'))
  setTextWriterPath(nativeHelperPath('ax-writer'))
  setControlPresserPath(nativeHelperPath('ax-press'))
  setScreenTextReaderPath(nativeHelperPath('ax-ocr'))
  setDaemonBinaryPath(nativeHelperPath('wiser-native-daemon'))
  // Wiser alive in the notch: the colour of what it is doing, with the voice in its bars (native/wiser-notch).
  const notch = new Notch(nativeHelperPath('wiser-notch'), log)
  notch.start()
  app.on('will-quit', () => notch.stop())
  setWhisperCliPath(nativeHelperPath('whisper-cli'))
  const whisperServerBinary = nativeHelperPath('whisper-server')
  if (whisperServerBinary) {
    whisperServerDaemon.setServerBinaryPath(whisperServerBinary)
    void whisperServerDaemon.start().catch((err) => {
      log(`whisper daemon pre-warm failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  }
  /** The app in front as the question is asked; never Wiser itself (its pill or windows), which would lock answers to Wiser. */
  const captureAnchor = (): Promise<TargetAnchor | null> => captureTargetAnchor().then((anchor) => (anchor && WISER_BUNDLE_IDS.has(anchor.bundleId) ? null : anchor))

  /** Where the current answer came from, for its cards: "Code · auth.ts". */
  const answerSource = (): AnswerCard['source'] => (answerTarget ? { appName: answerTarget.appName, bundleId: answerTarget.bundleId, label: anchorLabel(answerTarget) } : undefined)

  // ---------- Which app an answer belongs to ----------
  // Every answer is anchored to the app and window it was asked from. Its steps type and click only while that
  // app is in front: switch away and they pause (marks hide, the buddy parks), come back and they carry on.
  // Changes to a saved file open in an editor don't wait: they're made on disk, in the background, with Undo.
  let answerTarget: TargetAnchor | null = null
  /** The saved file the question was asked about, whose changes are made on disk (src/main/fileEdits.ts). */
  let answerFile: string | null = null
  /** Saved files open in other windows on screen (split screen); a change whose text is in one of them is made there. */
  let otherFiles: Array<{ path: string; appName: string; bundleId: string }> = []
  /** The last question's window, for a silent follow-up on its card asked from another app. */
  let lastAnswerAnchor: TargetAnchor | null = null
  let frontApp: string | null = null
  let watchFrontAppUntil = 0
  let isWatchingFrontApp = false
  /** The app in front, checked every APP_FRONT_POLL_MS while an answer is running (lsappinfo, ~15 ms). */
  const watchFrontApp = (): void => {
    watchFrontAppUntil = Date.now() + ANSWER_ACTIVE_MS
    if (isWatchingFrontApp) return
    isWatchingFrontApp = true
    const poll = async (): Promise<void> => {
      if (Date.now() > watchFrontAppUntil) {
        isWatchingFrontApp = false
        overlayWindowManager.setAway(null)
        return
      }
      frontApp = await frontBundleId()
      void contextInjectionWiring?.evaluateFocus()
      const isAway = Boolean(answerTarget && frontApp && frontApp !== answerTarget.bundleId && !WISER_BUNDLE_IDS.has(frontApp))
      overlayWindowManager.setAway(isAway && answerTarget ? `Working on ${anchorLabel(answerTarget)}…` : null)
      setTimeout(() => void poll(), FRONT_APP_POLL_MS)
    }
    void poll()
  }
  const isAppInFront = (bundleId: string): boolean => {
    if (!frontApp) return true
    if (process.platform === 'win32') {
      const cleanFront = frontApp.replace(/\.exe$/i, '').trim().toLowerCase()
      const cleanTarget = bundleId.replace(/\.exe$/i, '').trim().toLowerCase()
      return cleanFront === cleanTarget || !cleanFront || !cleanTarget
    }
    return frontApp === bundleId
  }
  const humanTypist = new HumanTypist(
    () => pushToTalkMonitor.areModifiersReleased(),
    log,
    isAppInFront,
    (bundleId) => {
      watchFrontApp()
      const appName = answerTarget?.bundleId === bundleId ? answerTarget.appName : 'the app you asked from'
      // Not typed into whatever is in front now: it waits, and says how to carry on.
      showAndKeepCard({
        kind: 'reply',
        id: `paused-${bundleId}`,
        title: `Waiting for you in ${appName}`,
        text: `I didn't type into this app, so nothing landed in the wrong place. Go back to ${appName} and I'll carry on, or switch now.`,
        switchTo: { appName, bundleId }
      })
    },
    // What is selected in the app the question came from, so changing exactly that text needs no Find.
    () => readSelectedText(answerTarget?.pid, answerTarget?.bundleId)
  )
  // Pen strokes and typed steps happen when the voice reaches them.
  const speechTimeline = new SpeechTimeline()
  const screenActions = new ScreenActions(log, (card) => showAndKeepCard(card))
  const folderOrganizer = new FolderOrganizer(log)
  let openHubWindow: () => void = () => {}
  let contextInjectionWiring: ReturnType<typeof wireContextInjection> | null = null
  /** The question about a part of a 3D model that is out now, and how many parts have been clicked. */
  let partQuestion: Promise<void> = Promise.resolve()
  let partClicks = 0
  handleCardActions(
    (sender) => overlayWindowManager.isOverlay(sender),
    humanTypist,
    folderOrganizer,
    { run: (card) => void runPlan(card), stop: () => stopPlan('Stopped. Nothing after the ticked steps was done.') },
    log,
    { openHub: () => openHubWindow(), openLink: (scrapId) => openScrapLink(scrapId) },
    () => contextInjectionWiring?.bridge,
    {
      /**
       * A part of a 3D model they clicked on a card: Wiser is asked what it is, about that model and in the conversation
       * it came from, without looking at the screen. Its words go back to the card's caption, and the question joins
       * their history like any other (named by the part, as there were no words of theirs).
       */
      askAboutPart: async (card, part) => {
        // One at a time, each its own question in their history; clicked part after part, only the last is asked about.
        const click = ++partClicks
        await partQuestion
        if (click !== partClicks) return { ok: false, message: 'Asked about the part clicked after it instead.' }
        const asking = (async (): Promise<CardActionResult> => {
          const object = card.objects[part]!
          const text = object.label ? `Clicked “${object.label}”` : `Clicked a part of “${card.title}”`
          log(`asking about part ${part + 1} of ${card.objects.length} of a 3D model`)
          const answer = await askTypedQuestion(wiserDeviceId, text, card, undefined, part)
          if ('error' in answer) {
            log(`part question failed: ${answer.error.code}`)
            return { ok: false, message: limitReachedLine(answer.error.code) ?? "Couldn't reach Wiser. Try again." }
          }
          const words = answer.answer.trim()
          return words ? { ok: true, message: words } : { ok: false, message: "Wiser didn't say anything about it. Try again." }
        })()
        partQuestion = asking.then(() => undefined)
        return await asking
      }
    }
  )

  // The card shelf: every card shown is kept (tray → Today's cards), so work doesn't fade away with it.
  const cardHistory = new CardHistory()
  // The history window's record of what you asked, said and did (src/main/activityLog.ts), kept on this Mac. A summary of
  // each conversation also goes to the server while they let Wiser remember conversations (Settings → Data & Privacy).
  // Kept for as long as they chose in Settings: forever unless they said otherwise.
  const activityLog = new ActivityLog({ filePath: join(app.getPath('userData'), 'activity.jsonl'), maxAgeMs: HISTORY_KEEP_MS[readHistoryKeepPreference()] ?? undefined })
  const scrapStore = new ScrapStore({ filePath: join(app.getPath('userData'), 'scraps.json') })
  const knowledgeBase = new KnowledgeBaseStore(join(app.getPath('userData'), 'knowledge-base.json'))
  const quizStore = new QuizStore(join(app.getPath('userData'), 'study-quiz-history.json'))
  const summarizeStudyMaterial = (m: StudyMaterial) => ({
    id: m.id,
    title: deriveStudyHeading(m.text, m.title),
    headline: m.headline || cleanStudyPreview(m.text),
    sourceType: m.sourceType,
    ...(m.sourceUrl ? { sourceUrl: m.sourceUrl } : {}),
    preview: cleanStudyPreview(m.text),
    chunkCount: m.chunks.length,
    charCount: m.text.length,
    createdAt: m.createdAt
  })
  const fetchStudyHeadline = async (text: string, title: string): Promise<{ heading: string; headline: string }> => {
    try {
      const res = await net.fetch(`${getWiserServerUrl()}/v1/study/summarize`, {
        method: 'POST',
        signal: AbortSignal.timeout(9_000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text.slice(0, 3000), title })
      })
      if (!res.ok) return { heading: deriveStudyHeading(text, title), headline: cleanStudyPreview(text) }
      const data = (await res.json().catch(() => null)) as { heading?: string; headline?: string } | null
      return {
        heading: data?.heading?.trim() || deriveStudyHeading(text, title),
        headline: data?.headline?.trim() || cleanStudyPreview(text)
      }
    } catch {
      return { heading: deriveStudyHeading(text, title), headline: cleanStudyPreview(text) }
    }
  }
  const studyQueryEmbedCache = new Map<string, number[]>()
  const fetchStudyEmbeddings = async (texts: string[], timeoutMs = 6_000): Promise<number[][] | null> => {
    if (texts.length === 0) return []
    try {
      const res = await net.fetch(`${getWiserServerUrl()}/v1/study/embed`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts })
      })
      if (!res.ok) return null
      const data = (await res.json().catch(() => null)) as { embeddings?: number[][] | null } | null
      return Array.isArray(data?.embeddings) ? data.embeddings : null
    } catch {
      return null
    }
  }
  const embedStudyMaterialInBackground = (material: StudyMaterial): void => {
    if (material.chunks.length === 0) return
    void (async () => {
      const vectors: number[][] = []
      for (let i = 0; i < material.chunks.length; i += 48) {
        const batch = material.chunks.slice(i, i + 48)
        const embedded = await fetchStudyEmbeddings(batch, 10_000)
        if (!embedded || embedded.length !== batch.length) return
        vectors.push(...embedded)
      }
      knowledgeBase.setChunkEmbeddings(material.id, vectors)
      log(`study RAG: indexed ${vectors.length} semantic chunk vectors for "${material.title}"`)
    })()
  }
  const retrieveStudySnippets = async (
    query: string,
    options?: { limit?: number; activeMaterialTitle?: string; conversationContext?: string }
  ): Promise<Array<{ title: string; sourceType: string; snippet: string }>> => {
    const materials = knowledgeBase.list()
    if (materials.length === 0) return []
    const hasVectors = materials.some((m) => Array.isArray(m.chunkEmbeddings) && m.chunkEmbeddings.length > 0)
    let queryEmbedding: number[] | null = null
    if (hasVectors && query.trim()) {
      const cacheKey = query.trim().toLowerCase()
      const cached = studyQueryEmbedCache.get(cacheKey)
      if (cached) {
        queryEmbedding = cached
      } else {
        const vecs = await fetchStudyEmbeddings([query], 1_200)
        if (vecs?.[0]?.length) {
          queryEmbedding = vecs[0]
          if (studyQueryEmbedCache.size >= 100) studyQueryEmbedCache.clear()
          studyQueryEmbedCache.set(cacheKey, queryEmbedding)
        }
      }
    }
    const matches = knowledgeBase.search(query, options?.limit ?? 5, {
      activeMaterialTitle: options?.activeMaterialTitle,
      conversationContext: options?.conversationContext,
      queryEmbedding
    })
    return matches.map((m) => ({ title: m.materialTitle, sourceType: m.sourceType, snippet: m.snippet }))
  }
  const studyVaultIndexSummary = (): Array<{ title: string; headline?: string }> =>
    knowledgeBase
      .list()
      .slice(0, 12)
      .map((m) => ({ title: m.title, ...(m.headline ? { headline: m.headline } : {}) }))
  const quizHistoryForQuestion = (): {
    quizHistory?: Array<{
      title: string
      scorePercent: number
      correct: number
      total: number
      at: number
      weakConcepts?: string[]
    }>
    weakConcepts?: string[]
  } => {
    const snap = quizStore.snapshot()
    const quizHistory = snap.recentAttempts.slice(0, 12).map((a) => ({
      title: a.materialTitle,
      scorePercent: a.total > 0 ? Math.round((a.score / a.total) * 100) : 0,
      correct: a.score,
      total: a.total,
      at: a.completedAt,
      ...(a.weakConcepts.length ? { weakConcepts: a.weakConcepts.slice(0, 5) } : {})
    }))
    return {
      ...(quizHistory.length ? { quizHistory } : {}),
      ...(snap.weakConcepts.length ? { weakConcepts: snap.weakConcepts } : {})
    }
  }
  /** Their past conversations, newest first, while they let Wiser remember them: none otherwise. */
  const rememberedConversations = (): ReturnType<typeof conversationsOf> =>
    readConversationMemoryPreference() === 'on' ? conversationsOf(activityLog.list()).slice(0, MAX_REMEMBERED_CONVERSATIONS) : []
  /**
   * Their saves as one line each, and a summary of each past conversation, sent to the server when they change (and once
   * now), so "that flight I saved last month" or "what did we figure out about Two Sum" is found among all of them, not
   * only the newest few that go with every question. A burst of changes (a vault import, an answer's cards arriving) is
   * sent once, after it settles; the same lists are not sent twice.
   */
  let sentScrapIndex: string | null = null
  let scrapIndexTimer: NodeJS.Timeout | null = null
  const sendScrapIndexSoon = (): void => {
    if (scrapIndexTimer) clearTimeout(scrapIndexTimer)
    scrapIndexTimer = setTimeout(() => {
      scrapIndexTimer = null
      const index = scrapStore.index()
      const conversations = rememberedConversations().map(conversationSummary)
      const asSent = JSON.stringify([index, conversations])
      if (asSent === sentScrapIndex) return
      uploadScrapIndex(wiserDeviceId, index, conversations)
        .then(() => {
          sentScrapIndex = asSent
          log(`scrap index sent (${index.length} saves, ${conversations.length} conversations)`)
        })
        .catch((error: unknown) => log(`scrap index not sent: ${error instanceof Error ? error.message : String(error)}`))
    }, SCRAP_INDEX_SETTLE_MS)
  }
  scrapStore.onChange(sendScrapIndexSoon)
  activityLog.onChange(sendScrapIndexSoon)
  // Each new question looks back through all the history on this Mac, kept forever by default: the few past
  // conversations and dictations its words plainly match go with it, and nothing else does (src/shared/lookBack.ts).
  setLookBack((question) => {
    const entries = activityLog.list()
    const newestAsk = entries.find((entry) => entry.kind === 'ask')
    // The conversation being had is already in front of the model; it isn't looked back on.
    const current = newestAsk && Date.now() - newestAsk.at < LIVE_CONVERSATION_MS ? threadOf(newestAsk) : null
    const found = lookBack(
      question,
      entries,
      Date.now(),
      { conversations: readConversationMemoryPreference() === 'on', dictations: readDictationMemoryPreference() === 'on' && activityLog.isKeeping() },
      current
    )
    if (found) log(`looked back: ${found.conversations.length} past conversations and ${found.dictations.length} dictations match the question`)
    return found
  })
  sendScrapIndexSoon()
  // Their scraps as Markdown notes in a folder they chose (Obsidian and the like), kept in step as they save and delete.
  // Their conversations too, as linked notes beside the scraps (Conversations/ and Days/), from the history on this Mac.
  const scrapVault = new ScrapVault({
    settingFile: join(app.getPath('userData'), 'vault-folder'),
    store: scrapStore,
    conversations: { list: () => conversationsOf(activityLog.list()), onChange: (listener) => activityLog.onChange(listener) },
    home: app.getPath('home'),
    log
  })
  // Wiser has no automatic updater: once a day it asks GitHub if a newer version is out, and says so in the tray and the Hub.
  const updateCheck = new UpdateCheck({
    currentVersion: app.getVersion(),
    fetchLatestTag: () => fetchLatestTag(net.fetch.bind(net) as typeof fetch),
    isEnabled: () => readUpdateCheckPreference() === 'on',
    onChange: () => {
      refreshTrayMenu()
      dashboardWindow.refresh()
    },
    log
  })
  const openUpdatePage = (): void => {
    log('opened the download page for the newer version')
    void shell.openExternal(LATEST_RELEASE_PAGE)
  }
  /** Excerpts of recent dictations to go with a question: only when they switched it on, and History is keeping them. */
  /** How many past conversations Wiser can look through, with each question: nothing while they don't let it remember them. */
  const conversationCountForQuestion = (): { conversationCount?: number } =>
    readConversationMemoryPreference() === 'on' ? { conversationCount: rememberedConversations().length } : {}
  const recentQuestionsForQuestion = (query?: string): { recentQuestions?: Array<{ at: number; question: string }> } => {
    if (readConversationMemoryPreference() !== 'on' || !activityLog.isKeeping()) return {}
    if (query !== undefined && !/\b(what|which|repeat|tell|show)\b.*\b(question|ask|asked|previous|earlier|before|last time)\b|\b(last|previous|earlier)\s+(question|ask|prompt)\b/i.test(query)) {
      return {}
    }
    const recent = activityLog
      .list()
      .filter((entry) => entry.kind === 'ask' && typeof entry.heard === 'string' && entry.heard.trim().length > 0)
      .slice(0, 5)
      .map((entry) => ({ at: entry.at, question: entry.heard!.trim().slice(0, 140) }))
    return recent.length ? { recentQuestions: recent } : {}
  }
  const dictationsForQuestion = (): DictationExcerpt[] =>
    readDictationMemoryPreference() === 'on' && activityLog.isKeeping() ? dictationExcerpts(activityLog.list(), Date.now(), (text) => maskSecrets(text).text) : []
  const tutorModeForQuestion = (): { tutorMode?: true } => (readTutorModePreference() === 'on' ? { tutorMode: true } : {})
  let latestCircledVisual: { bytes: Uint8Array; mediaType: string; at: number } | null = null
  /** The words of the question being answered, once they're known (see onAsk below). */
  let currentAskHeard: Promise<string | null> = Promise.resolve(null)
  let settleAskHeard: (heard: string | null) => void = () => {}
  /** The question's recording, in memory until the next question: kept only with a thought they save. */
  let currentAskVoice: { bytes: Uint8Array; mediaType: string; durationMs: number } | null = null
  const scrapToCard = (scrap: ScrapItem, mode: 'saved' | 'recalled', overrideNote?: string): Extract<AnswerCard, { kind: 'scrap' }> => ({
    kind: 'scrap',
    id: `scrap-${scrap.id}`,
    title: scrap.title,
    category: scrap.category,
    note: overrideNote ?? scrap.note,
    said: scrap.said,
    savedAt: scrap.at,
    sourceApp: scrap.sourceApp,
    imageDataUrl: scrap.imageDataUrl,
    url: scrap.url,
    ...(scrap.audioFile ? { audioDataUrl: scrapStore.audioDataUrl(scrap.id) ?? undefined, audioMs: scrap.audioMs } : {}),
    mode,
    scrapId: scrap.id
  })
  // A scrap's picture: what they circled, or else the whole screen they were on (a blog, a post, a page to read
  // later), sharp enough to read again. Kept on this Mac only.
  const visualForScrap = async (): Promise<{ image: { bytes: Uint8Array; mediaType: string } | null; from: string }> => {
    if (latestCircledVisual && Date.now() - latestCircledVisual.at < 90_000) {
      return { image: { bytes: latestCircledVisual.bytes, mediaType: latestCircledVisual.mediaType }, from: 'the circled part' }
    }
    const capture = await pressCapture
    if (!capture) return { image: null, from: 'no picture: the key press capture had expired' }
    const { width } = capture.source.getSize()
    const screen = width > SCRAP_SCREEN_WIDTH_PX ? capture.source.resize({ width: SCRAP_SCREEN_WIDTH_PX, quality: 'best' }) : capture.source
    // The close-up's quality: small text stays legible.
    const encoded = await encodeScreenshot(screen, 'closeUp', (image, quality) => encoderWindow.encodeWebp(image, quality)).catch(() => null)
    return encoded ? { image: { bytes: encoded.bytes, mediaType: encoded.mediaType }, from: 'the whole screen' } : { image: null, from: 'no picture: encoding failed' }
  }
  /** A scrap's page, opened by its id: the link is the one saved on this Mac, never one sent from a window. */
  const openScrapLink = (scrapId: string): void => {
    const url = scrapStore.get(scrapId, false)?.url
    if (url) void screenActions.openUrl(url)
  }
  app.on('will-quit', () => activityLog.flush())
  app.on('will-quit', () => daemonClient.close())
  app.on('will-quit', () => whisperServerDaemon.stop())
  onAsk((event) => {
    if (event.phase === 'started') {
      // What they say this time, word for word, for a scrap saved while answering (the words arrive just after the save).
      let resolveHeard: (heard: string | null) => void = () => {}
      currentAskHeard = new Promise((resolve) => (resolveHeard = resolve))
      settleAskHeard = resolveHeard
      currentAskVoice = event.voice ?? null
      return activityLog.beginAsk(event.via)
    }
    const { answer } = event
    settleAskHeard('error' in answer ? (event.typedText ?? null) : answer.question || event.typedText || null)
    if ('error' in answer) {
      const failed = answer.error.code === 'free_limit' ? "Today's free questions were used up" : answer.error.code === 'rate_limited' ? "This hour's limit was reached" : "Couldn't get an answer"
      activityLog.finishAsk({ heard: event.typedText, failed })
    } else {
      activityLog.finishAsk({ heard: answer.question || event.typedText, said: answer.answer, continues: answer.continues === true })
      if (event.via === 'voice' && answer.question) {
        handleLocalQuickCommand(answer.question)
      }
    }
  })
  let cardsShown = 0
  /** The newest card, for follow-ups typed in silent mode ("explain step 2"). */
  let lastShownCard: { card: AnswerCard; at: number } | null = null
  /** The card with an id last announced (sound, log), so a picture's many updates while it's drawn make one. */
  let announcedCardId: string | null = null
  const showAndKeepCard = (card: AnswerCard): void => {
    cardHistory.keep(card)
    activityLog.addCard(card)
    cardsShown += 1
    if (!card.isLive) lastShownCard = { card, at: Date.now() }
    tourWindow.noteCardShown(card.kind)
    overlayWindowManager.showAnswerCard(card)
    refreshTrayMenu()
  }
  // How many questions this hour (tray), and a clear card, not an error, when the limit is reached.
  let questionUsage: QuestionUsage | null = null
  onQuestionUsage((answer) => {
    if ('usage' in answer && answer.usage) {
      questionUsage = answer.usage
      refreshTrayMenu()
    }
    // Today's free questions are used up: what Pro gives, and the way to it. Never a surprise mid-answer: it comes
    // instead of the answer to the question that went over.
    if ('error' in answer && answer.error.code === 'free_limit') {
      const hours = /in (\d+) h/.exec(answer.error.message)?.[1]
      showAndKeepCard({
        kind: 'reply',
        title: "That's today's free questions",
        text: `You've used all ${questionUsage?.limit ?? 'your'} free questions for today${hours ? `; more in ${hours} h` : ''}.${canBuyPro() ? ' Wiser Pro gives you unlimited questions, walkthroughs and memory.' : ''}`,
        ...(canBuyPro() ? { offersUpgrade: true as const } : {})
      })
    }
    if ('error' in answer && answer.error.code === 'rate_limited') {
      const minutes = /in (\d+) min/.exec(answer.error.message)?.[1]
      showAndKeepCard({
        kind: 'reply',
        title: "You've reached this hour's free limit",
        text: `That's all ${questionUsage?.limit ?? 'the'} free questions for this hour${minutes ? `; more in ${minutes} min` : ''}. Wiser Pro, coming soon, takes the limit away.`
      })
    }
  })
  /** A typed (silent) question is out: its marks needn't wait for a voice that won't come. */
  let isTypedQuestionPending = false

  // Marks and typing only from the latest answer; an abandoned one's leftovers are ignored.
  let currentAnswerId: string | null = null
  /** The answer whose first voice audio has been logged (each answer logs it once). */
  let firstAudioLoggedFor: string | null = null

  /** Something Wiser was asked to do didn't work: say so on the buddy for a moment. */
  const showActionError = (caption: string): void => {
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'error', caption })
    hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), ERROR_MESSAGE_VISIBLE_MS)
  }
  /** A replace or select whose text Wiser couldn't find: say so instead of guessing. */
  const showTextNotFound = (): void => showActionError("Couldn't find that text. Select it and ask again")

  /**
   * The third part of a capture: which app and window this question came from, plus the open file or
   * terminal output behind it (the screenshot shows only what fits on screen). Always sent, even empty,
   * since the server waits for every part. `anchor` is taken before any switching happens.
   */
  const sendWindowContext = async (anchorTaken: Promise<TargetAnchor | null>, uploadAfter: Promise<unknown>): Promise<void> => {
    const anchor = await anchorTaken
    answerTarget = anchor
    if (anchor) lastAnswerAnchor = anchor
    // Last question's words never carry over to this one.
    setQuestionScreenWords(anchor ? harvestScreenWords(anchor, null, { maxWords: MAX_SCREEN_WORDS }) : [])
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds
    // The browser's tabs are asked for beside the rest, not after it: the server waits for all of this.
    const tabsTaken = anchor ? openTabs(anchor.bundleId).catch(() => [] as string[]) : Promise.resolve([] as string[])
    const [groundTruth, otherWindows, selection] = anchor
      ? await Promise.all([readGroundTruth(anchor, log, true), readOtherWindows(anchor, display, WISER_BUNDLE_IDS, log), readSelectionForQuestion(anchor, log)])
      : [null, [], null]
    // With the window's text in hand (usually well before they let go of the keys), its names and terms are added.
    if (anchor && groundTruth?.text) setQuestionScreenWords(harvestScreenWords(anchor, groundTruth.text, { maxWords: MAX_SCREEN_WORDS }))
    answerFile = groundTruth?.filePath ?? null
    if (answerFile) allowEditsTo(answerFile)
    otherFiles = otherWindows.flatMap((window) => (window.groundTruth?.filePath ? [{ path: window.groundTruth.filePath, appName: window.appName, bundleId: window.bundleId }] : []))
    for (const file of otherFiles) allowEditsTo(file.path)
    if (otherWindows.length) log(`also on screen: ${otherWindows.map((window) => `${window.appName} (${window.side}${window.groundTruth ? ', read' : ''})`).join(', ')}`)
    await uploadAfter
    await uploadContext(anchor, groundTruth, false, otherWindows, selection, tabsTaken)
  }
  /** Only what the model needs from a file: never its path, which stays on this Mac. */
  const shareable = (groundTruth: GroundTruth | null): Omit<GroundTruth, 'filePath'> | null => groundTruth && { kind: groundTruth.kind, label: groundTruth.label, text: groundTruth.text }
  /** The window and what's behind it, and the other windows on screen. `away`: they're in another app, so no screenshot comes with it. */
  const uploadContext = async (
    anchor: TargetAnchor | null,
    groundTruth: GroundTruth | null,
    away: boolean,
    otherWindows: OtherWindow[] = [],
    selection: string | null = null,
    tabsTaken: Promise<string[]> | null = null
  ): Promise<void> => {
    // Asked of the browser itself, so the model is never left guessing whether a name it is given is a tab. A browser
    // that will not answer costs nothing: the list is simply absent and the question goes as it always did.
    const tabs = tabsTaken ? await tabsTaken : anchor ? await openTabs(anchor.bundleId).catch(() => [] as string[]) : []
    if (tabs.length) log(`${tabs.length} tabs open in ${anchor?.appName ?? 'the browser'}`)
    return uploadWindowContext(
      wiserDeviceId,
      anchor
        ? {
            appName: anchor.appName,
            windowTitle: anchor.windowTitle,
            groundTruth: shareable(groundTruth),
            selection,
            away,
            ...(tabs.length ? { openTabs: tabs } : {}),
            otherWindows: otherWindows.map((window) => ({ appName: window.appName, title: window.title, side: window.side, groundTruth: shareable(window.groundTruth) }))
          }
        : null
    ).catch((error: unknown) => log(`window context not sent: ${error instanceof Error ? error.message : String(error)}`))
  }

  // ---------- Circle to ask ----------
  // While the keys are held (or for one stroke from the silent pill) they can draw round something on the screen.
  // The question then goes with a sharp crop of that part, cut from the screenshot taken at the key press (so their
  // drawing isn't in it) and uploaded as soon as the stroke ends; the server holds the question until it arrives.
  /** The key press's capture, in memory only and dropped after the screenshots' two minutes: what they circle is cut from it. */
  let pressCapture: Promise<ScreenUnderCursorCapture | null> = Promise.resolve(null)
  /** Cached offline OCR manifest for the active `pressCapture`, so multiple marks on one answer read the screen once. */
  let cachedOcrForCapture: { capture: ScreenUnderCursorCapture; manifest: Promise<OcrScreenManifest | null> } | null = null
  const getOcrManifestForCapture = (capture: ScreenUnderCursorCapture): Promise<OcrScreenManifest | null> => {
    if (cachedOcrForCapture?.capture === capture) return cachedOcrForCapture.manifest
    const displayBounds = screen.getAllDisplays().find((d) => d.id === capture.displayId)?.bounds
    const manifest = displayBounds
      ? listAllTextOnScreen(capture.source.toPNG(), displayBounds).catch(() => null)
      : Promise.resolve(null)
    cachedOcrForCapture = { capture, manifest }
    return manifest
  }
  /**
   * The key press's screen as a numbered list of everything on it, each with exactly where it is (screenMap.ts).
   * Built while the keys are held, from the page, the app's own Accessibility and the words on the screenshot.
   * Sent to the server, which gives the model the list and turns the numbers it answers with into these boxes.
   */
  /** The newest screen map and its display: what a walkthrough's click landed on, when it wasn't the lit control. */
  let latestScreenMap: { map: ScreenMap; display: DisplayBounds } | null = null
  /** A walkthrough's look at their screen after a step: its map being built, and the map from before the step. */
  let walkthroughNewScreen: { before: ScreenMap | null; after: Promise<{ map: ScreenMap; display: DisplayBounds } | null> } | null = null
  const buildScreenMapFor = async (
    reason: 'press' | 'look again',
    anchorTaken: Promise<TargetAnchor | null>,
    captureTaken: Promise<ScreenUnderCursorCapture | null>,
    /** The server is told a capture is coming before any part of it is sent, or it would drop this as the last one's. */
    uploadAfter: Promise<unknown>
  ): Promise<{ map: ScreenMap; display: DisplayBounds } | null> => {
    if (process.platform === 'win32') {
      await uploadAfter.catch(() => undefined)
      await uploadScreenMap(wiserDeviceId, { items: [], text: '' }).catch(() => undefined)
      return null
    }
    const startedAt = Date.now()
    const [anchor, capture] = await Promise.all([anchorTaken.catch(() => null), captureTaken.catch(() => null)])
    if (!capture) return null
    const display = screen.getAllDisplays().find((d) => d.id === capture.displayId)
    if (!display) return null
    const timed = async <T>(work: Promise<T>): Promise<{ value: T; ms: number }> => {
      const begun = Date.now()
      const value = await work
      return { value, ms: Date.now() - begun }
    }
    const [page, windowMap, screenText] = await Promise.all([
      timed(anchor && isBrowser(anchor.bundleId) ? readPageMap(anchor.bundleId, anchor.windowTitle, display.scaleFactor).catch(() => null) : Promise.resolve(null)),
      timed(readWindowMap(anchor?.pid).catch(() => null)),
      timed(getOcrManifestForCapture(capture))
    ])
    const map = buildScreenMap({
      display: display.bounds,
      page: page.value?.ok ? page.value.items : null,
      app: windowMap.value,
      screenText: screenText.value
    })
    latestScreenMap = { map, display: display.bounds }
    const pageNote = !page.value ? 'no page' : page.value.ok ? `page ${page.ms} ms` : `page ${page.value.reason}`
    const shiftNote = map.pageShift ? `, page moved ${Math.round(map.pageShift.x)},${Math.round(map.pageShift.y)} pt to match the screen` : ''
    log(
      `screen map (${reason}): ${map.items.length} items (page ${map.counts.page}, app ${map.counts.app}, screen ${map.counts.screen}) in ${Date.now() - startedAt} ms` +
        ` (${pageNote}, app ${windowMap.value ? `${windowMap.ms} ms` : 'unread'}, screen text ${screenText.ms} ms${shiftNote})`
    )
    // While developing, the map is written out to look at: it is what's on the screen, so it stays on this Mac
    // and only in a development build.
    if (!app.isPackaged) {
      const heading = `${anchor?.appName ?? 'unknown app'} — ${anchor?.windowTitle ?? ''}\n${new Date().toISOString()}\n\n`
      void writeFile(join(app.getPath('userData'), 'screen-map.txt'), heading + formatScreenMap(map, display.bounds) + '\n').catch(() => undefined)
    }
    if (map.items.length) {
      const bounds = display.bounds
      const fraction = (value: number, origin: number, size: number): number => Math.min(1, Math.max(0, (value - origin) / size))
      const items = map.items.map((item) => ({
        id: item.id,
        name: item.name,
        box: {
          top: fraction(item.box.y, bounds.y, bounds.height),
          left: fraction(item.box.x, bounds.x, bounds.width),
          bottom: fraction(item.box.y + item.box.height, bounds.y, bounds.height),
          right: fraction(item.box.x + item.box.width, bounds.x, bounds.width)
        }
      }))
      await uploadAfter
      await uploadScreenMap(wiserDeviceId, { items, text: formatScreenMap(map, bounds) }).catch((error: unknown) =>
        log(`screen map not sent: ${error instanceof Error ? error.message : String(error)}`)
      )
    }
    return { map, display: display.bounds }
  }
  /** The question's pending mark: messages about a circle go after it, or it would wipe them. */
  let pressPending: Promise<unknown> = Promise.resolve()
  /** A new question makes work for the last one's circle pointless. */
  let circleEpoch = 0
  /** The server has been told a crop is coming and hasn't had it (or been told it won't). */
  let isCircleOwed = false
  let circleWork: Promise<void> = Promise.resolve()
  /** Silent mode: what they circled before pressing Enter (the screen is captured then). */
  let silentCircle: { displayId: number; area: CircledArea } | null = null
  let isSilentPenArmed = false

  /** The newest capture of any kind (a press or a look again): the screen map of a look again is built from it. */
  let latestCapture: Promise<ScreenUnderCursorCapture | null> = Promise.resolve(null)
  /** A look again's screenshot, and the map of that same screen beside it. */
  const lookAgainAtScreen = async (): Promise<void> => {
    const sent = sendScreenToServer('look again', false)
    // sendScreenToServer has just started the capture; the server already expects it, so the map needn't wait.
    void buildScreenMapFor('look again', captureAnchor(), latestCapture, Promise.resolve())
    await sent
  }

  /** The press's capture and its upload: a circle on another display waits for it before replacing it. */
  let pressUpload: Promise<void> = Promise.resolve()

  /** The display under the cursor, or `displayId` when they circled something on another one. */
  const captureScreen = (reason: 'press' | 'look again', displayId?: number): Promise<ScreenUnderCursorCapture> => {
    // The notch is told first, so the overlay's settling wait covers it too.
    const captured = notch.whileHiddenFromCapture(() => overlayWindowManager.withOverlaysHiddenFromCapture(() => captureScreenUnderCursor(displayId)))
    latestCapture = captured.catch(() => null)
    if (reason === 'press') {
      const kept = captured.catch(() => null)
      pressCapture = kept
      setTimeout(() => {
        if (pressCapture === kept) pressCapture = Promise.resolve(null)
      }, PRESS_CAPTURE_KEPT_MS)
    }
    return captured
  }

  /** Cuts what they circled from the key press's capture and sends it, in place of the close-up around the cursor. */
  const sendCircledCrop = async (area: CircledArea, displayId: number): Promise<void> => {
    let capture = await pressCapture
    if (capture?.displayId !== displayId) {
      // Circled on another display than the one the cursor was on: that is the screen they mean, so it replaces
      // the full screenshot already sent (and the answer's marks go to it).
      await pressUpload
      pressUpload = sendScreenToServer('press', false, Promise.resolve(), displayId)
      await pressUpload
      capture = await pressCapture
    }
    if (!capture || capture.displayId !== displayId) throw new Error('the circled display could not be captured')
    const crop = cropCapture(capture, area.region)
    const encode = (image: NativeImage) => encodeScreenshot(image, 'closeUp', (picture, quality) => encoderWindow.encodeWebp(picture, quality))
    // What a saved note keeps is the plain crop; the model gets it with the ring drawn on, so it knows which row is meant.
    const encoded = await encode(crop)
    latestCircledVisual = { bytes: encoded.bytes, mediaType: encoded.mediaType, at: Date.now() }
    const forModel = await encode(withRingOutline(crop, area.box, area.region))
    await uploadScreenshot(wiserDeviceId, forModel, { kind: 'circle', region: area.region, box: area.box })
    const percent = (fraction: number): number => Math.round(fraction * 100)
    log(`circled area sent (${percent(area.box.right - area.box.left)}% by ${percent(area.box.bottom - area.box.top)}% of the screen, ${Math.round(encoded.bytes.length / 1024)} KB)`)
  }

  /** The circle came to nothing: the server needn't hold the question for its crop. */
  const dropCircle = async (): Promise<void> => {
    if (!isCircleOwed) return
    isCircleOwed = false
    await skipCircle(wiserDeviceId).catch((error: unknown) => log(`circle skip not sent: ${error instanceof Error ? error.message : String(error)}`))
  }

  overlayWindowManager.onPenNote((note) => log(`pen: ${note}`))

  /** How often to ask the OS where the cursor is while the pen is out. */
  const CURSOR_WATCH_MS = 60
  /**
   * How far the real cursor travelled while the pen was out. Without this, an arming with no pointer
   * events at all is unreadable: the overlay may have failed to catch the mouse, or the hand may
   * simply not have moved. The OS knows, so ask it.
   */
  let cursorWatch: { timer: NodeJS.Timeout; from: { x: number; y: number }; travelled: number; last: { x: number; y: number } } | null = null
  const watchTheCursor = (): void => {
    stopWatchingTheCursor()
    const from = screen.getCursorScreenPoint()
    const watch = { timer: setInterval(() => sampleTheCursor(), CURSOR_WATCH_MS), from, travelled: 0, last: from }
    cursorWatch = watch
  }
  const sampleTheCursor = (): void => {
    if (!cursorWatch) return
    const now = screen.getCursorScreenPoint()
    cursorWatch.travelled += Math.hypot(now.x - cursorWatch.last.x, now.y - cursorWatch.last.y)
    cursorWatch.last = now
  }
  const stopWatchingTheCursor = (): void => {
    if (!cursorWatch) return
    sampleTheCursor()
    clearInterval(cursorWatch.timer)
    const { travelled } = cursorWatch
    cursorWatch = null
    log(`pen: the cursor travelled ${Math.round(travelled)} px on screen while the pen was out`)
  }
  // The pen held the mouse far too long: the key-up was lost, so clear the question's pen state too.
  overlayWindowManager.onPenWatchdog(() => {
    log('pen: armed too long, put away (the key release was never seen)')
    isSilentPenArmed = false
    silentCircle = null
    stopWatchingTheCursor()
    overlayWindowManager.clearScreenMarks()
    askWindow.sendPenState({ armed: false, hasCircle: false })
  })
  overlayWindowManager.onCircle((report, display) => {
    if (isSilentPenArmed) {
      if (report.phase !== 'done') return
      // From the silent pill: remembered until Enter, when the screen is captured.
      isSilentPenArmed = false
      overlayWindowManager.setDrawing(false)
      stopWatchingTheCursor()
      const area = report.stroke ? circledArea(report.stroke, report.stroke.length, display) : null
      silentCircle = area ? { displayId: display.displayId, area } : null
      log(area ? 'silent: circled an area' : 'silent: that stroke was too small')
      askWindow.sendPenState({ armed: false, hasCircle: area !== null })
      return
    }
    const epoch = circleEpoch
    const stillThisQuestion = (): boolean => epoch === circleEpoch
    if (report.phase === 'drawing') {
      log('pen: a stroke started')
      isCircleOwed = true
      circleWork = circleWork
        .then(() => (stillThisQuestion() ? pressPending.then(() => expectCircle(wiserDeviceId)) : undefined))
        .catch((error: unknown) => log(`circle expectation not sent: ${error instanceof Error ? error.message : String(error)}`))
      return
    }
    circleWork = circleWork
      .then(async () => {
        if (!stillThisQuestion()) return log('pen: a stroke ended after its question had moved on, so it is not used')
        const area = report.stroke ? circledArea(report.stroke, report.stroke.length, display) : null
        if (!area) {
          log(`pen: not used, ${report.stroke ? `the stroke was ${Math.round(report.stroke.length)} points long, too small for a ring` : 'it was a click, not a drawing'}`)
          return dropCircle()
        }
        await sendCircledCrop(area, display.displayId)
        isCircleOwed = false
      })
      .catch(async (error: unknown) => {
        log(`circled area not sent: ${error instanceof Error ? error.message : String(error)}`)
        if (stillThisQuestion()) await dropCircle()
      })
  })

  /**
   * Captures the screen under the cursor (Wiser's own windows hidden) and uploads it: at a key press, the
   * full screen plus a close-up; when Wiser looks again after acting, the full screen only, which is
   * all the server waits for then.
   */
  const sendScreenToServer = (reason: 'press' | 'look again', withCloseUp: boolean, uploadAfter: Promise<unknown> = Promise.resolve(), displayId?: number): Promise<void> =>
    captureScreen(reason, displayId)
      .then(async ({ displayId, full, closeUp, captureDurationMs }) => {
        lastCapturedDisplayId = displayId
        overlayWindowManager.markScreenSeen(displayId)
        // Encoded after the overlays are back, so they're hidden from capture only as long as the capture takes.
        const encodeStartedAt = Date.now()
        const encodeWebp = (image: NativeImage, quality: number): Promise<Buffer | null> => encoderWindow.encodeWebp(image, quality)
        const [fullScreenshot, closeUpScreenshot] = await Promise.all([
          encodeScreenshot(full.image, 'full', encodeWebp),
          withCloseUp ? encodeScreenshot(closeUp.image, 'closeUp', encodeWebp) : Promise.resolve(null)
        ])
        const encodeDurationMs = Date.now() - encodeStartedAt
        // The uploads must not overtake the pending mark, or the mark would make questions wait for nothing.
        await uploadAfter
        const uploadStartedAt = Date.now()
        await Promise.all([
          uploadScreenshot(wiserDeviceId, fullScreenshot, { kind: 'full' }),
          closeUpScreenshot ? uploadScreenshot(wiserDeviceId, closeUpScreenshot, { kind: 'close-up', region: closeUp.region }) : null
        ])
        const totalKilobytes = Math.round((fullScreenshot.bytes.length + (closeUpScreenshot?.bytes.length ?? 0)) / 1024)
        lastCaptureSummary = `${full.widthPx}x${full.heightPx}${closeUpScreenshot ? ' + close-up' : ''}, ${totalKilobytes} KB ${fullScreenshot.mediaType.slice(6)}`
        log(
          `screen sent (${reason}): ${lastCaptureSummary} (capture ${captureDurationMs} ms, encode ${encodeDurationMs} ms, upload ${Date.now() - uploadStartedAt} ms)`
        )
        refreshTrayMenu()
      })
      .catch((error: unknown) => log(`screen not sent: ${error instanceof Error ? error.message : String(error)}`))

  /**
   * What Wiser is doing, on the companion's caption, from the moment the step starts: steps run one after another
   * while the answer goes on, and without this a long run (writing code, then pressing, then checking) was silence.
   * Queued in line with the steps, so it changes exactly when the next one begins. Speaking clears it.
   */
  const captionWhenItStarts = (doing: string): void => {
    humanTypist.enqueueTask(async () => {
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      overlayWindowManager.showContent({ kind: 'buddy', tone: 'thinking', caption: `${doing}…` })
      hideErrorTimer = setTimeout(() => {
        hideErrorTimer = null
        if (currentVoiceKind === 'speaking' || currentVoiceKind === 'listening') {
          overlayWindowManager.showContent({ kind: 'buddy', tone: currentVoiceKind, caption: null })
        } else {
          overlayWindowManager.showContent({ kind: 'idle' })
        }
      }, ACTION_CAPTION_VISIBLE_MS)
      return true
    })
  }

  /**
   * Before a press by name (the page's own button, the app's own control), Wiser's pointer goes to it: the thing is
   * located first, without pressing, and the pointer waits there a moment so they see what is about to be pressed.
   * Locating is given a short while; past it, or if it isn't found, the press goes ahead as before, unpointed.
   */
  /** The scale of the display at a screen point (2 on a Retina screen). */
  const scaleFactorAt = (x: number, y: number): number => screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).scaleFactor
  const aimPointerAt = async (
    locate: () => Promise<{ ok: true; box: { x: number; y: number; width: number; height: number } } | { ok: false }>,
    label: string
  ): Promise<{ x: number; y: number } | null> => {
    const found = await Promise.race([
      locate().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), POINTER_LOCATE_WAIT_MS))
    ])
    if (!found?.ok) return null
    const point = { x: found.box.x + found.box.width / 2, y: found.box.y + found.box.height / 2 }
    const display = screen.getDisplayNearestPoint(point).bounds
    // Scrolled out of sight: the page will bring it into view when it presses; there is nowhere to point yet.
    if (point.x < display.x || point.y < display.y || point.x > display.x + display.width || point.y > display.y + display.height) return null
    overlayWindowManager.showPointer(point, 'aim', label)
    await new Promise((resolve) => setTimeout(resolve, POINTER_AIM_MS))
    return point
  }
  const liftPointer = (point: { x: number; y: number } | null, label: string, didPress: boolean): void => {
    if (!point) return
    if (!didPress) return overlayWindowManager.showPointer(point, 'gone', label)
    overlayWindowManager.showPointer(point, 'press', label)
    setTimeout(() => overlayWindowManager.showPointer(point, 'gone', label), POINTER_LINGER_MS)
  }

  /**
   * Answers to messages typed in the Hub's chat: their cards go to that conversation in the Hub, never onto the screen,
   * and nothing else of them (marks, voice) is shown. `isWaiting`: a Hub message is out, so the next answer to start is
   * its answer. Each answer maps to the history entry its late cards (a picture still being drawn) belong to.
   */
  /**
   * Where a mark (or a walkthrough's step) really is: measured against the already-captured screenshot (OCR), the page
   * (DOM) and the front app's Accessibility tree (for icon-only controls), with the model's box as the fallback. A thing
   * on the screen map, named by its number, is already the Mac's measurement.
   */
  const groundMarkOnScreen = async (
    mark: ScreenMark,
    markDisplayId: number
  ): Promise<{ mark: ScreenMark; source: 'map' | 'ocr' | 'dom' | 'ax' | 'ai-box' }> => {
    if (mark.measured) return { mark, source: 'map' }
    const capture = await pressCapture.catch(() => null)
    const displayBounds = screen.getAllDisplays().find((d) => d.id === markDisplayId)?.bounds
    if (capture && capture.displayId === markDisplayId) {
      const manifest = await getOcrManifestForCapture(capture)
      const ocrHit = groundScreenMark(mark, manifest, displayBounds)
      if (ocrHit.source === 'ocr') return ocrHit
    }
    const axLabel = cleanMarkLabel(mark.label)
    const anchor = answerTarget ?? lastAnswerAnchor ?? (await captureAnchor().catch(() => null))
    if (axLabel && anchor && displayBounds) {
      if (isBrowser(anchor.bundleId)) {
        const domHit = await locateInPage(anchor.bundleId, axLabel, anchor.windowTitle, scaleFactorAt).catch(() => null)
        if (domHit?.ok) {
          const grounded = groundScreenMarkWithBox(mark, domHit.box, displayBounds, 'dom')
          if (grounded.source === 'dom') return grounded
        }
      }
      const axHit = await locateControlByName(anchor.pid, anchor.bundleId, axLabel).catch(() => null)
      if (axHit?.ok) {
        const grounded = groundScreenMarkWithBox(mark, axHit.box, displayBounds, 'ax')
        if (grounded.source === 'ax') return grounded
      }
    }
    return { mark, source: 'ai-box' }
  }

  // ---------- Walkthroughs: the real control lit, their click awaited, the next step from their new screen ----------
  // (src/main/walkthrough.ts; docs/walkthrough-design.md.) Wiser never presses anything while guiding.
  const walkthrough = new Walkthrough({
    show: (view) => overlayWindowManager.showGuide(view),
    screenState: async () => {
      // The app and window in front, and every window open (a menu, a popover or Control Center's panel is one).
      const [anchor, windows] = await Promise.all([captureAnchor(), onScreenWindows(process.pid)])
      return anchor || windows ? `${anchor?.bundleId ?? ''}\u0000${anchor?.windowTitle ?? ''}\u0000${windows ?? ''}` : null
    },
    findOnNewScreen: async (label) => {
      const look = walkthroughNewScreen
      const built = look ? await look.after : null
      const item = built ? findNamedItem(built.map, label, look?.before ?? null) : null
      return item ? { ...item.box } : null
    },
    nameAt: (point) => {
      // The smallest named thing under the click is what they clicked (the button, not the toolbar round it).
      const under = (latestScreenMap?.map.items ?? []).filter((item) => isInside(point, item.box))
      under.sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)
      return under[0]?.name.slice(0, 60) ?? null
    },
    askNext: (turn) => askWalkthroughNext(turn),
    say: (line) => {
      if (!line) return
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      overlayWindowManager.showContent({ kind: 'buddy', tone: 'ready', caption: line })
      hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), ERROR_MESSAGE_VISIBLE_MS)
    },
    log
  })
  /** What a question asked now is told about the walkthrough going on, if one is. */
  const walkthroughForQuestion = (): { walkthrough?: NonNullable<ReturnType<Walkthrough['snapshot']>> } => {
    const snapshot = walkthrough.snapshot()
    return snapshot ? { walkthrough: snapshot } : {}
  }
  /** A step from an answer: placed on the display its screenshot was of, measured like a mark, then lit. */
  const lightGuideStep = async (answerId: string, step: GuideStep, goal: string, turn: number | null): Promise<void> => {
    const displayId = lastCapturedDisplayId ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
    const bounds = screen.getAllDisplays().find((display) => display.id === displayId)?.bounds
    let rect: ScreenRect | null = null
    let lit = step
    if (step.box && bounds) {
      const { mark: grounded, source } = await groundMarkOnScreen({ index: 1, kind: 'circle', label: step.label, box: step.box, spokenCharsBefore: 0, ...(step.measured ? { measured: true as const } : {}) }, displayId)
      // A newer answer started meanwhile: its own steps are what count.
      if (answerId !== currentAnswerId) return
      if (source !== 'map' && source !== 'ai-box') log(`walkthrough: the model's box for "${step.label}" measured by ${source}`)
      lit = source === 'ai-box' ? step : { ...step, measured: true }
      const box = grounded.box
      rect = { x: bounds.x + box.left * bounds.width, y: bounds.y + box.top * bounds.height, width: (box.right - box.left) * bounds.width, height: (box.bottom - box.top) * bounds.height }
    }
    // Started from a typed question: it stays silent, its lines shown instead of said.
    walkthrough.light(lit, rect, goal, isTypedQuestionPending, turn)
  }
  /**
   * After a step: their screen now goes to the server exactly as at a key press (the screenshot with the close-up round
   * where they clicked, its map, the window's words), with the walkthrough so far, and the next step comes back spoken.
   */
  const askWalkthroughNext = async (turn: WalkthroughTurn): Promise<'answered' | 'failed'> => {
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    overlayWindowManager.clearScreenMarks()
    speechTimeline.startAnswer()
    humanTypist.cancel()
    screenActions.cancel()
    screenMarksChannel.open()
    const anchorTaken = captureAnchor()
    watchFrontApp()
    const { name, use, memories } = readProfile()
    const studyVaultIndex = studyVaultIndexSummary()
    const buddyContext = {
      buddy: readBuddyPreference(),
      name,
      use,
      memories,
      scraps: scrapStore.summaries(),
      scrapCount: scrapStore.count(),
      dictations: dictationsForQuestion(),
      ...conversationCountForQuestion(),
      ...walkthroughForQuestion(),
      ...tutorModeForQuestion(),
      ...quizHistoryForQuestion(),
      ...(studyVaultIndex.length ? { studyVaultIndex } : {})
    }
    // The next step needs the screenshot and its map, not the window's text, tabs and other windows, which are the
    // slowest part to read and the one the server would wait on. "Do it for me" gets them all: it acts on the window.
    const isNextStep = turn.ended !== 'hand-over'
    const screenshotPendingMarked = markScreenshotPending(wiserDeviceId, readVoicePreference(), buddyContext, isNextStep ? CAPTURE_PARTS - 1 : CAPTURE_PARTS).catch((error: unknown) =>
      log(`screen pending mark failed: ${error instanceof Error ? error.message : String(error)}`)
    )
    pressPending = screenshotPendingMarked
    pressUpload = sendScreenToServer('press', true, screenshotPendingMarked)
    // Its map is also where the step said to come next is looked for, to light it before the answer.
    walkthroughNewScreen = { before: latestScreenMap?.map ?? null, after: buildScreenMapFor('press', anchorTaken, pressCapture, screenshotPendingMarked) }
    if (isNextStep) {
      // Still where a step's name is looked for in the page or the app, when the map didn't measure it.
      void anchorTaken.then((anchor) => {
        answerTarget = anchor
        if (anchor) lastAnswerAnchor = anchor
      })
    } else void sendWindowContext(anchorTaken, screenshotPendingMarked)
    await screenshotPendingMarked
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'thinking', caption: null })
    // Silent: its marks needn't wait for a voice, and its words are shown on the buddy instead.
    if (turn.silent) isTypedQuestionPending = true
    const answer = await askWalkthroughTurn(wiserDeviceId, turn)
    if (turn.silent) isTypedQuestionPending = false
    if ('error' in answer) {
      log(`walkthrough: no answer for the next step (${answer.error.code})`)
      return 'failed'
    }
    const words = answer.answer.trim()
    if (turn.silent && words) {
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      overlayWindowManager.showContent({ kind: 'buddy', tone: 'ready', caption: words.length > 90 ? `${words.slice(0, 87)}…` : words })
      hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), TYPED_GIST_VISIBLE_MS)
    }
    return 'answered'
  }
  overlayWindowManager.onGuideAction((action) => {
    if (action === 'stop') walkthrough.stop('Stop')
    else if (action === 'next') walkthrough.next()
    else if (!walkthrough.handOver()) log('walkthrough: "Do it for me" is not offered at a step that cannot be taken back')
  })
  // A walkthrough watches for the click on its lit control, for Return and for Esc: only while one is going on, only
  // where the mouse went down and whether one of those two keys was pressed (never any other key). The hook listens;
  // it never blocks or changes a click or a key.
  uIOhook.on('mousedown', () => {
    if (!walkthrough.isActive()) return
    const point = screen.getCursorScreenPoint()
    // Their click on Wiser itself (the bar, a card) is not a step in their app.
    if (overlayWindowManager.takesClicksAt(point)) return
    walkthrough.onMouseDown(point)
  })
  uIOhook.on('keydown', (event) => {
    if (!walkthrough.isActive()) return
    if (event.keycode === UiohookKey.Escape) walkthrough.stop('Esc')
    else if (event.keycode === UiohookKey.Enter && !event.metaKey && !event.ctrlKey && !event.altKey) walkthrough.onReturn()
  })

  const hubChat = { isWaiting: false, latestAnswerId: null as string | null, answers: new Map<string, string | null>() }
  const screenMarksChannel = new ScreenMarksChannel(
    wiserDeviceId,
    (screenEvent) => {
      if (screenEvent.type === 'answer-start' && hubChat.isWaiting && !hubChat.answers.has(screenEvent.answerId)) {
        hubChat.isWaiting = false
        hubChat.latestAnswerId = screenEvent.answerId
        hubChat.answers.set(screenEvent.answerId, null)
        // Only the last few are still drawing anything.
        for (const answerId of [...hubChat.answers.keys()].slice(0, -MAX_HUB_ANSWERS_TRACKED)) hubChat.answers.delete(answerId)
        return
      }
      if (hubChat.answers.has(screenEvent.answerId)) {
        if (screenEvent.type === 'card') {
          const entryId = hubChat.answers.get(screenEvent.answerId)
          if (entryId) activityLog.addCardTo(entryId, screenEvent.card)
          else activityLog.addCard(screenEvent.card)
        }
        return
      }
      if (screenEvent.type === 'answer-start') {
        currentAnswerId = screenEvent.answerId
        voiceWindow.send({ type: 'answer-start', answerId: screenEvent.answerId })
        overlayWindowManager.clearScreenMarks()
        speechTimeline.startAnswer()
        // Silent: marks are drawn as they arrive, at reading pace, not timed to a voice.
        if (isTypedQuestionPending) speechTimeline.noteSpeakingStarted()
        // A new answer replaces the last one: stop typing it, or the two get interleaved.
        humanTypist.cancel()
        screenActions.cancel()
        return
      }
      // Cards are exempt: the server only sends one for an answer that was fully spoken.
      if (screenEvent.type !== 'card' && screenEvent.answerId !== currentAnswerId) return
      if (screenEvent.type === 'speech') {
        // When the voice's first audio reaches the Mac, beside "voice: speaking" (when it plays): speed-check splits the two.
        if (firstAudioLoggedFor !== screenEvent.answerId) {
          firstAudioLoggedFor = screenEvent.answerId
          const timing = screenEvent.timing
          log(
            timing
              ? `voice: first audio arrived (${timing.voice}: first sentence ready at ${(timing.firstSentenceMs / 1000).toFixed(1)} s, its first sound sent at ${(timing.firstSoundMs / 1000).toFixed(1)} s on the server)`
              : 'voice: first audio arrived'
          )
        }
        voiceWindow.send({
          type: 'answer-speech',
          answerId: screenEvent.answerId,
          index: screenEvent.index,
          audio: screenEvent.audio,
          format: screenEvent.format
        })
        return
      }
      if (screenEvent.type === 'speech-end') {
        voiceWindow.send({ type: 'answer-speech-end', answerId: screenEvent.answerId, count: screenEvent.count })
        return
      }
      // A line about what they just did together, for the buddy to remember (on this Mac only).
      if (screenEvent.type === 'remember') {
        remember(screenEvent.note)
        return
      }
      if (screenEvent.type === 'save-scrap') {
        notch.flash('saved')
        const sourceApp = answerTarget?.appName
        const sourceBundleId = answerTarget?.bundleId
        void (async () => {
          const heard = currentAskHeard
          const voice = currentAskVoice
          const [visual, url, said] = await Promise.all([
            screenEvent.keepVisual ? visualForScrap() : Promise.resolve({ image: null, from: 'no picture: not asked for' }),
            // From a browser, the page it's on comes too, so the scrap can open it again.
            readBrowserLink(sourceBundleId),
            // Their own words come with the finished answer, a moment after this; a stuck answer doesn't hold the save up for long.
            Promise.race([heard, new Promise<null>((resolve) => setTimeout(() => resolve(null), SAID_WAIT_MS))])
          ])
          const saved = scrapStore.add({ category: screenEvent.category, title: screenEvent.title, note: screenEvent.note, said, sourceApp, url, image: visual.image, audio: voice })
          latestCircledVisual = null
          if (!saved) return
          // The site only: the rest of an address can carry personal details.
          log(
            `scrap saved (${saved.category}, ${saved.imageFile ? `with ${visual.from}` : visual.from}${saved.url ? `, link to ${linkSite(saved.url)}` : ''}, ${saved.said ? `${saved.said.length} characters of their words` : 'without their words'}${saved.audioFile ? `, ${Math.round((saved.audioMs ?? 0) / 1000)} s of their voice` : ''})`
          )
          showAndKeepCard(scrapToCard(saved, 'saved'))
        })()
        return
      }
      if (screenEvent.type === 'recall-conversation') {
        // Only the conversation asked for: an id that matches none shows nothing, never another conversation's card.
        const conversation = conversationsOf(activityLog.list()).find((past) => past.id === screenEvent.conversationId)
        if (!conversation) {
          log('conversation recall: no past conversation with that id')
          return
        }
        const card = lastCardOf(conversation)
        const said = conversation.entries.findLast((entry) => entry.said)?.said
        log(`conversation recalled (${card ? card.kind : 'words only'})`)
        if (card) showAndKeepCard(card)
        else if (said) showAndKeepCard({ kind: 'reply', title: conversation.title, text: said })
        return
      }
      if (screenEvent.type === 'recall-scrap') {
        // Only the scrap asked for: an id that matches nothing shows nothing, never some other scrap as if it were the one.
        const found = scrapStore.get(screenEvent.scrapId, true)
        if (!found) {
          log('scrap recall: no saved scrap with that id')
          return
        }
        log(`scrap recalled (${found.category})`)
        showAndKeepCard(scrapToCard(found, 'recalled', screenEvent.note))
        return
      }
      /**
       * Before looking again: a web page is asked when it has finished loading, anything else gets a
       * moment. Opening linkedin.com and screenshotting 1.1 s later (measured, 15 Nov) caught a blank
       * page every time, and the answer was "it's still loading, give it a second" -- which is the
       * person's own screen being described back to them.
       */
      const settleBeforeLooking = async (): Promise<void> => {
        // The app in front now, not the one the question was asked from: open_url may have just brought the browser up.
        const settleStartedAt = Date.now()
        const readiness = await waitForPageReady((await frontBundleId().catch(() => null)) ?? undefined)
        if (readiness === 'cannot-tell') await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_SETTLE_MS))
        const settled = readiness === 'cannot-tell' ? 'after a moment' : readiness === 'ready' ? 'once the page was loaded' : 'after as long as a page gets'
        log(`looking again ${settled} (${Date.now() - settleStartedAt} ms)`)
      }
      // After the steps queued so far are done and the screen has settled, Wiser takes another look.
      if (screenEvent.type === 'look-again') {
        // Away from a file Wiser is changing on disk: it checks the file itself, not a screenshot of the other app.
        const anchor = answerTarget
        if (anchor && answerFile) {
          humanTypist.enqueueTask(async () => {
            if (isAppInFront(anchor.bundleId)) {
              await settleBeforeLooking()
              await lookAgainAtScreen()
            } else {
              log('looked again at the file, not the screen (they are in another app)')
              await uploadContext(anchor, await readGroundTruth(anchor, log), true)
            }
            return true
          })
          return
        }
        humanTypist.enqueueTask(async () => {
          await settleBeforeLooking()
          await lookAgainAtScreen()
          return true
        }, answerTarget?.bundleId)
        return
      }
      // Wiser doing it for them ("just do it") ends a walkthrough: the light would sit on what Wiser is pressing.
      if (walkthrough.isActive() && (screenEvent.type === 'action' || screenEvent.type === 'type-text')) walkthrough.stop('Wiser is doing it for them')
      // Steps from here on belong to the app the question was asked from.
      watchFrontApp()
      const targetApp = answerTarget?.bundleId
      // Everything Wiser does runs as soon as it arrives, one step at a time in the order it was given
      // (click a field, then type into it). Lengths only in the log: what the user writes is theirs.
      if (screenEvent.type === 'type-text') {
        const { text, kind = 'text' } = screenEvent
        // A masked secret (src/main/secretScan.ts) is a stand-in for the real thing: typing it would put "[REDACTED…]" in their work.
        if (containsRedaction(text)) {
          log('not writing text that holds a masked secret')
          return
        }
        activityLog.addAction(describeTyping(kind, text.length))
        captionWhenItStarts(describeTyping(screenEvent.find ? 'replace' : kind, text.length, 'doing'))
        // Code for the saved file open in the editor: written on disk (instant, in the background, with Undo),
        // never typed, since the editor's own brackets and indents garble typed code. A rewrite that drops much of
        // the file is shown for review, not applied.
        if (kind === 'code' && answerFile) {
          const filePath = answerFile
          const { answerId } = screenEvent
          const source = answerSource()
          humanTypist.enqueueTask(async () => {
            const current = await readFile(filePath, 'utf8').catch(() => '')
            const isMostlyKept = text.split('\n').length >= current.split('\n').length * MIN_REWRITE_KEPT_FRACTION
            const card = { kind: 'diff' as const, id: `change-${answerId}`, title: `Rewrite of ${basename(filePath)}`, before: current, after: text, file: filePath, source }
            if (!isMostlyKept) {
              log(`not applying a rewrite that drops much of the open file (${current.length} → ${text.length} characters); shown for review`)
              showAndKeepCard({ ...card, title: `Review: rewrite of ${basename(filePath)}`, applied: false })
              return true
            }
            const previous = await writeWholeFile(filePath, text).catch(() => null)
            log(previous === null ? 'could not write the open file' : `rewrote the open file on disk (${current.length} → ${text.length} characters)`)
            if (previous !== null) showAndKeepCard({ ...card, before: previous, applied: true })
            return true
          })
          return
        }
        if (kind === 'code') {
          const editorPoint = screenEvent.target ? screenPointInBox(lastCapturedDisplayId, screenEvent.target) : null
          log(`writing ${text.length} characters of code into the editor${editorPoint ? ' Wiser sees on screen' : ' that has focus'}`)
          humanTypist.enqueue(text, kind, {
            targetApp,
            targetPid: answerTarget?.pid,
            prepare: editorPoint
              ? async () => {
                  overlayWindowManager.makeAllClickThrough()
                  await clickAt(editorPoint).catch((error: unknown) =>
                    log(`could not click into the editor: ${error instanceof Error ? error.message : String(error)}`)
                  )
                }
              : undefined
          })
          return
        }
        // A saved file open in the window asked from, or beside it: changed on disk, so it carries on in the
        // background while they're elsewhere; the editor reloads it. The first file that has the text gets the change.
        const files = [
          ...(answerFile ? [{ path: answerFile, source: answerSource() }] : []),
          ...otherFiles.map((file) => ({ path: file.path, source: { appName: file.appName, bundleId: file.bundleId, label: `${file.appName} · ${basename(file.path)}` } }))
        ]
        const fileWithText = kind === 'replace' && screenEvent.find ? files.find((file) => fileHolds(file.path, screenEvent.find!)) : undefined
        if (fileWithText && screenEvent.find) {
          const { find, answerId } = screenEvent
          const all = screenEvent.all === true
          humanTypist.enqueueTask(async () => {
            const changed = await replaceInFile(fileWithText.path, find, text, all).catch(() => 0)
            log(`changed ${changed} occurrence${changed === 1 ? '' : 's'} in ${fileWithText.path === answerFile ? 'the open file' : 'a file open beside it'}, on disk (${find.length} → ${text.length} characters)`)
            if (changed === 0) showTextNotFound()
            else showAndKeepCard({ kind: 'diff', id: `change-${answerId}`, title: `Changed ${basename(fileWithText.path)}`, before: find, after: text, applied: true, all, file: fileWithText.path, source: fileWithText.source })
            return true
          })
          return
        }
        // Asked from an editor whose saved file doesn't have it: say so, rather than typing a guess into the editor.
        if (kind === 'replace' && screenEvent.find && answerFile) {
          humanTypist.enqueueTask(async () => {
            showTextNotFound()
            return true
          })
          return
        }
        if (kind === 'replace' && screenEvent.find) {
          const textPoint = screenEvent.target ? screenPointInBox(lastCapturedDisplayId, screenEvent.target) : null
          log(
            `changing existing text${screenEvent.all ? ' everywhere' : ''} (${screenEvent.find.length} characters → ${text.length})${textPoint ? ', which Wiser can see on screen' : ''}`
          )
          let wasFound = true
          const onNotFound = (): void => {
            wasFound = false
            showTextNotFound()
          }
          // Where the text is on screen: clicking into it beats searching for it. The overlay stops taking the mouse
          // first, or the click would land on Wiser's own window instead of the app underneath.
          const clickInto = textPoint
            ? async (clickCount: 1 | 2): Promise<boolean> => {
                overlayWindowManager.makeAllClickThrough()
                return clickAt(textPoint, clickCount)
                  .then(() => true)
                  .catch((error: unknown) => {
                    log(`could not click where the text is: ${error instanceof Error ? error.message : String(error)}`)
                    return false
                  })
              }
            : undefined
          humanTypist.enqueue(text, kind, { find: screenEvent.find, all: screenEvent.all === true, onNotFound, targetApp, targetPid: answerTarget?.pid, clickInto })
          // What changed, with Undo: one card per answer, showing its latest change.
          const changedFrom = screenEvent.find
          const answerId = screenEvent.answerId
          const source = answerSource()
          humanTypist.enqueueTask(async () => {
            if (wasFound)
              showAndKeepCard({ kind: 'diff', id: `change-${answerId}`, title: 'Changed text', before: changedFrom, after: text, applied: true, all: screenEvent.all === true, source })
            return true
          })
          return
        }
        log(`typing ${text.length} characters at the cursor`)
        humanTypist.enqueue(text, kind, { targetApp, targetPid: answerTarget?.pid })
        return
      }
      /**
       * Says an action did not work, where the user will see it.
       *
       * The spoken answer and the action run together: by the time a press comes back refused, the
       * sentence that went with it has already been said, and if that sentence was "done" there is no
       * taking it back. So the voice promises only what it is about to do (see the acting rules in
       * conversation.ts) and the failure is reported here instead, in the one channel the app has of
       * its own. `offered` is what the page or window could actually see, which is the useful half of
       * a miss: it is the vocabulary to ask again in.
       */
      const reportActionFailed = (title: string, what: string, offered: readonly string[] = []): void => {
        showAndKeepCard({
          kind: 'reply',
          title,
          text: offered.length ? `${what} It can see: ${offered.slice(0, 8).join(', ')}.` : what
        })
        voiceWindow.send({ type: 'play-cue', cue: 'card' })
        tellOutcome({ ok: false, detail: offered.length ? `${what} It can see: ${offered.slice(0, 8).join(', ')}.` : what })
      }
      /** What really came of this step, for the model's next turn (otherwise it is told every step worked). */
      const tellOutcome = (outcome: Omit<ReportedOutcome, 'tool'>): void => {
        if (screenEvent.type !== 'action') return
        void reportActionOutcomes(wiserDeviceId, screenEvent.answerId, [{ tool: TOOL_OF_ACTION[screenEvent.action.kind], ...outcome }]).catch((error: unknown) =>
          log(`could not tell the server how a step went: ${error instanceof Error ? error.message : String(error)}`)
        )
      }
      /**
       * Presses, then watches the window for the press to show. Pressing a control by name "succeeds" even when it was
       * the wrong control, so the window is read before and after: no change means the model is told it may not have
       * taken, and looks before going on (it is never told to press again blindly, which could undo a toggle).
       */
      const watchForChange = async (): Promise<() => Promise<void>> => {
        const anchor = answerTarget
        const before = await observeWindow(anchor).catch(() => null)
        return async () => {
          if (!before) return
          const outcome = await verifyAction({ before, observe: () => observeWindow(anchor).catch(() => null), withinMs: PRESS_CHECK_MS, everyMs: PRESS_CHECK_EVERY_MS })
          if (outcome.kind === 'landed') log(`the window changed ${outcome.waitedMs} ms after the press`)
          else if (outcome.kind === 'nothing-changed') {
            log(`the window looked the same ${outcome.waitedMs} ms after the press`)
            tellOutcome({ ok: true, kind: 'unconfirmed' })
          }
        }
      }
      /**
       * `pausesFirst`: the press waits its grace before it acts (a click), so the window is read during that pause
       * rather than before it. Read first, a click waited for both, one after the other: up to 1.5 s for the reading
       * and then 1.2 s more for the grace. A reading that is still going when the press is done may have caught the
       * window after it, so it is not trusted, and the screen is given a moment instead.
       */
      const pressAndCheck = async (press: () => Promise<boolean>, pausesFirst = false): Promise<boolean> => {
        if (!pausesFirst) {
          const confirm = await watchForChange()
          const pressed = await press()
          if (pressed) await confirm()
          return pressed
        }
        let isReadBeforePress = false
        const reading = watchForChange().then((confirm) => {
          isReadBeforePress = true
          return confirm
        })
        const pressed = await press()
        if (!pressed) return false
        if (isReadBeforePress) await (await reading)()
        else await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_SETTLE_MS))
        return pressed
      }
      if (screenEvent.type === 'action') {
        const { action } = screenEvent
        activityLog.addAction(describeAction(action))
        captionWhenItStarts(describeAction(action, 'doing'))
        // A step the model can see can't be taken back waits, in its place in line, for their yes; a no
        // (or a new question) drops it and everything queued after it.
        if (action.askFirst) {
          const question = action.askFirst
          humanTypist.enqueueTask(async () => {
            voiceWindow.send({ type: 'play-cue', cue: 'card' })
            const yes = await screenActions.askFirst(question, answerTarget?.appName ?? undefined)
            if (!yes) tellOutcome({ ok: false, kind: 'declined' })
            return yes
          }, targetApp)
        }
        // Going to another app or page is what they asked for: later steps follow there, so the lock lifts.
        if (action.kind === 'open-url') {
          humanTypist.enqueueTask(async () => {
            await screenActions.openUrl(action.url)
            answerTarget = null
            answerFile = null
            otherFiles = []
            return true
          }, targetApp)
          return
        }
        if (action.kind === 'new-tab') {
          humanTypist.enqueueTask(async () => {
            const anchor = answerTarget
            const targetUrl = action.url ? resolveToUrl(action.url) ?? action.url : null
            if (targetUrl) {
              await screenActions.openUrl(targetUrl)
            } else {
              const browserBundle = anchor?.bundleId && isBrowser(anchor.bundleId) ? anchor.bundleId : await findRunningBrowser()
              const opened = browserBundle ? await openNewTab(browserBundle) : { ok: false }
              if (!opened.ok) {
                humanTypist.enqueueKeys('cmd+t', targetApp)
              }
            }
            answerTarget = null
            answerFile = null
            otherFiles = []
            return true
          }, targetApp)
          return
        }
        if (action.kind === 'scroll') {
          humanTypist.enqueueTask(async () => {
            const anchor = answerTarget
            log(`scrolling ${action.direction} (${action.amount ?? 'page'})`)
            const pageScrolled = await scrollPage(anchor?.bundleId, action.direction, action.amount, anchor?.windowTitle)
            if (!pageScrolled.ok) {
              const keyMap: Record<string, string> = {
                down: action.amount === 'line' ? 'down' : 'pagedown',
                up: action.amount === 'line' ? 'up' : 'pageup',
                top: 'home',
                bottom: 'end'
              }
              const shortcut = keyMap[action.direction] ?? 'pagedown'
              humanTypist.enqueueKeys(shortcut, targetApp)
            }
            return true
          }, targetApp)
          return
        }
        if (action.kind === 'switch-tab') {
          humanTypist.enqueueTask(async () => {
            const anchor = answerTarget
            const trimmed = action.text.trim()
            if (isNewTabRequest(trimmed)) {
              log('user asked for a new tab, opening new tab')
              const browserBundle = anchor?.bundleId && isBrowser(anchor.bundleId) ? anchor.bundleId : await findRunningBrowser()
              const opened = browserBundle ? await openNewTab(browserBundle) : { ok: false }
              if (opened.ok) {
                answerTarget = null
                answerFile = null
                otherFiles = []
                return true
              }
              humanTypist.enqueueKeys('cmd+t', targetApp)
              return true
            }
            const moved = await switchToTab(anchor?.bundleId, action.text)
            if (moved.ok) {
              log(`switched to the tab "${moved.title}"`)
              // They are looking at another page now: later steps belong there, so the lock lifts.
              answerTarget = null
              answerFile = null
              otherFiles = []
              return true
            }
            const fallbackUrl = resolveToUrl(action.text)
            if (fallbackUrl) {
              log(`no open tab for "${action.text}", opening as URL: ${fallbackUrl}`)
              await screenActions.openUrl(fallbackUrl)
              answerTarget = null
              answerFile = null
              otherFiles = []
              return true
            }
            log(`no tab for "${action.text}"${moved.open?.length ? `; open tabs: ${moved.open.slice(0, 6).join(', ')}` : ''}`)
            reportActionFailed(`No "${action.text}" tab`, 'That tab is not open.', moved.open ?? [])
            return false
          }, targetApp)
          return
        }
        if (action.kind === 'press-in-page') {
          humanTypist.enqueueTask(async () => {
            // The page presses its own button: nothing is aimed at, so the pointer and the window are
            // left exactly as they are, and a name that isn't there is said out loud rather than guessed at.
            const anchor = answerTarget
            const aimed = await aimPointerAt(() => locateInPage(anchor?.bundleId, action.text, anchor?.windowTitle, scaleFactorAt), action.text)
            const pressed = await pressInPage(anchor?.bundleId, action.text, anchor?.windowTitle)
            liftPointer(aimed, action.text, pressed.ok)
            if (pressed.ok) {
              log(`pressed "${pressed.pressed}" on the page in ${anchor?.appName ?? 'the browser'}`)
              return true
            }
            if (pressed.reason === 'turned-off') {
              log('the browser will not run a page press yet (Allow JavaScript from Apple Events is off)')
              showAndKeepCard({ kind: 'reply', title: 'One switch to flip', text: howToTurnItOn(anchor?.bundleId) })
              return false
            }
            if (process.platform === 'win32') {
              log(`press-in-page "${action.text}" skipped on Windows; asking model to click by box`)
              tellOutcome({ ok: false, detail: 'In-page DOM press is unavailable on Windows; use click with the visible bounding box on the screenshot instead.' })
              return false
            }
            log(`nothing called "${action.text}" on the page (${pressed.reason})${pressed.nearest?.length ? `; it can see: ${pressed.nearest.slice(0, 6).join(', ')}` : ''}`)
            reportActionFailed(`No "${action.text}" on this page`, 'Nothing on the page is called that, so nothing was pressed.', pressed.nearest ?? [])
            return false
          }, targetApp)
          return
        }
        if (action.kind === 'press-control') {
          humanTypist.enqueueTask(async () => {
            // The app presses its own control: the pointer stays where it is, the window need not come
            // forward, and a name the window hasn't got is answered with the names it has.
            const anchor = answerTarget
            const aimed = await aimPointerAt(() => locateControlByName(anchor?.pid, anchor?.bundleId, action.text), action.text)
            const confirm = await watchForChange()
            const pressed = await pressControlByName(anchor?.pid, anchor?.bundleId, action.text)
            liftPointer(aimed, action.text, pressed.ok)
            if (pressed.ok) {
              log(`pressed "${pressed.label}" (${pressed.role}) in ${anchor?.appName ?? 'the app'}`)
              await confirm()
              return true
            }
            if (process.platform === 'win32') {
              log(`press-control "${action.text}" skipped on Windows; asking model to click by box`)
              tellOutcome({ ok: false, detail: 'Accessibility control press is unavailable on Windows; use click with the visible bounding box on the screenshot instead.' })
              return false
            }
            log(`nothing called "${action.text}" in ${anchor?.appName ?? 'the app'} (${pressed.reason})${pressed.nearest.length ? `; it can press: ${pressed.nearest.slice(0, 6).join(', ')}` : ''}`)
            reportActionFailed(
              `No "${action.text}" in ${anchor?.appName ?? 'that app'}`,
              'Nothing in the app is called that, so nothing was pressed.',
              pressed.nearest
            )
            return false
          }, targetApp)
          return
        }
        if (action.kind === 'press-on-screen') {
          humanTypist.enqueueTask(async () => {
            // The model asked for words, not a place. macOS reads the picture Wiser already took and
            // measures where those words are, and that measurement is what gets clicked — so this is
            // not the old `click` tool with better manners, it is the opposite of it: nothing here
            // comes from the model's estimate of a position on a photograph.
            const capture = await pressCapture.catch(() => null)
            if (!capture) {
              log(`no picture of the screen to look for "${action.text}" in`)
              return false
            }
            const bounds = screen.getAllDisplays().find((display) => display.id === capture.displayId)?.bounds
            if (!bounds) {
              log('the display that was photographed has gone')
              return false
            }
            const hit = await findTextOnScreen(capture.source.toPNG(), bounds, action.text)
            if (!hit.ok) {
              log(`"${action.text}" is not written on the screen (${hit.reason})${hit.nearest.length ? `; it can read: ${hit.nearest.slice(0, 6).join(', ')}` : ''}`)
              reportActionFailed(`No "${action.text}" on screen`, 'Those words are not on the screen, so nothing was pressed.', hit.nearest)
              return false
            }
            log(`"${hit.text}" read at ${hit.point.x},${hit.point.y} (confidence ${hit.confidence.toFixed(2)})`)
            // The same grace period as any other click: the user sees it coming and can stop it.
            return pressAndCheck(() => screenActions.clickAfterGrace(hit.point, hit.text, 1, () => {}, { appName: targetApp ?? undefined }))
          }, targetApp)
          return
        }
        if (action.kind === 'open-app') {
          humanTypist.enqueueTask(async () => {
            await screenActions.openApp(action.name, action.target)
            answerTarget = null
            answerFile = null
            otherFiles = []
            return true
          }, targetApp)
          return
        }
        if (action.kind === 'organize-folder') {
          // Only a plan: the card shows where every file would go, and Apply on it does the moves.
          void folderOrganizer
            .plan(action.folder)
            .then((plan) => {
              showAndKeepCard(organizeCard(plan, 'plan'))
              voiceWindow.send({ type: 'play-cue', cue: 'card' })
            })
            .catch((error: unknown) => {
              log(`could not look at ${action.folder}: ${error instanceof Error ? error.message : String(error)}`)
              showActionError(`Couldn't look in your ${action.folder} folder. Allow it in System Settings → Privacy → Files and Folders`)
            })
          return
        }
        if (action.kind === 'select') {
          log(`selecting text (${action.find.length} characters)`)
          humanTypist.enqueueSelect(action.find, showTextNotFound, targetApp)
          return
        }
        if (action.kind === 'keys') {
          humanTypist.enqueueKeys(action.keys, targetApp)
          return
        }
        const clickDisplayId = lastCapturedDisplayId ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
        const clickPoint = screenPointInBox(clickDisplayId, action.box)
        if (!clickPoint) return
        humanTypist.enqueueTask(() => {
          // Where the click is actually going, and whether the app it is meant for is even in front.
          // Without this a click that opens nothing cannot be told apart from a click in the wrong place.
          const place = (fraction: number): number => Math.round(fraction * 100)
          void frontBundleId()
            .then((front) =>
              log(
                `click "${action.label}" at ${Math.round(clickPoint.x)},${Math.round(clickPoint.y)} on display ${clickDisplayId}` +
                  ` (${action.measured ? 'measured' : "the model's"} box: ${place(action.box.left)}%,${place(action.box.top)}% to ${place(action.box.right)}%,${place(action.box.bottom)}%);` +
                  ` ${front ?? 'an app it cannot name'} is in front, and this answer is for ${targetApp ?? 'no app in particular'}`
              )
            )
            .catch(() => undefined)
          // Circled first, and Wiser's pointer flies to the very spot, so the user sees what's about to be clicked and
          // can stop it (Esc, or moving the mouse, during the grace).
          overlayWindowManager.showScreenMark(clickDisplayId, { index: 1, kind: 'circle', label: action.label, box: action.box, spokenCharsBefore: 0 })
          overlayWindowManager.showPointer(clickPoint, 'aim', action.label)
          return pressAndCheck(() =>
            screenActions.clickAfterGrace(
              clickPoint,
              action.label,
              action.double ? 2 : 1,
              () => {
                overlayWindowManager.showPointer(clickPoint, 'press', action.label)
                overlayWindowManager.makeAllClickThrough()
              },
              { appName: targetApp ?? undefined }
            ),
            true
          ).then((didClick) => {
              setTimeout(() => overlayWindowManager.showPointer(clickPoint, 'gone', action.label), didClick ? POINTER_LINGER_MS : 0)
              // The click changed the screen: marks drawn on the old screenshot would point at the wrong places.
              if (didClick) setTimeout(() => overlayWindowManager.clearScreenMarks(), MARKS_AFTER_CLICK_MS)
              // They stepped in before a click: the plan stops there rather than carrying on without it.
              else stopPlan(`Stopped before clicking "${action.label}". Nothing after the ticked steps was done.`)
              return didClick
            })
        }, targetApp)
        return
      }
      if (screenEvent.type === 'plan-step') {
        if (runningPlan) updatePlan({ done: Math.min(runningPlan.card.steps.length, Math.max(runningPlan.card.done, screenEvent.step)) })
        return
      }
      if (screenEvent.type === 'card') {
        // A picture being drawn arrives many times under one id: one sound and one log line when it starts, one when it's done.
        const { id, isLive } = screenEvent.card
        const isFirstSight = !id || id !== announcedCardId
        if (isFirstSight || !isLive) log(`${screenEvent.card.kind} card${isLive ? ' (drawing)' : ''}: "${screenEvent.card.title}"`)
        showAndKeepCard({ ...screenEvent.card, source: screenEvent.card.source ?? answerSource() })
        if (isFirstSight) voiceWindow.send({ type: 'play-cue', cue: 'card' })
        announcedCardId = id ?? null
        return
      }
      // A part of the 3D model on the card: pointed at on the card, which moves with it, when the voice says its name.
      if (screenEvent.type === 'card-part') {
        const { part } = screenEvent
        speechTimeline.at(screenEvent.spokenCharsBefore, () => {
          log(`pointing at part ${part + 1} of the 3D model on the card`)
          overlayWindowManager.showCardPart(part)
        })
        return
      }
      // A picture past today's free ones: instead of it, what Pro gives and the way to it.
      if (screenEvent.type === 'picture-limit') {
        const what = screenEvent.kind === 'scene' ? `${screenEvent.limit} 3D model${screenEvent.limit === 1 ? '' : 's'}` : `${screenEvent.limit} diagram${screenEvent.limit === 1 ? '' : 's'}`
        log(`free plan: a ${screenEvent.kind} past today's free ${screenEvent.limit} was not drawn`)
        showAndKeepCard({
          kind: 'reply',
          title: screenEvent.kind === 'scene' ? "That's today's free 3D model" : "That's today's free diagrams",
          text: `The free plan draws ${what} a day.${canBuyPro() ? ' Wiser Pro draws as many as you like, along with unlimited questions.' : ' More tomorrow.'}`,
          ...(canBuyPro() ? { offersUpgrade: true as const } : {})
        })
        return
      }
      // The server's side of the wait, beside the app's own lines (scripts/speed-check.mjs reads them together).
      if (screenEvent.type === 'answer-timing') {
        const secs = (ms: number | null): string => (typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} s` : '?')
        log(
          `answer timing: waited ${secs(screenEvent.screenWaitMs)} for the screen and ${secs(screenEvent.mapWaitMs)} for its map; ` +
            `${screenEvent.model} started in ${secs(screenEvent.modelStartedMs)}, first chunk at ${secs(screenEvent.firstChunkMs)}, done at ${secs(screenEvent.modelDoneMs)}; ` +
            `${secs(screenEvent.totalMs)} on the server`
        )
        return
      }
      // What it used, for working out what a question costs (scripts/speed-check.mjs sums these up).
      if (screenEvent.type === 'answer-tokens') {
        log(`answer tokens: ${screenEvent.model} read ${screenEvent.input} (${screenEvent.cachedInput} cached) and wrote ${screenEvent.output} in ${screenEvent.calls} call${screenEvent.calls === 1 ? '' : 's'}`)
        return
      }
      // A walkthrough's step: lit where it really is (measured as marks are), never pressed.
      if (screenEvent.type === 'guide-step') {
        const { answerId, step, goal } = screenEvent
        walkthrough.noteStepComing()
        void lightGuideStep(answerId, step, goal, typeof screenEvent.turn === 'number' ? screenEvent.turn : null)
        return
      }
      if (screenEvent.type === 'guide-done') {
        walkthrough.finish(typeof screenEvent.turn === 'number' ? screenEvent.turn : null)
        return
      }
      const { mark } = screenEvent
      const markDisplayId = lastCapturedDisplayId ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
      // Measure against the already-captured screenshot (OCR) and the front app's Accessibility tree (for icon-only
      // controls) in the background while Wiser speaks, so the real box is ready when `speechTimeline` fires.
      const groundedMarkPromise = groundMarkOnScreen(mark, markDisplayId)
      speechTimeline.at(mark.spokenCharsBefore, () => {
        void groundedMarkPromise.then(({ mark: grounded, source }) => {
          const tag = source === 'ai-box' ? 'ai-box fallback' : source === 'map' ? 'measured, from the screen map' : source
          log(`screen mark ${grounded.index}: ${grounded.kind} "${grounded.label}" (${tag})`)
          overlayWindowManager.showScreenMark(markDisplayId, grounded)
        })
      })
    },
    log
  )

  // Screenshots are encoded in a window of its own, never the microphone's (see encoderWindow.ts).
  const encoderWindow = new EncoderWindow()
  /** Dictation heard on this Mac only (Settings → Dictation, or WISER_ZERO_CLOUD=true): read each time, so a change applies to the next word. */
  const isDictationOnDevice = (): boolean => readDictationEnginePreference() === 'device'

  /**
   * One phrase heard by the model on this Mac: the warm daemon if it's up, otherwise whisper-cli, each tried once.
   * The daemon falls back to whisper-cli itself, so when it fails the CLI has already had its turn; running it again
   * here used to double a long wait and still end with nothing.
   *
   * `withScreenHints`: words read off the screen are passed to Whisper to spell names right. When the audio is
   * hard to hear, Whisper can write those hints back instead of what was said; text made only of hint words is
   * heard again without them.
   */
  const hearPhraseOnThisMac = async (wav: ArrayBuffer, withScreenHints: boolean): Promise<string | null> => {
    const modelName = defaultWhisperModelManager.getBestReadyModel()
    if (!modelName) return null
    try {
      const anchor = withScreenHints ? await captureAnchor().catch(() => null) : null
      const screenWords = anchor ? harvestScreenWords(anchor) : []
      // Terms only, never the whole prompt: see localWhisper's DICTATION_STYLE_SENTENCE. '' sends no terms at all.
      const promptTerms = screenWords.length > 0 ? screenWords.join(', ') : ''
      const language = readDictationLanguagePreference() === 'english' ? 'en' : undefined
      const options = { modelName, promptTerms, language, screenWords }
      const audio = Buffer.from(wav)

      let text: string | null = null
      let engine = ''
      let durationMs = 0
      const canUseDaemon = modelName === 'large-v3-turbo' || modelName === 'distil-large-v3'
      if (canUseDaemon && !whisperServerDaemon.getStatus().running) {
        void whisperServerDaemon.start().catch((err) => {
          log(`whisper daemon background start notice: ${err instanceof Error ? err.message : String(err)}`)
        })
      }
      if (canUseDaemon && (await whisperServerDaemon.isHealthy())) {
        const result = await whisperServerDaemon.transcribe(audio, options)
        ;[text, engine, durationMs] = [result.text?.trim() ?? '', `daemon ${modelName}`, result.durationMs]
      } else {
        const result = await transcribeAudio(audio, options)
        ;[text, engine, durationMs] = [collapseRepetitiveArtifacts(result.text?.trim() ?? ''), `local metal ${modelName}`, result.durationMs]
      }
      if (!text) return null
      if (withScreenHints && isMadeOfHints(text, screenWords)) {
        log(`dictation phrase (${engine}) was only the screen's own words; hearing it again without them`)
        return hearPhraseOnThisMac(wav, false)
      }
      // Lengths only: what the user dictates is theirs.
      log(`dictation phrase (${engine}): ${durationMs}ms, ${text.length} characters`)
      return text
    } catch (localError) {
      log(`local whisper error: ${localError instanceof Error ? localError.message : String(localError)}`)
      return null
    }
  }

  /**
   * Phrases nobody could hear, kept in memory (never written to disk) so the words aren't lost: the tray's
   * "Write down what Wiser missed" hears them again and shows the text as a draft card. Cleared on quit.
   */
  const showDictationCaption = (caption: string): void => {
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'error', caption })
    voiceWindow.send({ type: 'play-cue', cue: 'error' })
    hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), ERROR_MESSAGE_VISIBLE_MS * 2)
  }
  const unheardPhrases: ArrayBuffer[] = []
  const keepUnheardPhrase = (wav: ArrayBuffer): void => {
    unheardPhrases.push(wav)
    unheardPhrases.splice(0, Math.max(0, unheardPhrases.length - MAX_UNHEARD_PHRASES))
    log(`dictation: kept ${unheardPhrases.length} unheard phrase${unheardPhrases.length === 1 ? '' : 's'} to try again`)
    showDictationCaption("Couldn't write part of that down. It's kept: Wiser menu → Write down what Wiser missed")
    refreshTrayMenu()
  }
  const retryUnheardPhrases = async (): Promise<void> => {
    const phrases = unheardPhrases.splice(0)
    refreshTrayMenu()
    const texts: string[] = []
    for (const wav of phrases) {
      const text = await hearPhraseOnThisMac(wav, false)
      if (text) texts.push(text)
      else unheardPhrases.push(wav)
    }
    refreshTrayMenu()
    if (texts.length === 0) {
      showDictationCaption("Still couldn't hear it. It's kept, so you can try again")
      return
    }
    const text = texts.join(' ')
    recentDictations.unshift(text)
    recentDictations.splice(MAX_RECENT_DICTATIONS)
    overlayWindowManager.showAnswerCard({ id: `missed-${Date.now()}`, kind: 'draft', title: 'What Wiser missed', text })
    log(`dictation: heard ${texts.length} of ${phrases.length} missed phrases again`)
  }
  const voiceWindow = new VoiceWindow(
    wiserDeviceId,
    (voiceStatus) => {
      currentVoiceKind = voiceStatus.kind
      const detail = voiceStatus.kind === 'error' ? ` ${voiceStatus.code}: ${voiceStatus.message}` : ''
      log(`voice: ${voiceStatus.kind}${detail}`)
      notch.voiceStatus(voiceStatus.kind)
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      if (voiceStatus.kind === 'speaking') {
        speechTimeline.noteSpeakingStarted()
        onboardingWindow.noteAnswered()
      }
      overlayWindowManager.showContent(overlayContentForVoiceStatus(voiceStatus))
      if (voiceStatus.kind === 'error') {
        hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), ERROR_MESSAGE_VISIBLE_MS)
      }
    },
    (voiceLevel) => {
      overlayWindowManager.sendVoiceLevel(voiceLevel)
      notch.level(voiceLevel.level)
    },
    (dictationEvent) => dictationController.handleEvent(dictationEvent),
    () => dictationTokens.take(),
    async (wav) => dictationController.whilePhraseIsHeard(async (phrase) => {
      // Off the device when they allowed it: the server hears a phrase in a fraction of a second, where the
      // full model on this Mac takes several. The Mac's own model is kept for when the server can't be reached.
      if (!isDictationOnDevice()) {
        // The whole dictation (see voice.ts), so the server tidies it with the tidy model, which reads it whole.
        const result = await transcribeDictation(wiserDeviceId, wav, 'audio/wav', { isPhrase: false }, await phrase.context)
        if ('text' in result) {
          phrase.cleanedByModel()
          return result.text
        }
        log(`dictation phrase failed in the cloud (${result.error.code}: ${result.error.message}); hearing it on this Mac`)
      }
      const heard = await hearPhraseOnThisMac(wav, true)
      if (heard) return heard
      log(isDictationOnDevice() ? `[zero-cloud] dictation phrase failed locally; cloud fallback blocked` : 'dictation phrase failed in the cloud and on this Mac')
      keepUnheardPhrase(wav)
      return null
    }),
    // A dictation heard live by Deepgram: cleaned once, with where it was said, then typed. Null types it as heard.
    async (text) =>
      dictationController.whilePhraseIsHeard(async (phrase) => {
        const cleaned = await tidyDictation(wiserDeviceId, text, DICTATION_CLEAN_WAIT_MS, 'dictation', await phrase.context)
        if (cleaned === null) log('dictation: the cleanup did not come back; typed as heard')
        else phrase.cleanedByModel()
        return cleaned
      }),
    // The names in the window being dictated into, for Deepgram to listen for (the person being written to, the file's
    // terms). Read while they start speaking; past the wait, the stream opens without them rather than late.
    () => windowWordsForDictation()
  )

  const projectCapsuleStore = new ProjectCapsuleStore(app.getPath('userData'))
  contextInjectionWiring = wireContextInjection({
    capsuleStore: projectCapsuleStore,
    daemonClient,
    showCard: showAndKeepCard,
    voiceWindow,
    overlayWindowManager,
    log,
    globalShortcutImpl: globalShortcut,
    captureAnchorFn: captureAnchor
  })
  contextInjectionWiring.startPolling()

  // Background ensure model is ready for local offline dictation (large-v3-turbo preferred for maximum accuracy)
  if (!defaultWhisperModelManager.getBestReadyModel()) {
    defaultWhisperModelManager.ensureModel('large-v3-turbo').catch((error: unknown) => {
      log(`whisper background model download error: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const dictationTokens = new DictationTokens(wiserDeviceId, log, isDictationOnDevice)
  // Ready before the first dictation, so it streams the moment the key is held.
  dictationTokens.prepare()
  // Read each time speech is sent, so a change in Settings applies to the very next word.
  setSpeechSettings(() => ({ languages: readSpokenLanguages(), writeAsEnglish: readDictationLanguagePreference() === 'english', customWords: readCustomWords() }))
  const dictationController = new DictationController(
    wiserDeviceId,
    (content) => overlayWindowManager.showContent(content),
    (caption) => {
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      overlayWindowManager.showContent({ kind: 'buddy', tone: 'error', caption })
      voiceWindow.send({ type: 'play-cue', cue: 'error' })
      hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), ERROR_MESSAGE_VISIBLE_MS)
    },
    (command) => voiceWindow.send(command),
    humanTypist,
    log,
    () => checkFocusedField(log),
    (card) => overlayWindowManager.showAnswerCard(card),
    (text, audio) => {
      recentDictations.unshift(text)
      recentDictations.splice(MAX_RECENT_DICTATIONS)
      // The words are kept with history; the recording only if they switched that on (Settings, off by default).
      activityLog.addDictation(text, recordingToKeep(readDictationRecordingsPreference(), audio))
      refreshTrayMenu()
    },
    async (heardText, mode, context) => {
      // 'local' is every ordinary dictation: cleaned on the device, instantly, with no network
      // in the path. Only a spoken correction or Hindi-written-as-English is worth the wait.
      if (isDictationOnDevice() || mode === 'local') {
        // High-speed 100% on-device heuristic enhancement
        const localEnhanced = await enhanceDictatedText(heardText, context ?? undefined, { stripFillers: true })
        return localEnhanced.enhancedText || heardText
      }
      try {
        const cloudResult = await tidyDictation(wiserDeviceId, heardText, DICTATION_TIDY_WAIT_MS, mode, context)
        if (cloudResult && cloudResult.trim()) {
          // A model asked to clean a transcript up will sometimes do as the transcript says
          // instead. Dictating "ask Claude to refactor the auth module" must paste those
          // words, so an answer is thrown away and the device cleans it up as usual.
          if (mode !== 'english' && looksLikeAnAnswer(heardText, cloudResult)) {
            log('cloud tidy answered the dictation instead of cleaning it; using the local cleanup')
          } else {
            return cloudResult.trim()
          }
        }
      } catch (err) {
        log(`cloud tidy failed, falling back to local enhance: ${err instanceof Error ? err.message : String(err)}`)
      }
      // High-speed local heuristic enhancement fallback (strips fillers, formats technical punctuation, lists, capitalization)
      const localEnhanced = await enhanceDictatedText(heardText, context ?? undefined, { stripFillers: true })
      return localEnhanced.enhancedText || heardText
    },
    () => readDictationLanguagePreference(),
    // The app being dictated to, caught as the key goes down: a phrase still being heard when they switch
    // windows is written into that app's own field, not pasted into the one they moved to.
    // Its window's names and terms (the person being written to, the file's identifiers) become what the speech service
    // listens for, so a name on screen is heard right without anyone listing it first.
    () =>
      captureAnchor().then((anchor) =>
        anchor
          ? {
              bundleId: anchor.bundleId,
              appName: anchor.appName,
              windowTitle: anchor.windowTitle,
              screenWords: harvestScreenWords(anchor),
              screenWordsSoon: readGroundTruth(anchor, log, true)
                .then((truth) => harvestScreenWords(anchor, truth?.text, { maxWords: 40 }))
                .catch(() => []),
              pid: anchor.pid
            }
          : null
      ),
    // Asked twice a second while dictating, to say in the caption when the words are landing in an app they left.
    () => frontBundleId().catch(() => null),
    (bundleId) => setDictationApp(bundleId),
    daemonClient,
    isDictationOnDevice,
    // Read each time, so a word added in Settings is in effect on the next dictation. The
    // app's own name is in there because people say it constantly while using it, and it
    // comes from the app's own metadata rather than being written down as a term.
    () => [app.getName(), ...readCustomWords()],
    () => readSpokenShortcuts()
  )
  dictationController.onActiveChange = (isActive) => notch.dictating(isActive)
  const recentDictations: string[] = []
  const currentSettings = (): DashboardSettings => {
    const { name, use } = readProfile()
    return {
      name,
      use,
      voice: readVoicePreference(),
      microphone: readMicrophonePreference(),
      buddyOpacity: readBuddyOpacity(),
      motion: readMotionPreference(),
      captureCue: readCaptureCuePreference(),
      morningReminder: readMorningReminderPreference(),
      weeklyRecap: readWeeklyRecapPreference(),
      dictationLanguage: readDictationLanguagePreference(),
      spokenLanguages: readSpokenLanguages(),
      customWords: readCustomWords(),
      spokenShortcuts: readSpokenShortcuts(),
      dictationMemory: readDictationMemoryPreference(),
      conversationMemory: readConversationMemoryPreference(),
      historyKeep: readHistoryKeepPreference(),
      dictationRecordings: readDictationRecordingsPreference(),
      dictationEngine: readDictationEnginePreference(),
      tutorMode: readTutorModePreference(),
      vaultFolder: scrapVault.chosenFolder(),
      updateCheck: readUpdateCheckPreference(),
      updateAvailable: updateCheck.available()?.version ?? null,
      canSignIn: canSignIn(),
      account: currentPlan()?.account ?? null,
      theme: readThemePreference(),
      ...readHotkeyPreference(),
      shortcuts: shortcutKeys(readHotkeyPreference())
    }
  }
  const updateDashboardSettings = (patch: DashboardSettingsPatch): DashboardSettings => {
    const prev = currentSettings()
    if (patch.name !== undefined || patch.use !== undefined) {
      updateProfile({ name: patch.name !== undefined ? patch.name : prev.name, use: patch.use !== undefined ? patch.use : prev.use })
    }
    // What is kept (and logged, and acted on) is what the savers accepted, never the raw value the window sent.
    if (patch.voice !== undefined) log(`voice set to ${saveVoicePreference(patch.voice)}`)
    if (patch.microphone !== undefined) {
      const savedMic = saveMicrophonePreference(patch.microphone)
      log(`microphone preference set to ${savedMic === 'auto' ? 'auto' : 'custom device'}`)
      voiceWindow.send({ type: 'microphone-changed', deviceId: savedMic })
    }
    if (typeof patch.buddyOpacity === 'number') {
      saveBuddyOpacity(patch.buddyOpacity)
      overlayWindowManager.setBuddyOpacity(readBuddyOpacity())
    }
    if (patch.motion !== undefined) {
      saveMotionPreference(patch.motion)
      const motion = readMotionPreference()
      log(`motion set to ${motion}`)
      overlayWindowManager.setMotionPreference(motion)
    }
    if (patch.captureCue !== undefined) {
      const cue = saveCaptureCuePreference(patch.captureCue)
      overlayWindowManager.setCaptureCuePreference(cue)
    }
    if (patch.morningReminder !== undefined) log(`morning reminder ${saveMorningReminderPreference(patch.morningReminder)}`)
    if (patch.weeklyRecap !== undefined) log(`weekly recap ${saveWeeklyRecapPreference(patch.weeklyRecap)}`)
    if (patch.dictationLanguage !== undefined) log(`dictation language ${saveDictationLanguagePreference(patch.dictationLanguage)}`)
    // Only how many are chosen is logged: which languages someone speaks is theirs.
    if (patch.spokenLanguages !== undefined) log(`spoken languages: ${saveSpokenLanguages(patch.spokenLanguages).length} chosen`)
    // Only how many: the words are names and terms from their own work.
    if (patch.customWords !== undefined) log(`custom words: ${saveCustomWords(patch.customWords).length} saved`)
    // Only how many: the phrases and their texts are theirs.
    if (patch.spokenShortcuts !== undefined) log(`spoken shortcuts: ${saveSpokenShortcuts(patch.spokenShortcuts).length} saved`)
    if (patch.dictationMemory !== undefined) log(`dictation memory ${saveDictationMemoryPreference(patch.dictationMemory)}`)
    if (patch.historyKeep !== undefined) {
      const keep = saveHistoryKeepPreference(patch.historyKeep)
      activityLog.setMaxAge(HISTORY_KEEP_MS[keep])
      log(`history kept ${keep === 'forever' ? 'forever' : `for a ${keep}`}`)
    }
    if (patch.conversationMemory !== undefined) {
      log(`conversation memory ${saveConversationMemoryPreference(patch.conversationMemory)}`)
      // Off: the summaries already on the server are replaced by none. On: they are sent now.
      sendScrapIndexSoon()
    }
    if (patch.dictationRecordings !== undefined) log(`dictation recordings ${saveDictationRecordingsPreference(patch.dictationRecordings)}`)
    if (patch.tutorMode !== undefined) log(`tutor mode ${saveTutorModePreference(patch.tutorMode)}`)
    if (patch.dictationEngine !== undefined) log(`dictation heard ${saveDictationEnginePreference(patch.dictationEngine) === 'device' ? 'on this Mac' : 'in the cloud'}`)
    // The stream kept ready was set up for the old engine, languages and words: the next dictation would start on it.
    if (patch.dictationEngine !== undefined || patch.spokenLanguages !== undefined || patch.dictationLanguage !== undefined || patch.customWords !== undefined) {
      dictationTokens.prepare()
    }
    if (patch.updateCheck !== undefined) {
      log(`update check ${saveUpdateCheckPreference(patch.updateCheck)}`)
      // Switching it on asks now, so they needn't wait for tomorrow.
      void updateCheck.checkNow()
    }
    if (patch.theme !== undefined) {
      const nextTheme = saveThemePreference(patch.theme)
      dashboardWindow.setTitleBarTheme(nextTheme)
    }
    if (patch.dictationKey !== undefined || patch.askKey !== undefined) {
      const savedHotkeys = saveHotkeyPreference({
        ...(patch.dictationKey !== undefined ? { dictationKey: patch.dictationKey } : {}),
        ...(patch.askKey !== undefined ? { askKey: patch.askKey } : {})
      })
      pushToTalkMonitor.setHotkeys(savedHotkeys)
      log(`hotkeys set to ask=${savedHotkeys.askKey}, dictate=${savedHotkeys.dictationKey}`)
    }
    refreshTrayMenu()
    return currentSettings()
  }
  const BUDDY_NAMES: Record<NonNullable<ReturnType<typeof readBuddyPreference>>, string> = {
    capybara: 'Kapi',
    panda: 'Bao',
    pig: 'Momo',
    cat: 'Peach',
    bunny: 'Hop'
  }
  const currentScrapsSnapshot = () => {
    const scraps = scrapStore.list(true)
    const now = Date.now()
    const todayKey = localDayKey(now)
    const signature = scrapSignature(scraps)
    const cached = scrapStore.readCachedThread()
    const thread = cached && cached.dateKey === todayKey && cached.signature === signature ? cached : buildFallbackThread(scraps, now)
    return {
      scraps,
      thread,
      buddy: readBuddyPreference(),
      userName: readProfile().name
    }
  }
  const refreshMorningThread = async (): Promise<MorningThread | null> => {
    const scraps = scrapStore.list(false)
    if (scraps.length === 0) return null
    const now = Date.now()
    const dayKey = localDayKey(now)
    const signature = scrapSignature(scraps)
    const cached = scrapStore.readCachedThread()
    if (cached && cached.dateKey === dayKey && cached.signature === signature) return cached

    const buddy = readBuddyPreference()
    const buddyName = buddy ? BUDDY_NAMES[buddy] : 'Wiser'
    const userName = readProfile().name
    const remote = await fetchMorningThread(wiserDeviceId, buddyName, userName, scrapStore.summaries(12))
    const next: MorningThread | null = remote
      ? {
          id: `thread-${dayKey}-${scraps.length}`,
          dateKey: dayKey,
          signature,
          generatedAt: now,
          title: remote.title,
          summary: remote.summary,
          prompt: remote.prompt,
          scrapIds: remote.scrapIds
        }
      : buildFallbackThread(scraps, now)
    if (next) scrapStore.writeCachedThread(next)
    return next
  }
  // Once a day, after 9, one saved thing comes back as a notification; clicking it shows that scrap beside the cursor.
  const morningReminder = new MorningReminder({
    store: scrapStore,
    isEnabled: () => readMorningReminderPreference() === 'on',
    onOpen: (scrapId) => {
      const scrap = scrapStore.get(scrapId, true)
      if (scrap) overlayWindowManager.showAnswerCard(scrapToCard(scrap, 'recalled'))
    },
    log
  })
  morningReminder.start()
  app.on('will-quit', () => morningReminder.stop())
  // Once a week, what they kept in the last seven days, as a notification that opens as a card.
  const weeklyRecap = new WeeklyRecapNotice({
    store: scrapStore,
    isEnabled: () => readWeeklyRecapPreference() === 'on',
    onOpen: (card) => overlayWindowManager.showAnswerCard(card),
    log
  })
  weeklyRecap.start()
  app.on('will-quit', () => weeklyRecap.stop())
  scrapVault.start()
  app.on('will-quit', () => scrapVault.stop())
  updateCheck.start()
  app.on('will-quit', () => updateCheck.stop())
  /**
   * A message typed in the Hub's chat: answered by the server with the conversation it carries on (from the history on
   * this Mac), and written into that conversation, cards and all, where the Hub shows it. No screen is looked at.
   */
  const handleLocalQuickCommand = (rawText: string): string | null => {
    const clean = rawText.trim().replace(/[.!?]+$/, '')
    if (/^(?:please\s+)?(?:open|show|go\s+to)\s+(?:the\s+|my\s+)?(?:study\s+)?vault(?:\s+(?:window|page|tab))?$/i.test(clean)) {
      dashboardWindow.showStudyVault()
      return 'Opened Study Vault.'
    }
    if (/^(?:please\s+)?(?:open|show|go\s+to)\s+(?:the\s+|my\s+)?scrapbook(?:\s+(?:window|page|tab))?$/i.test(clean)) {
      dashboardWindow.showScrapbook()
      return 'Opened Scrapbook.'
    }
    if (/^(?:please\s+)?(?:open|show|go\s+to)\s+(?:the\s+|my\s+)?(?:(?:wiser\s+)?(?:hub|dashboard|history)|wiser)(?:\s+(?:window|page|tab))?$/i.test(clean)) {
      dashboardWindow.show(false)
      return 'Opened Wiser Hub.'
    }
    if (/^(?:please\s+)?(?:open|show|go\s+to)\s+(?:the\s+|my\s+)?(?:wiser\s+)?settings(?:\s+(?:window|page|tab))?$/i.test(clean)) {
      dashboardWindow.show(true)
      return 'Opened Settings.'
    }
    if (/^(?:please\s+)?(?:clear|remove|hide)(?:\s+all)?(?:\s+the)?\s+(?:screen\s+)?marks$/i.test(clean)) {
      overlayWindowManager.clearScreenMarks()
      return 'Cleared screen marks.'
    }
    return null
  }
  const chatInHub = async (threadId: string | null, text: string): Promise<HubChatResult> => {
    if (!activityLog.isKeeping()) return { ok: false, message: 'Turn on "Keep history" in Settings to chat here.' }
    if (hubChat.isWaiting) return { ok: false, message: 'Wiser is still answering your last message.' }
    const quickReply = handleLocalQuickCommand(text)
    if (quickReply) {
      activityLog.beginAsk('typed', threadId ? { thread: threadId } : {})
      const entryId = activityLog.finishAsk({ heard: text, said: quickReply })
      return { ok: true, threadId: threadId ?? entryId }
    }
    const thread = threadId ? activityLog.list().filter((entry) => entry.kind === 'ask' && threadOf(entry) === threadId).sort((a, b) => a.at - b.at) : []
    if (threadId && thread.length === 0) return { ok: false, message: 'That conversation is no longer in your history.' }
    const lastCard = [...thread].reverse().flatMap((entry) => [...(entry.cards ?? [])].reverse())[0] ?? null
    const { name, use, memories } = readProfile()
    const threadTurnsText = thread.map((entry) => entry.heard).join('\n')
    const pinnedMatch = /using my study material "([^"]+)"/i.exec(`${threadTurnsText}\n${text}`)
    const studySnippets = await retrieveStudySnippets(text, {
      limit: 5,
      ...(pinnedMatch?.[1] ? { activeMaterialTitle: pinnedMatch[1] } : {}),
      ...(threadTurnsText ? { conversationContext: threadTurnsText } : {})
    })
    const studyVaultIndex = studySnippets.length ? [] : studyVaultIndexSummary()
    const buddy = {
      buddy: readBuddyPreference(),
      name,
      use,
      memories,
      scraps: scrapStore.summaries(),
      scrapCount: scrapStore.count(),
      dictations: dictationsForQuestion(),
      ...conversationCountForQuestion(),
      ...recentQuestionsForQuestion(text),
      ...tutorModeForQuestion(),
      ...quizHistoryForQuestion(),
      ...(studySnippets.length ? { studySnippets } : {}),
      ...(studyVaultIndex.length ? { studyVaultIndex } : {})
    }
    hubChat.isWaiting = true
    screenMarksChannel.open()
    activityLog.beginAsk('typed', threadId ? { thread: threadId } : {})
    const answer = await askInHub(wiserDeviceId, text, chatHistory(thread), lastCard, buddy)
    // A card may land just after the words.
    await new Promise((resolve) => setTimeout(resolve, TYPED_CARD_GRACE_MS))
    hubChat.isWaiting = false
    if ('error' in answer) {
      const limited = limitReachedLine(answer.error.code)
      log(`hub chat: no answer (${answer.error.code})`)
      activityLog.finishAsk({ heard: text, failed: limited ?? "Couldn't get an answer" })
      return { ok: false, message: limited ? `${limited}${answer.error.code === 'free_limit' ? ' Upgrade to Pro from the menu bar for unlimited.' : ' Try again in a while.'}` : "Couldn't reach Wiser. Check your connection and try again." }
    }
    const entryId = activityLog.finishAsk({ heard: text, said: answer.answer })
    // A picture still being drawn joins this entry when it is done.
    if (hubChat.latestAnswerId && hubChat.answers.has(hubChat.latestAnswerId)) hubChat.answers.set(hubChat.latestAnswerId, entryId)
    log(`hub chat answered (${thread.length} earlier questions)`)
    return { ok: true, threadId: threadId ?? entryId }
  }
  const dashboardWindow = new DashboardWindow(
    activityLog,
    (card) => {
      log(`showing a ${card.kind} card from the history`)
      overlayWindowManager.showAnswerCard(card)
    },
    (text) => {
      clipboard.writeText(text)
      log(`copied from the history (${text.length} characters)`)
    },
    () => refreshTrayMenu(),
    {
      getSettings: currentSettings,
      updateSettings: updateDashboardSettings,
      openTour: () => tourWindow.show(),
      openSetup: () => onboardingWindow.show(),
      openUpdate: openUpdatePage,
      signIn: () => void openSignIn(log),
      signOut: () => void signOut(log),
      showMorningReminder: () => morningReminder.showNow(),
      showWeeklyRecap: () => weeklyRecap.showNow()
    },
    {
      listScraps: currentScrapsSnapshot,
      addScrap: (input) => {
        const note = typeof input.note === 'string' ? input.note : ''
        const title = typeof input.title === 'string' ? input.title : undefined
        scrapStore.add({ category: isScrapCategory(input.category) ? input.category : undefined, title, note, sourceApp: 'Wiser Hub' })
        return currentScrapsSnapshot()
      },
      removeScrap: (id) => {
        scrapStore.remove(id)
        return currentScrapsSnapshot()
      },
      updateScrapNote: (id, note) => {
        scrapStore.updateNote(id, note)
        return currentScrapsSnapshot()
      },
      openScrapLink,
      scrapAudio: (id) => scrapStore.audioDataUrl(id),
      revealScrap: (id) => {
        const note = scrapVault.noteFileOf(id)
        if (!note) return false
        shell.showItemInFolder(note)
        return true
      },
      exportScraps: (parent) => exportScraps(scrapStore, parent),
      chooseVaultFolder: async (parent) => {
        const options = { title: 'Choose a folder for your scraps', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
        const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
        const folder = picked.filePaths[0]
        if (picked.canceled || !folder) return { status: 'cancelled' }
        const chosen = scrapVault.choose(folder)
        log(chosen.ok ? 'vault folder chosen' : 'vault folder refused')
        return chosen.ok ? { status: 'chosen' } : { status: 'refused', reason: chosen.reason }
      },
      stopVault: () => {
        scrapVault.forget()
        log('vault folder stopped')
      },
      showScrap: (id) => {
        const scrap = scrapStore.get(id, true)
        if (scrap) overlayWindowManager.showAnswerCard(scrapToCard(scrap, 'recalled'))
      },
      refreshThread: refreshMorningThread,
      exploreThread: (prompt) => {
        pillAnchor = captureAnchor()
        askWindow.show({ buddy: readBuddyPreference(), name: readProfile().name, followUpTitle: null, prefill: prompt })
      },
      chat: chatInHub,
      onScrapsChanged: (listener) => scrapStore.onChange(listener),
      listStudyMaterials: () => knowledgeBase.list().map(summarizeStudyMaterial),
      ingestStudyFile: async ({ fileName, base64 }) => {
        try {
          if (!fileName || !base64) return { ok: false, error: 'Empty file.' }
          const buffer = Buffer.from(base64, 'base64')
          const lower = fileName.toLowerCase()
          const title = fileName.replace(/\.[^.]+$/, '')
          let sourceType: 'pdf' | 'slides' | 'notes' | 'handwritten' = 'notes'
          let text = ''
          const imageMime = lower.endsWith('.png')
            ? 'image/png'
            : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
              ? 'image/jpeg'
              : lower.endsWith('.webp')
                ? 'image/webp'
                : lower.endsWith('.gif')
                  ? 'image/gif'
                  : lower.endsWith('.bmp')
                    ? 'image/bmp'
                    : null
          let ocrHeading = ''
          let ocrHeadline = ''
          if (imageMime) {
            sourceType = 'handwritten'
            const response = await net.fetch(`${getWiserServerUrl()}/v1/study/ocr`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ imageBase64: base64, mediaType: imageMime, fileName })
            })
            const body = (await response.json().catch(() => null)) as { title?: string; headline?: string; text?: string; error?: string | { message?: string } } | null
            if (!response.ok || !body?.text) {
              const errMsg = typeof body?.error === 'string' ? body.error : body?.error?.message
              return { ok: false, error: errMsg ?? `OCR failed (${response.status}).` }
            }
            text = body.text
            ocrHeading = body.title?.trim() ?? ''
            ocrHeadline = body.headline?.trim() ?? ''
          } else if (lower.endsWith('.pdf')) {
            sourceType = 'pdf'
            text = extractPdfText(buffer)
            if ((!text || looksGarbledPdfText(text)) && buffer.byteLength <= 8 * 1024 * 1024) {
              const response = await net.fetch(`${getWiserServerUrl()}/v1/study/ocr`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ imageBase64: base64, mediaType: 'application/pdf', fileName })
              })
              const body = (await response.json().catch(() => null)) as { title?: string; headline?: string; text?: string; error?: string | { message?: string } } | null
              if (response.ok && body?.text) {
                text = body.text
                ocrHeading = body.title?.trim() ?? ''
                ocrHeadline = body.headline?.trim() ?? ''
              }
            }
            if (!text) return { ok: false, error: 'Could not extract text from this PDF.' }
          } else if (lower.endsWith('.pptx')) {
            sourceType = 'slides'
            text = extractPptxText(buffer)
            if (!text) return { ok: false, error: 'No slide text found in this PowerPoint file.' }
          } else {
            sourceType = 'notes'
            text = buffer.toString('utf8')
          }
          const meta = ocrHeadline ? { heading: ocrHeading || title, headline: ocrHeadline } : await fetchStudyHeadline(text, title)
          const saved = knowledgeBase.add({ title: meta.heading, headline: meta.headline, sourceType, text })
          if (!saved) return { ok: false, error: 'File had no readable text.' }
          embedStudyMaterialInBackground(saved)
          log(`study material added (${sourceType}, ${saved.chunks.length} chunks): ${saved.title}`)
          return { ok: true, material: summarizeStudyMaterial(saved) }
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : 'Failed to parse file.' }
        }
      },
      ingestStudyUrl: async (url) => {
        try {
          const response = await net.fetch(`${getWiserServerUrl()}/v1/study/ingest-url`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url })
          })
          const body = (await response.json().catch(() => null)) as {
            title?: string
            text?: string
            sourceType?: 'webpage' | 'youtube'
            url?: string
            error?: string | { message?: string }
          } | null
          if (!response.ok || !body?.text) {
            const errMsg = typeof body?.error === 'string' ? body.error : body?.error?.message
            return { ok: false, error: errMsg ?? `Could not ingest URL (${response.status}).` }
          }
          const meta = await fetchStudyHeadline(body.text, body.title || url)
          const saved = knowledgeBase.add({
            title: meta.heading,
            headline: meta.headline,
            sourceType: body.sourceType ?? 'webpage',
            text: body.text,
            sourceUrl: body.url || url
          })
          if (!saved) return { ok: false, error: 'No readable text found at that URL.' }
          embedStudyMaterialInBackground(saved)
          log(`study URL added (${saved.sourceType}, ${saved.chunks.length} chunks): ${saved.title}`)
          return { ok: true, material: summarizeStudyMaterial(saved) }
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : 'Could not reach Wiser server.' }
        }
      },
      removeStudyMaterial: (id) => {
        knowledgeBase.remove(id)
        return knowledgeBase.list().map(summarizeStudyMaterial)
      },
      onStudyChanged: (listener) => knowledgeBase.onChange(listener),
      generateStudyQuiz: async (materialId) => {
        const material = knowledgeBase.list().find((m) => m.id === materialId)
        if (!material) return { ok: false, error: 'Study material not found.' }
        try {
          const weakConcepts = quizStore.snapshot().weakConcepts
          const response = await net.fetch(`${getWiserServerUrl()}/v1/study/quiz`, {
            method: 'POST',
            signal: AbortSignal.timeout(25_000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: material.title, text: material.text, weakConcepts })
          })
          const body = (await response.json().catch(() => null)) as {
            questions?: Array<{
              id: string
              difficulty: 'easy' | 'medium' | 'hard'
              kind: 'mcq' | 'short'
              prompt: string
              options?: string[]
              correctAnswer: string
              explanation: string
              concept: string
              prerequisite?: string
            }>
            error?: string | { message?: string }
          } | null
          if (!response.ok || !body?.questions?.length) {
            const msg = typeof body?.error === 'string' ? body.error : body?.error?.message
            return { ok: false, error: msg ?? 'Could not generate quiz.' }
          }
          return { ok: true, materialId: material.id, materialTitle: material.title, questions: body.questions }
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : 'Could not reach Wiser server.' }
        }
      },
      submitStudyQuiz: async (input) => {
        const score = input.answers.filter((a) => a.isCorrect).length
        const fallbackWeak = Array.from(new Set(input.answers.filter((a) => !a.isCorrect).map((a) => a.concept).filter(Boolean)))
        const fallbackPrereqs = Array.from(new Set(input.answers.filter((a) => !a.isCorrect).map((a) => a.prerequisite || '').filter(Boolean)))
        let weakConcepts = fallbackWeak
        let missingPrerequisites = fallbackPrereqs
        let gapSummary =
          score === input.answers.length
            ? `Strong mastery of "${input.materialTitle}" across tested difficulty levels.`
            : `Missed ${input.answers.length - score} of ${input.answers.length} questions, pointing to gaps in ${fallbackWeak.join(', ') || input.materialTitle}.`
        let revisionRecommendations =
          score === input.answers.length
            ? [`You're ready for harder application problems on "${input.materialTitle}".`]
            : [`Review ${fallbackWeak.join(', ') || input.materialTitle} in Study Vault.`]

        try {
          const response = await net.fetch(`${getWiserServerUrl()}/v1/study/quiz-analyze`, {
            method: 'POST',
            signal: AbortSignal.timeout(12_000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ materialTitle: input.materialTitle, answers: input.answers })
          })
          if (response.ok) {
            const analyzed = (await response.json().catch(() => null)) as {
              weakConcepts?: string[]
              missingPrerequisites?: string[]
              gapSummary?: string
              revisionRecommendations?: string[]
            } | null
            if (analyzed?.weakConcepts) weakConcepts = analyzed.weakConcepts
            if (analyzed?.missingPrerequisites) missingPrerequisites = analyzed.missingPrerequisites
            if (analyzed?.gapSummary) gapSummary = analyzed.gapSummary
            if (analyzed?.revisionRecommendations?.length) revisionRecommendations = analyzed.revisionRecommendations
          }
        } catch {
          // use deterministic fallback analysis
        }

        const result = {
          materialId: input.materialId,
          materialTitle: input.materialTitle,
          score,
          total: input.answers.length,
          peakDifficulty: input.peakDifficulty,
          weakConcepts,
          missingPrerequisites,
          gapSummary,
          revisionRecommendations,
          completedAt: Date.now()
        }
        quizStore.recordAttempt(result, input.answers)
        log(`study quiz completed (${score}/${input.answers.length}, peak ${input.peakDifficulty}) for "${input.materialTitle}"`)
        return result
      },
      listQuizInsights: async () => quizStore.snapshot()
    }
  )
  openHubWindow = () => dashboardWindow.show(false)
  // Opening Wiser again (its Start menu or desktop shortcut, or Applications) opens the Hub. It has no window of its own, and
  // on Windows its tray icon sits behind the ^ arrow, so without this a second launch would look like nothing happened.
  app.on('second-instance', () => dashboardWindow.show(false))

  tray = new Tray(createTrayIcon())
  tray.setToolTip('Wiser')
  // On Windows the tray menu opens only on a right-click, so a plain click on the icon did nothing at all: it opens the Hub.
  // (On a Mac the menu bar icon opens its menu by itself.)
  if (process.platform !== 'darwin') tray.on('click', () => dashboardWindow.show(false))

  const quitWiser = (): void => {
    pushToTalkMonitor.stop()
    overlayWindowManager.destroyAllOverlays()
    app.quit()
  }

  /**
   * Reminders macOS didn't show as notifications, waiting in the menu-bar menu until picked (newest first, a few at
   * most). Picked, one opens and leaves the menu. Nothing of them is put on screen unasked.
   */
  let waitingNotices: Array<{ title: string; open: () => void }> = []
  setUnseenNoticeKeeper(({ title, open }) => {
    const notice = {
      title,
      open: () => {
        waitingNotices = waitingNotices.filter((waiting) => waiting !== notice)
        refreshTrayMenu()
        open()
      }
    }
    waitingNotices = [notice, ...waitingNotices].slice(0, MAX_WAITING_NOTICES)
    refreshTrayMenu()
  })

  // Wiser Pro and the signed-in account: what the menu and Settings say, asked of the server now and whenever the plan
  // changes (src/main/upgrade.ts).
  onPlanChange(() => {
    refreshTrayMenu()
    dashboardWindow.refresh()
  })
  void refreshPlan()
  const refreshTrayMenu = (): void => {
    tray?.setContextMenu(
      buildTrayMenu(
        {
          hasAccessibilityPermission: hasAccessibilityPermission(false),
          hasScreenRecordingPermission: hasScreenRecordingPermission(),
          lastCaptureSummary
        },
        () => onboardingWindow.show(),
        () => voiceWindow.send({ type: 'stop-speaking' }),
        quitWiser,
        {
          current: readVoicePreference(),
          onChoose: (voice) => {
            saveVoicePreference(voice)
            log(`voice set to ${voice}`)
            refreshTrayMenu()
          }
        },
        {
          texts: recentDictations,
          onCopy: (text) => {
            clipboard.writeText(text)
            log(`copied a recent dictation (${text.length} characters)`)
          },
          unheardCount: unheardPhrases.length,
          onWriteDownMissed: () => void retryUnheardPhrases()
        },
        () => tourWindow.show(),
        {
          todaysCards: cardHistory.today(),
          onShowCard: (card) => {
            log(`showing a ${card.kind} card from the shelf`)
            overlayWindowManager.showAnswerCard(card)
          },
          onClearCards: () => {
            cardHistory.clear()
            refreshTrayMenu()
          },
          buddyOpacity: readBuddyOpacity(),
          onChooseBuddyOpacity: (opacity) => {
            saveBuddyOpacity(opacity)
            overlayWindowManager.setBuddyOpacity(opacity)
            refreshTrayMenu()
          },
          motion: readMotionPreference(),
          onChooseMotion: (motion) => {
            saveMotionPreference(motion)
            log(`motion set to ${motion}`)
            overlayWindowManager.setMotionPreference(motion)
            refreshTrayMenu()
          },
          onOpenHistory: () => dashboardWindow.show(false),
          onOpenSettings: () => dashboardWindow.show(true),
          onOpenScrapbook: () => dashboardWindow.showScrapbook(),
          onOpenProjects: () => void shell.openPath(scrapVault.getProjectsDirectory()),
          isKeepingHistory: activityLog.isKeeping(),
          onToggleKeepingHistory: () => {
            activityLog.setKeeping(!activityLog.isKeeping())
            log(`history ${activityLog.isKeeping() ? 'on' : 'off'}`)
            refreshTrayMenu()
          },
          askShortcutLabel: ASK_SHORTCUT_LABEL,
          waitingNotices,
          usageLabel: usageLabelFor(questionUsage),
          proLabel: proLabelFor(currentPlan()),
          canBuyPro: canBuyPro(),
          account: canSignIn() ? { signedInAs: currentPlan()?.account ? (currentPlan()!.account!.email ?? currentPlan()!.account!.name ?? 'your account') : null, onSignIn: () => void openSignIn(log) } : null,
          onUpgrade: () => void openUpgrade(log),
          updateLabel: updateCheck.available() ? `Wiser ${updateCheck.available()!.version} is out: download…` : null,
          onOpenUpdate: openUpdatePage,
          onAskSilently: () => openAskPill()
        }
      )
    )
  }

  overlayWindowManager.createOverlaysForAllDisplays()
  const rebuildOverlays = (): void => overlayWindowManager.createOverlaysForAllDisplays()
  screen.on('display-added', rebuildOverlays)
  screen.on('display-removed', rebuildOverlays)
  screen.on('display-metrics-changed', rebuildOverlays)

  encoderWindow.create()
  voiceWindow.create((contents) => onboardingWindow.isOwnWindow(contents))
  voiceWindow.send({ type: 'microphone-changed', deviceId: readMicrophonePreference() })

  pushToTalkMonitor.onRawKeyEvent = (description) => log(description)

  pushToTalkMonitor.on('press', () => {
    log('push-to-talk pressed')
    dictationController.stopHandsFree()
    // Wake the buddy on the keypress itself (local, instant); the voice window refines the mood.
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'waking', caption: null })
    voiceWindow.send({ type: 'push-to-talk-down' })
    // A new question: the last answer's marks are stale, and the next ones need a listener.
    overlayWindowManager.clearScreenMarks()
    speechTimeline.startAnswer()
    humanTypist.cancel()
    screenActions.cancel()
    screenMarksChannel.open()
    // While the keys are held they can draw round what they're asking about (clicks are caught by the pen, not the app underneath).
    circleEpoch += 1
    isCircleOwed = false
    circleWork = Promise.resolve()
    silentCircle = null
    latestCircledVisual = null
    isSilentPenArmed = false
    overlayWindowManager.setDrawing(true)
    watchTheCursor()
    // A press with no "stroke started" after it in the log means the overlay never got the mouse.
    log('pen: armed')

    // Capture at press time: that's what the user is looking at when they start asking.
    // Uploaded right away so it's on the server before the question arrives.
    // Tiny request first, so it lands before the question even on a slow connection.
    const { name, use, memories } = readProfile()
    // A walkthrough going on comes with the question ("what now?", "I can't find it", "just do it").
    walkthrough.onQuestion()
    const studyVaultIndex = studyVaultIndexSummary()
    const buddyContext = {
      buddy: readBuddyPreference(),
      name,
      use,
      memories,
      scraps: scrapStore.summaries(),
      scrapCount: scrapStore.count(),
      dictations: dictationsForQuestion(),
      ...conversationCountForQuestion(),
      ...walkthroughForQuestion(),
      ...tutorModeForQuestion(),
      ...quizHistoryForQuestion(),
      ...(studyVaultIndex.length ? { studyVaultIndex } : {})
    }
    // Which app this belongs to, read now, before they can switch away.
    const anchorTaken = captureAnchor()
    watchFrontApp()
    const screenshotPendingMarked = markScreenshotPending(wiserDeviceId, readVoicePreference(), buddyContext, CAPTURE_PARTS).catch((error: unknown) =>
      log(`screen pending mark failed: ${error instanceof Error ? error.message : String(error)}`)
    )
    pressPending = screenshotPendingMarked
    pressUpload = sendScreenToServer('press', true, screenshotPendingMarked)
    // sendScreenToServer has just started the press's capture (pressCapture); the map is built from that same picture.
    void buildScreenMapFor('press', anchorTaken, pressCapture, screenshotPendingMarked)
    void sendWindowContext(anchorTaken, screenshotPendingMarked)
  })

  // ---------- Silent mode: type a question instead of saying it ----------

  /** The app in front when the pill opened: the question belongs to it, and the keyboard goes back to it. */
  let pillAnchor: Promise<TargetAnchor | null> = Promise.resolve(null)
  const askWindow = new AskWindow(
    (question) => void askTyped(question),
    () => {
      log('ask pill closed')
      putAwayPen()
    },
    (armed) => armPen(armed),
    log
  )

  /** The pill's pen: arms the overlay for one stroke (its ring stays on screen until the answer starts). */
  const armPen = (armed: boolean): void => {
    isSilentPenArmed = armed
    if (armed || silentCircle) overlayWindowManager.clearScreenMarks()
    silentCircle = null
    overlayWindowManager.setDrawing(armed, true)
    askWindow.sendPenState({ armed, hasCircle: false })
  }
  const putAwayPen = (): void => {
    if (!isSilentPenArmed && !silentCircle) return
    isSilentPenArmed = false
    silentCircle = null
    overlayWindowManager.setDrawing(false)
    stopWatchingTheCursor()
    overlayWindowManager.clearScreenMarks()
  }

  const openAskPill = (): void => {
    if (askWindow.isOpen()) {
      askWindow.hide()
      return
    }
    // Nothing is captured yet: they may scroll or switch tabs while typing, so Wiser looks when they press Enter.
    // Which app it's for is read now, before the pill opens on top of it.
    screenMarksChannel.open()
    silentCircle = null
    isSilentPenArmed = false
    pillAnchor = captureAnchor()
    // A card still on screen: the pill offers a follow-up on it ("make it case-insensitive", "explain step 2").
    const followUpCard = lastShownCard && Date.now() - lastShownCard.at < FOLLOW_UP_WINDOW_MS ? lastShownCard.card : null
    askWindow.show({ buddy: readBuddyPreference(), name: readProfile().name, followUpTitle: followUpCard?.title ?? null })
  }

  // ---------- Plan, approve, do ----------
  // A bigger task comes back as a plan card (propose_plan). Go runs it as a silent answer with more room,
  // ticking each step off as Wiser confirms it on the screen. Stop on the card ends it, as does a click they cancel.
  type PlanCard = Extract<AnswerCard, { kind: 'plan' }>
  let runningPlan: { card: PlanCard; runId: string } | null = null
  const updatePlan = (changes: Partial<PlanCard>): void => {
    if (!runningPlan) return
    runningPlan.card = { ...runningPlan.card, ...changes }
    showAndKeepCard(runningPlan.card)
  }
  const stopPlan = (result: string): void => {
    if (!runningPlan) return
    log('plan stopped')
    humanTypist.cancel()
    screenActions.cancel()
    // The rest of this answer's steps, still on their way, are ignored.
    currentAnswerId = null
    updatePlan({ state: 'stopped', isLive: false, result })
    runningPlan = null
  }
  const runPlan = async (card: PlanCard): Promise<void> => {
    if (runningPlan) return
    const runId = randomUUID()
    log(`plan: doing ${card.steps.length} steps`)
    runningPlan = { card: { ...card, id: card.id ?? `plan-${runId}`, state: 'running', done: 0, isLive: true, result: undefined }, runId }
    showAndKeepCard(runningPlan.card)
    await askTyped(`Go: do the plan "${card.title}" now.`, { title: card.title, steps: card.steps })
  }

  const askTyped = async (question: string, plan?: { title: string; steps: string[] }): Promise<void> => {
    log(plan ? 'plan: started' : `typed question (${question.length} characters)`)
    if (!plan) {
      const quickReply = handleLocalQuickCommand(question)
      if (quickReply) {
        if (hideErrorTimer) clearTimeout(hideErrorTimer)
        overlayWindowManager.showContent({ kind: 'buddy', tone: 'ready', caption: quickReply })
        hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), 3_000)
        return
      }
    }
    const planRunId = runningPlan?.runId
    // Hand the keyboard back to the app they were in, so typing and shortcuts land there. A plan starts in the app in front now.
    const anchorTaken = plan ? captureAnchor() : pillAnchor
    const anchor = await anchorTaken
    if (anchor && /^[\w.-]+$/.test(anchor.bundleId)) execFile('open', ['-b', anchor.bundleId], { timeout: 3_000 }, () => {})
    watchFrontApp()
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    const followUpCard = !plan && lastShownCard && Date.now() - lastShownCard.at < FOLLOW_UP_WINDOW_MS ? lastShownCard.card : null
    // A follow-up on a card from another app ("fix line 4" on VS Code's card, asked from Chrome) works on that
    // app's window and file, read again now; its changes go to the file on disk, so they don't wait for a switch.
    const cardAnchor =
      followUpCard?.source && lastAnswerAnchor?.bundleId === followUpCard.source.bundleId && anchor?.bundleId !== followUpCard.source.bundleId ? lastAnswerAnchor : null
    if (cardAnchor) log(`follow-up on a card from ${cardAnchor.appName}: working on its window`)
    // As at a key press, but now, on Enter: the screen as it is after any scrolling, the pill itself left out of it.
    // The ring they drew stays (it goes when the answer starts).
    const circled = silentCircle
    silentCircle = null
    isSilentPenArmed = false
    overlayWindowManager.setDrawing(false)
    stopWatchingTheCursor()
    circleEpoch += 1
    isCircleOwed = false
    if (!circled) overlayWindowManager.clearScreenMarks()
    speechTimeline.startAnswer()
    humanTypist.cancel()
    screenActions.cancel()
    const { name, use, memories } = readProfile()
    const studySnippets = await retrieveStudySnippets(question, { limit: 4 })
    const studyVaultIndex = studySnippets.length ? [] : studyVaultIndexSummary()
    const screenshotPendingMarked = markScreenshotPending(
      wiserDeviceId,
      readVoicePreference(),
      {
        buddy: readBuddyPreference(),
        name,
        use,
        memories,
        scraps: scrapStore.summaries(),
        scrapCount: scrapStore.count(),
        dictations: dictationsForQuestion(),
        ...conversationCountForQuestion(),
        ...recentQuestionsForQuestion(question),
        ...walkthroughForQuestion(),
        ...tutorModeForQuestion(),
        ...quizHistoryForQuestion(),
        ...(studySnippets.length ? { studySnippets } : {}),
        ...(studyVaultIndex.length ? { studyVaultIndex } : {})
      },
      CAPTURE_PARTS
    ).catch(
      (error: unknown) => log(`screen pending mark failed: ${error instanceof Error ? error.message : String(error)}`)
    )
    pressPending = screenshotPendingMarked
    pressUpload = sendScreenToServer('press', true, screenshotPendingMarked, circled?.displayId)
    void sendWindowContext(cardAnchor ? Promise.resolve(cardAnchor) : anchorTaken, screenshotPendingMarked)
    await screenshotPendingMarked
    if (circled) {
      // The server holds the question until the crop of what they circled arrives, which can take as long as the capture.
      isCircleOwed = true
      await expectCircle(wiserDeviceId).catch((error: unknown) => log(`circle expectation not sent: ${error instanceof Error ? error.message : String(error)}`))
      const epoch = circleEpoch
      void sendCircledCrop(circled.area, circled.displayId)
        .then(() => void (isCircleOwed = false))
        .catch(async (error: unknown) => {
          log(`circled area not sent: ${error instanceof Error ? error.message : String(error)}`)
          if (epoch === circleEpoch) await dropCircle()
        })
    }
    isTypedQuestionPending = true
    const cardsBefore = cardsShown
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'thinking', caption: null })
    const answer = await askTypedQuestion(wiserDeviceId, question, followUpCard, plan)
    isTypedQuestionPending = false
    if (plan) {
      // Stopped in the meantime (or another plan started): that card already says so.
      if (!runningPlan || runningPlan.runId !== planRunId) return
      overlayWindowManager.showContent({ kind: 'idle' })
      const words = 'error' in answer ? (limitReachedLine(answer.error.code) ?? "Couldn't reach Wiser, so it stopped.") : answer.answer.trim()
      log(`plan: finished, ${runningPlan.card.done} of ${runningPlan.card.steps.length} steps ticked`)
      updatePlan({ state: 'error' in answer ? 'stopped' : 'done', isLive: false, result: words || undefined })
      runningPlan = null
      return
    }
    if ('error' in answer) {
      log(`typed question failed: ${answer.error.code}: ${answer.error.message}`)
      // A limit shows its own card (onQuestionUsage); anything else is a short error on the buddy.
      if (limitReachedLine(answer.error.code)) overlayWindowManager.showContent({ kind: 'idle' })
      else showActionError("Couldn't get an answer. Try again")
      return
    }
    // A card may land just after the answer's text: give it a moment before showing the words on their own.
    await new Promise((resolve) => setTimeout(resolve, TYPED_CARD_GRACE_MS))
    const words = answer.answer.trim()
    // It started a walkthrough: the step's line rides on the buddy, and no card opens over the control it lit.
    if (walkthrough.isActive() && cardsShown === cardsBefore) {
      overlayWindowManager.showContent({ kind: 'buddy', tone: 'ready', caption: words ? (words.length > 90 ? `${words.slice(0, 87)}…` : words) : null })
      hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), TYPED_GIST_VISIBLE_MS)
      return
    }
    if (cardsShown === cardsBefore && words) {
      showAndKeepCard({ kind: 'reply', title: question.length > 60 ? `${question.slice(0, 57)}…` : question, text: words })
      overlayWindowManager.showContent({ kind: 'idle' })
      return
    }
    // A card says the rest: the gist rides on the buddy for a moment.
    overlayWindowManager.showContent({ kind: 'buddy', tone: 'ready', caption: words ? (words.length > 90 ? `${words.slice(0, 87)}…` : words) : null })
    hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), TYPED_GIST_VISIBLE_MS)
  }

  if (globalShortcut.register(ASK_SHORTCUT, openAskPill)) log(`silent questions on ${ASK_SHORTCUT_LABEL}`)
  else log(`could not register ${ASK_SHORTCUT_LABEL} for silent questions (another app has it); use the tray's "Ask silently…"`)

  const CAPSULE_SHORTCUT = 'Alt+C'
  const CAPSULE_SHORTCUT_LABEL = '⌥C'

  const captureProjectMilestone = async (): Promise<void> => {
    try {
      const anchor = await captureAnchor()
      if (!anchor) {
        log('capsule: no active window to capture from')
        showAndKeepCard({
          kind: 'reply',
          title: 'No Active Window',
          text: 'Wiser could not identify the frontmost window to capture milestone from.'
        })
        return
      }
      const truth = await readGroundTruth(anchor, log, true)
      let windowText = truth?.text || ''
      if (!windowText.trim()) {
        const daemonRead = await daemonClient.readFocusedText().catch(() => null)
        if (daemonRead?.text) windowText = daemonRead.text
      }
      const appName = anchor.appName || 'Active Window'
      const windowTitle = anchor.windowTitle || null

      const extracted = extractCapsuleFromText(windowText, appName, windowTitle)
      const existing = await projectCapsuleStore.get(extracted.projectId)
      const merged = mergeCapsule(existing, extracted)
      const saved = await projectCapsuleStore.save(merged)

      const mirrorResult = scrapVault.mirrorCapsuleToMarkdown(saved)

      log(`capsule: captured "${saved.projectName}" (${saved.architecture.keyDecisions.length} decisions, task: ${saved.activeState.currentTask ? 'yes' : 'none'})`)

      const stackLine = saved.architecture.stack ? `📦 Stack: ${saved.architecture.stack}\n` : ''
      const taskLine = saved.activeState.currentTask ? `🎯 Current Task: ${saved.activeState.currentTask}\n` : ''
      const decisionsList = saved.architecture.keyDecisions.length > 0
        ? `\nKey Decisions:\n${saved.architecture.keyDecisions.slice(-3).map((d) => `• ${d.topic}: ${d.decision}`).join('\n')}`
        : '\nState & context captured from active window.'
      const fileNotice = mirrorResult?.path ? `\n\n📄 Mirrored to ~/Documents/Wiser/Projects/${saved.projectName}.md` : ''

      showAndKeepCard({
        kind: 'reply',
        title: `💡 Captured [${saved.projectName}] Milestone`,
        text: `${stackLine}${taskLine}${decisionsList}${fileNotice}`
      })

      overlayWindowManager.showContent({
        kind: 'buddy',
        tone: 'ready',
        caption: `Captured [${saved.projectName}] Capsule`
      })
      voiceWindow.send({ type: 'play-cue', cue: 'card' })
      if (hideErrorTimer) clearTimeout(hideErrorTimer)
      hideErrorTimer = setTimeout(() => overlayWindowManager.showContent({ kind: 'idle' }), 3000)
    } catch (error) {
      log(`capsule: capture failed: ${error instanceof Error ? error.message : String(error)}`)
      showAndKeepCard({
        kind: 'reply',
        title: 'Capsule Capture Failed',
        text: `Error capturing milestone capsule: ${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  if (globalShortcut.register(CAPSULE_SHORTCUT, () => void captureProjectMilestone())) {
    log(`project milestone capture on ${CAPSULE_SHORTCUT_LABEL}`)
  } else {
    log(`could not register ${CAPSULE_SHORTCUT_LABEL} for project capsule capture`)
  }
  app.on('will-quit', () => {
    contextInjectionWiring?.dispose()
    globalShortcut.unregisterAll()
  })

  pushToTalkMonitor.on('release', () => {
    log('push-to-talk released')
    // The pen is put away (a stroke in progress ends where it is) and clicks reach the app underneath again.
    overlayWindowManager.setDrawing(false)
    stopWatchingTheCursor()
    voiceWindow.send({ type: 'push-to-talk-up' })
    void contextInjectionWiring?.evaluateFocus()
  })

  // Before the hold is confirmed, so the first syllable is already being recorded when it is.
  pushToTalkMonitor.on('dictation-arm', () => {
    if (process.platform === 'win32') {
      void frontBundleId().then((front) => {
        if (front) frontApp = front
      })
    }
    dictationController.armed()
  })
  pushToTalkMonitor.on('dictation-disarm', () => dictationController.disarmed())
  pushToTalkMonitor.on('dictation-start', () => {
    if (process.platform === 'win32') {
      void frontBundleId().then((front) => {
        if (front) frontApp = front
      })
    }
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    dictationController.holdStarted()
  })
  pushToTalkMonitor.on('dictation-end', () => dictationController.holdEnded())
  pushToTalkMonitor.on('dictation-cancel', () => dictationController.holdCancelled())
  pushToTalkMonitor.on('dictation-tap', () => {
    if (hideErrorTimer) clearTimeout(hideErrorTimer)
    dictationController.tapped()
  })

  pushToTalkMonitor.on('cancel', () => {
    log('push-to-talk cancelled (combo was part of another shortcut)')
    overlayWindowManager.setDrawing(false)
    stopWatchingTheCursor()
    voiceWindow.send({ type: 'push-to-talk-up' })
  })

  if (process.env['WISER_VOICE_SELF_TEST'] === '1') runVoiceSelfTest(voiceWindow)
  if (process.env['WISER_BUDDY_DEMO'] === '1') runBuddyDemo(overlayWindowManager)
  // Opens the tour at launch (recording the demo video, or trying the tour again).
  if (process.env['WISER_TOUR'] === '1') tourWindow.show()

  refreshTrayMenu()
  // While setup isn't done, the welcome window asks for each permission at the
  // step that explains it, instead of a pile of system prompts at launch.
  const isOnboarding = OnboardingWindow.isNeeded()
  log(`[wiser] isOnboarding=${isOnboarding}`)
  if (isOnboarding) {
    log('[wiser] showing onboarding window')
    onboardingWindow.show()
  } else {
    log('[wiser] showing dashboard window')
    dashboardWindow.show(false)
  }
  pushToTalkMonitor.setHotkeys(readHotkeyPreference())
  startPushToTalkWhenPermitted(pushToTalkMonitor, refreshTrayMenu, !isOnboarding)
  if (!isOnboarding) {
    void ensureMicrophoneAccess().then((isMicrophoneAllowed) => log(`microphone ${isMicrophoneAllowed ? 'allowed' : 'denied'}`))
  }
}

/**
 * Development: simulates one push-to-talk question without touching the
 * keyboard (hold 8s, release, wait for the answer, quit).
 */
function runVoiceSelfTest(voiceWindow: VoiceWindow): void {
  log('voice self-test: starting in 3s')
  setTimeout(() => voiceWindow.send({ type: 'push-to-talk-down' }), 3000)
  setTimeout(() => voiceWindow.send({ type: 'push-to-talk-up' }), 11000)
  setTimeout(() => app.quit(), 25000)
}

/**
 * Development: plays every buddy mood with a simulated voice, no call and no
 * keyboard, for checking motion (and recording it). Loops until quit.
 */
function runBuddyDemo(overlayWindowManager: OverlayWindowManager): void {
  const demoSteps: Array<{ content: CursorOverlayContent; durationMs: number; voice?: 'user' | 'agent' }> = [
    { content: { kind: 'buddy', tone: 'waking', caption: 'keep holding…' }, durationMs: 1500 },
    { content: { kind: 'buddy', tone: 'listening', caption: 'speak now' }, durationMs: 3000, voice: 'user' },
    { content: { kind: 'buddy', tone: 'thinking', caption: null }, durationMs: 2000 },
    { content: { kind: 'buddy', tone: 'speaking', caption: null }, durationMs: 5000, voice: 'agent' },
    { content: { kind: 'buddy', tone: 'error', caption: "couldn't reach Wiser, check your internet" }, durationMs: 2000 },
    { content: { kind: 'idle' }, durationMs: 1500 }
  ]
  let stepIndex = 0
  let simulatedVoice: 'user' | 'agent' | undefined
  const demoStartedAt = Date.now()

  // Syllable-like loudness: a fast flutter under a slower phrase envelope.
  setInterval(() => {
    if (!simulatedVoice) return
    const seconds = (Date.now() - demoStartedAt) / 1000
    const phrase = Math.max(0, Math.sin(seconds * 2.3))
    const syllables = 0.5 + 0.5 * Math.sin(seconds * 17) * Math.sin(seconds * 6.1)
    overlayWindowManager.sendVoiceLevel({ source: simulatedVoice, level: 0.004 + 0.12 * phrase * syllables })
  }, 33)

  const playNextStep = (): void => {
    const step = demoSteps[stepIndex % demoSteps.length]!
    const cursorPoint = screen.getCursorScreenPoint()
    log(`buddy demo: ${step.content.kind === 'buddy' ? step.content.tone : 'idle'} at cursor ${cursorPoint.x},${cursorPoint.y}`)
    simulatedVoice = step.voice
    overlayWindowManager.showContent(step.content)
    if (step.content.kind === 'buddy' && step.content.tone === 'speaking') showDemoScreenMarks(overlayWindowManager, cursorPoint)
    if (step.content.kind === 'idle') overlayWindowManager.clearScreenMarks()
    stepIndex += 1
    setTimeout(playNextStep, step.durationMs)
  }
  setTimeout(playNextStep, 1000)
}

/** One of each pen stroke near the cursor, as if the AI had marked things there. */
function showDemoScreenMarks(overlayWindowManager: OverlayWindowManager, cursorPoint: Electron.Point): void {
  const display = screen.getDisplayNearestPoint(cursorPoint)
  const toFractionBox = (offsetX: number, offsetY: number, width: number, height: number): ScreenMark['box'] => {
    const left = (cursorPoint.x - display.bounds.x + offsetX) / display.bounds.width
    const top = (cursorPoint.y - display.bounds.y + offsetY) / display.bounds.height
    return { left, top, right: left + width / display.bounds.width, bottom: top + height / display.bounds.height }
  }
  overlayWindowManager.clearScreenMarks()
  const demoMarks: Array<Omit<ScreenMark, 'spokenCharsBefore'>> = [
    { index: 1, kind: 'circle', label: 'Q15', box: toFractionBox(220, -150, 120, 40) },
    { index: 2, kind: 'underline', label: '', box: toFractionBox(160, 40, 260, 30) },
    { index: 3, kind: 'note', label: 'x = 1, 3', box: toFractionBox(160, 40, 260, 30) },
    { index: 4, kind: 'arrow', label: 'yahan lagao', box: toFractionBox(220, 120, 90, 32) }
  ]
  demoMarks.forEach((mark, markIndex) => {
    setTimeout(() => overlayWindowManager.showScreenMark(display.id, { ...mark, spokenCharsBefore: 0 }), 300 + markIndex * 800)
  })
}

/** "Code · auth.ts", "Google Chrome · Issue #402": the app, and what the window shows. */
function anchorLabel(anchor: TargetAnchor): string {
  const what = anchor.documentPath ? basename(anchor.documentPath) : anchor.windowTitle?.split(/\s+[—–-]\s+/)[0]?.replace(/^[●•*]\s*/, '')
  return what && what !== anchor.appName ? `${anchor.appName} · ${what.slice(0, 40)}` : anchor.appName
}

/**
 * The keyboard hook fails to start on macOS until Accessibility is granted, so
 * prompt once and poll until the user flips the switch in System Settings.
 */
function startPushToTalkWhenPermitted(
  pushToTalkMonitor: PushToTalkMonitor,
  refreshTrayMenu: () => void,
  shouldPromptForAccessibility: boolean
): void {
  const startMonitor = (): void => {
    try {
      pushToTalkMonitor.start()
      log('push-to-talk ready')
    } catch (error) {
      log(`could not start keyboard hook: ${error instanceof Error ? error.message : String(error)}`)
    }
    refreshTrayMenu()
  }

  if (hasAccessibilityPermission(shouldPromptForAccessibility)) {
    startMonitor()
    return
  }

  log('waiting for Accessibility permission')
  const accessibilityPollTimer = setInterval(() => {
    if (!hasAccessibilityPermission(false)) return
    clearInterval(accessibilityPollTimer)
    startMonitor()
  }, ACCESSIBILITY_POLL_INTERVAL_MS)
}

// Keep running in the tray when overlay windows are closed or rebuilt.
app.on('window-all-closed', () => {})
