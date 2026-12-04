import { join } from 'node:path'
import { BrowserWindow, ipcMain, type NativeImage } from 'electron'
import { VOICE_ENCODE_IMAGE_CHANNEL, VOICE_ENCODED_IMAGE_CHANNEL, type ImageEncodeRequest } from '../shared/ipc'
import { writeLogLine } from './logFile'

/** Past this, the screenshot goes as JPEG instead: a stuck encode must not hold up the question. */
const ENCODE_TIMEOUT_MS = 1_500

/**
 * A hidden window that turns screenshots into WebP, and does nothing else.
 *
 * Electron's main process can't encode WebP, so the pixels have to go to a
 * renderer. This used to be the voice window, which was the one window that
 * must never be busy: a screenshot arrives there as a 15-30 MB raw bitmap, and
 * swapping 20 million bytes round plus convertToBlob() runs on that renderer's
 * main thread, the same thread as the ScriptProcessor that reads the
 * microphone. Encoding a screen while the user was speaking dropped audio
 * buffers and clipped the start of what they said. A window of its own is a
 * renderer process of its own, so the two can't starve each other.
 */
export class EncoderWindow {
  private encoderBrowserWindow: BrowserWindow | null = null
  private nextEncodeRequestId = 1
  private readonly pendingEncodes = new Map<number, (bytes: Buffer | null) => void>()

  create(): void {
    this.encoderBrowserWindow = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      skipTaskbar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Hidden windows are throttled by default, which would make every encode miss its timeout.
        backgroundThrottling: false
      }
    })

    const encoderWebContents = this.encoderBrowserWindow.webContents
    ipcMain.on(VOICE_ENCODED_IMAGE_CHANNEL, (event, requestId: number, bytes: ArrayBuffer | null) => {
      if (event.sender !== encoderWebContents) return
      this.pendingEncodes.get(requestId)?.(bytes ? Buffer.from(bytes) : null)
      this.pendingEncodes.delete(requestId)
    })

    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    // The window is hidden, so surface its console in the terminal and the log file.
    encoderWebContents.on('console-message', ({ message }) => writeLogLine(`[wiser encoder window] ${message}`))
    if (devServerUrl) void this.encoderBrowserWindow.loadURL(`${devServerUrl}/encoder.html`)
    else void this.encoderBrowserWindow.loadFile(join(__dirname, '../renderer/encoder.html'))
  }

  /** WebP bytes for the image, or null if the window couldn't encode it in time. */
  encodeWebp(image: NativeImage, quality: number): Promise<Buffer | null> {
    const encoderBrowserWindow = this.encoderBrowserWindow
    if (!encoderBrowserWindow || encoderBrowserWindow.isDestroyed()) return Promise.resolve(null)
    const requestId = this.nextEncodeRequestId++
    const { width, height } = image.getSize()
    const request: ImageEncodeRequest = { requestId, width, height, bgraPixels: image.toBitmap(), quality }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingEncodes.delete(requestId)
        resolve(null)
      }, ENCODE_TIMEOUT_MS)
      this.pendingEncodes.set(requestId, (bytes) => {
        clearTimeout(timer)
        resolve(bytes)
      })
      encoderBrowserWindow.webContents.send(VOICE_ENCODE_IMAGE_CHANNEL, request)
    })
  }

  destroy(): void {
    ipcMain.removeAllListeners(VOICE_ENCODED_IMAGE_CHANNEL)
    if (this.encoderBrowserWindow && !this.encoderBrowserWindow.isDestroyed()) this.encoderBrowserWindow.destroy()
    this.encoderBrowserWindow = null
  }
}
