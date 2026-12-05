import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import {
  DASHBOARD_CHANGED_CHANNEL,
  DASHBOARD_CLEAR_CHANNEL,
  DASHBOARD_COPY_CHANNEL,
  DASHBOARD_ENTRY_AUDIO_CHANNEL,
  DASHBOARD_KEEPING_CHANNEL,
  DASHBOARD_LIST_CHANNEL,
  DASHBOARD_OPEN_SETTINGS_CHANNEL,
  DASHBOARD_OPEN_SCRAPBOOK_CHANNEL,
  DASHBOARD_OPEN_STUDY_CHANNEL,
  DASHBOARD_OPEN_SETUP_CHANNEL,
  DASHBOARD_OPEN_TOUR_CHANNEL,
  DASHBOARD_REMOVE_CHANNEL,
  DASHBOARD_SPLIT_CHANNEL,
  DASHBOARD_JOIN_CHANNEL,
  DASHBOARD_SCRAPS_ADD_CHANNEL,
  DASHBOARD_SCRAPS_CHANGED_CHANNEL,
  DASHBOARD_SCRAPS_LIST_CHANNEL,
  DASHBOARD_SCRAPS_OPEN_LINK_CHANNEL,
  DASHBOARD_OPEN_REFERENCE_CHANNEL,
  DASHBOARD_SCRAPS_AUDIO_CHANNEL,
  DASHBOARD_RECAP_NOW_CHANNEL,
  DASHBOARD_REMINDER_NOW_CHANNEL,
  DASHBOARD_SCRAPS_EXPORT_CHANNEL,
  DASHBOARD_SCRAPS_REVEAL_CHANNEL,
  DASHBOARD_VAULT_CHOOSE_CHANNEL,
  DASHBOARD_UPDATE_OPEN_CHANNEL,
  DASHBOARD_SIGN_IN_CHANNEL,
  DASHBOARD_SIGN_OUT_CHANNEL,
  DASHBOARD_VAULT_STOP_CHANNEL,
  DASHBOARD_SCRAPS_REMOVE_CHANNEL,
  DASHBOARD_SCRAPS_UPDATE_NOTE_CHANNEL,
  DASHBOARD_SCRAPS_SHOW_CHANNEL,
  DASHBOARD_SETTINGS_GET_CHANNEL,
  DASHBOARD_SETTINGS_SET_CHANNEL,
  DASHBOARD_SHOW_CARD_CHANNEL,
  DASHBOARD_THREAD_EXPLORE_CHANNEL,
  DASHBOARD_CHAT_CHANNEL,
  DASHBOARD_THREAD_REFRESH_CHANNEL,
  STUDY_LIST_CHANNEL,
  STUDY_INGEST_FILE_CHANNEL,
  STUDY_INGEST_URL_CHANNEL,
  STUDY_REMOVE_CHANNEL,
  STUDY_CHANGED_CHANNEL,
  STUDY_QUIZ_GENERATE_CHANNEL,
  STUDY_QUIZ_SUBMIT_CHANNEL,
  STUDY_QUIZ_INSIGHTS_CHANNEL,
  type AddScrapInput,
  type AnswerCard,
  type DashboardSettings,
  type QuizDifficulty,
  type QuizInsightsSnapshot,
  type StudyIngestResult,
  type StudyMaterialSummary,
  type StudyQuizAnswerRecord,
  type StudyQuizGapAnalysis,
  type StudyQuizGenerateResult,
  type DashboardSettingsPatch,
  type DashboardSnapshot,
  type HubChatResult,
  type ScrapsSnapshot,
  type VaultChoice
} from '../shared/ipc'
import type { MorningThread } from '../shared/scraps'
import type { ActivityLog } from './activityLog'
import { openWebPage } from './cardActions'

/** As long as a typed question may be (server/src/directQuestions.ts MAX_TYPED_QUESTION_LENGTH). */
const MAX_CHAT_MESSAGE_LENGTH = 1_000

export interface DashboardSettingsHost {
  getSettings: () => DashboardSettings
  updateSettings: (patch: DashboardSettingsPatch) => DashboardSettings
  openTour: () => void
  openSetup: () => void
  /** Opens the page to download the newer version. */
  openUpdate: () => void
  /** Opens the sign-in page; signs this Mac out. */
  signIn: () => void
  signOut: () => void
  /** Shows a saved scrap as a notification now; false when none is saved. */
  showMorningReminder: () => boolean
  /** Shows this week's recap as a notification now; false when they kept fewer than three things. */
  showWeeklyRecap: () => boolean
}

export interface DashboardScrapsHost {
  listScraps: () => ScrapsSnapshot
  addScrap: (input: AddScrapInput) => ScrapsSnapshot
  removeScrap: (id: string) => ScrapsSnapshot
  updateScrapNote: (id: string, note: string) => ScrapsSnapshot
  showScrap: (id: string) => void
  openScrapLink: (id: string) => void
  scrapAudio: (id: string) => string | null
  revealScrap: (id: string) => boolean
  exportScraps: (parent: BrowserWindow | null) => Promise<string | null>
  chooseVaultFolder: (parent: BrowserWindow | null) => Promise<VaultChoice>
  stopVault: () => void
  refreshThread: () => Promise<MorningThread | null>
  exploreThread: (prompt: string) => void
  /** A message typed in the Hub's chat, carrying on `threadId` (or starting a conversation). */
  chat: (threadId: string | null, text: string) => Promise<HubChatResult>
  onScrapsChanged: (listener: () => void) => () => void
  listStudyMaterials: () => StudyMaterialSummary[]
  ingestStudyFile: (input: { fileName: string; base64: string }) => Promise<StudyIngestResult>
  ingestStudyUrl: (url: string) => Promise<StudyIngestResult>
  removeStudyMaterial: (id: string) => StudyMaterialSummary[]
  onStudyChanged: (listener: () => void) => () => void
  generateStudyQuiz: (materialId: string) => Promise<StudyQuizGenerateResult>
  submitStudyQuiz: (input: {
    materialId: string
    materialTitle: string
    answers: StudyQuizAnswerRecord[]
    peakDifficulty: QuizDifficulty
  }) => Promise<StudyQuizGapAnalysis>
  listQuizInsights: () => Promise<QuizInsightsSnapshot>
}

/**
 * The Wiser Hub window: searchable activity grouped by day, plus the Settings
 * sheet (profile, voice, shortcuts, overlay restraint, theme and privacy).
 */
export class DashboardWindow {
  private dashboardBrowserWindow: BrowserWindow | null = null
  /** Where to open once the window has loaded: Settings, the Scrapbook, or wherever it was. */
  private openOnReady: string | null = null

  constructor(
    private readonly activity: ActivityLog,
    private readonly showCard: (card: AnswerCard) => void,
    private readonly copyText: (text: string) => void,
    /** The keeping setting changed (the tray's checkmark follows it). */
    private readonly onKeepingChanged: () => void,
    private readonly settingsHost: DashboardSettingsHost,
    private readonly scrapsHost: DashboardScrapsHost
  ) {
    const snapshot = (): DashboardSnapshot => ({ entries: this.activity.list(), keeping: this.activity.isKeeping() })
    const fromOwnWindow = (sender: Electron.WebContents): boolean => sender === this.dashboardBrowserWindow?.webContents
    ipcMain.handle(DASHBOARD_LIST_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_REMOVE_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      if (typeof id === 'string') this.activity.remove(id)
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_SPLIT_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      if (typeof id === 'string') this.activity.splitFrom(id)
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_JOIN_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      if (typeof id === 'string') this.activity.joinWithPrevious(id)
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_CLEAR_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      this.activity.clear()
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_KEEPING_CHANNEL, (event, keep: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      this.activity.setKeeping(keep === true)
      this.onKeepingChanged()
      return snapshot()
    })
    ipcMain.handle(DASHBOARD_ENTRY_AUDIO_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the history window')
      return typeof id === 'string' ? this.activity.entryAudioDataUrl(id) : null
    })
    ipcMain.handle(DASHBOARD_SETTINGS_GET_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.settingsHost.getSettings()
    })
    ipcMain.handle(DASHBOARD_SETTINGS_SET_CHANNEL, (event, patch: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      const safePatch = patch && typeof patch === 'object' ? (patch as DashboardSettingsPatch) : {}
      return this.settingsHost.updateSettings(safePatch)
    })
    ipcMain.handle(DASHBOARD_REMINDER_NOW_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.settingsHost.showMorningReminder()
    })
    ipcMain.handle(DASHBOARD_RECAP_NOW_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.settingsHost.showWeeklyRecap()
    })
    ipcMain.on(DASHBOARD_OPEN_TOUR_CHANNEL, (event) => {
      if (fromOwnWindow(event.sender)) this.settingsHost.openTour()
    })
    ipcMain.on(DASHBOARD_OPEN_SETUP_CHANNEL, (event) => {
      if (fromOwnWindow(event.sender)) this.settingsHost.openSetup()
    })
    ipcMain.on(DASHBOARD_UPDATE_OPEN_CHANNEL, (event) => {
      if (fromOwnWindow(event.sender)) this.settingsHost.openUpdate()
    })
    ipcMain.on(DASHBOARD_SIGN_IN_CHANNEL, (event) => {
      if (fromOwnWindow(event.sender)) this.settingsHost.signIn()
    })
    ipcMain.on(DASHBOARD_SIGN_OUT_CHANNEL, (event) => {
      if (fromOwnWindow(event.sender)) this.settingsHost.signOut()
    })
    ipcMain.on(DASHBOARD_SHOW_CARD_CHANNEL, (event, entryId: unknown, cardIndex: unknown) => {
      if (!fromOwnWindow(event.sender) || typeof entryId !== 'string' || typeof cardIndex !== 'number') return
      const card = this.activity.get(entryId)?.cards?.[cardIndex]
      if (card) this.showCard(card)
    })
    ipcMain.on(DASHBOARD_COPY_CHANNEL, (event, text: unknown) => {
      if (fromOwnWindow(event.sender) && typeof text === 'string') this.copyText(text.slice(0, 200_000))
    })
    // The open window follows the history and scraps as they grow.
    this.activity.onChange(() => {
      if (this.dashboardBrowserWindow && !this.dashboardBrowserWindow.isDestroyed()) this.dashboardBrowserWindow.webContents.send(DASHBOARD_CHANGED_CHANNEL)
    })
    ipcMain.handle(DASHBOARD_SCRAPS_LIST_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.listScraps()
    })
    ipcMain.handle(DASHBOARD_SCRAPS_ADD_CHANNEL, (event, input: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      const safeInput = input && typeof input === 'object' ? (input as AddScrapInput) : { note: '' }
      return this.scrapsHost.addScrap(safeInput)
    })
    ipcMain.handle(DASHBOARD_SCRAPS_REMOVE_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return typeof id === 'string' ? this.scrapsHost.removeScrap(id) : this.scrapsHost.listScraps()
    })
    ipcMain.handle(DASHBOARD_SCRAPS_UPDATE_NOTE_CHANNEL, (event, id: unknown, note: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return typeof id === 'string' && typeof note === 'string'
        ? this.scrapsHost.updateScrapNote(id, note)
        : this.scrapsHost.listScraps()
    })
    ipcMain.on(DASHBOARD_SCRAPS_SHOW_CHANNEL, (event, id: unknown) => {
      if (fromOwnWindow(event.sender) && typeof id === 'string') this.scrapsHost.showScrap(id)
    })
    ipcMain.handle(DASHBOARD_SCRAPS_AUDIO_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return typeof id === 'string' ? this.scrapsHost.scrapAudio(id) : null
    })
    ipcMain.handle(DASHBOARD_SCRAPS_REVEAL_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return typeof id === 'string' ? this.scrapsHost.revealScrap(id) : false
    })
    ipcMain.handle(DASHBOARD_SCRAPS_EXPORT_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.exportScraps(this.dashboardBrowserWindow ?? null)
    })
    ipcMain.handle(DASHBOARD_VAULT_CHOOSE_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.chooseVaultFolder(this.dashboardBrowserWindow ?? null)
    })
    ipcMain.handle(DASHBOARD_VAULT_STOP_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      this.scrapsHost.stopVault()
    })
    ipcMain.on(DASHBOARD_SCRAPS_OPEN_LINK_CHANNEL, (event, id: unknown) => {
      if (fromOwnWindow(event.sender) && typeof id === 'string') this.scrapsHost.openScrapLink(id)
    })
    ipcMain.on(DASHBOARD_OPEN_REFERENCE_CHANNEL, (event, url: unknown) => {
      if (fromOwnWindow(event.sender) && typeof url === 'string') void openWebPage(url)
    })
    ipcMain.handle(DASHBOARD_THREAD_REFRESH_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.refreshThread()
    })
    ipcMain.on(DASHBOARD_THREAD_EXPLORE_CHANNEL, (event, prompt: unknown) => {
      if (fromOwnWindow(event.sender) && typeof prompt === 'string' && prompt.trim()) {
        this.scrapsHost.exploreThread(prompt.trim().slice(0, 800))
      }
    })
    ipcMain.handle(DASHBOARD_CHAT_CHANNEL, (event, threadId: unknown, text: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      const message = typeof text === 'string' ? text.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH) : ''
      if (!message) return { ok: false, message: 'Type something first.' } satisfies HubChatResult
      return this.scrapsHost.chat(typeof threadId === 'string' && threadId.length <= 64 ? threadId : null, message)
    })
    this.scrapsHost.onScrapsChanged(() => {
      if (this.dashboardBrowserWindow && !this.dashboardBrowserWindow.isDestroyed()) this.dashboardBrowserWindow.webContents.send(DASHBOARD_SCRAPS_CHANGED_CHANNEL)
    })
    ipcMain.handle(STUDY_LIST_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.listStudyMaterials()
    })
    ipcMain.handle(STUDY_INGEST_FILE_CHANNEL, (event, input: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      const obj = input && typeof input === 'object' ? (input as { fileName?: unknown; base64?: unknown }) : {}
      const fileName = typeof obj.fileName === 'string' ? obj.fileName : ''
      const base64 = typeof obj.base64 === 'string' ? obj.base64 : ''
      return this.scrapsHost.ingestStudyFile({ fileName, base64 })
    })
    ipcMain.handle(STUDY_INGEST_URL_CHANNEL, (event, url: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.ingestStudyUrl(typeof url === 'string' ? url : '')
    })
    ipcMain.handle(STUDY_REMOVE_CHANNEL, (event, id: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return typeof id === 'string' ? this.scrapsHost.removeStudyMaterial(id) : this.scrapsHost.listStudyMaterials()
    })
    this.scrapsHost.onStudyChanged(() => {
      if (this.dashboardBrowserWindow && !this.dashboardBrowserWindow.isDestroyed()) this.dashboardBrowserWindow.webContents.send(STUDY_CHANGED_CHANNEL)
    })
    ipcMain.handle(STUDY_QUIZ_GENERATE_CHANNEL, (event, materialId: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.generateStudyQuiz(typeof materialId === 'string' ? materialId : '')
    })
    ipcMain.handle(STUDY_QUIZ_SUBMIT_CHANNEL, (event, input: unknown) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      const payload = input as {
        materialId: string
        materialTitle: string
        answers: StudyQuizAnswerRecord[]
        peakDifficulty: QuizDifficulty
      }
      return this.scrapsHost.submitStudyQuiz(payload)
    })
    ipcMain.handle(STUDY_QUIZ_INSIGHTS_CHANNEL, (event) => {
      if (!fromOwnWindow(event.sender)) throw new Error('Not the hub window')
      return this.scrapsHost.listQuizInsights()
    })
  }

  setTitleBarTheme(theme: 'system' | 'light' | 'dark'): void {
    if (process.platform !== 'win32' || !this.dashboardBrowserWindow || this.dashboardBrowserWindow.isDestroyed()) return
    const isDark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)
    this.dashboardBrowserWindow.setTitleBarOverlay({
      color: '#00000000',
      symbolColor: isDark ? '#e0e7ff' : '#16181f',
      height: 38
    })
  }

  /** Tells an open Hub to read everything again (a newer version turned up, say). */
  refresh(): void {
    if (this.dashboardBrowserWindow && !this.dashboardBrowserWindow.isDestroyed()) this.dashboardBrowserWindow.webContents.send(DASHBOARD_CHANGED_CHANNEL)
  }

  show(openSettings = false): void {
    this.open(openSettings ? DASHBOARD_OPEN_SETTINGS_CHANNEL : null)
  }

  /** The Hub, on the Scrapbook. */
  showScrapbook(): void {
    this.open(DASHBOARD_OPEN_SCRAPBOOK_CHANNEL)
  }

  /** The Hub, on the Study Vault. */
  showStudyVault(): void {
    this.open(DASHBOARD_OPEN_STUDY_CHANNEL)
  }

  /** `page`: the channel that tells the Hub where to go once it shows, or null to leave it where it was. */
  private open(page: string | null): void {
    if (this.dashboardBrowserWindow && !this.dashboardBrowserWindow.isDestroyed()) {
      this.dashboardBrowserWindow.show()
      this.dashboardBrowserWindow.focus()
      if (page) this.dashboardBrowserWindow.webContents.send(page)
      return
    }
    this.openOnReady = page
    const isDark = nativeTheme.shouldUseDarkColors
    const dashboardBrowserWindow = new BrowserWindow({
      width: 1080,
      height: 760,
      minWidth: 820,
      minHeight: 560,
      title: 'Wiser',
      backgroundColor: isDark ? '#07080c' : '#f2f4fb',
      ...(process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' as const }
        : process.platform === 'win32'
          ? {
              titleBarStyle: 'hidden' as const,
              titleBarOverlay: {
                color: '#00000000',
                symbolColor: isDark ? '#e0e7ff' : '#16181f',
                height: 38
              },
              autoHideMenuBar: true
            }
          : { autoHideMenuBar: true }),
      show: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.dashboardBrowserWindow = dashboardBrowserWindow
    dashboardBrowserWindow.once('ready-to-show', () => {
      dashboardBrowserWindow.show()
      dashboardBrowserWindow.focus()
      // Wiser has no Dock icon, so bring its window forward explicitly.
      if (process.platform === 'darwin') app.focus({ steal: true })
      if (this.openOnReady && !dashboardBrowserWindow.isDestroyed()) {
        dashboardBrowserWindow.webContents.send(this.openOnReady)
        this.openOnReady = null
      }
    })
    dashboardBrowserWindow.webContents.once('dom-ready', () => {
      if (!dashboardBrowserWindow.isDestroyed()) {
        dashboardBrowserWindow.show()
        dashboardBrowserWindow.focus()
      }
    })
    dashboardBrowserWindow.on('closed', () => {
      if (this.dashboardBrowserWindow === dashboardBrowserWindow) this.dashboardBrowserWindow = null
    })
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    if (devServerUrl) void dashboardBrowserWindow.loadURL(`${devServerUrl}/dashboard.html`)
    else void dashboardBrowserWindow.loadFile(join(__dirname, '../renderer/dashboard.html'))
  }
}
