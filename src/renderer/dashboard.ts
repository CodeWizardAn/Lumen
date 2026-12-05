import './theme'
import './cards.css'
import './dashboard.css'
import { CARD_KIND_NAMES, cardPlainText, groupByDay, matchesFilter, matchesSearch, threadOf, threadsOf, wordCount, type ActivityEntry, type ActivityFilter } from '../shared/activity'
import { conversationTitle } from '../shared/conversations'
import type {
  AnswerCard,
  DashboardSettings,
  DashboardSettingsPatch,
  DashboardSnapshot,
  ProfileUse,
  QuizDifficulty,
  QuizInsightsSnapshot,
  ScrapsSnapshot,
  StudyMaterialSummary,
  StudyQuizAnswerRecord,
  StudyQuizGapAnalysis,
  StudyQuizQuestion,
  ThemePreference,
  WiserDashboardBridge
} from '../shared/ipc'
import { linkSite, matchesScrapSearch, SCRAP_CATEGORIES, SCRAP_CATEGORY_META, scrapSignature, type ScrapCategory, type ScrapItem } from '../shared/scraps'
import { ENGLISH_VOICES } from '../shared/voices'
import { buddyById } from './buddies'
import { voicePill } from './voicePill'
import { attachCodeCopyHandler, element, escapeHtml, icon, KIND_LOOKS, referenceLine, renderCardBody, renderRichText } from './cardBodies'
import { bindHoldToConfirm } from './holdToConfirm'
import { setMotionPreference } from './motion'
import { collageLook } from '../shared/collage'
import { parseStep, type Step, type StepKind } from '../shared/activitySteps'
import { shortcutCaps } from '../shared/keycaps'
import { clearPinboards, pinboard, type PinboardOptions } from './masonry'
import { MAX_SPOKEN_LANGUAGES, SPOKEN_LANGUAGE_OPTIONS, toggleSpokenLanguage } from '../shared/spokenLanguages'
import { MAX_CUSTOM_WORDS, normalizeCustomWords } from '../shared/customWords'
import { MAX_SHORTCUT_SAY_LENGTH, MAX_SHORTCUT_WRITE_LENGTH, MAX_SPOKEN_SHORTCUTS, normalizeSpokenShortcuts, type SpokenShortcut } from '../shared/spokenShortcuts'
import { playPaperCrumple } from './paperCrumple'
import { createFlipCard } from './flipCard'

declare global {
  interface Window {
    wiserDashboard: WiserDashboardBridge
  }
}

/**
 * The Wiser Hub: searchable activity grouped by day, plus a centered <dialog>
 * Settings sheet for profile, voice, shortcuts, overlay restraint and privacy.
 */

const bridge = window.wiserDashboard

document.documentElement.dataset['platform'] = /Mac|Macintosh/i.test(navigator.userAgent) ? 'mac' : /Win/i.test(navigator.userAgent) ? 'win' : 'other'

const navElement = document.getElementById('nav') as HTMLElement
const bannerElement = document.getElementById('banner') as HTMLElement
const listElement = document.getElementById('list') as HTMLElement
const scrollElement = document.getElementById('scroll') as HTMLElement
const searchInput = document.getElementById('search') as HTMLInputElement
const searchClear = document.getElementById('search-clear') as HTMLButtonElement | null
const searchCount = document.getElementById('search-count') as HTMLElement | null
const keepingInput = document.getElementById('keeping') as HTMLInputElement
const keepingNote = document.getElementById('keeping-note') as HTMLElement
const tutorModeInput = document.getElementById('tutor-mode') as HTMLInputElement | null
const tutorModeNote = document.getElementById('tutor-mode-note') as HTMLElement | null
const sheetElement = document.getElementById('sheet') as HTMLElement
const pageTitle = document.getElementById('page-title') as HTMLElement
const pageNote = document.getElementById('page-note') as HTMLElement
const shortcutsElement = document.getElementById('shortcuts') as HTMLElement
const avatarInitial = document.getElementById('avatar-initial') as HTMLElement
const openSettingsButton = document.getElementById('open-settings') as HTMLButtonElement
const barSettingsButton = document.getElementById('bar-settings') as HTMLButtonElement
const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement
const settingsNav = document.getElementById('settings-nav') as HTMLElement
const settingsTitle = document.getElementById('settings-title') as HTMLElement
const settingsContent = document.getElementById('settings-content') as HTMLElement

const shellElement = document.getElementById('shell') as HTMLElement | null
const sidebarToggle = document.getElementById('sidebar-toggle') as HTMLButtonElement | null
const themeToggle = document.getElementById('theme-toggle') as HTMLButtonElement | null

const SIDEBAR_COLLAPSED_KEY = 'wiser_sidebar_collapsed'

let onSidebarToggled: ((collapsed: boolean) => void) | null = null

function setSidebarCollapsed(collapsed: boolean): void {
  if (!shellElement) return
  shellElement.classList.toggle('is-collapsed', collapsed)
  sidebarToggle?.setAttribute('aria-expanded', String(!collapsed))
  onSidebarToggled?.(collapsed)
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage errors.
  }
}

try {
  if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
    setSidebarCollapsed(true)
  }
} catch {
  // Ignore storage errors.
}

type SettingsSection = 'general' | 'dictation' | 'voice' | 'privacy'

const isMac = /Mac/i.test(navigator.platform)
const isWin = /Win/i.test(navigator.platform)
const DEVICE_NAME = isMac ? 'Mac' : isWin ? 'Windows PC' : 'device'
const PLATFORM_NATIVE_LABEL = isMac ? 'Wiser · Mac Native' : isWin ? 'Wiser · Windows' : 'Wiser'
document.documentElement.dataset['platform'] = isMac ? 'mac' : isWin ? 'win' : 'other'
const settingsLocalBadge = document.getElementById('settings-local-badge')
if (settingsLocalBadge) settingsLocalBadge.textContent = `Kept on this ${DEVICE_NAME}`
const settingsVersionLabel = document.getElementById('settings-version-label')
if (settingsVersionLabel) settingsVersionLabel.textContent = PLATFORM_NATIVE_LABEL
const LONG_ANSWER_CHARACTERS = 300

let snapshot: DashboardSnapshot = { entries: [], keeping: true }
let scrapsSnapshot: ScrapsSnapshot = { scraps: [], thread: null, buddy: null, userName: null }
let studyMaterials: StudyMaterialSummary[] = []
let studyStatus: { kind: 'info' | 'error'; text: string } | null = null
let isStudyBusy = false
interface StudyWorkspaceState {
  materialId: string
  materialTitle: string
  dateStr: string
  headline: string
  preview: string
  threadId: string | null
  chatMessages: Array<{ role: 'you' | 'wiser'; text: string; entry?: ActivityEntry }>
  chatPending: string | null
  chatError: string | null
}
let activeStudyWorkspace: StudyWorkspaceState | null = null
let selectedStudyFolderDate: string | null = null
let quizInsights: QuizInsightsSnapshot = { recentAttempts: [], topics: [], weakConcepts: [] }

interface ActiveQuizTurn {
  prompt: string
  userAnswer: string
  isCorrect: boolean
  correctAnswer: string
  explanation: string
}

interface ActiveQuizSession {
  materialId: string
  materialTitle: string
  loading: boolean
  error?: string
  pool: StudyQuizQuestion[]
  usedIds: Set<string>
  currentQuestion: StudyQuizQuestion | null
  currentDifficulty: QuizDifficulty
  peakDifficulty: QuizDifficulty
  answers: StudyQuizAnswerRecord[]
  turns: ActiveQuizTurn[]
  awaitingContinue: boolean
  submitting: boolean
  analysis: StudyQuizGapAnalysis | null
}
let activeQuiz: ActiveQuizSession | null = null

const DIFFICULTY_RANK: Record<QuizDifficulty, number> = { easy: 1, medium: 2, hard: 3 }

function pickNextAdaptiveQuestion(pool: readonly StudyQuizQuestion[], usedIds: Set<string>, target: QuizDifficulty): StudyQuizQuestion | null {
  const remaining = pool.filter((q) => !usedIds.has(q.id))
  if (remaining.length === 0) return null
  const exact = remaining.find((q) => q.difficulty === target)
  if (exact) return exact
  // Fallback to closest difficulty
  const sorted = [...remaining].sort(
    (a, b) => Math.abs(DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[target]) - Math.abs(DIFFICULTY_RANK[b.difficulty] - DIFFICULTY_RANK[target])
  )
  return sorted[0] ?? null
}

function stepDifficulty(current: QuizDifficulty, isCorrect: boolean): QuizDifficulty {
  if (isCorrect) return current === 'easy' ? 'medium' : 'hard'
  return current === 'hard' ? 'medium' : 'easy'
}

function evaluateShortAnswer(userAnswer: string, expected: string): boolean {
  const cleanUser = userAnswer.toLowerCase().trim()
  const cleanExpected = expected.toLowerCase().trim()
  if (!cleanUser) return false
  if (cleanUser === cleanExpected || cleanExpected.includes(cleanUser) || cleanUser.includes(cleanExpected)) return true
  const tokens = cleanExpected.split(/[^a-z0-9]+/).filter((t) => t.length >= 3)
  if (tokens.length === 0) return false
  const hits = tokens.filter((t) => cleanUser.includes(t)).length
  return hits / tokens.length >= 0.45
}

function openStudyWorkspace(material: StudyMaterialSummary, withQuiz = false): void {
  const dateStr = new Date(material.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  if (!activeStudyWorkspace || activeStudyWorkspace.materialId !== material.id) {
    activeStudyWorkspace = {
      materialId: material.id,
      materialTitle: material.title,
      dateStr,
      headline: material.headline || material.preview,
      preview: material.preview,
      threadId: null,
      chatMessages: [],
      chatPending: null,
      chatError: null
    }
  }
  hubMode = 'study'
  if (withQuiz) {
    void startStudyQuiz(material.id, material.title)
  } else {
    render()
  }
}

async function startStudyQuiz(materialId: string, materialTitle: string): Promise<void> {
  const mat = studyMaterials.find((m) => m.id === materialId)
  if (mat && (!activeStudyWorkspace || activeStudyWorkspace.materialId !== materialId)) {
    const dateStr = new Date(mat.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    activeStudyWorkspace = {
      materialId: mat.id,
      materialTitle: mat.title,
      dateStr,
      headline: mat.headline || mat.preview,
      preview: mat.preview,
      threadId: null,
      chatMessages: [],
      chatPending: null,
      chatError: null
    }
  }
  activeQuiz = {
    materialId,
    materialTitle,
    loading: true,
    pool: [],
    usedIds: new Set(),
    currentQuestion: null,
    currentDifficulty: 'easy',
    peakDifficulty: 'easy',
    answers: [],
    turns: [],
    awaitingContinue: false,
    submitting: false,
    analysis: null
  }
  hubMode = 'study'
  renderStudyVault()
  const res = await bridge.generateStudyQuiz(materialId)
  if (!activeQuiz || activeQuiz.materialId !== materialId) return
  activeQuiz.loading = false
  if (!res.ok) {
    activeQuiz.error = res.error
  } else {
    activeQuiz.pool = res.questions
    activeQuiz.currentQuestion = pickNextAdaptiveQuestion(res.questions, activeQuiz.usedIds, 'easy')
    if (activeQuiz.currentQuestion) {
      activeQuiz.currentDifficulty = activeQuiz.currentQuestion.difficulty
      activeQuiz.peakDifficulty = activeQuiz.currentQuestion.difficulty
    }
  }
  if (hubMode === 'study') renderStudyVault()
}
/** `chat`: one conversation open as a chat (chatThreadId), to carry on from the Hub. */
let hubMode: 'scraps' | 'study' | 'analysis' | 'activity' | 'chat' = 'activity'
let scrapFilter: 'all' | ScrapCategory = 'all'
let dropCategory: 'auto' | ScrapCategory = 'auto'
let isThreadRefreshing = false
let lastRefreshedSignature: string | null = null
let settings: DashboardSettings = {
  name: null,
  use: null,
  voice: 'odysseus',
  microphone: 'auto',
  buddyOpacity: 1,
  motion: 'system',
  captureCue: 'brief',
  morningReminder: 'on',
  weeklyRecap: 'on',
  dictationLanguage: 'as-spoken',
  spokenLanguages: ['en', 'hinglish'],
  customWords: [],
  spokenShortcuts: [],
  dictationMemory: 'off',
  conversationMemory: 'on',
  historyKeep: 'forever',
  dictationRecordings: 'off',
  dictationEngine: 'cloud',
  tutorMode: 'off',
  vaultFolder: null,
  updateCheck: 'on',
  updateAvailable: null,
  canSignIn: false,
  account: null,
  theme: 'system',
  dictationKey: 'right-alt',
  askKey: 'ctrl-alt',
  shortcuts: {
    ask: isMac ? '⌃ Control + ⌥ Option' : 'Ctrl + Alt',
    dictate: isMac ? 'right ⌥ Option' : 'right Alt',
    handsFree: isMac ? 'Double-tap right ⌥ Option' : 'Double-tap right Alt',
    silent: isMac ? '⌃ Control + ⇧ Shift + Space' : 'Ctrl + Shift + Space'
  }
}

/**
 * What the main process sends, laid over the defaults. The dev server reloads this window on every edit but never the main
 * process, so a window can be newer than the main process behind it; a setting that main has not heard of yet then stays at
 * its default instead of leaving Settings unable to open.
 */
const SETTINGS_DEFAULTS: DashboardSettings = { ...settings }
const withDefaults = (fresh: DashboardSettings): DashboardSettings => ({ ...SETTINGS_DEFAULTS, ...fresh })

let filter: ActivityFilter = 'all'
let query = ''
let activeSection: SettingsSection = 'general'
const openCards = new Set<string>()
const fullAnswers = new Set<string>()
let refreshTimer: ReturnType<typeof setTimeout> | null = null
let clearButtonRef: HTMLButtonElement | null = null
let clearState: 'idle' | 'holding' | 'done' = 'idle'
/** The next list brings its rows in one after another: the first paint and every switch of page, never a keystroke in search. */
let arriving = true
/** Entries seen so far, to tell one that has just arrived from one that was always there. */
let seenIds: Set<string> | null = null
const leavingIds = new Set<string>()

// ---------- theme & reduced-motion sync ----------

const systemColorQuery = matchMedia('(prefers-color-scheme: dark)')

/** Whether the window is dark right now: the chosen theme, or the system's when it follows the system. */
function isDarkNow(): boolean {
  const content = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content
  return content === 'dark' || (content !== 'light' && systemColorQuery.matches)
}

function applyThemePreference(theme: ThemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  const value = theme === 'system' ? 'light dark' : theme
  if (meta) meta.content = value
  document.documentElement.dataset['dark'] = String(isDarkNow())
  try {
    if (theme === 'system') localStorage.removeItem('color-scheme')
    else localStorage.setItem('color-scheme', theme)
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

systemColorQuery.addEventListener('change', () => {
  document.documentElement.dataset['dark'] = String(isDarkNow())
  if (settingsDialog.open && activeSection === 'voice') renderSettings()
})

try {
  const cachedTheme = localStorage.getItem('color-scheme')
  if (cachedTheme === 'light' || cachedTheme === 'dark') applyThemePreference(cachedTheme)
} catch {
  // Ignore storage errors in restricted contexts.
}
document.documentElement.dataset['dark'] = String(isDarkNow())

// ---------- drawing helpers ----------

const SVG = (paths: string, size = 16): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`

const GLYPHS = {
  scissors: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  keyboard: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h8"/>',
  voice: '<path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3"/>',
  pointer: '<path d="m9 9 5 12 1.8-5.2L21 14Z"/><path d="M7.2 2.2 8 5.1M5.1 8l-2.9-.8M14 4.1 12 6M6 12l-1.9 2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  markdown: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 16v-4l2 2 2-2v4"/><path d="m16 14 2 2 2-2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  scrap: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  chart: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/>',
  command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
  textCursor: '<path d="M17 22h-1a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4h1"/><path d="M7 22h1a4 4 0 0 0 4-4v-1"/><path d="M7 2h1a4 4 0 0 1 4 4v1"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  appWindow: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/>',
  popout: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>'
}

function text(tag: 'p' | 'span' | 'b' | 'h2' | 'h3' | 'strong', className: string, content: string): HTMLElement {
  const node = element(tag, className)
  node.textContent = content
  return node
}

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'

/**
 * Moves an element's height from where it was to where it is now, so what sits below it follows instead of jumping.
 * Measure `from` first, change the content, then call this with the new height. `done` runs when it has finished.
 */
function glide(box: HTMLElement, from: number, to: number, done?: () => void): void {
  if (isReducedMotion() || Math.abs(from - to) < 2) return void done?.()
  box.style.overflow = 'hidden'
  const animation = box.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 240, easing: EASE_OUT })
  const finish = (): void => {
    box.style.overflow = ''
    done?.()
  }
  animation.addEventListener('finish', finish, { once: true })
  animation.addEventListener('cancel', finish, { once: true })
}

function iconButton(glyph: keyof typeof GLYPHS, label: string, onClick: (button: HTMLButtonElement) => void, isDanger = false): HTMLButtonElement {
  const button = element('button', 'tool')
  button.type = 'button'
  button.title = label
  button.setAttribute('aria-label', label)
  if (isDanger) button.dataset['danger'] = ''
  button.innerHTML = SVG(GLYPHS[glyph], 15)
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    onClick(button)
  })
  return button
}

function pill(label: string, glyph: keyof typeof GLYPHS, onClick: () => void, isInk = false): HTMLButtonElement {
  const button = element('button', `pill${isInk ? ' pill--ink' : ''}`)
  button.type = 'button'
  button.innerHTML = SVG(GLYPHS[glyph], 14)
  button.append(label)
  button.addEventListener('click', onClick)
  return button
}

function copy(textToCopy: string, button?: HTMLButtonElement): void {
  bridge.copy(textToCopy)
  if (!button) return
  const original = button.innerHTML
  button.classList.add('is-done')
  button.innerHTML = SVG(GLYPHS.check, 15)
  setTimeout(() => {
    button.classList.remove('is-done')
    button.innerHTML = original
  }, 1_200)
}

// ---------- sidebar and metrics ----------

const FILTERS: Array<{ id: ActivityFilter; name: string; glyph: keyof typeof GLYPHS }> = [
  { id: 'all', name: 'Everything', glyph: 'list' },
  { id: 'ask', name: 'Conversations', glyph: 'chat' },
  { id: 'dictation', name: 'Dictation', glyph: 'voice' },
  { id: 'action', name: 'Done on screen', glyph: 'pointer' }
]

const navIndicator = element('span', 'nav__indicator')
navIndicator.setAttribute('aria-hidden', 'true')
const scrapbookButton = element('button', 'nav nav--scrapbook')
scrapbookButton.type = 'button'
scrapbookButton.innerHTML = SVG(GLYPHS.scrap, 16)
const scrapbookCount = text('span', 'nav__count', '0')
scrapbookButton.append(text('span', 'nav__name', 'Scrapbook'), scrapbookCount)
scrapbookButton.addEventListener('click', () => {
  hubMode = 'scraps'
  arriving = true
  render()
  scrollElement.scrollTop = 0
})

const studyButton = element('button', 'nav nav--study')
studyButton.type = 'button'
studyButton.innerHTML = SVG(GLYPHS.book, 16)
const studyCount = text('span', 'nav__count', '0')
studyButton.append(text('span', 'nav__name', 'Study Vault'), studyCount)
studyButton.addEventListener('click', () => {
  hubMode = 'study'
  arriving = true
  render()
  scrollElement.scrollTop = 0
})

const analysisButton = element('button', 'nav nav--analysis')
analysisButton.type = 'button'
analysisButton.innerHTML = SVG(GLYPHS.chart, 16)
const analysisCount = text('span', 'nav__count', '0')
analysisButton.append(text('span', 'nav__name', 'Quiz Analysis'), analysisCount)
analysisButton.addEventListener('click', () => {
  hubMode = 'analysis'
  arriving = true
  render()
  scrollElement.scrollTop = 0
})

const activityHeading = text('span', 'nav-section-label', 'Activity')

const navButtons = FILTERS.map(({ id, name, glyph }) => {
  const button = element('button', 'nav')
  button.type = 'button'
  button.innerHTML = SVG(GLYPHS[glyph], 16)
  const count = text('span', 'nav__count', '0')
  button.append(text('span', 'nav__name', name), count)
  button.addEventListener('click', () => {
    if (hubMode === 'activity' && filter === id) return
    hubMode = 'activity'
    filter = id
    arriving = true
    render()
    scrollElement.scrollTop = 0
  })
  return { id, name, button, count }
})
navElement.replaceChildren(navIndicator, scrapbookButton, studyButton, analysisButton, activityHeading, ...navButtons.map(({ button }) => button))
// When the sidebar opens, the words return one after another in this order (see "The sequence" in dashboard.css).
activityHeading.style.setProperty('--k', '1')
navButtons.forEach(({ button }, index) => button.style.setProperty('--k', String(index + 2)))

const hubTooltip = document.getElementById('hub-tooltip') as HTMLDivElement | null

function setupSidebarTooltips(): void {
  if (!hubTooltip || !shellElement) return

  const showTooltip = (el: HTMLElement) => {
    if (!shellElement.classList.contains('is-collapsed')) return
    const text = el.dataset['tooltip']
    if (!text) return

    const count = el.dataset['tooltipCount']
    if (count !== undefined && count !== '') {
      hubTooltip.replaceChildren(
        document.createTextNode(text),
        element('span', 'hub-tooltip__count', count)
      )
    } else {
      hubTooltip.textContent = text
    }

    const rect = el.getBoundingClientRect()
    hubTooltip.style.top = `${Math.round(rect.top + rect.height / 2)}px`
    hubTooltip.style.left = `${Math.round(rect.right + 10)}px`
    hubTooltip.classList.add('is-visible')
    hubTooltip.setAttribute('aria-hidden', 'false')
  }

  const hideTooltip = () => {
    hubTooltip.classList.remove('is-visible')
    hubTooltip.setAttribute('aria-hidden', 'true')
  }

  const bind = (el: HTMLElement | null, getLabel: () => string, getCount?: () => string) => {
    if (!el) return
    const sync = () => {
      el.dataset['tooltip'] = getLabel()
      if (getCount) el.dataset['tooltipCount'] = getCount()
    }
    el.addEventListener('pointerenter', () => {
      sync()
      showTooltip(el)
    })
    el.addEventListener('pointerleave', hideTooltip)
    el.addEventListener('pointerdown', hideTooltip)
  }

  bind(scrapbookButton, () => 'Scrapbook', () => scrapbookCount.textContent || '0')
  bind(studyButton, () => 'Study Vault', () => studyCount.textContent || '0')
  bind(analysisButton, () => 'Quiz Analysis', () => analysisCount.textContent || '0')
  for (const { button, name, count } of navButtons) {
    bind(button, () => name, () => count.textContent || '0')
  }

  const brandEl = document.querySelector('.brand') as HTMLElement | null
  if (brandEl) {
    bind(brandEl, () => 'Expand sidebar (⌘\\)')
    brandEl.addEventListener('click', () => {
      if (shellElement.classList.contains('is-collapsed')) {
        hideTooltip()
        setSidebarCollapsed(false)
      }
    })
  }

  bind(openSettingsButton, () => 'Settings')

  const switchEl = document.querySelector('.switch') as HTMLElement | null
  if (switchEl) {
    bind(switchEl, () => 'Keep history')
  }

  const prevToggle = onSidebarToggled
  onSidebarToggled = (collapsed) => {
    hideTooltip()
    prevToggle?.(collapsed)
  }
}

function updateNavTooltips(): void {
  scrapbookButton.removeAttribute('title')
  for (const { button } of navButtons) {
    button.removeAttribute('title')
  }
  openSettingsButton.removeAttribute('title')
}

setupSidebarTooltips()

function renderNav(): void {
  // A count shows once there is something to count: a new Hub isn't a column of zeros.
  scrapbookCount.textContent = scrapsSnapshot.scraps.length ? String(scrapsSnapshot.scraps.length) : ''
  scrapbookButton.setAttribute('aria-current', String(hubMode === 'scraps'))
  studyCount.textContent = studyMaterials.length ? String(studyMaterials.length) : ''
  studyButton.setAttribute('aria-current', String(hubMode === 'study'))
  analysisCount.textContent = quizInsights.recentAttempts.length ? String(quizInsights.recentAttempts.length) : ''
  analysisButton.setAttribute('aria-current', String(hubMode === 'analysis'))
  for (const { id, button, count } of navButtons) {
    const matching = snapshot.entries.filter((entry) => matchesFilter(entry, id)).length
    count.textContent = matching ? String(matching) : ''
    button.setAttribute('aria-current', String((hubMode === 'activity' || hubMode === 'chat') && filter === id))
  }
  const current =
    hubMode === 'scraps'
      ? scrapbookButton
      : hubMode === 'study'
        ? studyButton
        : hubMode === 'analysis'
          ? analysisButton
          : navButtons.find(({ id }) => id === filter)?.button
  if (current) {
    navIndicator.style.setProperty('--nav-y', `${current.offsetTop}px`)
    navIndicator.style.setProperty('--nav-h', `${current.offsetHeight}px`)
  }
  if (!navElement.dataset['ready']) requestAnimationFrame(() => requestAnimationFrame(() => (navElement.dataset['ready'] = 'true')))
  keepingInput.checked = snapshot.keeping
  keepingNote.textContent = snapshot.keeping ? `Kept on this ${DEVICE_NAME}` : 'Paused'
  if (tutorModeInput) tutorModeInput.checked = settings.tutorMode === 'on'
  if (tutorModeNote) tutorModeNote.textContent = settings.tutorMode === 'on' ? 'Step-by-step hints' : 'Direct answers'
  searchInput.placeholder =
    hubMode === 'scraps'
      ? 'Search what you saved'
      : hubMode === 'study'
        ? 'Search uploaded PDFs, slides, notes & lectures'
        : hubMode === 'analysis'
          ? 'Search quiz history & gaps'
          : 'Search questions, dictations or screen actions'
  avatarInitial.textContent = (settings.name?.trim()[0] ?? 'W').toUpperCase()
  updateNavTooltips()
  renderShortcuts()
}

/** The two keys that matter, beside the title, where they are always in view. The rest are in Settings. */
let shortcutsShown = ''
function renderShortcuts(): void {
  const keys = settings.shortcuts
  const signature = JSON.stringify(keys)
  if (signature === shortcutsShown) return
  shortcutsShown = signature
  const rows: Array<[string, string]> = [
    ['Ask or save', keys.ask],
    ['Dictate', keys.dictate]
  ]
  shortcutsElement.replaceChildren(
    ...rows.map(([label, value]) => {
      const caps = shortcutCaps(value)
      const pill = element('li', 'shortcut-pill')
      if (caps.hint) {
        pill.append(text('span', 'shortcut-pill__hint', caps.hint))
      }
      const keysWrap = element('span', 'shortcut-pill__keys')
      for (const cap of caps.keys) {
        const key = element('kbd', 'key')
        key.textContent = cap
        keysWrap.append(key)
      }
      pill.append(keysWrap, text('span', 'shortcut-pill__label', label))
      return pill
    })
  )
}

const isReducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset['motion'] === 'reduced'

function renderBanner(): void {
  const banners: HTMLElement[] = []
  if (settings.updateAvailable) {
    const update = element('div', 'banner')
    update.append(text('p', '', `Wiser ${settings.updateAvailable} is out. This copy does not update itself.`), pill('Download', 'popout', () => bridge.openUpdate(), true))
    banners.push(update)
  }
  // The history banner belongs to the history list.
  if (hubMode === 'activity' && !snapshot.keeping) {
    const paused = element('div', 'banner')
    paused.append(text('p', '', 'History is paused. New questions and dictations are not being saved.'), pill('Resume saving', 'check', () => void setKeeping(true), true))
    banners.push(paused)
  }
  bannerElement.replaceChildren(...banners)
}

// ---------- activity list ----------

const PAGE_COPY: Record<ActivityFilter, { title: string; note: string }> = {
  all: { title: 'Everything', note: 'Conversations, dictations and what Wiser did on your screen, newest first.' },
  ask: { title: 'Conversations', note: 'Each conversation with Wiser as one item: what you asked, what it said and what it showed.' },
  dictation: { title: 'Dictation', note: 'The words you dictated.' },
  action: { title: 'Done on screen', note: 'What Wiser opened, clicked and typed for you, one step at a time.' }
}

/** How long the longest arrival lasts (the 9th card's delay plus its 320ms), after which the class is taken off for good. */
const ARRIVAL_MS = 9 * 38 + 320 + 120
let arrivalTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Restarts the arrival (or ends it): the class is taken off and put back so the rows that stay in place play it again too,
 * and it is taken off again when they have arrived, so moving a card later (the window narrowing) never replays it.
 */
function setArrival(on: boolean): void {
  if (arrivalTimer) clearTimeout(arrivalTimer)
  sheetElement.classList.remove('is-arriving')
  if (!on) return
  void sheetElement.offsetWidth
  sheetElement.classList.add('is-arriving')
  arrivalTimer = setTimeout(() => sheetElement.classList.remove('is-arriving'), ARRIVAL_MS)
}

/** Rows arrive one after another; past the first screenful they come together, so the wait never grows with the list. */
const MAX_STAGGER = 9

/** Draws the page's content, then lays each pinboard in it out (they are measured, so they must be in the page first). */
function drawList(nodes: HTMLElement[], boards: Array<{ board: HTMLElement; cards: HTMLElement[]; options: PinboardOptions }>, arrive: boolean): void {
  clearPinboards()
  for (const node of nodes) if (!node.style.getPropertyValue('--i')) node.style.setProperty('--i', '0')
  listElement.replaceChildren(...nodes)
  setArrival(arrive)
  for (const { board, cards, options } of boards) pinboard(board, cards, options)
}

/** Narrowest a card of the history may be: two across in the default window, three on a wide one. */
const ACTIVITY_COLUMN_PX = 340

function updateSearchCount(count: number): void {
  if (!searchCount) return
  if (query.trim().length > 0) {
    searchCount.hidden = false
    searchCount.textContent = `${count} ${count === 1 ? 'match' : 'matches'}`
  } else {
    searchCount.hidden = true
  }
}

/**
 * Safely wraps substring matches of `searchQuery` in <mark class="search-match"> inside a DocumentFragment.
 * Prevents regex injection and avoids innerHTML entirely.
 */
function highlightMatch(text: string, searchQuery: string): DocumentFragment {
  const fragment = document.createDocumentFragment()
  if (!text) return fragment
  const terms = searchQuery
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0)
  if (terms.length === 0) {
    fragment.append(document.createTextNode(text))
    return fragment
  }

  const escaped = terms
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length)
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)

  for (const part of parts) {
    if (!part) continue
    if (terms.some((term) => part.toLowerCase() === term.toLowerCase())) {
      const mark = document.createElement('mark')
      mark.className = 'search-match'
      mark.textContent = part
      fragment.append(mark)
    } else {
      fragment.append(document.createTextNode(part))
    }
  }

  return fragment
}

function renderList(): void {
  const arrive = arriving
  arriving = false
  // An entry that was not here at the last look has just happened: it unfolds at the top. Never on a page switch.
  const fresh = new Set<string>()
  if (seenIds && !arrive) for (const entry of snapshot.entries) if (!seenIds.has(entry.id)) fresh.add(entry.id)
  seenIds = new Set(snapshot.entries.map((entry) => entry.id))

  const copy = PAGE_COPY[filter]
  pageTitle.textContent = copy.title
  // A conversation is one item: shown whole when any of its questions fits the filter and the search.
  const shown = threadsOf(snapshot.entries).filter((thread) => thread.some((entry) => matchesFilter(entry, filter) && matchesSearch(entry, query)))
  const threadByLatest = new Map(shown.map((thread) => [thread.at(-1)!.id, thread]))
  updateSearchCount(shown.length)
  // With nothing found the list says so itself, so the note stays as it was.
  pageNote.textContent = query && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? 'match' : 'matches'} for “${query}”` : copy.note

  if (snapshot.entries.length === 0) return drawList([emptyState()], [], arrive)
  if (shown.length === 0) {
    const none = element('div', 'empty')
    none.append(text('h2', '', query ? `Nothing matches “${query}”` : 'Nothing here yet'), text('p', '', query ? 'Try fewer words, or another filter.' : 'Nothing of this kind has happened yet.'))
    return drawList([none], [], arrive)
  }

  const nodes: HTMLElement[] = []
  if (filter === 'ask') {
    const start = element('div', 'chat-start')
    start.append(pill('New chat', 'chat', () => openChat(null), true))
    nodes.push(start)
  }
  const boards: Array<{ board: HTMLElement; cards: HTMLElement[]; options: PinboardOptions }> = []
  let order = 0
  // Under the day it last moved on.
  for (const group of groupByDay(shown.map((thread) => thread.at(-1)!), Date.now())) {
    const heading = element('h2', 'day')
    heading.append(text('span', 'day-badge', group.label))
    heading.style.setProperty('--i', String(Math.min(order++, MAX_STAGGER)))
    const cards = group.entries.map((entry) => {
      const thread = threadByLatest.get(entry.id) ?? [entry]
      const card = thread.length > 1 ? renderThread(thread, fresh.has(entry.id)) : renderEntry(entry, fresh.has(entry.id))
      card.style.setProperty('--i', String(Math.min(order++, MAX_STAGGER)))
      return card
    })
    const board = element('div', 'masonry')
    nodes.push(heading, board)
    boards.push({ board, cards, options: { key: `${filter}:${group.label}`, minColumn: ACTIVITY_COLUMN_PX } })
  }
  drawList(nodes, boards, arrive)
}

function emptyState(): HTMLElement {
  const empty = element('div', 'empty')
  const mark = element('div', 'empty__mark', SVG(GLYPHS.clock, 22))
  const ask = isMac ? '⌃⌥' : 'Ctrl+Alt'
  const dictate = isMac ? 'right ⌥' : 'right Alt'
  const lines = element('p', '', '')
  lines.innerHTML = `Hold <kbd class="key">${ask}</kbd> to ask about your screen, or hold <kbd class="key">${dictate}</kbd> to dictate.`
  empty.append(mark, text('h2', '', 'No activity yet'), lines, pill('Take the 60-second tour', 'play', () => bridge.openTour(), true))
  return empty
}

const KIND_LABELS: Record<ActivityEntry['kind'], (entry: ActivityEntry) => string> = {
  ask: (entry) => (entry.via === 'typed' ? 'Typed question' : 'Voice question'),
  dictation: (entry) => {
    const words = wordCount(entry.heard ?? '')
    return `Dictation · ${words} ${words === 1 ? 'word' : 'words'}`
  },
  action: (entry) => {
    const steps = entry.did?.length ?? 0
    return `Done on screen · ${steps} ${steps === 1 ? 'step' : 'steps'}`
  }
}

function glyphFor(entry: ActivityEntry): keyof typeof GLYPHS {
  if (entry.kind === 'dictation') return 'voice'
  if (entry.kind === 'action') return 'pointer'
  return entry.via === 'typed' ? 'keyboard' : 'mic'
}

function copyTextOf(entry: ActivityEntry): string {
  if (entry.kind === 'dictation') return entry.heard ?? ''
  if (entry.kind === 'action') return (entry.did ?? []).join('\n')
  return entry.said || (entry.cards?.[0] ? cardPlainText(entry.cards[0]) : (entry.heard ?? ''))
}

function renderEntry(entry: ActivityEntry, isFresh = false): HTMLElement {
  const article = element('article', isFresh ? 'entry is-fresh' : 'entry')
  article.dataset['kind'] = entry.kind
  article.dataset['id'] = entry.id
  if (isFresh) article.dataset['fresh'] = ''
  const inner = element('div', 'entry__inner')

  const head = element('header', 'entry__head')
  head.append(
    element('span', 'entry__icon', SVG(GLYPHS[glyphFor(entry)], 15)),
    text('span', 'entry__label', KIND_LABELS[entry.kind](entry)),
    text('span', 'entry__time', new Date(entry.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
  )
  const tools = element('div', 'entry__tools')
  tools.append(iconButton('copy', 'Copy', (button) => copy(copyTextOf(entry), button)))
  if (entry.kind === 'ask' && hasConversationBefore(entry)) tools.append(joinButton(entry))
  tools.append(iconButton('trash', 'Remove from history', () => void removeEntry(entry.id, article), true))
  head.append(tools)

  // What was said (or done), and then what came with it, kept apart so each part reads on its own.
  const body = element('div', 'entry__body')
  const extras: HTMLElement[] = []
  if (entry.kind === 'dictation') {
    const p = element('p', 'dictated')
    p.append(highlightMatch(entry.heard ?? '', query))
    body.append(p)
    if (entry.audioMs !== undefined) extras.push(recordingRow(entry))
  }
  if (entry.kind === 'ask') {
    body.append(...askWords(entry))
    extras.push(...askExtras(entry))
  }
  if (entry.kind === 'action' && entry.did?.length) body.append(renderSteps(entry.did))

  inner.append(head)
  if (body.childElementCount > 0) inner.append(body)
  if (extras.length > 0) {
    const foot = element('div', 'entry__extras')
    foot.append(...extras)
    inner.append(foot)
  }
  if (entry.kind === 'ask') inner.append(continueButton(threadOf(entry)))
  article.append(inner)
  return article
}

/** There is an earlier conversation this one could be joined onto. */
function hasConversationBefore(entry: ActivityEntry): boolean {
  const key = threadOf(entry)
  const startedAt = Math.min(...snapshot.entries.filter((other) => threadOf(other) === key).map((other) => other.at))
  return snapshot.entries.some((other) => other.kind === 'ask' && other.at < startedAt && threadOf(other) !== key)
}

/** Wiser took it as another subject and it wasn't: it joins the conversation before it. */
function joinButton(entry: ActivityEntry): HTMLButtonElement {
  return iconButton('link', 'Join with the conversation before', () => {
    void bridge.joinConversation(entry.id).then((fresh) => {
      snapshot = fresh
      render()
    })
  })
}

function splitButton(entry: ActivityEntry): HTMLButtonElement {
  const button = element('button', 'thread__split')
  button.type = 'button'
  button.title = 'Make this question and the ones after it a conversation of their own'
  button.innerHTML = SVG(GLYPHS.scissors, 12)
  button.append(text('span', '', 'Split from here'))
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    void bridge.splitConversation(entry.id).then((fresh) => {
      snapshot = fresh
      render()
    })
  })
  return button
}

/** Opens the conversation as a chat in the Hub, to carry on where it was left. */
function continueButton(threadId: string): HTMLElement {
  const button = element('button', 'entry__continue')
  button.type = 'button'
  button.innerHTML = SVG(GLYPHS.chat, 13)
  button.append(text('span', '', 'Continue chat'))
  button.addEventListener('click', () => openChat(threadId))
  return button
}

/** What was asked and said in one ask: their words, Wiser's answer, or why it could not answer. */
function askWords(entry: ActivityEntry): HTMLElement[] {
  const parts: HTMLElement[] = []
  if (entry.heard) {
    const youFrag = document.createDocumentFragment()
    youFrag.append(highlightMatch(entry.heard, query))
    parts.push(line('You', youFrag, 'line--you'))
  }
  if (entry.said) parts.push(answerLine(entry))
  if (entry.failed) {
    const p = element('p', 'failed')
    p.append(highlightMatch(`${entry.failed}.`, query))
    parts.push(p)
  }
  return parts
}

/** What came with an ask: the cards and pictures it showed, and what it did on the screen. */
function askExtras(entry: ActivityEntry): HTMLElement[] {
  const parts: HTMLElement[] = []
  if (entry.cards?.length) {
    const cards = element('div', 'cards')
    entry.cards.forEach((card, index) => cards.append(cardChip(entry, card, index)))
    parts.push(cards)
  }
  if (entry.did?.length) parts.push(renderSteps(entry.did))
  return parts
}

/** A conversation shows its first question and its last few; the ones between stay folded until asked for. */
const THREAD_PREVIEW_TAIL = 2
const unfoldedThreads = new Set<string>()

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/**
 * A conversation as one item: every question in it, in the order they were asked, each with what Wiser said, showed and
 * did. Titled by the question that started it; copying copies the whole conversation, removing removes all of it.
 */
function renderThread(thread: ActivityEntry[], isFresh = false): HTMLElement {
  const first = thread[0]!
  const last = thread.at(-1)!
  const article = element('article', isFresh ? 'entry entry--thread is-fresh' : 'entry entry--thread')
  article.dataset['kind'] = 'ask'
  article.dataset['id'] = first.id
  if (isFresh) article.dataset['fresh'] = ''
  const inner = element('div', 'entry__inner')

  const asks = thread.filter((entry) => entry.kind === 'ask').length
  const head = element('header', 'entry__head')
  const firstTime = clockTime(first.at)
  const lastTime = clockTime(last.at)
  head.append(
    element('span', 'entry__icon', SVG(GLYPHS.chat, 15)),
    text('span', 'entry__label', `Conversation · ${asks} ${asks === 1 ? 'question' : 'questions'}`),
    text('span', 'entry__time', firstTime === lastTime ? firstTime : `${firstTime} – ${lastTime}`)
  )
  const tools = element('div', 'entry__tools')
  tools.append(iconButton('copy', 'Copy the conversation', (button) => copy(threadText(thread), button)))
  if (hasConversationBefore(first)) tools.append(joinButton(first))
  tools.append(iconButton('trash', 'Remove the conversation from history', () => void removeThread(thread, article), true))
  head.append(tools)
  inner.append(head)

  const turns = element('ol', 'thread')
  const folded = thread.length > THREAD_PREVIEW_TAIL + 2 && !unfoldedThreads.has(first.id)
  thread.forEach((entry, index) => {
    const isHidden = folded && index > 0 && index < thread.length - THREAD_PREVIEW_TAIL
    if (isHidden && index === 1) {
      const hidden = thread.length - 1 - THREAD_PREVIEW_TAIL
      const more = element('button', 'more thread__more')
      more.type = 'button'
      more.textContent = `Show ${hidden} more ${hidden === 1 ? 'question' : 'questions'}`
      more.setAttribute('aria-expanded', 'false')
      more.addEventListener('click', () => {
        unfoldedThreads.add(first.id)
        article.replaceWith(renderThread(thread))
      })
      const row = element('li', 'thread__fold')
      row.append(more)
      turns.append(row)
    }
    if (isHidden) return
    const turn = element('li', 'thread__turn')
    // Wiser took it as the same subject and it wasn't: from this question on is a conversation of its own.
    if (index > 0 && entry.kind === 'ask') turn.append(splitButton(entry))
    const words = element('div', 'entry__body')
    words.append(...(entry.kind === 'ask' ? askWords(entry) : []))
    if (words.childElementCount > 0) turn.append(words)
    const extras = entry.kind === 'ask' ? askExtras(entry) : entry.did?.length ? [renderSteps(entry.did)] : []
    if (extras.length > 0) {
      const foot = element('div', 'entry__extras')
      foot.append(...extras)
      turn.append(foot)
    }
    turns.append(turn)
  })
  inner.append(turns, continueButton(first.id))
  article.append(inner)
  return article
}

/** The whole conversation as plain text, for copying. */
function threadText(thread: ActivityEntry[]): string {
  return thread
    .map((entry) =>
      [entry.heard ? `You: ${entry.heard}` : '', entry.said ? `Wiser: ${entry.said}` : '', ...(entry.cards ?? []).map((card) => cardPlainText(card))].filter(Boolean).join('\n')
    )
    .filter(Boolean)
    .join('\n\n')
}

/**
 * The recording of what they dictated, as the same small player the Scrapbook uses. Planned: nothing keeps these yet
 * (see "Dictation recordings" in docs/PRODUCT.md), so an entry only has one once the main process writes `audioMs`.
 */
function recordingRow(entry: ActivityEntry): HTMLElement {
  const row = element('div', 'recording')
  row.append(text('span', 'recording__label', 'Your recording'), voicePill(entry.audioMs ?? 0, async () => (await bridge.entryAudio?.(entry.id)) ?? null))
  return row
}

/** Past this many steps the rest stay folded, so a long run of clicks does not push the day's other entries off the screen. */
const STEP_PREVIEW = 6

const STEP_GLYPHS: Record<StepKind, keyof typeof GLYPHS> = {
  click: 'pointer',
  site: 'globe',
  app: 'appWindow',
  select: 'textCursor',
  keys: 'command',
  type: 'keyboard',
  code: 'code',
  edit: 'pencil',
  folder: 'folder',
  other: 'check'
}

/** What Wiser did on the screen, as a short timeline: a glyph for each kind of step, joined top to bottom. */
function renderSteps(lines: string[]): HTMLElement {
  const panel = element('div', 'steps')
  const list = element('ol', 'steps__list')
  const steps = lines.map((line) => parseStep(line, isMac))
  list.append(...steps.map((step, index) => stepRow(step, index >= STEP_PREVIEW)))
  panel.append(list)

  if (steps.length > STEP_PREVIEW + 1) {
    const hidden = steps.length - STEP_PREVIEW
    panel.classList.add('is-folded')
    const more = element('button', 'more steps__more')
    more.type = 'button'
    more.textContent = `Show ${hidden} more steps`
    more.setAttribute('aria-expanded', 'false')
    more.addEventListener('click', () => {
      const wasFolded = panel.classList.contains('is-folded')
      const from = panel.offsetHeight
      panel.classList.toggle('is-folded', !wasFolded)
      more.textContent = wasFolded ? 'Show fewer' : `Show ${hidden} more steps`
      more.setAttribute('aria-expanded', String(wasFolded))
      glide(panel, from, panel.offsetHeight)
    })
    panel.append(more)
  }
  return panel
}

function stepRow(step: Step, isExtra: boolean): HTMLElement {
  const row = element('li', isExtra ? 'step is-extra' : 'step')
  row.dataset['kind'] = step.kind
  const label = element('span', 'step__text')
  label.append(text('span', 'step__verb', step.verb))
  for (const cap of step.keys ?? []) {
    const key = element('kbd', 'key')
    key.textContent = cap
    label.append(key)
  }
  if (step.object) label.append(text('span', step.kind === 'click' ? 'step__object step__object--button' : 'step__object', step.object))
  if (step.detail) label.append(text('span', 'step__detail', step.detail))
  row.append(element('span', 'step__glyph', SVG(GLYPHS[STEP_GLYPHS[step.kind]], 12)), label)
  return row
}

function line(who: string, content: string | Node | DocumentFragment, className = ''): HTMLElement {
  const row = element('p', `line ${className}`.trim())
  const textSpan = element('span', 'text')
  if (typeof content === 'string') {
    textSpan.textContent = content
  } else {
    textSpan.append(content)
  }
  row.append(text('span', 'who', who), textSpan)
  return row
}

function renderAnswerContent(said: string, searchQuery: string): DocumentFragment {
  if (!said.includes('```')) return highlightMatch(said, searchQuery)
  const fragment = document.createDocumentFragment()
  const fencePattern = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g
  let lastIndex = 0
  for (const match of said.matchAll(fencePattern)) {
    const before = said.slice(lastIndex, match.index)
    if (before) fragment.append(highlightMatch(before, searchQuery))
    const lang = (match[1] ?? '').trim() || 'code'
    const code = (match[2] ?? '').replace(/\r?\n$/, '')
    const block = element(
      'div',
      'code-block',
      `<div class="code-block__head"><span class="code-block__lang">${escapeHtml(lang)}</span>` +
        `<button type="button" class="code-block__copy" aria-label="Copy code">Copy</button></div>` +
        `<pre class="code-block__pre"><code></code></pre>`
    )
    const codeEl = block.querySelector('code')
    if (codeEl) codeEl.textContent = code
    fragment.append(block)
    lastIndex = (match.index ?? 0) + match[0].length
  }
  const tail = said.slice(lastIndex)
  if (tail) fragment.append(highlightMatch(tail, searchQuery))
  return fragment
}

function answerLine(entry: ActivityEntry): HTMLElement {
  const said = entry.said ?? ''
  const isLong = said.length > LONG_ANSWER_CHARACTERS
  const isFull = fullAnswers.has(entry.id)
  const row = line('Wiser', renderAnswerContent(said, query))
  const content = row.querySelector('.text') as HTMLElement
  if (isLong && !isFull) content.classList.add('is-clamped')
  if (!isLong) return row

  const more = element('button', 'more')
  more.type = 'button'
  more.textContent = isFull ? 'Show less' : 'Show more'
  more.setAttribute('aria-expanded', String(isFull))
  more.addEventListener('click', () => {
    const showAll = !fullAnswers.has(entry.id)
    if (showAll) fullAnswers.add(entry.id)
    else fullAnswers.delete(entry.id)
    const from = content.offsetHeight
    content.classList.toggle('is-clamped', !showAll)
    more.textContent = showAll ? 'Show less' : 'Show more'
    more.setAttribute('aria-expanded', String(showAll))
    glide(content, from, content.offsetHeight)
  })
  const wrap = element('div', '')
  wrap.append(row, more)
  return wrap
}

function cardChip(entry: ActivityEntry, card: AnswerCard, index: number): HTMLElement {
  const key = `${entry.id}:${index}`
  const isOpen = openCards.has(key)
  const look = KIND_LOOKS[card.kind]
  const wrap = element('div', 'card-wrap')
  const chip = element('button', 'chip')
  chip.type = 'button'
  chip.style.setProperty('--card-hue', String(look.hue))
  chip.setAttribute('aria-expanded', String(isOpen))
  chip.innerHTML = icon(look.icon, 15)
  const title = (card.title || '').replace(/\$+/g, '').replace(/\s+/g, ' ').trim()
  chip.append(text('b', '', CARD_KIND_NAMES[card.kind]), text('span', '', title ? `· ${title}` : ''))
  chip.insertAdjacentHTML('beforeend', `<span class="chip__arrow">${SVG(GLYPHS.chevron, 14)}</span>`)
  chip.addEventListener('click', () => {
    const open = !openCards.has(key)
    if (open) openCards.add(key)
    else openCards.delete(key)
    chip.setAttribute('aria-expanded', String(open))
    const from = wrap.offsetHeight
    if (open) {
      const panel = openCard(entry, card, index)
      panel.classList.add('is-opening')
      wrap.append(panel)
      glide(wrap, from, wrap.offsetHeight)
      return
    }
    // Closing keeps the card on screen while the space under it shuts, then takes it away.
    glide(wrap, from, chip.offsetHeight, () => wrap.querySelector('.card-open')?.remove())
  })
  wrap.append(chip)
  if (isOpen) wrap.append(openCard(entry, card, index))
  return wrap
}

function openCard(entry: ActivityEntry, card: AnswerCard, index: number): HTMLElement {
  const look = KIND_LOOKS[card.kind]
  const open = element('div', 'card-open')
  const cardElement = element('section', 'answer-card dash-card')
  cardElement.dataset['kind'] = card.kind
  cardElement.dataset['fold'] = 'open'
  cardElement.style.setProperty('--hue', String(look.hue))
  const body = element('div', 'answer-card__body')
  body.append(element('h2', 'answer-card__title', renderRichText(card.title || look.label)), renderCardBody(card))
  body.querySelectorAll('.reveal').forEach((part) => part.classList.add('is-shown'))
  const panel = element('div', 'answer-card__panel')
  panel.append(body)
  if (card.reference) panel.append(referenceLine(card.reference, (url) => bridge.openReference(url)))
  const frame = element('div', 'answer-card__frame')
  frame.append(panel)
  cardElement.append(frame)
  const actions = element('div', 'card-actions')
  actions.append(pill('Show on screen', 'eye', () => bridge.showCard(entry.id, index), true), pill('Copy as text', 'copy', () => copy(cardPlainText(card))))
  open.append(cardElement, actions)
  return open
}

// ---------- Settings modal helpers ----------

const SECTION_TITLES: Record<SettingsSection, string> = {
  general: 'General',
  dictation: 'Dictation',
  voice: 'Voice & Look',
  privacy: 'Data & Privacy'
}

const USE_OPTIONS: ReadonlyArray<{ id: ProfileUse; label: string }> = [
  { id: 'study', label: 'Studying' },
  { id: 'code', label: 'Coding' },
  { id: 'design', label: 'Design' },
  { id: 'work', label: 'Email & docs' },
  { id: 'everything', label: 'Everything' }
]

const CLEAR_LABELS = {
  idle: 'Hold to clear all history',
  holding: 'Keep holding…',
  done: '<svg class="clear__check" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>History cleared'
}
const CLEAR_RESET_MS = 1_800
const CLEAR_HOLDING_LABEL_DELAY_MS = 150

function settingGroup(...rows: HTMLElement[]): HTMLElement {
  const group = element('section', 'setting-group')
  group.append(...rows)
  return group
}

function settingRow(title: string, subtitle: string, control: HTMLElement, stacked = false): HTMLElement {
  const row = element('div', `setting-row${stacked ? ' setting-row--stack' : ''}`)
  const label = element('div', 'setting-label')
  label.append(text('strong', '', title), text('span', '', subtitle))
  row.append(label, control)
  return row
}

function segmentedControl<T extends string | number>(options: ReadonlyArray<{ value: T; label: string }>, current: T, onChoose: (value: T) => void, match?: (a: T, b: T) => boolean): HTMLElement {
  const group = element('div', 'segmented')
  group.setAttribute('role', 'group')
  for (const option of options) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = option.label
    const isSelected = match ? match(option.value, current) : option.value === current
    button.setAttribute('aria-pressed', String(isSelected))
    button.addEventListener('click', () => onChoose(option.value))
    group.append(button)
  }
  return group
}

/**
 * "Words Wiser should spell right": names, products and jargon, one per line or separated by commas. Typing shows how many
 * are counted, and the list is saved a moment after they stop typing (and again on leaving the box).
 */
/** How long after they stop typing in the words box it is saved. */
const WORDS_SAVE_AFTER_MS = 600

function customWordsEditor(): HTMLElement {
  const wrapper = element('div', 'words-editor')
  const box = document.createElement('textarea')
  box.className = 'setting-input setting-textarea'
  box.rows = 3
  box.spellcheck = false
  box.value = settings.customWords.join('\n')
  box.placeholder = 'Supabase\nKubernetes\nAarav Mehta'
  box.setAttribute('aria-label', 'Words Wiser should spell right')
  const status = element('small', 'words-status')
  const describe = (): void => {
    const count = normalizeCustomWords(box.value).length
    status.textContent = count === 0 ? `Up to ${MAX_CUSTOM_WORDS}` : `${count} of ${MAX_CUSTOM_WORDS}`
  }
  describe()
  // Saved as they type (a moment after they stop), not only on leaving the box: closing the Hub straight after
  // typing never left it, and the words were silently never kept.
  // While typing, kept without redrawing the page (a redraw would take the cursor out of the box); on leaving it, the page
  // is redrawn so the box shows the list as kept.
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const keepWhileTyping = async (): Promise<void> => {
    saveTimer = null
    settings = withDefaults(await bridge.updateSettings({ customWords: normalizeCustomWords(box.value) }))
  }
  box.addEventListener('input', () => {
    describe()
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void keepWhileTyping(), WORDS_SAVE_AFTER_MS)
  })
  box.addEventListener('change', () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    void applySettings({ customWords: normalizeCustomWords(box.value) })
  })
  wrapper.append(box, status)
  return wrapper
}

/**
 * Their spoken shortcuts, one row each: what they say, and what Wiser writes instead. Saved a moment after they stop
 * typing, like the words box; a row with either side empty is kept on screen but not saved until it is whole.
 */
function spokenShortcutsEditor(): HTMLElement {
  const wrapper = element('div', 'shortcuts-editor')
  const rows: SpokenShortcut[] = settings.spokenShortcuts.map((shortcut) => ({ ...shortcut }))
  const list = element('div', 'shortcuts-editor__list')
  const status = element('small', 'words-status')
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const save = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(async () => {
      saveTimer = null
      settings = withDefaults(await bridge.updateSettings({ spokenShortcuts: normalizeSpokenShortcuts(rows) }))
    }, WORDS_SAVE_AFTER_MS)
  }
  const describe = (): void => {
    const count = normalizeSpokenShortcuts(rows).length
    status.textContent = count === 0 ? 'Say the phrase on its own, and its text is written instead.' : `${count} of ${MAX_SPOKEN_SHORTCUTS}`
    addButton.disabled = rows.length >= MAX_SPOKEN_SHORTCUTS
  }
  const drawRows = (): void => {
    list.replaceChildren(
      ...rows.map((shortcut, index) => {
        const row = element('div', 'shortcut-row')
        const say = document.createElement('input')
        say.className = 'setting-input'
        say.maxLength = MAX_SHORTCUT_SAY_LENGTH
        say.placeholder = 'When I say… (my sign-off)'
        say.value = shortcut.say
        say.setAttribute('aria-label', 'What you say')
        const write = document.createElement('textarea')
        write.className = 'setting-input setting-textarea'
        write.rows = 2
        write.maxLength = MAX_SHORTCUT_WRITE_LENGTH
        write.placeholder = 'Write… (Thanks,\nYash)'
        write.value = shortcut.write
        write.setAttribute('aria-label', 'What Wiser writes')
        say.addEventListener('input', () => {
          rows[index] = { ...rows[index]!, say: say.value }
          describe()
          save()
        })
        write.addEventListener('input', () => {
          rows[index] = { ...rows[index]!, write: write.value }
          describe()
          save()
        })
        const remove = iconButton('trash', 'Remove this shortcut', () => {
          rows.splice(index, 1)
          drawRows()
          describe()
          save()
        }, true)
        row.append(say, write, remove)
        return row
      })
    )
  }
  const addButton = pill('Add a shortcut', 'keyboard', () => {
    rows.push({ say: '', write: '' })
    drawRows()
    describe()
    ;(list.lastElementChild?.querySelector('input') as HTMLInputElement | null)?.focus()
  })
  drawRows()
  describe()
  wrapper.append(list, addButton, status)
  return wrapper
}

/** Pills for the languages they speak: pressed in the order they use them, the first being the main one; a fourth waits until one is let go. */
function spokenLanguagePicker(settings: DashboardSettings): HTMLElement {
  const pills = element('div', 'chip-grid')
  pills.setAttribute('role', 'group')
  pills.setAttribute('aria-label', 'Languages I speak')
  const chosen = settings.spokenLanguages
  const isFull = chosen.length >= MAX_SPOKEN_LANGUAGES
  for (const option of SPOKEN_LANGUAGE_OPTIONS) {
    const rank = chosen.indexOf(option.id)
    const pill = element('button', 'use-pill')
    pill.type = 'button'
    pill.textContent = option.name
    pill.title = option.native
    pill.setAttribute('aria-pressed', String(rank >= 0))
    if (rank < 0 && isFull) pill.setAttribute('aria-disabled', 'true')
    if (rank >= 0 && chosen.length > 1) {
      const badge = element('i', 'use-pill__rank')
      badge.textContent = String(rank + 1)
      pill.append(badge)
    }
    pill.addEventListener('click', () => {
      const next = toggleSpokenLanguage(chosen, option.id)
      if (next.join() !== chosen.join()) void applySettings({ spokenLanguages: next })
    })
    pills.append(pill)
  }
  return pills
}

function shortcutRow(action: string, rawShortcut: string): HTMLElement {
  const row = element('div', 'shortcut-row')
  const label = text('span', 'shortcut-row__action', action)
  const pill = element('div', 'shortcut-row__keys')
  const { hint, keys } = shortcutCaps(rawShortcut)
  if (hint) {
    pill.append(text('span', 'shortcut-row__hint', hint))
  }
  for (const cap of keys) {
    const kbd = element('kbd', 'key')
    kbd.textContent = cap
    pill.append(kbd)
  }
  row.append(label, pill)
  return row
}

function switchControl(id: string, title: string, note: string, checked: boolean, onChange: (value: boolean) => void): HTMLElement {
  const wrapper = document.createElement('label')
  wrapper.className = 'switch'
  wrapper.htmlFor = id
  const textBox = element('span', 'switch__text')
  const b = document.createElement('b')
  b.textContent = title
  const small = document.createElement('small')
  small.textContent = note
  textBox.append(b, small)
  const input = document.createElement('input')
  input.id = id
  input.className = 'switch__input'
  input.type = 'checkbox'
  input.setAttribute('role', 'switch')
  input.checked = checked
  input.addEventListener('change', () => onChange(input.checked))
  const track = element('span', 'switch__track')
  track.setAttribute('aria-hidden', 'true')
  track.append(document.createElement('i'))
  wrapper.append(textBox, input, track)
  return wrapper
}

async function applySettings(patch: DashboardSettingsPatch): Promise<void> {
  settings = withDefaults(await bridge.updateSettings(patch))
  if (patch.motion !== undefined) setMotionPreference(settings.motion)
  if (patch.theme !== undefined) applyThemePreference(settings.theme)
  if (patch.dictationKey !== undefined || patch.askKey !== undefined) render()
  renderSettings()
}

/** The last two folders of a path, so it fits beside a button. */
function shortPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path
}

/** "Save scraps to a folder": where their notes are written, with a way to change it or stop. */
function vaultControl(): HTMLElement {
  const wrapper = element('div', 'vault-control')
  const status = element('span', 'vault-status')
  const refresh = async (): Promise<void> => {
    settings = withDefaults(await bridge.getSettings())
    renderSettings()
  }
  const choose = element('button', 'pill')
  choose.type = 'button'
  choose.textContent = settings.vaultFolder ? 'Change' : 'Choose folder'
  choose.addEventListener('click', () => {
    choose.disabled = true
    status.textContent = ''
    void bridge
      .chooseVaultFolder()
      .then((choice) => {
        if (choice.status === 'chosen') return refresh()
        if (choice.status === 'refused') status.textContent = choice.reason ?? "That folder can't be used."
        choose.disabled = false
      })
      .catch(() => {
        status.textContent = "That didn't work."
        choose.disabled = false
      })
  })
  if (settings.vaultFolder) {
    const where = element('span', 'vault-path')
    where.textContent = shortPath(settings.vaultFolder)
    where.title = settings.vaultFolder
    const stop = element('button', 'pill')
    stop.type = 'button'
    stop.textContent = 'Stop'
    stop.addEventListener('click', () => void bridge.stopVault().then(refresh))
    const buttons = element('div', 'vault-buttons')
    buttons.append(choose, stop)
    wrapper.append(where, buttons)
  } else {
    wrapper.append(choose)
  }
  wrapper.append(status)
  return wrapper
}

/** "Show one now": a notification from what's saved, with a word back on how it went. */
function reminderTestButton(): HTMLElement {
  const button = element('button', 'pill')
  button.type = 'button'
  button.textContent = 'Show one now'
  button.addEventListener('click', () => {
    button.disabled = true
    void bridge
      .showMorningReminder()
      .then((shown) => (button.textContent = shown ? 'Sent' : 'Nothing saved yet'))
      .catch(() => (button.textContent = "Couldn't send"))
      .finally(() => {
        button.disabled = false
        setTimeout(() => (button.textContent = 'Show one now'), 2_400)
      })
  })
  return button
}

function recapTestButton(): HTMLElement {
  const button = element('button', 'pill')
  button.type = 'button'
  button.textContent = "Show this week's"
  button.addEventListener('click', () => {
    button.disabled = true
    void bridge
      .showWeeklyRecap()
      .then((shown) => (button.textContent = shown ? 'Sent' : 'Keep three things first'))
      .catch(() => (button.textContent = "Couldn't send"))
      .finally(() => {
        button.disabled = false
        setTimeout(() => (button.textContent = "Show this week's"), 2_400)
      })
  })
  return button
}

function renderGeneralPane(): HTMLElement[] {
  const nameInput = document.createElement('input')
  nameInput.id = 'setting-name'
  nameInput.type = 'text'
  nameInput.className = 'setting-input'
  nameInput.maxLength = 40
  nameInput.autocomplete = 'given-name'
  nameInput.placeholder = 'First name'
  nameInput.value = settings.name ?? ''
  nameInput.setAttribute('aria-label', 'Your first name')
  const commitName = (): void => {
    const next = nameInput.value.trim() || null
    if (next !== settings.name) void applySettings({ name: next })
  }
  nameInput.addEventListener('change', commitName)

  const uses = element('div', 'chip-grid')
  uses.setAttribute('role', 'group')
  uses.setAttribute('aria-label', 'Primary use')
  for (const option of USE_OPTIONS) {
    const pillButton = element('button', 'use-pill')
    pillButton.type = 'button'
    pillButton.textContent = option.label
    pillButton.setAttribute('aria-pressed', String(settings.use === option.id))
    pillButton.addEventListener('click', () => void applySettings({ use: settings.use === option.id ? null : option.id }))
    uses.append(pillButton)
  }

  const tourButton = element('button', 'pill')
  tourButton.type = 'button'
  tourButton.textContent = 'Start tour'
  tourButton.addEventListener('click', () => bridge.openTour())
  const setupButton = element('button', 'pill')
  setupButton.type = 'button'
  setupButton.textContent = 'Check permissions'
  setupButton.addEventListener('click', () => bridge.openSetup())

  // Signed in with Google (server/src/account.ts), once signing in is switched on: optional, Wiser works the same without it.
  const accountButton = element('button', 'pill')
  accountButton.type = 'button'
  accountButton.textContent = settings.account ? 'Sign out' : 'Sign in'
  accountButton.addEventListener('click', () => {
    if (settings.account) bridge.signOut()
    else {
      bridge.signIn()
      accountButton.disabled = true
      accountButton.textContent = 'Finish in your browser…'
    }
  })
  const signedInAs = settings.account?.email ?? settings.account?.name ?? null

  return [
    settingGroup(
      settingRow('60-second tour', 'Ask, dictate and save once each, on a sample page.', tourButton),
      settingRow('Setup & permissions', 'Microphone, Accessibility and Screen Recording: what Wiser has, and what it still needs.', setupButton)
    ),
    ...(settings.canSignIn
      ? [
          settingGroup(
            settingRow(
              settings.account ? `Signed in as ${signedInAs ?? 'your Google account'}` : 'Account',
              settings.account
                ? `Wiser knows it is you on any ${DEVICE_NAME} you sign in on. Your history, scraps and dictations stay on this ${DEVICE_NAME}.`
                : `Sign in with Google so Wiser knows it is you on any ${DEVICE_NAME}. Optional: everything works without it.`,
              accountButton
            )
          )
        ]
      : []),
    settingGroup(
      settingRow('Your name', 'Used softly in questions and greetings.', nameInput),
      settingRow('Main focus', 'Helps Wiser tailor examples and card tone.', uses, true),
      settingRow(
        'Languages I speak',
        'Pick up to three, the one you use most first. Wiser listens for these when you ask aloud, and answers in the one you spoke. Dictation is heard as English unless you pick another language here; Hindi and Hinglish dictation are in beta. English and Hinglish until you change it.',
        spokenLanguagePicker(settings),
        true
      )
    ),
    switchControl(
      'setting-tutor-mode',
      'Tutor mode (Guided Mastery)',
      'Gives step-by-step hints, explains why, and asks check-questions instead of dumping the full solution immediately. Say "just give me the answer" anytime to reveal it.',
      settings.tutorMode === 'on',
      (on) => void applySettings({ tutorMode: on ? 'on' : 'off' })
    ),
    settingGroup(
      settingRow(
        'Morning reminder',
        'Once a day, after 9, a quiet notification brings back something you saved. Clicking it shows it again.',
        segmentedControl(
          [
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' }
          ],
          settings.morningReminder,
          (morningReminder) => void applySettings({ morningReminder })
        )
      ),
      settingRow('See one now', 'Sends a notification from what you have saved, so you know what it looks like.', reminderTestButton())
    ),
    settingGroup(
      settingRow(
        'Weekly recap',
        'Once a week, after 9, a quiet notification looks back on what you kept in the last seven days, if it was at least three things. Clicking it shows the list.',
        segmentedControl(
          [
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' }
          ],
          settings.weeklyRecap,
          (weeklyRecap) => void applySettings({ weeklyRecap })
        )
      ),
      settingRow('See this week\'s now', 'Sends the recap from what you kept in the last seven days, so you know what it looks like.', recapTestButton())
    ),
    switchControl(
      'setting-update-check',
      'Tell me when a new version is out',
      'Twice a day Wiser asks GitHub whether a newer version exists, and says so in the menu bar and here. Nothing about you is sent, and nothing is installed by itself.',
      settings.updateCheck === 'on',
      (on) => void applySettings({ updateCheck: on ? 'on' : 'off' })
    ),
    settingGroup(
      shortcutRow('Ask aloud (with screen context)', `Hold ${settings.shortcuts.ask}`),
      shortcutRow('Ask silently (type at cursor)', settings.shortcuts.silent),
      shortcutRow('Dictate text', `Hold ${settings.shortcuts.dictate}`),
      shortcutRow('Hands-free dictation', settings.shortcuts.handsFree)
    )
  ]
}

function renderDictationPane(): HTMLElement[] {
  return [
    settingGroup(
      settingRow(
        'Other languages when you dictate',
        'As spoken types your words in the language you said them (Hinglish stays in Roman letters). In English writes them as English instead.',
        segmentedControl(
          [
            { value: 'as-spoken', label: 'As spoken' },
            { value: 'english', label: 'In English' }
          ],
          settings.dictationLanguage,
          (dictationLanguage) => void applySettings({ dictationLanguage })
        )
      ),
      settingRow(
        'Where dictation is heard',
        settings.dictationEngine === 'device'
          ? `On this ${DEVICE_NAME}: heard offline by a model on your ${DEVICE_NAME}, and nothing you say leaves it. Slower, especially on long dictations.`
          : `Cloud: each phrase is sent when you pause, written down by Groq Whisper and tidied. Choose This ${DEVICE_NAME} to keep it offline.`,
        segmentedControl(
          [
            { value: 'cloud', label: 'Cloud' },
            { value: 'device', label: 'This Mac' }
          ],
          settings.dictationEngine,
          (dictationEngine) => void applySettings({ dictationEngine })
        )
      )
    ),
    settingGroup(
      settingRow(
        'Words Wiser should spell right',
        `Names, products and jargon you dictate, one per line, so "Supabase" does not come out as "super base". They go with each dictation to the speech and tidy services (like your voice does) and are kept only on this ${DEVICE_NAME}.`,
        customWordsEditor(),
        true
      )
    ),
    settingGroup(
      settingRow(
        'Spoken shortcuts',
        `Say a phrase on its own while dictating and Wiser writes its text instead: your sign-off, your address, a link you share often. Kept only on this ${DEVICE_NAME}.`,
        spokenShortcutsEditor(),
        true
      )
    )
  ]
}

let micTestStream: MediaStream | null = null
let micTestContext: AudioContext | null = null
let micTestTimer: ReturnType<typeof setInterval> | null = null

function stopMicTest(): void {
  if (micTestTimer) clearInterval(micTestTimer)
  micTestTimer = null
  micTestStream?.getTracks().forEach((track) => track.stop())
  micTestStream = null
  void micTestContext?.close().catch(() => undefined)
  micTestContext = null
}

function microphoneControl(): HTMLElement {
  const wrap = element('div', 'mic-picker')
  const row = element('div', 'mic-picker__row')
  const select = document.createElement('select')
  select.className = 'mic-select'
  select.setAttribute('aria-label', 'Microphone input')

  const testBtn = document.createElement('button')
  testBtn.type = 'button'
  testBtn.className = 'pill mic-test-btn'
  testBtn.textContent = 'Test mic'

  const meter = element('div', 'mic-meter')
  const meterFill = element('div', 'mic-meter__fill')
  meter.append(meterFill)

  const populateDevices = async (): Promise<void> => {
    const current = settings.microphone || 'auto'
    const options: Array<{ value: string; label: string }> = [
      { value: 'auto', label: 'Auto (prefer Bluetooth headset / earpods)' }
    ]
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
      let unnamed = 1
      for (const device of devices) {
        if (device.deviceId === 'default' || device.deviceId === 'communications') continue
        const label = device.label.trim() || `Microphone ${unnamed++}`
        options.push({ value: device.deviceId, label })
      }
    } catch {
      // Keep Auto option only
    }
    select.replaceChildren(
      ...options.map((opt) => {
        const option = document.createElement('option')
        option.value = opt.value
        option.textContent = opt.label
        return option
      })
    )
    select.value = options.some((opt) => opt.value === current) ? current : 'auto'
  }

  void populateDevices()
  select.addEventListener('change', () => {
    const chosen = select.value
    void applySettings({ microphone: chosen })
    if (micTestStream) {
      stopMicTest()
      void startMicTest()
    }
  })

  const startMicTest = async (): Promise<void> => {
    stopMicTest()
    testBtn.textContent = 'Stop'
    testBtn.classList.add('is-testing')
    try {
      const deviceId = select.value
      const constraints: MediaStreamConstraints =
        deviceId && deviceId !== 'auto'
          ? { audio: { deviceId: { ideal: deviceId } }, video: false }
          : { audio: true, video: false }
      micTestStream = await navigator.mediaDevices.getUserMedia(constraints)
      void populateDevices()
      micTestContext = new AudioContext()
      await micTestContext.resume().catch(() => undefined)
      const analyser = micTestContext.createAnalyser()
      analyser.fftSize = 512
      micTestContext.createMediaStreamSource(micTestStream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      micTestTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (const s of samples) sum += s * s
        const rms = Math.sqrt(sum / samples.length)
        const pct = Math.min(100, Math.round(Math.sqrt(Math.max(0, rms - 0.003)) * 320))
        meterFill.style.width = `${pct}%`
      }, 40)
    } catch {
      stopMicTest()
      testBtn.textContent = 'Mic blocked'
      testBtn.classList.remove('is-testing')
      meterFill.style.width = '0%'
    }
  }

  testBtn.addEventListener('click', () => {
    if (micTestStream) {
      stopMicTest()
      testBtn.textContent = 'Test mic'
      testBtn.classList.remove('is-testing')
      meterFill.style.width = '0%'
    } else {
      void startMicTest()
    }
  })

  row.append(select, testBtn)
  wrap.append(row, meter)
  return wrap
}

function renderVoicePane(): HTMLElement[] {
  const systemState = systemColorQuery.matches ? 'Dark' : 'Light'

  return [
    settingGroup(
      settingRow(
        'Speaking voice',
        'Voice used when answering English questions aloud.',
        segmentedControl(
          ENGLISH_VOICES.map((voice) => ({ value: voice.name, label: voice.label })),
          settings.voice,
          (voice) => void applySettings({ voice })
        )
      ),
      settingRow(
        'Microphone',
        'Choose which input Wiser listens on and test its live volume level.',
        microphoneControl(),
        true
      ),
      settingRow(
        'Voice question key',
        'Hold this key or combo to ask about your screen or circle an area.',
        segmentedControl(
          [
            { value: 'ctrl-alt', label: isMac ? '⌃ + ⌥' : 'Ctrl + Left Alt' },
            { value: 'f8', label: 'F8' }
          ],
          settings.askKey,
          (askKey) => void applySettings({ askKey })
        )
      ),
      settingRow(
        'Dictation key',
        'Hold to dictate, or double-tap for hands-free dictation.',
        segmentedControl(
          [
            { value: 'right-alt', label: isMac ? 'Right ⌥' : 'Right Alt' },
            { value: 'left-alt', label: isMac ? 'Left ⌥' : 'Left Alt' },
            { value: 'caps-lock', label: 'Caps Lock' },
            { value: 'right-ctrl', label: 'Right Ctrl' },
            { value: 'f9', label: 'F9' }
          ],
          settings.dictationKey,
          (dictationKey) => void applySettings({ dictationKey })
        )
      )
    ),
    settingGroup(
      settingRow(
        'Theme',
        'Applies across the Hub and Settings dialog.',
        segmentedControl(
          [
            { value: 'system', label: `System (${systemState})` },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' }
          ],
          settings.theme,
          (theme) => void applySettings({ theme })
        )
      ),
      settingRow(
        'Cursor indicator',
        'Opacity of the tiny listening capsule near your cursor.',
        segmentedControl(
          [
            { value: 1, label: 'Full' },
            { value: 0.6, label: 'Subtle' },
            { value: 0.3, label: 'Faint' }
          ],
          settings.buddyOpacity,
          (buddyOpacity) => void applySettings({ buddyOpacity }),
          (a, b) => Math.abs(a - b) < 0.05
        )
      ),
      settingRow(
        'Motion',
        'Control spring transitions across overlay and Hub.',
        segmentedControl(
          [
            { value: 'system', label: 'System' },
            { value: 'full', label: 'Full' },
            { value: 'reduced', label: 'Reduced' }
          ],
          settings.motion,
          (motion) => void applySettings({ motion })
        )
      ),
      settingRow(
        'Screen capture note',
        'A short note when Wiser looks at your screen. The corner marks and the red dot always show.',
        segmentedControl(
          [
            { value: 'brief', label: 'Brief' },
            { value: 'off', label: 'Off' }
          ],
          settings.captureCue,
          (captureCue) => void applySettings({ captureCue })
        )
      )
    )
  ]
}

function renderPrivacyPane(): HTMLElement[] {
  const clearBtn = element('button', 'clear')
  clearBtn.type = 'button'
  clearBtn.id = 'clear-history'
  clearBtn.dataset['state'] = clearState
  clearBtn.disabled = snapshot.entries.length === 0 && clearState !== 'done'
  const fill = element('span', 'clear__fill')
  fill.setAttribute('aria-hidden', 'true')
  const labelSpan = element('span', 'clear__label')
  labelSpan.innerHTML = clearState === 'done' ? CLEAR_LABELS.done : CLEAR_LABELS.idle
  clearBtn.append(fill, labelSpan)
  clearButtonRef = clearBtn

  let labelTimer: ReturnType<typeof setTimeout> | null = null
  const updateLabel = (html: string): void => {
    labelSpan.innerHTML = html
    labelSpan.classList.remove('is-arriving')
    void labelSpan.offsetWidth
    labelSpan.classList.add('is-arriving')
  }

  const clearHold = bindHoldToConfirm(clearBtn, {
    onProgress: (value) => clearBtn.style.setProperty('--hold', String(value)),
    onHolding: (isHolding) => {
      if (labelTimer) clearTimeout(labelTimer)
      labelTimer = null
      if (clearState === 'done') return
      if (isHolding) {
        clearState = 'holding'
        labelTimer = setTimeout(() => updateLabel(CLEAR_LABELS.holding), CLEAR_HOLDING_LABEL_DELAY_MS)
      } else {
        clearState = 'idle'
        if (labelSpan.innerHTML !== CLEAR_LABELS.idle) updateLabel(CLEAR_LABELS.idle)
      }
    },
    onComplete: () => {
      if (labelTimer) clearTimeout(labelTimer)
      clearState = 'done'
      clearBtn.dataset['state'] = 'done'
      updateLabel(CLEAR_LABELS.done)
      void bridge.clear().then((fresh) => {
        snapshot = fresh
        openCards.clear()
        fullAnswers.clear()
        render()
      })
      setTimeout(() => {
        clearState = 'idle'
        clearBtn.dataset['state'] = 'idle'
        clearHold.reset()
        updateLabel(CLEAR_LABELS.idle)
        clearBtn.disabled = snapshot.entries.length === 0
      }, CLEAR_RESET_MS)
    },
    isReducedMotion
  })

  const soon = text('span', 'setting-soon', 'Soon')
  return [
    switchControl('setting-keeping', `Keep history on this ${DEVICE_NAME}`, snapshot.keeping ? 'Recording local questions, dictations and cards.' : 'Paused: nothing new is saved.', snapshot.keeping, (keep) => {
      void setKeeping(keep).then(() => renderSettings())
    }),
    settingGroup(
      settingRow(
        'Keep it for',
        `Everything you asked, dictated and were shown, on this ${DEVICE_NAME}. It is only text, so years of it take little room. A shorter time removes anything older straight away.`,
        segmentedControl(
          [
            { value: 'forever', label: 'Forever' },
            { value: 'year', label: '1 year' },
            { value: 'quarter', label: '3 months' }
          ],
          settings.historyKeep,
          // The history refreshes by itself when anything older goes (it tells the window it changed).
          (historyKeep) => void applySettings({ historyKeep })
        )
      )
    ),
    switchControl(
      'setting-conversation-memory',
      'Let Wiser remember past conversations',
      `So you can ask "what did we figure out about Two Sum?" or "show me that engine picture again", however long ago. A short summary of your recent conversations is kept on Wiser's server for this, and an older one goes with a question only when its words plainly match it. Off: Wiser forgets them there, and they stay in History on this ${DEVICE_NAME}.`,
      settings.conversationMemory === 'on',
      (on) => void applySettings({ conversationMemory: on ? 'on' : 'off' })
    ),
    switchControl(
      'setting-dictation-memory',
      'Let Wiser look back at what I dictated',
      snapshot.keeping
        ? 'So you can ask "what did I dictate about the budget?". Short excerpts of the last two weeks go to the AI with each question, like the screenshot does; older ones only when a question\'s words plainly match them. Off until you turn it on.'
        : `Needs "Keep history on this ${DEVICE_NAME}" above, since that is where dictations are kept.`,
      settings.dictationMemory === 'on' && snapshot.keeping,
      (on) => void applySettings({ dictationMemory: on ? 'on' : 'off' })
    ),
    switchControl(
      'setting-dictation-recordings',
      'Keep a recording of each dictation',
      snapshot.keeping
        ? `Saves what you said, as audio on this ${DEVICE_NAME}, so you can play it back in History. It is never uploaded, and goes when you delete the entry, or when it is older than you keep history for. Unlike text, a recording cannot have passwords masked. Turning this off stops new recordings; ones already kept stay until you delete them. Off until you turn it on.`
        : `Needs "Keep history on this ${DEVICE_NAME}" above, since that is where dictations are kept.`,
      settings.dictationRecordings === 'on' && snapshot.keeping,
      (on) => void applySettings({ dictationRecordings: on ? 'on' : 'off' })
    ),
    settingGroup(
      settingRow(
        'Save scraps and conversations to a folder',
        'Each scrap is written as a Markdown note, with its picture and recording, into a "Wiser" folder inside the one you pick, and each conversation and day as a note linked to them. Open it in Obsidian or any notes app. Wiser never touches a note you edited.',
        vaultControl()
      )
    ),
    settingGroup(
      settingRow(
        'On iPhone',
        `Your scrapbook is a plain folder on this ${DEVICE_NAME}, and you can export it any time. When Wiser comes to iPhone, thoughts you send from your phone will land on this same board.`,
        soon
      )
    ),
    settingGroup(settingRow('Clear all history', 'Removes all saved items locally. Cannot be undone.', clearBtn)),
    text('p', 'privacy-note', `Kept in a file on this ${DEVICE_NAME} and never uploaded, apart from the conversation summaries and short dictation excerpts you can switch on above. No screenshots are kept, and no audio unless you ask for it: a scrap you save keeps your voice saying it and a picture of the part you circled or your screen, and the switch above keeps a recording of each dictation. Passwords and secret keys are masked in the text that is kept, not in recordings.`)
  ]
}

function renderSettings(): void {
  clearButtonRef = null
  settingsTitle.textContent = SECTION_TITLES[activeSection]
  for (const tab of Array.from(settingsNav.querySelectorAll<HTMLButtonElement>('.settings-tab'))) {
    tab.setAttribute('aria-current', String(tab.dataset['section'] === activeSection))
  }
  const nodes =
    activeSection === 'general'
      ? renderGeneralPane()
      : activeSection === 'dictation'
        ? renderDictationPane()
        : activeSection === 'voice'
          ? renderVoicePane()
          : renderPrivacyPane()
  settingsContent.replaceChildren(...nodes)
}

function openSettingsModal(section: SettingsSection = activeSection): void {
  activeSection = section
  renderSettings()
  if (!settingsDialog.open) settingsDialog.showModal()
  const firstControl = settingsContent.querySelector<HTMLElement>('input, button')
  firstControl?.focus()
}

// Fallback for engines without `dialog[closedby="any"]`: require press and release outside the dialog bounds.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (event: PointerEvent): boolean => {
    const rect = settingsDialog.getBoundingClientRect()
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
  }
  let pressedOutside = false
  settingsDialog.addEventListener('pointerdown', (event) => {
    pressedOutside = isOutsideDialog(event)
  })
  settingsDialog.addEventListener('pointerup', (event) => {
    if (pressedOutside && isOutsideDialog(event)) settingsDialog.close()
  })
}

settingsDialog.addEventListener('close', () => {
  stopMicTest()
})

settingsNav.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.settings-tab')
  const section = button?.dataset['section'] as SettingsSection | undefined
  if (!section) return
  stopMicTest()
  activeSection = section
  renderSettings()
})

// ---------- wiring & lifecycle ----------

async function removeEntry(id: string, row?: HTMLElement): Promise<void> {
  if (leavingIds.has(id)) return
  if (row && !isReducedMotion()) {
    leavingIds.add(id)
    row.classList.add('is-leaving')
    await new Promise<void>((resolve) => {
      row.addEventListener('animationend', (event) => event.target === row && resolve())
      // Never wait on an animation that might not run.
      setTimeout(resolve, 320)
    })
    leavingIds.delete(id)
  }
  snapshot = await bridge.remove(id)
  render()
}

async function removeThread(thread: ActivityEntry[], row: HTMLElement): Promise<void> {
  const [first, ...rest] = thread
  for (const entry of rest) snapshot = await bridge.remove(entry.id)
  if (first) await removeEntry(first.id, row)
}

async function setKeeping(keep: boolean): Promise<void> {
  snapshot = await bridge.setKeeping(keep)
  render()
}

function renderClearState(): void {
  if (clearButtonRef) clearButtonRef.disabled = snapshot.entries.length === 0 && clearState !== 'done'
}

/** One failing part must not blank the page: it is reported, and the rest still draws. */
function safely(name: string, draw: () => void): void {
  try {
    draw()
  } catch (error) {
    console.error(`Hub: ${name} did not draw`, error)
  }
}

function renderStudyWorkspaceView(ws: StudyWorkspaceState): HTMLElement {
  const container = element('div', 'study-ws')
  const topBar = element('div', 'study-ws__bar')
  const backBtn = element('button', 'button-pill')
  backBtn.type = 'button'
  backBtn.textContent = '← Back to Study Vault'
  backBtn.addEventListener('click', () => {
    activeStudyWorkspace = null
    activeQuiz = null
    renderStudyVault()
  })
  const quizActionBtn = element('button', 'button-pill button-pill--primary')
  quizActionBtn.type = 'button'
  quizActionBtn.textContent = activeQuiz ? 'Restart Quiz' : 'Start Quiz'
  quizActionBtn.addEventListener('click', () => void startStudyQuiz(ws.materialId, ws.materialTitle))
  topBar.append(backBtn, text('h2', 'study-ws__title', ws.materialTitle), quizActionBtn)

  const body = element('div', 'study-ws__body')

  // Left pane: ONLY this specific PDF/note's summary, notes, and gaps
  const notesPane = element('aside', 'study-ws__notes')
  notesPane.append(
    text('span', 'study-card__date', ws.dateStr),
    text('h3', 'study-ws__notes-heading', 'Notes & Summary'),
    text('p', 'study-ws__notes-headline', ws.headline)
  )
  if (ws.preview && ws.preview !== ws.headline) {
    notesPane.append(text('p', 'study-ws__notes-preview', ws.preview))
  }

  // Right pane: ONLY Quiz + Discussion for this specific PDF
  const chatPane = element('section', 'study-ws__chat')
  const stream = element('div', 'chat study-ws__stream')
  stream.setAttribute('role', 'log')

  if (activeQuiz && activeQuiz.materialId === ws.materialId) {
    const quiz = activeQuiz
    const maxSteps = Math.min(4, quiz.pool.length || 4)
    const encouragements = ['Nice work! Spot on.', 'Great job — that’s right!', 'Exactly right! Keep going.', 'Well done!']

    const finishQuizAndAnalyze = (): void => {
      if (!activeQuiz) return
      activeQuiz.submitting = true
      activeQuiz.awaitingContinue = false
      renderStudyVault()
      void bridge
        .submitStudyQuiz({
          materialId: activeQuiz.materialId,
          materialTitle: activeQuiz.materialTitle,
          answers: activeQuiz.answers,
          peakDifficulty: activeQuiz.peakDifficulty
        })
        .then(async (analysis) => {
          if (activeQuiz) {
            activeQuiz.submitting = false
            activeQuiz.analysis = analysis
          }
          quizInsights = await bridge.listQuizInsights()
          renderStudyVault()
        })
    }

    const advanceToNextQuestion = (): void => {
      if (!activeQuiz) return
      if (activeQuiz.answers.length >= maxSteps) {
        finishQuizAndAnalyze()
        return
      }
      const nextQ = pickNextAdaptiveQuestion(activeQuiz.pool, activeQuiz.usedIds, activeQuiz.currentDifficulty)
      if (!nextQ) {
        finishQuizAndAnalyze()
        return
      }
      activeQuiz.currentQuestion = nextQ
      activeQuiz.currentDifficulty = nextQ.difficulty
      activeQuiz.awaitingContinue = false
      renderStudyVault()
    }

    const submitQuizAnswer = (userAnswer: string, isCorrect: boolean): void => {
      if (!activeQuiz || !activeQuiz.currentQuestion || activeQuiz.awaitingContinue) return
      const cur = activeQuiz.currentQuestion
      activeQuiz.usedIds.add(cur.id)
      activeQuiz.answers.push({
        questionId: cur.id,
        difficulty: cur.difficulty,
        kind: cur.kind,
        prompt: cur.prompt,
        concept: cur.concept,
        ...(cur.prerequisite ? { prerequisite: cur.prerequisite } : {}),
        correctAnswer: cur.correctAnswer,
        userAnswer,
        isCorrect
      })
      activeQuiz.turns.push({
        prompt: cur.prompt,
        userAnswer,
        isCorrect,
        correctAnswer: cur.correctAnswer,
        explanation: cur.explanation || ''
      })
      const nextDiff = stepDifficulty(activeQuiz.currentDifficulty, isCorrect)
      activeQuiz.currentDifficulty = nextDiff
      if (DIFFICULTY_RANK[nextDiff] > DIFFICULTY_RANK[activeQuiz.peakDifficulty]) {
        activeQuiz.peakDifficulty = nextDiff
      }
      if (isCorrect) {
        advanceToNextQuestion()
      } else {
        activeQuiz.awaitingContinue = true
        renderStudyVault()
      }
    }

    quiz.turns.forEach((turn, idx) => {
      stream.append(chatBubble('wiser', chatWords(turn.prompt)))
      stream.append(chatBubble('you', chatWords(turn.userAnswer)))
      if (turn.isCorrect) {
        stream.append(chatBubble('wiser', chatWords(encouragements[idx % encouragements.length]!)))
      } else {
        const nodes: Node[] = [
          chatWords(`Not quite — the correct answer is: ${turn.correctAnswer}.`),
          ...(turn.explanation ? [chatWords(turn.explanation, 'chat-msg__text study-quiz-explain')] : [])
        ]
        if (quiz.awaitingContinue && idx === quiz.turns.length - 1) {
          const contBtn = element('button', 'button-pill button-pill--primary study-quiz-next')
          contBtn.type = 'button'
          contBtn.textContent = quiz.answers.length >= maxSteps ? 'See summary' : 'Next question'
          contBtn.addEventListener('click', advanceToNextQuestion)
          nodes.push(contBtn)
        }
        stream.append(chatBubble('wiser', ...nodes))
      }
    })

    if (quiz.loading) {
      const typing = element('span', 'chat-typing')
      typing.append(element('i', ''), element('i', ''), element('i', ''))
      stream.append(chatBubble('wiser', chatWords('Reading your notes and preparing a quick quiz…'), typing))
    } else if (quiz.error) {
      stream.append(chatWords(quiz.error, 'chat-error'))
    } else if (quiz.submitting) {
      const typing = element('span', 'chat-typing')
      typing.append(element('i', ''), element('i', ''), element('i', ''))
      stream.append(chatBubble('wiser', chatWords('Analyzing your answers…'), typing))
    } else if (quiz.analysis) {
      const a = quiz.analysis
      const summaryNodes: Node[] = [chatWords(`You scored ${a.score} out of ${a.total}. ${a.gapSummary}`)]
      if (a.weakConcepts.length) {
        const weakRow = element('p', 'study-gap-line')
        weakRow.append(text('span', '', 'Topics to revisit: '), text('strong', '', a.weakConcepts.join(', ')))
        summaryNodes.push(weakRow)
      }
      if (a.missingPrerequisites.length) {
        const preRow = element('p', 'study-gap-line')
        preRow.append(text('span', '', 'Helpful prerequisites: '), text('strong', '', a.missingPrerequisites.join(', ')))
        summaryNodes.push(preRow)
      }
      if (a.revisionRecommendations.length) {
        const recList = element('ul', 'study-gap-recs')
        a.revisionRecommendations.forEach((r) => {
          const li = document.createElement('li')
          li.textContent = r
          recList.append(li)
        })
        summaryNodes.push(recList)
      }
      stream.append(chatBubble('wiser', ...summaryNodes))
    } else if (!quiz.awaitingContinue && quiz.currentQuestion) {
      const q = quiz.currentQuestion
      const qNodes: Node[] = [chatWords(q.prompt)]
      if (q.kind === 'mcq' && q.options?.length) {
        const opts = element('div', 'study-quiz-options')
        q.options.forEach((opt) => {
          const btn = element('button', 'study-quiz-option')
          btn.type = 'button'
          btn.textContent = opt
          btn.addEventListener('click', () => {
            const ok = opt.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()
            submitQuizAnswer(opt, ok)
          })
          opts.append(btn)
        })
        qNodes.push(opts)
      } else {
        const shortForm = element('form', 'study-quiz-short')
        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'study-url-form__input'
        input.placeholder = 'Type your answer…'
        const submitBtn = element('button', 'button-pill button-pill--primary')
        submitBtn.type = 'submit'
        submitBtn.textContent = 'Send'
        shortForm.addEventListener('submit', (e) => {
          e.preventDefault()
          const val = input.value.trim()
          if (!val) return
          submitQuizAnswer(val, evaluateShortAnswer(val, q.correctAnswer))
        })
        shortForm.append(input, submitBtn)
        qNodes.push(shortForm)
      }
      stream.append(chatBubble('wiser', ...qNodes))
    }
  }

  // Dedicated PDF discussion messages
  if (ws.chatMessages.length === 0 && !activeQuiz) {
    stream.append(chatWords(`Ask any question about "${ws.materialTitle}" below, or click Start Quiz above.`, 'chat-hint'))
  }
  for (const msg of ws.chatMessages) {
    if (msg.role === 'wiser' && msg.entry) {
      const nodes: Node[] = []
      if (msg.entry.said) nodes.push(chatWords(msg.entry.said))
      ;(msg.entry.cards ?? []).forEach((_, idx) => openCards.add(`${msg.entry!.id}:${idx}`))
      nodes.push(...askExtras(msg.entry))
      if (nodes.length === 0) nodes.push(chatWords(msg.text))
      stream.append(chatBubble('wiser', ...nodes))
    } else {
      stream.append(chatBubble(msg.role, chatWords(msg.text)))
    }
  }
  if (ws.chatPending) {
    stream.append(chatBubble('you', chatWords(ws.chatPending)))
    const typing = element('span', 'chat-typing')
    typing.append(element('i', ''), element('i', ''), element('i', ''))
    stream.append(chatBubble('wiser', typing))
  }
  if (ws.chatError) stream.append(chatWords(ws.chatError, 'chat-error'))

  const composer = element('form', 'study-ws__composer')
  const wsInput = document.createElement('input')
  wsInput.type = 'text'
  wsInput.className = 'study-url-form__input'
  wsInput.placeholder = `Ask a doubt about "${ws.materialTitle}"…`
  wsInput.disabled = ws.chatPending !== null
  const wsSend = element('button', 'button-pill button-pill--primary')
  wsSend.type = 'submit'
  wsSend.textContent = 'Ask'
  wsSend.disabled = ws.chatPending !== null
  composer.addEventListener('submit', (e) => {
    e.preventDefault()
    const raw = wsInput.value.trim()
    if (!raw || ws.chatPending !== null) return
    ws.chatPending = raw
    ws.chatError = null
    renderStudyVault()
    void (async () => {
      const prompt = ws.threadId ? raw : `Using my study material "${ws.materialTitle}": ${raw}`
      const res = await bridge.chat(ws.threadId, prompt)
      ws.chatPending = null
      if (res.ok) {
        if (res.threadId) ws.threadId = res.threadId
        ws.chatMessages.push({ role: 'you', text: raw })
        snapshot = await bridge.list()
        const latest = snapshot.entries.find((entry) => entry.kind === 'ask' && threadOf(entry) === ws.threadId)
        const matching = snapshot.entries
          .filter((entry) => entry.kind === 'ask' && threadOf(entry) === ws.threadId)
          .sort((a, b) => a.at - b.at)
          .at(-1)
        const targetEntry = matching ?? latest
        const reply = targetEntry?.said || 'Answered.'
        ws.chatMessages.push({ role: 'wiser', text: reply, ...(targetEntry ? { entry: targetEntry } : {}) })
      } else {
        ws.chatError = res.message
      }
      renderStudyVault()
    })()
  })
  composer.append(wsInput, wsSend)

  chatPane.append(stream, composer)
  body.append(notesPane, chatPane)
  container.append(topBar, body)
  requestAnimationFrame(() => (stream.scrollTop = stream.scrollHeight))
  return container
}

function renderStudyVault(): void {
  pageTitle.textContent = activeStudyWorkspace ? activeStudyWorkspace.materialTitle : 'Study Vault'
  pageNote.textContent = activeStudyWorkspace
    ? 'Focused notes, quiz, and discussion for this material only.'
    : 'Upload PDFs, PowerPoint slides, Markdown/TXT notes, or ingest webpages & YouTube lectures for RAG answers.'
  clearPinboards()
  sheetElement.classList.remove('is-empty')

  if (activeStudyWorkspace) {
    listElement.replaceChildren(renderStudyWorkspaceView(activeStudyWorkspace))
    return
  }

  const wrap = element('div', 'study-vault')

  // 1. Multi-Format File Dropzone + Picker
  const dropzone = element('div', 'study-dropzone')
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = '.pdf,.pptx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp'
  fileInput.multiple = true
  fileInput.hidden = true

  const dropIcon = element('div', 'study-dropzone__icon')
  dropIcon.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>'
  const dropTitle = text('strong', 'study-dropzone__title', 'Drop PDFs, slides, notes, or handwritten images')
  const dropSub = text('span', 'study-dropzone__sub', 'Automatically indexed for Q&A and adaptive quizzes')
  const pickBtn = element('button', 'study-dropzone__btn')
  pickBtn.type = 'button'
  pickBtn.textContent = isStudyBusy ? 'Processing…' : 'Choose files'
  pickBtn.disabled = isStudyBusy
  pickBtn.addEventListener('click', () => fileInput.click())

  const handleFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0 || isStudyBusy) return
    isStudyBusy = true
    studyStatus = { kind: 'info', text: `Ingesting ${files.length} file${files.length === 1 ? '' : 's'}…` }
    renderStudyVault()
    let added = 0
    let lastError = ''
    let lastAddedMaterial: StudyMaterialSummary | null = null
    for (const file of Array.from(files)) {
      const base64 = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : ''
          resolve(result.includes(',') ? (result.split(',')[1] ?? '') : '')
        }
        reader.onerror = () => resolve('')
        reader.readAsDataURL(file)
      })
      const res = await bridge.ingestStudyFile({ fileName: file.name, base64 })
      if (res.ok) {
        added += 1
        lastAddedMaterial = res.material
      } else lastError = `${file.name}: ${res.error}`
    }
    studyMaterials = await bridge.listStudyMaterials()
    isStudyBusy = false
    studyStatus = lastError
      ? { kind: 'error', text: added > 0 ? `Added ${added} file(s). ${lastError}` : lastError }
      : { kind: 'info', text: `Added ${added} study material${added === 1 ? '' : 's'} to your Knowledge Base.` }
    if (lastAddedMaterial) {
      selectedStudyFolderDate = new Date(lastAddedMaterial.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
      void startStudyQuiz(lastAddedMaterial.id, lastAddedMaterial.title)
    }
    render()
  }

  fileInput.addEventListener('change', () => void handleFiles(fileInput.files))
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault()
    dropzone.classList.add('is-dragover')
  })
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'))
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault()
    dropzone.classList.remove('is-dragover')
    void handleFiles(e.dataTransfer?.files ?? null)
  })
  dropzone.append(fileInput, dropIcon, dropTitle, dropSub, pickBtn)

  // 2. One-Click Webpage / YouTube Lecture Ingestion Bar
  const urlForm = element('form', 'study-url-form')
  const urlInput = document.createElement('input')
  urlInput.type = 'url'
  urlInput.className = 'study-url-form__input'
  urlInput.placeholder = 'Paste a webpage, documentation link, or YouTube lecture URL…'
  urlInput.disabled = isStudyBusy
  const urlBtn = element('button', 'button-pill study-url-form__btn')
  urlBtn.type = 'submit'
  urlBtn.textContent = isStudyBusy ? 'Ingesting…' : 'Ingest URL'
  urlBtn.disabled = isStudyBusy
  urlForm.addEventListener('submit', (e) => {
    e.preventDefault()
    const raw = urlInput.value.trim()
    if (!raw || isStudyBusy) return
    void (async () => {
      isStudyBusy = true
      studyStatus = { kind: 'info', text: 'Extracting text / transcript from URL…' }
      renderStudyVault()
      const res = await bridge.ingestStudyUrl(raw)
      studyMaterials = await bridge.listStudyMaterials()
      isStudyBusy = false
      if (res.ok) {
        urlInput.value = ''
        studyStatus = { kind: 'info', text: `Ingested "${res.material.title}" (${res.material.chunkCount} chunks).` }
        selectedStudyFolderDate = new Date(res.material.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
        void startStudyQuiz(res.material.id, res.material.title)
      } else {
        studyStatus = { kind: 'error', text: res.error }
      }
      render()
    })()
  })
  urlForm.append(urlInput, urlBtn)

  wrap.append(dropzone, urlForm)
  if (studyStatus) {
    wrap.append(text('p', `study-status ${studyStatus.kind === 'error' ? 'is-error' : ''}`, studyStatus.text))
  }

  // 3. Ingested Knowledge Base Materials List
  const q = query.trim().toLowerCase()
  const visible = q
    ? studyMaterials.filter((m) => m.title.toLowerCase().includes(q) || m.preview.toLowerCase().includes(q) || m.sourceType.includes(q))
    : studyMaterials

  if (visible.length === 0) {
    const empty = element('div', 'study-empty')
    empty.append(
      text('h3', '', studyMaterials.length === 0 ? 'Your Study Vault is empty' : 'No matching study materials'),
      text('p', '', studyMaterials.length === 0 ? 'Upload notes, slides, PDFs, or paste a lecture link above.' : 'Try another search keyword.')
    )
    wrap.append(empty)
  } else {
    // 3a. Glass Book Folders grouped by date/topic (Dec 4 -> AI, Dec 5 -> Personal)
    const folderNameForDate = (timestamp: number): string => {
      const d = new Date(timestamp)
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      const key = `${y}-${m}-${day}`
      if (key === '2026-12-04') return 'AI'
      if (key === '2026-12-05') return 'Personal'
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    }

    const folderGroups = new Map<string, StudyMaterialSummary[]>()
    for (const m of visible) {
      const dateStr = folderNameForDate(m.createdAt)
      const list = folderGroups.get(dateStr) ?? []
      list.push(m)
      folderGroups.set(dateStr, list)
    }
    if (selectedStudyFolderDate && !folderGroups.has(selectedStudyFolderDate)) {
      selectedStudyFolderDate = null
    }

    const folderShelf = element('div', 'study-folder-shelf')
    for (const [dateStr, groupItems] of folderGroups.entries()) {
      const isOpen = selectedStudyFolderDate === dateStr
      const folderBtn = element('button', `study-folder ${isOpen ? 'is-open' : ''}`)
      folderBtn.type = 'button'
      folderBtn.setAttribute('aria-pressed', String(isOpen))
      folderBtn.addEventListener('click', () => {
        selectedStudyFolderDate = isOpen ? null : dateStr
        renderStudyVault()
      })

      const book = element('div', 'study-folder__book')
      const backCover = element('div', 'study-folder__back')
      const spine = element('div', 'study-folder__spine')
      const papers = element('div', 'study-folder__papers')
      groupItems.slice(0, 3).forEach((item, idx) => {
        const sheet = element('div', `study-folder__paper study-folder__paper--${idx}`)
        sheet.append(text('span', 'study-folder__paper-title', item.title))
        papers.append(sheet)
      })
      const frontCover = element('div', 'study-folder__front')
      frontCover.append(
        text('span', 'study-folder__count', `${groupItems.length} ${groupItems.length === 1 ? 'note' : 'notes'}`),
        text('span', 'study-folder__badge', 'Vault')
      )
      book.append(backCover, spine, papers, frontCover)

      const labelWrap = element('div', 'study-folder__meta')
      labelWrap.append(text('span', 'study-folder__label', dateStr))
      folderBtn.append(book, labelWrap)
      folderShelf.append(folderBtn)
    }
    wrap.append(folderShelf)

    // 3b. Expanded folder drawer: clean, non-overlapping draggable cards when a folder is clicked
    const activeItems = selectedStudyFolderDate ? folderGroups.get(selectedStudyFolderDate) : null
    if (activeItems && selectedStudyFolderDate) {
      const panel = element('section', 'study-folder-panel')
      const panelHead = element('div', 'study-folder-panel__head')
      panelHead.append(
        text('h3', 'study-folder-panel__title', `${selectedStudyFolderDate} · ${activeItems.length} ${activeItems.length === 1 ? 'file' : 'files'}`),
        text('span', 'study-folder-panel__hint', 'Drag a file into the drop bar below or click Ask in Chat')
      )

      const grid = element('div', 'study-grid')
      for (const m of activeItems) {
        const card = element('article', 'study-card')
        card.draggable = true
        card.addEventListener('dragstart', (e) => {
          card.classList.add('is-dragging')
          e.dataTransfer?.setData('application/x-wiser-study', JSON.stringify({ id: m.id, title: m.title }))
          e.dataTransfer?.setData('text/plain', `${m.title}\n\n${m.headline || m.preview}`)
        })
        card.addEventListener('dragend', () => card.classList.remove('is-dragging'))

        const head = element('header', 'study-card__head')
        head.append(text('span', 'study-card__date', selectedStudyFolderDate))
        if (m.sourceUrl) {
          const link = element('button', 'scrap-card__link')
          link.type = 'button'
          link.textContent = linkSite(m.sourceUrl) || 'Source'
          link.addEventListener('click', () => bridge.openReference(m.sourceUrl!))
          head.append(link)
        }
        const title = text('h3', 'study-card__title', m.title)
        const headline = text('p', 'study-card__preview', m.headline || m.preview)
        const tools = element('footer', 'study-card__tools')
        const askBtn = element('button', 'scrap-card__ask')
        askBtn.type = 'button'
        askBtn.textContent = 'Ask in Chat'
        askBtn.addEventListener('click', () => openStudyWorkspace(m, false))
        const quizBtn = element('button', 'scrap-card__ask')
        quizBtn.type = 'button'
        quizBtn.textContent = 'Quiz'
        quizBtn.addEventListener('click', () => openStudyWorkspace(m, true))
        const removeBtn = iconButton('trash', 'Remove from Study Vault', () => {
          void bridge.removeStudyMaterial(m.id).then((list) => {
            studyMaterials = list
            render()
          })
        }, true)
        tools.append(askBtn, quizBtn, removeBtn)
        card.append(head, title, headline, tools)
        grid.append(card)
      }

      const dropAskZone = element('div', 'study-drop-ask')
      dropAskZone.textContent = 'Drop a file here to open it in Chat'
      dropAskZone.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types.includes('application/x-wiser-study')) {
          e.preventDefault()
          dropAskZone.classList.add('is-dragover')
        }
      })
      dropAskZone.addEventListener('dragleave', () => dropAskZone.classList.remove('is-dragover'))
      dropAskZone.addEventListener('drop', (e) => {
        e.preventDefault()
        dropAskZone.classList.remove('is-dragover')
        const raw = e.dataTransfer?.getData('application/x-wiser-study')
        if (!raw) return
        try {
          const parsed = JSON.parse(raw) as { id?: string; title?: string }
          const mat = studyMaterials.find((item) => item.id === parsed.id || item.title === parsed.title)
          if (mat) openStudyWorkspace(mat, false)
        } catch {
          // ignore malformed drag payload
        }
      })

      panel.append(panelHead, grid, dropAskZone)
      wrap.append(panel)
    }
  }

  listElement.replaceChildren(wrap)
}

function renderQuizAnalysis(): void {
  pageTitle.textContent = 'Quiz Analysis'
  pageNote.textContent = 'History and gap analysis of every quiz you have taken.'
  clearPinboards()
  sheetElement.classList.remove('is-empty')

  const q = query.trim().toLowerCase()
  const attempts = q
    ? quizInsights.recentAttempts.filter(
        (a) =>
          a.materialTitle.toLowerCase().includes(q) ||
          a.gapSummary.toLowerCase().includes(q) ||
          a.weakConcepts.some((c) => c.toLowerCase().includes(q))
      )
    : quizInsights.recentAttempts

  if (attempts.length === 0) {
    const empty = element('div', 'study-empty')
    empty.append(
      text('h3', '', quizInsights.recentAttempts.length === 0 ? 'No quiz history yet' : 'No matching quiz attempts'),
      text('p', '', quizInsights.recentAttempts.length === 0 ? 'Take a quiz in Study Vault to see your gap analysis here.' : 'Try another search keyword.')
    )
    listElement.replaceChildren(empty)
    return
  }

  const stackWrap = element('div', 'study-scroll-stack')
  const wrap = element('div', 'study-scroll-stack__inner')
  const stackCards: HTMLElement[] = []

  attempts.forEach((a, idx) => {
    const card = element('article', 'study-analysis-card study-scroll-stack__item')
    card.style.setProperty('--stack-index', String(idx))
    card.style.top = `${12 + Math.min(idx, 5) * 18}px`
    card.style.zIndex = String(idx + 1)

    const when = new Date(a.completedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    const head = element('header', 'study-analysis-card__head')
    head.append(
      text('span', 'study-analysis-card__date', when),
      text('span', 'study-analysis-card__score', `${a.score} / ${a.total} correct`)
    )
    card.append(
      head,
      text('h3', 'study-analysis-card__title', a.materialTitle),
      text('p', 'study-analysis-card__summary', a.gapSummary)
    )
    if (a.weakConcepts.length) {
      const line = element('p', 'study-gap-line')
      line.append(text('span', '', 'Topics to revisit: '), text('strong', '', a.weakConcepts.join(', ')))
      card.append(line)
    }
    if (a.missingPrerequisites.length) {
      const line = element('p', 'study-gap-line')
      line.append(text('span', '', 'Helpful prerequisites: '), text('strong', '', a.missingPrerequisites.join(', ')))
      card.append(line)
    }
    if (a.revisionRecommendations.length) {
      const recs = element('ul', 'study-gap-recs')
      a.revisionRecommendations.forEach((r) => {
        const li = document.createElement('li')
        li.textContent = r
        recs.append(li)
      })
      card.append(recs)
    }
    const mat = studyMaterials.find((m) => m.id === a.materialId || m.title === a.materialTitle)
    if (mat) {
      const actions = element('footer', 'study-quiz-card__actions')
      const retakeBtn = element('button', 'study-analysis-btn study-analysis-btn--primary')
      retakeBtn.type = 'button'
      retakeBtn.textContent = 'Retake Quiz'
      retakeBtn.addEventListener('click', () => openStudyWorkspace(mat, true))
      const notesBtn = element('button', 'study-analysis-btn')
      notesBtn.type = 'button'
      notesBtn.textContent = 'Discuss Notes'
      notesBtn.addEventListener('click', () => openStudyWorkspace(mat, false))
      actions.append(retakeBtn, notesBtn)
      card.append(actions)
    }
    stackCards.push(card)
    wrap.append(card)
  })

  const updateStackTransforms = (): void => {
    const containerTop = stackWrap.getBoundingClientRect().top
    stackCards.forEach((card, i) => {
      const stickyTop = 12 + Math.min(i, 5) * 18
      const rect = card.getBoundingClientRect()
      const offsetFromTop = rect.top - containerTop
      // When pinned and subsequent cards stack over it, gently scale down cards behind
      let buried = 0
      for (let j = i + 1; j < stackCards.length; j++) {
        const nextRect = stackCards[j]!.getBoundingClientRect()
        if (nextRect.top - containerTop <= stickyTop + 40) buried += 1
      }
      const scale = Math.max(0.9, 1 - buried * 0.035)
      const opacity = Math.max(0.62, 1 - buried * 0.14)
      card.style.transform = offsetFromTop <= stickyTop + 2 ? `scale(${scale})` : 'scale(1)'
      card.style.opacity = String(opacity)
    })
  }

  stackWrap.addEventListener('scroll', () => requestAnimationFrame(updateStackTransforms), { passive: true })
  stackWrap.append(wrap)
  listElement.replaceChildren(stackWrap)
  requestAnimationFrame(updateStackTransforms)
}

function render(): void {
  const scrolled = scrollElement.scrollTop
  safely('nav', renderNav)
  scrollElement.classList.toggle('is-board', hubMode === 'scraps')
  sheetElement.classList.toggle('is-chat', hubMode === 'chat')

  // Conversations is two panes: every conversation by its title on the left, the one picked open on the right.
  const isConversations = hubMode !== 'scraps' && hubMode !== 'study' && hubMode !== 'analysis' && filter === 'ask'
  sheetElement.classList.toggle('is-conversations', isConversations)
  if (isConversations) {
    safely('conversations', renderConversations)
    safely('clear button', renderClearState)
    return
  } else if (hubMode === 'scraps') {
    safely('banner', renderBanner)
    safely('scrapbook', renderScrapbook)
  } else if (hubMode === 'study') {
    safely('banner', renderBanner)
    safely('study-vault', renderStudyVault)
  } else if (hubMode === 'analysis') {
    safely('banner', renderBanner)
    safely('quiz-analysis', renderQuizAnalysis)
  } else {
    safely('banner', renderBanner)
    safely('list', renderList)
  }
  safely('clear button', renderClearState)
  scrollElement.scrollTop = scrolled
}

// ---------- Chat: a conversation carried on in the Hub ----------

/** The conversation open as a chat (its first question's id), or null for a new one. */
let chatThreadId: string | null = null
/** What they sent, shown while Wiser answers it. */
let chatPending: string | null = null
let chatError: string | null = null
/** The entry answered in this chat just now: its cards open by themselves, once. */
let chatOpenCardsOf: string | null = null

const chatInput = document.createElement('textarea')
chatInput.className = 'chat-composer__input'
chatInput.rows = 1
chatInput.placeholder = 'Message Wiser'
chatInput.setAttribute('aria-label', 'Message Wiser')
const chatSend = element('button', 'chat-composer__send')
chatSend.type = 'submit'
chatSend.title = 'Send'
chatSend.setAttribute('aria-label', 'Send')
chatSend.innerHTML = SVG('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>', 16)
const chatComposer = element('form', 'chat-composer')
chatComposer.append(chatInput, chatSend)
const CHAT_INPUT_MAX_PX = 160

function fitChatInput(): void {
  chatInput.style.height = 'auto'
  chatInput.style.height = `${Math.min(chatInput.scrollHeight, CHAT_INPUT_MAX_PX)}px`
}
chatInput.addEventListener('input', () => {
  fitChatInput()
  chatSend.disabled = !chatInput.value.trim() || chatPending !== null
})
chatInput.addEventListener('keydown', (event) => {
  // Enter sends; Shift+Enter is a new line, and a word still being composed (an input method) is never sent half-made.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void sendChat()
  }
})
chatComposer.addEventListener('submit', (event) => {
  event.preventDefault()
  void sendChat()
})

function openChat(threadId: string | null): void {
  const isSwitchingPage = hubMode === 'scraps' || hubMode === 'study' || filter !== 'ask'
  if (threadId !== null) activeQuiz = null
  hubMode = 'chat'
  filter = 'ask'
  chatThreadId = threadId
  chatError = null
  arriving = isSwitchingPage
  render()
  chatInput.focus()
}

function chatThread(): ActivityEntry[] {
  if (!chatThreadId) return []
  return snapshot.entries.filter((entry) => entry.kind === 'ask' && threadOf(entry) === chatThreadId).sort((a, b) => a.at - b.at)
}

async function sendChat(): Promise<void> {
  const message = chatInput.value.trim()
  if (!message || chatPending !== null) return
  chatPending = message
  chatError = null
  chatInput.value = ''
  fitChatInput()
  chatSend.disabled = true
  render()
  const result = await bridge.chat(chatThreadId, message)
  chatPending = null
  if (result.ok) {
    if (result.threadId) chatThreadId = result.threadId
  } else {
    chatError = result.message
    // What they wrote is theirs to send again.
    if (!chatInput.value) chatInput.value = message
  }
  snapshot = await bridge.list()
  if (result.ok) chatOpenCardsOf = chatThread().at(-1)?.id ?? null
  chatSend.disabled = !chatInput.value.trim()
  render()
  fitChatInput()
  chatInput.focus()
}

function chatBubble(who: 'you' | 'wiser', ...content: Node[]): HTMLElement {
  const bubble = element('div', `chat-msg chat-msg--${who}`)
  bubble.append(...content)
  return bubble
}

function chatWords(words: string, className = 'chat-msg__text'): HTMLElement {
  const paragraph = element('p', className)
  paragraph.textContent = words
  return paragraph
}

function chatTurn(entry: ActivityEntry): HTMLElement[] {
  const turn: HTMLElement[] = []
  if (entry.heard) turn.push(chatBubble('you', chatWords(entry.heard)))
  if (chatOpenCardsOf === entry.id) (entry.cards ?? []).forEach((_, index) => openCards.add(`${entry.id}:${index}`))
  const wiser: Node[] = []
  if (entry.said) wiser.push(chatWords(entry.said))
  if (entry.failed) wiser.push(chatWords(`${entry.failed}.`, 'chat-msg__text failed'))
  wiser.push(...askExtras(entry))
  if (wiser.length) turn.push(chatBubble('wiser', ...wiser))
  return turn
}

/** The conversations on the left, newest first, under the day each last moved on; the search narrows them. */
function conversationList(threads: ActivityEntry[][], arrive: boolean): HTMLElement {
  const list = element('nav', 'convos__list')
  list.setAttribute('aria-label', 'Conversations')
  const start = pill('New chat', 'chat', () => openChat(null), chatThreadId === null)
  start.classList.add('convos__new')
  list.append(start)
  const byLatest = new Map(threads.map((thread) => [thread.at(-1)!.id, thread]))
  let order = 0
  for (const group of groupByDay(threads.map((thread) => thread.at(-1)!), Date.now())) {
    list.append(text('h2', 'convos__day', group.label))
    for (const latest of group.entries) {
      const thread = byLatest.get(latest.id)!
      const id = threadOf(thread[0]!)
      const asks = thread.filter((entry) => entry.kind === 'ask')
      const row = element('button', 'convo-row')
      row.type = 'button'
      row.setAttribute('aria-current', String(id === chatThreadId))
      if (arrive) row.style.setProperty('--i', String(Math.min(order++, MAX_STAGGER)))
      const title = text('span', 'convo-row__title', '')
      title.append(highlightMatch(conversationTitle(thread), query))
      const meta = text('span', 'convo-row__meta', `${asks.length} ${asks.length === 1 ? 'question' : 'questions'} · ${clockTime(latest.at)}`)
      row.append(title, meta)
      row.addEventListener('click', () => openChat(id))
      list.append(row)
    }
  }
  if (threads.length === 0) list.append(text('p', 'convos__none', query ? `Nothing matches “${query}”` : `No conversations yet. Hold ${isMac ? '⌃⌥' : 'Ctrl+Alt'} and ask, or start one here.`))
  return list
}

/** The conversation picked, as a chat you can carry on, or a new one. */
function conversationPane(thread: ActivityEntry[]): HTMLElement {
  const pane = element('section', 'convos__pane')
  const head = element('header', 'convo-head')
  const titles = element('div', 'convo-head__text')
  const isQuizMode = false
  titles.append(
    text('h2', 'convo-head__title', thread.length ? conversationTitle(thread) : 'New chat'),
    text(
      'p',
      'convo-head__note',
      thread.length
        ? 'Carry on where you left off. Wiser remembers this conversation, but cannot see your screen in here.'
        : 'Ask anything. Wiser remembers your saves and past conversations, but cannot see your screen in here.'
    )
  )
  head.append(titles)
  if (thread.length) {
    head.append(
      iconButton('copy', 'Copy conversation', (button) => copy(threadText(thread), button)),
      iconButton(
        'trash',
        'Delete conversation',
        () => {
          chatThreadId = null
          void removeThread(thread, pane)
        },
        true
      )
    )
  }

  const messages = element('div', 'chat')
  messages.setAttribute('role', 'log')
  for (const entry of thread) messages.append(...chatTurn(entry))
  chatOpenCardsOf = null
  if (chatPending !== null) {
    messages.append(chatBubble('you', chatWords(chatPending)))
    const typing = element('span', 'chat-typing')
    typing.setAttribute('aria-label', 'Wiser is answering')
    typing.append(element('i', ''), element('i', ''), element('i', ''))
    messages.append(chatBubble('wiser', typing))
  }
  if (chatError) messages.append(chatWords(chatError, 'chat-error'))
  // Active Adaptive Quiz rendered directly in the Chat stream
  if (isQuizMode && activeQuiz) {
    const quiz = activeQuiz
    const maxSteps = Math.min(4, quiz.pool.length || 4)
    const encouragements = ['Nice work! Spot on.', 'Great job — that’s right!', 'Exactly right! Keep going.', 'Well done!']

    const finishQuizAndAnalyze = (): void => {
      if (!activeQuiz) return
      activeQuiz.submitting = true
      activeQuiz.awaitingContinue = false
      render()
      void bridge
        .submitStudyQuiz({
          materialId: activeQuiz.materialId,
          materialTitle: activeQuiz.materialTitle,
          answers: activeQuiz.answers,
          peakDifficulty: activeQuiz.peakDifficulty
        })
        .then(async (analysis) => {
          if (activeQuiz) {
            activeQuiz.submitting = false
            activeQuiz.analysis = analysis
          }
          quizInsights = await bridge.listQuizInsights()
          render()
        })
    }

    const advanceToNextQuestion = (): void => {
      if (!activeQuiz) return
      if (activeQuiz.answers.length >= maxSteps) {
        finishQuizAndAnalyze()
        return
      }
      const nextQ = pickNextAdaptiveQuestion(activeQuiz.pool, activeQuiz.usedIds, activeQuiz.currentDifficulty)
      if (!nextQ) {
        finishQuizAndAnalyze()
        return
      }
      activeQuiz.currentQuestion = nextQ
      activeQuiz.currentDifficulty = nextQ.difficulty
      activeQuiz.awaitingContinue = false
      render()
    }

    const submitQuizAnswer = (userAnswer: string, isCorrect: boolean): void => {
      if (!activeQuiz || !activeQuiz.currentQuestion || activeQuiz.awaitingContinue) return
      const cur = activeQuiz.currentQuestion
      activeQuiz.usedIds.add(cur.id)
      activeQuiz.answers.push({
        questionId: cur.id,
        difficulty: cur.difficulty,
        kind: cur.kind,
        prompt: cur.prompt,
        concept: cur.concept,
        ...(cur.prerequisite ? { prerequisite: cur.prerequisite } : {}),
        correctAnswer: cur.correctAnswer,
        userAnswer,
        isCorrect
      })
      activeQuiz.turns.push({
        prompt: cur.prompt,
        userAnswer,
        isCorrect,
        correctAnswer: cur.correctAnswer,
        explanation: cur.explanation || ''
      })
      const nextDiff = stepDifficulty(activeQuiz.currentDifficulty, isCorrect)
      activeQuiz.currentDifficulty = nextDiff
      if (DIFFICULTY_RANK[nextDiff] > DIFFICULTY_RANK[activeQuiz.peakDifficulty]) {
        activeQuiz.peakDifficulty = nextDiff
      }
      if (isCorrect) {
        // Encourage and move straight to the next question
        advanceToNextQuestion()
      } else {
        // Pause briefly on wrong answer so the student can read the PDF explanation
        activeQuiz.awaitingContinue = true
        render()
      }
    }

    // Render completed quiz turns as natural chat messages
    quiz.turns.forEach((turn, idx) => {
      messages.append(chatBubble('wiser', chatWords(turn.prompt)))
      messages.append(chatBubble('you', chatWords(turn.userAnswer)))
      if (turn.isCorrect) {
        messages.append(chatBubble('wiser', chatWords(encouragements[idx % encouragements.length]!)))
      } else {
        const nodes: Node[] = [
          chatWords(`Not quite — the correct answer is: ${turn.correctAnswer}.`),
          ...(turn.explanation ? [chatWords(turn.explanation, 'chat-msg__text study-quiz-explain')] : [])
        ]
        if (quiz.awaitingContinue && idx === quiz.turns.length - 1) {
          const contBtn = element('button', 'button-pill button-pill--primary study-quiz-next')
          contBtn.type = 'button'
          contBtn.textContent = quiz.answers.length >= maxSteps ? 'See summary' : 'Next question'
          contBtn.addEventListener('click', advanceToNextQuestion)
          nodes.push(contBtn)
        }
        messages.append(chatBubble('wiser', ...nodes))
      }
    })

    if (quiz.loading) {
      const typing = element('span', 'chat-typing')
      typing.setAttribute('aria-label', 'Preparing quiz')
      typing.append(element('i', ''), element('i', ''), element('i', ''))
      messages.append(chatBubble('wiser', chatWords('Reading your notes and preparing a quick quiz…'), typing))
    } else if (quiz.error) {
      messages.append(chatWords(quiz.error, 'chat-error'))
    } else if (quiz.submitting) {
      const typing = element('span', 'chat-typing')
      typing.append(element('i', ''), element('i', ''), element('i', ''))
      messages.append(chatBubble('wiser', chatWords('Putting together your review summary…'), typing))
    } else if (quiz.analysis) {
      const a = quiz.analysis
      const summaryNodes: Node[] = [
        chatWords(`You scored ${a.score} out of ${a.total}. ${a.gapSummary}`)
      ]
      if (a.weakConcepts.length) {
        const weakRow = element('p', 'study-gap-line')
        weakRow.append(text('span', '', 'Topics to revisit: '), text('strong', '', a.weakConcepts.join(', ')))
        summaryNodes.push(weakRow)
      }
      if (a.missingPrerequisites.length) {
        const preRow = element('p', 'study-gap-line')
        preRow.append(text('span', '', 'Helpful prerequisites: '), text('strong', '', a.missingPrerequisites.join(', ')))
        summaryNodes.push(preRow)
      }
      if (a.revisionRecommendations.length) {
        const recList = element('ul', 'study-gap-recs')
        a.revisionRecommendations.forEach((r) => {
          const li = document.createElement('li')
          li.textContent = r
          recList.append(li)
        })
        summaryNodes.push(recList)
      }
      const actionsRow = element('div', 'study-quiz-card__actions')
      const askBtn = element('button', 'button-pill button-pill--primary')
      askBtn.type = 'button'
      askBtn.textContent = 'Explain weak topics'
      askBtn.addEventListener('click', () => {
        const prompt = `Using "${a.materialTitle}", explain these topics simply with examples: ${a.weakConcepts.join(', ') || a.gapSummary}`
        activeQuiz = null
        chatInput.value = prompt
        void sendChat()
      })
      const retakeBtn = element('button', 'button-pill')
      retakeBtn.type = 'button'
      retakeBtn.textContent = 'Try another quiz'
      retakeBtn.addEventListener('click', () => void startStudyQuiz(a.materialId, a.materialTitle))
      actionsRow.append(askBtn, retakeBtn)
      summaryNodes.push(actionsRow)
      messages.append(chatBubble('wiser', ...summaryNodes))
    } else if (!quiz.awaitingContinue && quiz.currentQuestion) {
      const q = quiz.currentQuestion
      const qNodes: Node[] = [chatWords(q.prompt)]
      if (q.kind === 'mcq' && q.options?.length) {
        const opts = element('div', 'study-quiz-options')
        q.options.forEach((opt) => {
          const btn = element('button', 'study-quiz-option')
          btn.type = 'button'
          btn.textContent = opt
          btn.addEventListener('click', () => {
            const ok = opt.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()
            submitQuizAnswer(opt, ok)
          })
          opts.append(btn)
        })
        qNodes.push(opts)
      } else {
        const shortForm = element('form', 'study-quiz-short')
        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'study-url-form__input'
        input.placeholder = 'Type your answer…'
        const submitBtn = element('button', 'button-pill button-pill--primary')
        submitBtn.type = 'submit'
        submitBtn.textContent = 'Send'
        shortForm.addEventListener('submit', (e) => {
          e.preventDefault()
          const val = input.value.trim()
          if (!val) return
          submitQuizAnswer(val, evaluateShortAnswer(val, q.correctAnswer))
        })
        shortForm.append(input, submitBtn)
        qNodes.push(shortForm)
      }
      messages.append(chatBubble('wiser', ...qNodes))
    }
  }

  // What to try: looking back once there is something to look back on; before that, just asking.
  const hasHistory = snapshot.entries.length > 0 || scrapsSnapshot.scraps.length > 0
  if (thread.length === 0 && chatPending === null && !chatError && !isQuizMode) {
    messages.append(chatWords(hasHistory ? 'Try “what did we figure out about…” or “explain that picture again”.' : `Ask anything, like “how does a rainbow form?” Hold ${isMac ? '⌃⌥' : 'Ctrl+Alt'} instead when it’s about your screen.`, 'chat-hint'))
  }
  chatSend.disabled = !chatInput.value.trim() || chatPending !== null
  const scroller = element('div', 'convos__scroll')
  scroller.append(messages)
  pane.append(head, scroller, chatComposer)
  // The newest message, in view.
  requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight))
  return pane
}

function renderConversations(): void {
  const arrive = arriving
  arriving = false
  const copyText = PAGE_COPY[filter]
  pageTitle.textContent = copyText.title
  const threads = threadsOf(snapshot.entries).filter((thread) => thread.some((entry) => matchesFilter(entry, 'ask') && matchesSearch(entry, query)))
  updateSearchCount(threads.length)
  pageNote.textContent = query && threads.length > 0 ? `${threads.length} ${threads.length === 1 ? 'match' : 'matches'} for “${query}”` : copyText.note
  // Arriving on the page opens the newest conversation; "New chat" (hubMode 'chat' with no id) stays new.
  if (hubMode === 'activity') {
    hubMode = 'chat'
    chatThreadId = threads[0] ? threadOf(threads[0][0]!) : null
  }
  const panes = element('div', 'convos')
  panes.append(conversationList(threads, arrive), conversationPane(chatThread()))
  drawList([panes], [], arrive)
}

// ---------- Scrapbook: what you saved, and today's thread through it ----------

function formatRelativeTime(timestampMs: number): string {
  const diffSeconds = Math.max(0, Math.round((Date.now() - timestampMs) / 1000))
  if (diffSeconds < 60) return 'Just now'
  const diffMinutes = Math.round(diffSeconds / 60)
  if (diffMinutes < 60) return `${diffMinutes}m ago`
  const diffHours = Math.round(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.round(diffHours / 24)
  if (diffDays === 1) return 'Yesterday'
  return new Date(timestampMs).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** Narrowest a saved card may be: three or four across on a wide window, like a pinboard. */
const SCRAP_COLUMN_PX = 250

function renderScrapbook(): void {
  const arrive = arriving
  arriving = false
  pageTitle.textContent = 'Scrapbook'
  pageNote.textContent = 'What you saved: circle something and say “save this”, or type a note.'
  // Nothing saved yet: the empty state explains it once, so no thread and no filters above it.
  if (scrapsSnapshot.scraps.length === 0) return drawList([renderQuickDropBar(), renderScrapEmptyState()], [], arrive)

  const nodes: HTMLElement[] = [renderMorningThreadCard(), renderQuickDropBar(), renderScrapToolbar()]
  const boards: Array<{ board: HTMLElement; cards: HTMLElement[]; options: PinboardOptions }> = []
  const matching = scrapsSnapshot.scraps.filter(
    (scrap) => (scrapFilter === 'all' || scrap.category === scrapFilter) && matchesScrapSearch(scrap, query)
  )
  updateSearchCount(matching.length)

  if (matching.length === 0) {
    const none = element('div', 'empty')
    none.append(
      text('h2', '', query ? `Nothing saved matches “${query}”` : 'Nothing saved here yet'),
      text('p', '', query ? 'Try fewer words, or another category.' : 'Circle something and say “save this”, or type a note above.')
    )
    nodes.push(none)
  } else {
    let order = 0
    const cards = matching.map((scrap) => {
      const card = renderScrapCard(scrap)
      card.style.setProperty('--i', String(Math.min(order++, MAX_STAGGER)))
      return card
    })
    const board = element('div', 'masonry masonry--scraps')
    nodes.push(board)
    boards.push({ board, cards, options: { key: `scraps:${scrapFilter}`, minColumn: SCRAP_COLUMN_PX } })
  }
  drawList(nodes, boards, arrive)
}

function renderMorningThreadCard(): HTMLElement {
  const card = element('section', 'thread-card')
  const buddy = buddyById(scrapsSnapshot.buddy) ?? buddyById('capybara')!
  card.style.setProperty('--thread-accent', buddy.color)
  card.style.setProperty('--thread-wash', buddy.wash)

  const avatar = element('div', 'thread-card__avatar')
  const img = document.createElement('img')
  img.src = buddy.sticker
  img.alt = buddy.name
  avatar.append(img)

  const copyWrap = element('div', 'thread-card__body')
  const eyebrow = element('div', 'thread-card__eyebrow')
  eyebrow.append(text('span', '', scrapsSnapshot.thread ? `${buddy.name} noticed` : `${buddy.name} keeps what you save`))

  const thread = scrapsSnapshot.thread
  if (!thread) {
    const askKey = isMac ? '⌃⌥' : 'Ctrl+Alt'
    const headline = text('h2', 'thread-card__title', 'Save what you’re looking at')
    const desc = element('p', 'thread-card__summary')
    desc.innerHTML = `Hold <kbd class="key">${askKey}</kbd>, circle it and say “save this”. Or type a note below.`
    copyWrap.append(eyebrow, headline, desc)
    card.append(avatar, copyWrap)
    return card
  }

  copyWrap.append(eyebrow, text('h2', 'thread-card__title', thread.title), text('p', 'thread-card__summary', thread.summary))

  const actions = element('div', 'thread-card__actions')
  const exploreBtn = element('button', 'pill pill--ink')
  exploreBtn.type = 'button'
  exploreBtn.textContent = `Ask ${buddy.name}`
  exploreBtn.addEventListener('click', () => bridge.exploreThread(thread.prompt))

  const refreshBtn = iconButton('refresh', isThreadRefreshing ? 'Refreshing…' : 'Refresh thread', () => {
    if (isThreadRefreshing) return
    isThreadRefreshing = true
    renderScrapbook()
    void bridge
      .refreshThread()
      .then((fresh) => {
        if (fresh) scrapsSnapshot = { ...scrapsSnapshot, thread: fresh }
      })
      .finally(() => {
        isThreadRefreshing = false
        renderScrapbook()
      })
  })
  if (isThreadRefreshing) refreshBtn.classList.add('is-spinning')

  actions.append(exploreBtn, refreshBtn)
  copyWrap.append(actions)
  card.append(avatar, copyWrap)
  return card
}

function renderQuickDropBar(): HTMLElement {
  const form = element('form', 'scrap-drop')
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'scrap-drop__input'
  input.placeholder = 'Write a note to save'
  input.autocomplete = 'off'

  const select = document.createElement('select')
  select.className = 'scrap-drop__select'
  select.setAttribute('aria-label', 'Category')
  const autoOpt = document.createElement('option')
  autoOpt.value = 'auto'
  autoOpt.textContent = 'Any category'
  select.append(autoOpt)
  for (const cat of SCRAP_CATEGORIES) {
    const meta = SCRAP_CATEGORY_META[cat]
    const opt = document.createElement('option')
    opt.value = cat
    opt.textContent = meta.singular
    select.append(opt)
  }
  select.value = dropCategory
  select.addEventListener('change', () => {
    dropCategory = select.value as 'auto' | ScrapCategory
  })

  const saveBtn = document.createElement('button')
  saveBtn.type = 'submit'
  saveBtn.className = 'scrap-drop__submit'
  saveBtn.textContent = 'Save'

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const note = input.value.trim()
    if (!note) return
    input.value = ''
    void bridge
      .addScrap({
        note,
        ...(dropCategory !== 'auto' ? { category: dropCategory } : {})
      })
      .then((next) => {
        scrapsSnapshot = next
        render()
        void maybeRefreshThreadInBackground()
      })
  })

  form.append(input, select, saveBtn)
  return form
}

/** The category filters, with Export at the end of the row. */
function renderScrapToolbar(): HTMLElement {
  const row = element('div', 'scrap-toolbar')
  const exportButton = element('button', 'scrap-export')
  exportButton.type = 'button'
  exportButton.title = 'Copy everything you saved into a folder: Markdown, JSON, pictures and recordings'
  exportButton.textContent = 'Export'
  exportButton.addEventListener('click', () => {
    exportButton.disabled = true
    void bridge
      .exportScraps()
      .then((folder) => {
        if (folder) exportButton.textContent = 'Exported'
      })
      .catch(() => (exportButton.textContent = 'Export failed'))
      .finally(() => {
        exportButton.disabled = false
        setTimeout(() => (exportButton.textContent = 'Export'), 2_400)
      })
  })
  row.append(renderScrapFilterBar(), exportButton)
  return row
}

function renderScrapFilterBar(): HTMLElement {
  const bar = element('div', 'scrap-pills')

  const makeFilterPill = (id: 'all' | ScrapCategory, label: string, count: number, hue?: number): HTMLButtonElement => {
    const btn = element('button', `scrap-pill${scrapFilter === id ? ' is-active' : ''}`)
    btn.type = 'button'
    if (hue !== undefined) btn.style.setProperty('--scrap-hue', String(hue))
    if (hue !== undefined) btn.append(scrapDot(hue))
    btn.append(text('span', '', label), text('b', 'scrap-pill__count', String(count)))
    btn.addEventListener('click', () => {
      scrapFilter = id
      renderScrapbook()
    })
    return btn
  }

  bar.append(makeFilterPill('all', 'All', scrapsSnapshot.scraps.length))
  for (const cat of SCRAP_CATEGORIES) {
    const meta = SCRAP_CATEGORY_META[cat]
    const count = scrapsSnapshot.scraps.filter((scrap) => scrap.category === cat).length
    if (count === 0 && scrapFilter !== cat) continue
    bar.append(makeFilterPill(cat, meta.label, count, meta.hue))
  }
  return bar
}

function renderScrapCard(scrap: ScrapItem): HTMLElement {
  const meta = SCRAP_CATEGORY_META[scrap.category]
  const look = collageLook(scrap)
  const savedDate = new Date(scrap.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  if (scrap.imageDataUrl) {
    const card = element('article', 'scrap-card scrap-card--flip-host')
    card.dataset['id'] = scrap.id
    card.style.setProperty('--scrap-hue', String(meta.hue))

    // Front face: full-bleed saved image + date badge + trash button
    const front = element('div', 'scrap-flip-front')
    const img = document.createElement('img')
    img.src = scrap.imageDataUrl
    img.alt = scrap.title || 'Saved scrap'
    img.loading = 'eager'

    const frontTop = element('div', 'scrap-flip-front__bar')
    const dateBadge = element('span', 'scrap-flip-front__date')
    dateBadge.append(scrapDot(meta.hue), text('span', '', savedDate))
    const frontTrash = iconButton('trash', 'Remove scrap', () => void removeScrap(scrap.id), true)
    frontTop.append(dateBadge, frontTrash)

    const frontHint = text('span', 'scrap-flip-front__hint', 'Click to flip & write note')
    front.append(img, frontTop, frontHint)

    // Back face: editable note related to this card + save indicator + actions
    const back = element('div', 'scrap-flip-back')
    const backHead = element('header', 'scrap-flip-back__head')
    const backMeta = element('span', 'scrap-flip-back__date')
    backMeta.append(scrapDot(meta.hue), text('span', '', `${meta.singular} · ${savedDate}`))
    const backActions = element('div', 'scrap-flip-back__actions')
    const expandBtn = iconButton('expand', 'Open image full size', () => openPicture(scrap.imageDataUrl!, scrap.title || 'Saved scrap'))
    const backTrash = iconButton('trash', 'Remove scrap', () => void removeScrap(scrap.id), true)
    backActions.append(expandBtn, backTrash)
    backHead.append(backMeta, backActions)

    const noteLabel = element('label', 'scrap-flip-back__label', 'Note for this image')
    const textarea = document.createElement('textarea')
    textarea.className = 'scrap-flip-back__input'
    textarea.placeholder = 'Write a note about this image…'
    textarea.value = scrap.note ?? ''

    const saveStatus = text('span', 'scrap-flip-back__status', scrap.note ? 'Saved' : '')
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    let lastSavedValue = textarea.value

    const persistNote = async (): Promise<void> => {
      const next = textarea.value.trim()
      if (next === lastSavedValue.trim()) return
      saveStatus.textContent = 'Saving…'
      try {
        scrapsSnapshot = await bridge.updateScrapNote(scrap.id, next)
        lastSavedValue = next
        saveStatus.textContent = next ? 'Saved' : ''
      } catch {
        saveStatus.textContent = 'Could not save'
      }
    }

    textarea.addEventListener('input', () => {
      saveStatus.textContent = 'Typing…'
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => void persistNote(), 550)
    })
    textarea.addEventListener('blur', () => {
      if (saveTimer) clearTimeout(saveTimer)
      void persistNote()
    })

    const backFoot = element('footer', 'scrap-flip-back__foot')
    backFoot.append(saveStatus, text('span', 'scrap-flip-back__flip-hint', 'Click card to flip back'))

    back.append(backHead, noteLabel, textarea, backFoot)

    const flipEl = createFlipCard({
      front,
      back,
      axis: 'y',
      flipOnClick: true,
      tilt: true,
      tiltMax: 12,
      glare: true,
      glareOpacity: 0.22,
      hoverScale: 1.03,
      perspective: 1100,
      height: 360,
      radius: 22,
      background: '#27272a',
      color: '#f5f5f5',
      shadow: true,
      shadowOpacity: 0.45
    })
    card.append(flipEl)
    return card
  }

  const card = element('article', `scrap-card scrap-card--${look.kind}`)
  card.dataset['id'] = scrap.id
  card.style.setProperty('--scrap-hue', String(meta.hue))

  const head = element('header', 'scrap-card__head')
  const badge = element('span', 'scrap-card__badge')
  badge.append(scrapDot(meta.hue), text('span', '', meta.singular))
  head.append(
    badge,
    text('span', 'scrap-card__time', [savedDate, formatRelativeTime(scrap.at)].filter(Boolean).join(' · '))
  )
  card.append(head)

  const h3 = element('h3', 'scrap-card__title')
  h3.append(highlightMatch(scrap.title, query))
  card.append(h3)

  const tools = element('footer', 'scrap-card__tools')
  const ask = element('button', 'scrap-card__ask')
  ask.type = 'button'
  ask.textContent = 'Ask about this'
  ask.addEventListener('click', (event) => {
    event.stopPropagation()
    bridge.exploreThread(`About what I saved, "${scrap.title}": `)
  })
  tools.append(
    ask,
    iconButton('expand', 'Open details', () => openScrapDetail(scrap)),
    iconButton('trash', 'Remove scrap', () => void removeScrap(scrap.id), true)
  )
  card.append(tools)

  card.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, select, audio, .voice-pill')) return
    openScrapDetail(scrap)
  })

  return card
}

/** A scrap's picture at full size, over the Hub; a click anywhere or Escape closes it. */
const pictureDialog = element('dialog', 'picture-view') as HTMLDialogElement
pictureDialog.setAttribute('closedby', 'any')
const pictureImage = document.createElement('img')
pictureDialog.append(pictureImage)
pictureDialog.addEventListener('click', () => pictureDialog.close())
document.body.append(pictureDialog)

function openPicture(source: string, title: string): void {
  pictureImage.src = source
  pictureImage.alt = title
  pictureDialog.showModal()
}

/** A scrap's full details in a focused modal (Screen 4: picture, voice clip, spoken quote, note, and actions). */
const scrapDetailDialog = document.getElementById('scrap-detail-dialog') as HTMLDialogElement
const scrapDetailBadge = document.getElementById('scrap-detail-badge') as HTMLElement
const scrapDetailDate = document.getElementById('scrap-detail-date') as HTMLElement
const scrapDetailSource = document.getElementById('scrap-detail-source') as HTMLElement
const scrapDetailMediaWrap = document.getElementById('scrap-detail-media-wrap') as HTMLElement
const scrapDetailImage = document.getElementById('scrap-detail-image') as HTMLImageElement
const scrapDetailZoom = document.getElementById('scrap-detail-zoom') as HTMLButtonElement
const scrapDetailTitle = document.getElementById('scrap-detail-title') as HTMLElement
const scrapDetailVoice = document.getElementById('scrap-detail-voice') as HTMLElement
const scrapDetailVoicePill = document.getElementById('scrap-detail-voice-pill') as HTMLElement
const scrapDetailQuote = document.getElementById('scrap-detail-quote') as HTMLElement
const scrapDetailQuoteText = document.getElementById('scrap-detail-quote-text') as HTMLElement
const scrapDetailNote = document.getElementById('scrap-detail-note') as HTMLElement
const scrapDetailNoteText = document.getElementById('scrap-detail-note-text') as HTMLElement
const scrapDetailLinkRow = document.getElementById('scrap-detail-link-row') as HTMLElement
const scrapDetailLink = document.getElementById('scrap-detail-link') as HTMLButtonElement
const scrapDetailLinkText = document.getElementById('scrap-detail-link-text') as HTMLElement
const scrapDetailPopout = document.getElementById('scrap-detail-popout') as HTMLButtonElement
const scrapDetailAsk = document.getElementById('scrap-detail-ask') as HTMLButtonElement
const scrapDetailCopy = document.getElementById('scrap-detail-copy') as HTMLButtonElement
const scrapDetailCopyMd = document.getElementById('scrap-detail-copy-md') as HTMLButtonElement
const scrapDetailDelete = document.getElementById('scrap-detail-delete') as HTMLButtonElement
const scrapDetailReveal = document.getElementById('scrap-detail-reveal') as HTMLButtonElement
const scrapDetailRevealLabel = document.getElementById('scrap-detail-reveal-label') as HTMLElement
const scrapDetailPrev = document.getElementById('scrap-detail-prev') as HTMLButtonElement | null
const scrapDetailNext = document.getElementById('scrap-detail-next') as HTMLButtonElement | null

let activeDetailScrap: ScrapItem | null = null

/** The system's file manager has a name of its own on a Mac. */
const REVEAL_LABEL = /Mac/i.test(navigator.platform) ? 'Show in Finder' : 'Show in folder'

function openScrapDetail(scrap: ScrapItem): void {
  activeDetailScrap = scrap
  // Only when they keep their scraps as notes in a folder: that note is what there is to show.
  scrapDetailReveal.hidden = !settings.vaultFolder
  scrapDetailRevealLabel.textContent = REVEAL_LABEL
  const meta = SCRAP_CATEGORY_META[scrap.category]
  scrapDetailDialog.style.setProperty('--scrap-hue', String(meta.hue))

  scrapDetailBadge.replaceChildren(scrapDot(meta.hue), text('span', '', meta.label))

  const d = new Date(scrap.at)
  const month = d.toLocaleDateString(undefined, { month: 'short' })
  const day = d.getDate()
  scrapDetailDate.textContent = `${month} | ${day} · ${formatRelativeTime(scrap.at)}`

  const site = scrap.url ? linkSite(scrap.url) : ''
  const sourceLabel = [scrap.sourceApp, site].filter(Boolean).join(' · ')
  scrapDetailSource.textContent = sourceLabel

  if (scrap.imageDataUrl) {
    scrapDetailImage.src = scrap.imageDataUrl
    scrapDetailImage.alt = scrap.title
    scrapDetailMediaWrap.hidden = false
  } else {
    scrapDetailMediaWrap.hidden = true
    scrapDetailImage.src = ''
  }

  scrapDetailTitle.textContent = scrap.title

  if (scrap.audioFile) {
    scrapDetailVoice.hidden = false
    scrapDetailVoicePill.replaceChildren(voicePill(scrap.audioMs ?? 0, () => bridge.scrapAudio(scrap.id)))
  } else {
    scrapDetailVoice.hidden = true
    scrapDetailVoicePill.replaceChildren()
  }

  if (scrap.said && scrap.said !== scrap.note) {
    scrapDetailQuote.hidden = false
    scrapDetailQuoteText.textContent = `“${scrap.said.trim()}”`
  } else {
    scrapDetailQuote.hidden = true
    scrapDetailQuoteText.textContent = ''
  }

  if (scrap.note && scrap.note !== scrap.title) {
    scrapDetailNote.hidden = false
    scrapDetailNoteText.textContent = scrap.note
  } else {
    scrapDetailNote.hidden = true
    scrapDetailNoteText.textContent = ''
  }

  if (scrap.url) {
    scrapDetailLinkRow.hidden = false
    scrapDetailLinkText.textContent = scrap.url
  } else {
    scrapDetailLinkRow.hidden = true
  }

  if (!scrapDetailDialog.open) scrapDetailDialog.showModal()
}

scrapDetailZoom?.addEventListener('click', () => {
  if (activeDetailScrap?.imageDataUrl) openPicture(activeDetailScrap.imageDataUrl, activeDetailScrap.title)
})
scrapDetailImage?.addEventListener('click', () => {
  if (activeDetailScrap?.imageDataUrl) openPicture(activeDetailScrap.imageDataUrl, activeDetailScrap.title)
})
scrapDetailPopout?.addEventListener('click', () => {
  if (activeDetailScrap) bridge.showScrap(activeDetailScrap.id)
})
scrapDetailAsk?.addEventListener('click', () => {
  if (!activeDetailScrap) return
  const scrap = activeDetailScrap
  scrapDetailDialog.close()
  bridge.exploreThread(`About what I saved, "${scrap.title}"${scrap.said ? ` (I said: "${scrap.said.slice(0, 300)}")` : ''}: `)
})
/** Format a saved scrap as clean Markdown for Notion, Obsidian, or GitHub. */
function scrapAsMarkdown(scrap: ScrapItem): string {
  const meta = SCRAP_CATEGORY_META[scrap.category]
  const date = new Date(scrap.at).toISOString().slice(0, 10)
  const lines: string[] = [`## ${scrap.title}`]
  const details = [`**Category:** ${meta.singular}`, `**Saved:** ${date}`]
  if (scrap.sourceApp) details.push(`**App:** ${scrap.sourceApp}`)
  lines.push(details.join(' · '))
  if (scrap.said && scrap.said !== scrap.note) {
    lines.push('', `> ${scrap.said.trim().replace(/\n+/g, '\n> ')}`)
  }
  if (scrap.note && scrap.note !== scrap.title) {
    lines.push('', scrap.note.trim())
  }
  if (scrap.url) {
    lines.push('', `**Source:** ${scrap.url}`)
  }
  return lines.join('\n')
}

scrapDetailCopy?.addEventListener('click', () => {
  if (!activeDetailScrap) return
  const scrap = activeDetailScrap
  const noteContent = [scrap.title, scrap.said && scrap.said !== scrap.note ? `“${scrap.said}”` : '', scrap.note, scrap.url].filter(Boolean).join('\n')
  copy(noteContent, scrapDetailCopy)
})
scrapDetailCopyMd?.addEventListener('click', () => {
  if (!activeDetailScrap) return
  copy(scrapAsMarkdown(activeDetailScrap), scrapDetailCopyMd)
})

attachCodeCopyHandler(document.body, (copiedText) => bridge.copy(copiedText))
scrapDetailReveal?.addEventListener('click', () => {
  if (!activeDetailScrap) return
  void bridge.revealScrap(activeDetailScrap.id).then((shown) => {
    if (shown) return
    // The note is written a moment after a save, or was taken out of the folder.
    scrapDetailRevealLabel.textContent = 'No note to show yet'
    setTimeout(() => (scrapDetailRevealLabel.textContent = REVEAL_LABEL), 2_400)
  })
})
scrapDetailDelete?.addEventListener('click', () => {
  if (!activeDetailScrap) return
  const id = activeDetailScrap.id
  scrapDetailDialog.close()
  void removeScrap(id)
})
scrapDetailLink?.addEventListener('click', () => {
  if (activeDetailScrap) bridge.openScrapLink(activeDetailScrap.id)
})

function getVisibleScraps(): ScrapItem[] {
  return scrapsSnapshot.scraps.filter(
    (scrap) => (scrapFilter === 'all' || scrap.category === scrapFilter) && matchesScrapSearch(scrap, query)
  )
}

function navigateDetailScrap(direction: -1 | 1): void {
  if (!activeDetailScrap) return
  const list = getVisibleScraps()
  if (list.length === 0) return
  const currentIndex = list.findIndex((s) => s.id === activeDetailScrap!.id)
  if (currentIndex === -1) return
  const nextIndex = (currentIndex + direction + list.length) % list.length
  openScrapDetail(list[nextIndex])
}

scrapDetailPrev?.addEventListener('click', () => navigateDetailScrap(-1))
scrapDetailNext?.addEventListener('click', () => navigateDetailScrap(1))

let selectedScrapIndex = -1

function highlightScrapCard(id?: string): void {
  document.querySelectorAll('.scrap-card.is-selected').forEach((el) => el.classList.remove('is-selected'))
  if (!id) return
  const card = document.querySelector(`.scrap-card[data-id="${id}"]`) as HTMLElement | null
  if (card) {
    card.classList.add('is-selected')
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
}

window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return

  // Modal keyboard navigation: Left / Right flips between cards
  if (scrapDetailDialog?.open) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault()
      navigateDetailScrap(-1)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault()
      navigateDetailScrap(1)
    }
    return
  }

  // Scrapbook board keyboard navigation: browse with arrows, press Enter to open
  if (hubMode === 'scraps') {
    const visible = getVisibleScraps()
    if (visible.length === 0) return

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault()
      selectedScrapIndex = Math.min(visible.length - 1, selectedScrapIndex + 1)
      highlightScrapCard(visible[selectedScrapIndex]?.id)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault()
      selectedScrapIndex = Math.max(0, selectedScrapIndex - 1)
      highlightScrapCard(visible[selectedScrapIndex]?.id)
    } else if ((e.key === 'Enter' || e.key === ' ') && selectedScrapIndex >= 0 && selectedScrapIndex < visible.length) {
      e.preventDefault()
      openScrapDetail(visible[selectedScrapIndex]!)
    }
  }
})

/** A category's small marker dot: the one bit of colour on a scrap. */
function scrapDot(hue: number): HTMLElement {
  const dot = element('i', 'scrap-dot')
  dot.style.setProperty('--scrap-hue', String(hue))
  dot.setAttribute('aria-hidden', 'true')
  return dot
}

function renderScrapEmptyState(): HTMLElement {
  const empty = element('div', 'empty empty--scraps')
  const ask = isMac ? '⌃⌥' : 'Ctrl+Alt'
  const silent = isMac ? '⌃⇧Space' : 'Ctrl+Shift+Space'
  const lines = element('p', '', '')
  lines.innerHTML = `Hold <kbd class="key">${ask}</kbd>, circle something and say “save this”. Or press <kbd class="key">${silent}</kbd> and type it. Ask for it back any time: “what was that jacket I saved?”`
  empty.append(element('div', 'empty__mark', SVG(GLYPHS.scrap, 22)), text('h2', '', 'Nothing saved yet'), lines)
  return empty
}

const deletingScrapIds = new Set<string>()

async function removeScrap(id: string): Promise<void> {
  if (deletingScrapIds.has(id)) return
  deletingScrapIds.add(id)
  try {
    const scrap = scrapsSnapshot.scraps.find((s) => s.id === id)
    const cardEl = document.querySelector(`.scrap-card[data-id="${id}"]`) as HTMLElement | null
    await playPaperCrumple(cardEl, {
      title: scrap?.title,
      note: scrap?.note || scrap?.said,
      category: scrap ? SCRAP_CATEGORY_META[scrap.category]?.singular : undefined,
      imageDataUrl: scrap?.imageDataUrl,
      crumpleAmount: 0.85,
      crumpleDuration: 0.55,
      foldCount: 6,
      foldSharpness: 0.6,
      wrinkleDepth: 0.65,
      creaseStrength: 0.18,
      paperColor: '#f4f0e8',
      paperTexture: 0.08
    })
    scrapsSnapshot = await bridge.removeScrap(id)
    render()
  } finally {
    deletingScrapIds.delete(id)
  }
}

async function loadScraps(): Promise<void> {
  scrapsSnapshot = await bridge.listScraps()
  render()
  void maybeRefreshThreadInBackground()
}

async function maybeRefreshThreadInBackground(): Promise<void> {
  if (scrapsSnapshot.scraps.length === 0) return
  const sig = scrapSignature(scrapsSnapshot.scraps)
  if (lastRefreshedSignature === sig) return
  lastRefreshedSignature = sig
  const fresh = await bridge.refreshThread().catch(() => null)
  if (fresh && scrapSignature(scrapsSnapshot.scraps) === sig) {
    scrapsSnapshot = { ...scrapsSnapshot, thread: fresh }
    if (hubMode === 'scraps') renderScrapbook()
  }
}

async function load(): Promise<void> {
  const [freshSnapshot, freshSettings, freshScraps, freshStudy, freshQuizInsights] = await Promise.all([
    bridge.list(),
    bridge.getSettings(),
    bridge.listScraps(),
    bridge.listStudyMaterials().catch(() => []),
    bridge.listQuizInsights().catch(() => ({ recentAttempts: [], topics: [], weakConcepts: [] }))
  ])
  snapshot = freshSnapshot
  settings = withDefaults(freshSettings)
  scrapsSnapshot = freshScraps
  studyMaterials = freshStudy
  quizInsights = freshQuizInsights
  setMotionPreference(settings.motion)
  applyThemePreference(settings.theme)
  render()
  if (settingsDialog.open) renderSettings()
  void maybeRefreshThreadInBackground()
}

keepingInput.addEventListener('change', () => void setKeeping(keepingInput.checked))
tutorModeInput?.addEventListener('change', () => void applySettings({ tutorMode: tutorModeInput.checked ? 'on' : 'off' }))
openSettingsButton.addEventListener('click', () => openSettingsModal('general'))
barSettingsButton.addEventListener('click', () => openSettingsModal('general'))

sidebarToggle?.addEventListener('click', () => {
  const isCollapsed = shellElement?.classList.contains('is-collapsed') ?? false
  setSidebarCollapsed(!isCollapsed)
})

themeToggle?.addEventListener('click', () => {
  const next: ThemePreference = isDarkNow() ? 'light' : 'dark'
  const apply = (): void => applyThemePreference(next)
  // The whole window cross-fades to the other theme instead of flipping in one frame.
  if (document.startViewTransition && !isReducedMotion()) document.startViewTransition(apply)
  else apply()
  void bridge.updateSettings({ theme: next })
})

searchInput.addEventListener('input', () => {
  query = searchInput.value
  // Searching looks through the conversations, so it leaves the chat for their list.
  if (hubMode === 'chat') hubMode = 'activity'
  if (searchClear) searchClear.hidden = query.length === 0
  if (query.trim().length === 0 && searchCount) searchCount.hidden = true
  render()
})

searchClear?.addEventListener('click', () => {
  searchInput.value = ''
  query = ''
  if (searchClear) searchClear.hidden = true
  if (searchCount) searchCount.hidden = true
  searchInput.focus()
  render()
})

window.addEventListener('keydown', (event) => {
  if (settingsDialog.open || pictureDialog.open || scrapDetailDialog.open) return
  const inField = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement
  if (event.key === '\\' && (isMac ? event.metaKey : event.ctrlKey)) {
    event.preventDefault()
    const isCollapsed = shellElement?.classList.contains('is-collapsed') ?? false
    setSidebarCollapsed(!isCollapsed)
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    searchInput.focus()
    searchInput.select()
  }
  if (event.key === ',' && (isMac ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    openSettingsModal('general')
  }
  if (event.key === '/' && !inField && !event.metaKey && !event.ctrlKey) {
    event.preventDefault()
    searchInput.focus()
  }
  if (event.key === 'Escape' && (query || document.activeElement === searchInput)) {
    searchInput.value = ''
    query = ''
    if (searchClear) searchClear.hidden = true
    if (searchCount) searchCount.hidden = true
    searchInput.blur()
    render()
  }
})

bridge.onChanged(() => {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void load(), 120)
})

bridge.onScrapsChanged(() => {
  void loadScraps()
})
bridge.onStudyChanged(() => {
  void bridge.listStudyMaterials().then((list) => {
    studyMaterials = list
    if (hubMode === 'study') renderStudyVault()
    else renderNav()
  })
})

bridge.onOpenSettings(() => openSettingsModal('general'))
bridge.onOpenScrapbook(() => scrapbookButton.click())
bridge.onOpenStudy(() => studyButton.click())

function initDarkDotField(): void {
  const canvas = document.getElementById('dash-dotfield') as HTMLCanvasElement | null
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const DOT_RADIUS = 1.5
  const DOT_SPACING = 14
  const CURSOR_RADIUS = 240
  const BULGE_STRENGTH = 0.6
  const GLOW_RADIUS = 160
  const FROM_RGB = [82, 39, 255] as const // #5227FF
  const TO_RGB = [255, 159, 252] as const // #FF9FFC

  let width = 0
  let height = 0
  let dpr = 1
  let pointerX = -9999
  let pointerY = -9999
  let smoothX = -9999
  let smoothY = -9999
  let pointerActive = false
  let rafId: number | null = null

  const isDarkActive = (): boolean => {
    const theme = document.documentElement.dataset['theme']
    if (theme === 'dark') return true
    if (theme === 'light') return false
    return matchMedia('(prefers-color-scheme: dark)').matches
  }

  const resize = (): void => {
    dpr = Math.min(2, window.devicePixelRatio || 1)
    width = window.innerWidth
    height = window.innerHeight
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const draw = (): void => {
    rafId = null
    if (!isDarkActive()) return

    if (pointerActive) {
      smoothX += (pointerX - smoothX) * 0.22
      smoothY += (pointerY - smoothY) * 0.22
    }

    ctx.clearRect(0, 0, width, height)
    const offsetX = (width % DOT_SPACING) / 2
    const offsetY = (height % DOT_SPACING) / 2
    const diagMax = width + height || 1

    for (let y = offsetY; y < height; y += DOT_SPACING) {
      for (let x = offsetX; x < width; x += DOT_SPACING) {
        let drawX = x
        let drawY = y
        let radius = DOT_RADIUS
        let alpha = 0.22

        if (pointerActive) {
          const dx = x - smoothX
          const dy = y - smoothY
          const dist = Math.hypot(dx, dy)
          if (dist < CURSOR_RADIUS && dist > 0.001) {
            const falloff = 1 - dist / CURSOR_RADIUS
            const push = falloff * falloff * BULGE_STRENGTH * 22
            drawX += (dx / dist) * push
            drawY += (dy / dist) * push
            radius += falloff * 0.9
          }
          if (dist < GLOW_RADIUS) {
            const glow = 1 - dist / GLOW_RADIUS
            alpha += glow * glow * 0.58
          }
        }

        const t = Math.min(1, Math.max(0, (x + y) / diagMax))
        const r = Math.round(FROM_RGB[0] + (TO_RGB[0] - FROM_RGB[0]) * t)
        const g = Math.round(FROM_RGB[1] + (TO_RGB[1] - FROM_RGB[1]) * t)
        const b = Math.round(FROM_RGB[2] + (TO_RGB[2] - FROM_RGB[2]) * t)

        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(drawX, drawY, radius, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    if (pointerActive && !isReducedMotion()) {
      rafId = requestAnimationFrame(draw)
    }
  }

  const scheduleDraw = (): void => {
    if (!isDarkActive() || rafId !== null) return
    rafId = requestAnimationFrame(draw)
  }

  window.addEventListener('resize', () => {
    resize()
    scheduleDraw()
  })
  window.addEventListener('mousemove', (e) => {
    if (!isDarkActive()) return
    if (!pointerActive) {
      smoothX = e.clientX
      smoothY = e.clientY
    }
    pointerX = e.clientX
    pointerY = e.clientY
    pointerActive = true
    scheduleDraw()
  })
  window.addEventListener('mouseleave', () => {
    pointerActive = false
    scheduleDraw()
  })
  new MutationObserver(() => scheduleDraw()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => scheduleDraw())

  resize()
  scheduleDraw()
}

initDarkDotField()
void load()
