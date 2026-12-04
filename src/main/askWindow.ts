import { join } from 'node:path'
import { BrowserWindow, ipcMain, screen } from 'electron'
import { ASK_CLOSE_CHANNEL, ASK_OPEN_CHANNEL, ASK_PEN_CHANNEL, ASK_PEN_STATE_CHANNEL, ASK_SUBMIT_CHANNEL, type AskOpenInfo, type AskPenState } from '../shared/ipc'

/**
 * Silent mode: a small pill beside the cursor to type a question where you
 * can't talk ("fix this bug", "explain this table"). The answer comes back
 * as a card and marks, with no voice. It's a panel, so the app you were in
 * stays in front, and it's left out of screen captures, so Wiser sees the
 * screen behind it.
 */

const PILL_WIDTH = 520
const PILL_HEIGHT = 76
/** Below-right of the cursor tip, like the buddy. */
const OFFSET_FROM_CURSOR = 18
const MAX_QUESTION_LENGTH = 1_000

export class AskWindow {
  private askBrowserWindow: BrowserWindow | null = null
  private lastShownAt = 0
  /** Settles when the pill's page has loaded: shown before that, the transparent window would be invisible. */
  private pageLoaded: Promise<void> = Promise.resolve()

  constructor(
    private readonly onSubmit: (text: string) => void,
    private readonly onClose: () => void,
    /** The pen button: arm it to circle something on the screen, or put it away. */
    private readonly onPen: (armed: boolean) => void,
    private readonly log: (message: string) => void
  ) {
    // Made up front, so the first ⌃⇧Space opens it at once.
    this.window()
    ipcMain.on(ASK_SUBMIT_CHANNEL, (event, text: unknown) => {
      if (event.sender !== this.askBrowserWindow?.webContents || typeof text !== 'string') return
      const question = text.trim().slice(0, MAX_QUESTION_LENGTH)
      this.hide()
      if (question) this.onSubmit(question)
    })
    ipcMain.on(ASK_PEN_CHANNEL, (event, armed: unknown) => {
      if (event.sender === this.askBrowserWindow?.webContents) this.onPen(armed === true)
    })
    ipcMain.on(ASK_CLOSE_CHANNEL, (event) => {
      if (event.sender !== this.askBrowserWindow?.webContents) return
      this.hide()
      this.onClose()
    })
  }

  isOpen(): boolean {
    return Boolean(this.askBrowserWindow && !this.askBrowserWindow.isDestroyed() && this.askBrowserWindow.isVisible())
  }

  show(info: AskOpenInfo): void {
    const askBrowserWindow = this.window()
    const cursor = screen.getCursorScreenPoint()
    const { workArea } = screen.getDisplayNearestPoint(cursor)
    const x = Math.min(Math.max(cursor.x + OFFSET_FROM_CURSOR, workArea.x + 8), workArea.x + workArea.width - PILL_WIDTH - 8)
    const below = cursor.y + OFFSET_FROM_CURSOR + PILL_HEIGHT < workArea.y + workArea.height
    const y = below ? cursor.y + OFFSET_FROM_CURSOR : cursor.y - OFFSET_FROM_CURSOR - PILL_HEIGHT
    askBrowserWindow.setBounds({ x: Math.round(x), y: Math.round(y), width: PILL_WIDTH, height: PILL_HEIGHT })
    this.lastShownAt = Date.now()
    void this.pageLoaded.then(() => {
      if (askBrowserWindow.isDestroyed()) return
      askBrowserWindow.webContents.send(ASK_OPEN_CHANNEL, info)
      askBrowserWindow.show()
      askBrowserWindow.focus()
      this.log('ask pill open')
    })
  }

  /** How the pen stands, for the pill's pen button. */
  sendPenState(state: AskPenState): void {
    if (this.askBrowserWindow && !this.askBrowserWindow.isDestroyed()) this.askBrowserWindow.webContents.send(ASK_PEN_STATE_CHANNEL, state)
  }

  hide(): void {
    if (this.askBrowserWindow && !this.askBrowserWindow.isDestroyed()) this.askBrowserWindow.hide()
  }

  isOwnWindow(sender: Electron.WebContents): boolean {
    return sender === this.askBrowserWindow?.webContents
  }

  private window(): BrowserWindow {
    if (this.askBrowserWindow && !this.askBrowserWindow.isDestroyed()) return this.askBrowserWindow
    const askBrowserWindow = new BrowserWindow({
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      // A panel takes the keyboard without bringing Wiser forward: the app underneath stays the active one.
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    if (process.platform === 'darwin') {
      askBrowserWindow.setAlwaysOnTop(true, 'pop-up-menu')
      askBrowserWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else {
      askBrowserWindow.setAlwaysOnTop(true)
    }
    // Left out of screenshots: Wiser looks at the screen behind the pill.
    askBrowserWindow.setContentProtection(true)
    // Clicking elsewhere puts it away, like Spotlight.
    askBrowserWindow.on('blur', () => {
      if (askBrowserWindow.isVisible() && Date.now() - this.lastShownAt > 400) {
        askBrowserWindow.hide()
        this.onClose()
      }
    })
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    const loading = devServerUrl ? askBrowserWindow.loadURL(`${devServerUrl}/ask.html`) : askBrowserWindow.loadFile(join(__dirname, '../renderer/ask.html'))
    this.pageLoaded = loading.catch((error: unknown) => this.log(`ask pill failed to load: ${error instanceof Error ? error.message : String(error)}`))
    this.askBrowserWindow = askBrowserWindow
    return askBrowserWindow
  }
}
