import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { TOUR_CARD_SHOWN_CHANNEL, TOUR_CLOSE_CHANNEL, TOUR_KEYS_CHANNEL, type AnswerCard, type TourKeys } from '../shared/ipc'
import { shortcutKeys } from './pushToTalk'

/**
 * The 60-second tour: a window of sample screens (a spreadsheet, an email, a
 * maths problem, a blank note) where the user tries the real Wiser on each.
 * Wiser sees the window like any other screen, so the answers are real; each
 * step ticks off when its card appears, or when dictated words land in the note.
 * Opens after setup and from the tray.
 */
export class TourWindow {
  private tourBrowserWindow: BrowserWindow | null = null

  constructor() {
    ipcMain.handle(TOUR_KEYS_CHANNEL, (event): TourKeys => {
      if (event.sender !== this.tourBrowserWindow?.webContents) throw new Error('Not the tour window')
      return shortcutKeys()
    })
    ipcMain.on(TOUR_CLOSE_CHANNEL, (event) => {
      if (event.sender === this.tourBrowserWindow?.webContents) this.tourBrowserWindow?.close()
    })
  }

  show(): void {
    if (this.tourBrowserWindow && !this.tourBrowserWindow.isDestroyed()) {
      this.tourBrowserWindow.show()
      this.tourBrowserWindow.focus()
      return
    }
    const tourBrowserWindow = new BrowserWindow({
      width: 1120,
      height: 720,
      minWidth: 960,
      minHeight: 640,
      title: 'Wiser tour',
      backgroundColor: '#eef0f4',
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { autoHideMenuBar: true }),
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.tourBrowserWindow = tourBrowserWindow
    tourBrowserWindow.once('ready-to-show', () => {
      tourBrowserWindow.show()
      // Wiser has no Dock icon, so bring its window forward explicitly.
      if (process.platform === 'darwin') app.focus({ steal: true })
    })
    tourBrowserWindow.on('closed', () => {
      if (this.tourBrowserWindow === tourBrowserWindow) this.tourBrowserWindow = null
    })
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    if (devServerUrl) void tourBrowserWindow.loadURL(`${devServerUrl}/tour.html`)
    else void tourBrowserWindow.loadFile(join(__dirname, '../renderer/tour.html'))
  }

  isOwnWindow(sender: Electron.WebContents): boolean {
    return sender === this.tourBrowserWindow?.webContents
  }

  /** A card appeared: the step waiting for one moves on. */
  noteCardShown(cardKind: AnswerCard['kind']): void {
    if (this.tourBrowserWindow && !this.tourBrowserWindow.isDestroyed()) this.tourBrowserWindow.webContents.send(TOUR_CARD_SHOWN_CHANNEL, cardKind)
  }
}
