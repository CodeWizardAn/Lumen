import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, systemPreferences } from 'electron'
import { ONBOARDING_ACTION_CHANNEL, ONBOARDING_STATUS_CHANNEL, type OnboardingAction, type OnboardingStatus } from '../shared/ipc'
import {
  getMicrophoneStatus,
  hasAccessibilityPermission,
  hasScreenRecordingPermission,
  openAccessibilitySettings,
  openMicrophoneSettings,
  openScreenRecordingSettings,
  openSoundSettings,
  registerForScreenRecording
} from './permissions'
import { PUSH_TO_TALK_LABEL } from './pushToTalk'

/**
 * The first-run welcome: grant the microphone, the hotkey (Accessibility) and
 * screen access one step at a time, then try Wiser on a sample problem. Shown on
 * first launch, again while a permission is missing, and from the tray.
 */
export class OnboardingWindow {
  private onboardingBrowserWindow: BrowserWindow | null = null
  private hasAnsweredSinceOpened = false

  /** `onFinished`: setup is done; the tour comes next. */
  constructor(private readonly onFinished: () => void) {
    ipcMain.handle(ONBOARDING_STATUS_CHANNEL, (event): OnboardingStatus => {
      if (event.sender !== this.onboardingBrowserWindow?.webContents) throw new Error('Not the onboarding window')
      return {
        platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'other',
        microphone: getMicrophoneStatus(),
        accessibility: hasAccessibilityPermission(false),
        screenRecording: hasScreenRecordingPermission(),
        hasAnswered: this.hasAnsweredSinceOpened,
        pushToTalkLabel: PUSH_TO_TALK_LABEL
      }
    })
    ipcMain.handle(ONBOARDING_ACTION_CHANNEL, async (event, action: OnboardingAction) => {
      if (event.sender !== this.onboardingBrowserWindow?.webContents) throw new Error('Not the onboarding window')
      await this.perform(action)
    })
  }

  /** Setup isn't finished, or a permission was turned off since. */
  static isNeeded(): boolean {
    const isSetUp = existsSync(setupCompletePath()) && hasAccessibilityPermission(false) && hasScreenRecordingPermission()
    return !isSetUp || getMicrophoneStatus() === 'denied'
  }

  show(): void {
    if (this.onboardingBrowserWindow && !this.onboardingBrowserWindow.isDestroyed()) {
      this.onboardingBrowserWindow.show()
      this.onboardingBrowserWindow.focus()
      return
    }

    this.hasAnsweredSinceOpened = false
    const onboardingBrowserWindow = new BrowserWindow({
      width: 980,
      height: 680,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      title: 'Welcome to Wiser',
      backgroundColor: '#eef0f4',
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
      show: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Opened from the menu bar there has been no click yet, and the microphone test must still hear.
        autoplayPolicy: 'no-user-gesture-required'
      }
    })
    this.onboardingBrowserWindow = onboardingBrowserWindow
    onboardingBrowserWindow.once('ready-to-show', () => {
      onboardingBrowserWindow.show()
      onboardingBrowserWindow.focus()
      // Wiser has no Dock icon, so bring its window forward explicitly.
      if (process.platform === 'darwin') app.focus({ steal: true })
    })
    onboardingBrowserWindow.webContents.once('dom-ready', () => {
      if (!onboardingBrowserWindow.isDestroyed()) {
        onboardingBrowserWindow.show()
        onboardingBrowserWindow.focus()
      }
    })
    onboardingBrowserWindow.on('closed', () => {
      if (this.onboardingBrowserWindow === onboardingBrowserWindow) this.onboardingBrowserWindow = null
    })

    onboardingBrowserWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      console.error(`[onboardingWindow] did-fail-load: ${errorCode} ${errorDescription}`)
    })
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    console.log(`[onboardingWindow] loading ${devServerUrl ? `${devServerUrl}/onboarding.html` : 'file'}`)
    if (devServerUrl) void onboardingBrowserWindow.loadURL(`${devServerUrl}/onboarding.html`)
    else void onboardingBrowserWindow.loadFile(join(__dirname, '../renderer/onboarding.html'))
  }

  isOwnWindow(sender: Electron.WebContents): boolean {
    return sender === this.onboardingBrowserWindow?.webContents
  }

  isOpen(): boolean {
    return Boolean(this.onboardingBrowserWindow && !this.onboardingBrowserWindow.isDestroyed())
  }

  /** Wiser answered a question: the "try it" step is done. */
  noteAnswered(): void {
    if (this.isOpen()) this.hasAnsweredSinceOpened = true
  }

  private async perform(action: OnboardingAction): Promise<void> {
    switch (action) {
      case 'request-microphone':
        if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone')
        return
      case 'open-microphone-settings':
        openMicrophoneSettings()
        return
      case 'open-sound-settings':
        openSoundSettings()
        return
      case 'open-accessibility':
        // Adds Wiser to the list (with the system's own prompt the first time), then opens the page.
        hasAccessibilityPermission(true)
        openAccessibilitySettings()
        return
      case 'open-screen-recording':
        registerForScreenRecording()
        openScreenRecordingSettings()
        return
      case 'restart':
        // macOS only applies a new Screen Recording grant to a fresh process.
        app.relaunch()
        app.exit(0)
        return
      case 'finish':
        writeFileSync(setupCompletePath(), new Date().toISOString())
        this.onboardingBrowserWindow?.close()
        this.onFinished()
        return
    }
  }
}

function setupCompletePath(): string {
  return join(app.getPath('userData'), 'setup-complete')
}
