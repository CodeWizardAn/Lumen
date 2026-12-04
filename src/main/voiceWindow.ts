import { join } from 'node:path'
import { BrowserWindow, ipcMain, session, systemPreferences } from 'electron'
import {
  VOICE_ASK_DIRECT_CHANNEL,
  VOICE_ASK_HEARD_CHANNEL,
  VOICE_QUESTION_LISTEN_CHANNEL,
  type HeardQuestion,
  VOICE_DICTATION_CHANNEL,
  VOICE_DICTATION_TOKEN_CHANNEL,
  VOICE_DICTATION_PHRASE_CHANNEL,
  VOICE_DICTATION_CLEAN_CHANNEL,
  VOICE_DICTATION_WORDS_CHANNEL,
  type DictationEvent,
  type DictationStart,
  VOICE_COMMAND_CHANNEL,
  VOICE_LEVEL_CHANNEL,
  VOICE_STATUS_CHANNEL,
  type VoiceCommand,
  type VoiceLevel,
  type VoiceStatus
} from '../shared/ipc'
import { writeLogLine } from './logFile'
import { askDirectQuestion, askHeardQuestion, startQuestionListening } from './wiserServer'

/**
 * A hidden window that holds the microphone and speakers: it records spoken
 * questions and dictation, and plays Wiser's voice.
 * It never shows; the overlay is the only visible UI.
 *
 * Nothing else belongs in here. Its renderer thread reads the microphone, so work
 * put on it is heard as dropped audio: encoding screenshots used to live here and
 * now has a window of its own (see encoderWindow.ts).
 */
export class VoiceWindow {
  private voiceBrowserWindow: BrowserWindow | null = null

  constructor(
    private readonly wiserDeviceId: string,
    private readonly onVoiceStatus: (status: VoiceStatus) => void,
    private readonly onVoiceLevel: (voiceLevel: VoiceLevel) => void,
    private readonly onDictationEvent: (event: DictationEvent) => void,
    private readonly getDictationStart: () => Promise<DictationStart>,
    private readonly transcribePhrase: (wav: ArrayBuffer) => Promise<string | null>,
    private readonly cleanDictation: (text: string) => Promise<string | null>,
    private readonly dictationWords: () => Promise<string[]>
  ) {}

  /** `mayHearOnly`: another window that may listen to the microphone, and only that (never the camera): the setup window's "say something". */
  create(mayHearOnly: (contents: Electron.WebContents) => boolean = () => false): void {
    this.voiceBrowserWindow = new BrowserWindow({
      show: false,
      width: 400,
      height: 300,
      skipTaskbar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Push-to-talk is a global hotkey, not a click in this window, so allow
        // the agent's audio to play without an in-page user gesture.
        autoplayPolicy: 'no-user-gesture-required',
        // Hidden windows are throttled by default, which would stall the call.
        backgroundThrottling: false
      }
    })

    const voiceWebContents = this.voiceBrowserWindow.webContents
    // Only the voice window may use the microphone, and the setup window for its level meter (sound in, no camera).
    session.defaultSession.setPermissionRequestHandler((requestingWebContents, permission, respond, details) => {
      if (permission !== 'media') return respond(false)
      if (requestingWebContents === voiceWebContents) return respond(true)
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? []
      respond(mayHearOnly(requestingWebContents) && mediaTypes.length > 0 && mediaTypes.every((mediaType) => mediaType === 'audio'))
    })
    session.defaultSession.setPermissionCheckHandler((requestingWebContents, permission, _origin, details) => {
      if (permission !== 'media') return false
      if (requestingWebContents === voiceWebContents) return true
      return Boolean(requestingWebContents && mayHearOnly(requestingWebContents)) && (details as { mediaType?: string }).mediaType === 'audio'
    })

    ipcMain.handle(VOICE_ASK_DIRECT_CHANNEL, (event, audio: ArrayBuffer, mimeType: string, durationMs: unknown) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can ask questions')
      writeLogLine(`[wiser] asking directly: ${Math.round(audio.byteLength / 1024)} KB of ${mimeType}`)
      const spokenMs = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0
      return askDirectQuestion(this.wiserDeviceId, audio, mimeType, spokenMs)
    })
    ipcMain.handle(VOICE_QUESTION_LISTEN_CHANNEL, (event) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can ask questions')
      return startQuestionListening(this.wiserDeviceId)
    })
    ipcMain.handle(VOICE_ASK_HEARD_CHANNEL, (event, heard: HeardQuestion, audio: ArrayBuffer, mimeType: string, durationMs: unknown) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can ask questions')
      const question = readHeardQuestion(heard)
      // Nothing usable came across: ask with the recording instead, as if nothing had been streamed.
      const spokenMs = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0
      if (!question) return askDirectQuestion(this.wiserDeviceId, audio, mimeType, spokenMs)
      // Lengths only: what the user asked is theirs.
      writeLogLine(`[wiser] asking directly: heard live, ${question.text.length} characters`)
      return askHeardQuestion(this.wiserDeviceId, question, audio, mimeType, spokenMs)
    })
    ipcMain.on(VOICE_DICTATION_CHANNEL, (event, dictationEvent: DictationEvent) => {
      if (event.sender === voiceWebContents) this.onDictationEvent(dictationEvent)
    })
    ipcMain.handle(VOICE_DICTATION_TOKEN_CHANNEL, (event) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can start dictation')
      return this.getDictationStart()
    })
    ipcMain.handle(VOICE_DICTATION_PHRASE_CHANNEL, (event, wav: ArrayBuffer) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can dictate')
      return this.transcribePhrase(wav)
    })
    ipcMain.handle(VOICE_DICTATION_CLEAN_CHANNEL, (event, text: unknown) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can dictate')
      return typeof text === 'string' && text.trim() ? this.cleanDictation(text) : null
    })
    ipcMain.handle(VOICE_DICTATION_WORDS_CHANNEL, (event) => {
      if (event.sender !== voiceWebContents) throw new Error('Only the voice window can dictate')
      return this.dictationWords()
    })
    ipcMain.on(VOICE_STATUS_CHANNEL, (event, status: VoiceStatus) => {
      if (event.sender === voiceWebContents) this.onVoiceStatus(status)
    })
    ipcMain.on(VOICE_LEVEL_CHANNEL, (event, voiceLevel: VoiceLevel) => {
      if (event.sender === voiceWebContents) this.onVoiceLevel(voiceLevel)
    })
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    // The window is hidden, so surface its console in the terminal and the log file.
    voiceWebContents.on('console-message', ({ message }) => writeLogLine(`[wiser voice window] ${message}`))
    if (devServerUrl) void this.voiceBrowserWindow.loadURL(`${devServerUrl}/voice.html`)
    else void this.voiceBrowserWindow.loadFile(join(__dirname, '../renderer/voice.html'))
  }

  /** Commands that arrived before the page could hear them, in order. */
  private commandsWhileLoading: VoiceCommand[] = []

  send(command: VoiceCommand): void {
    const window = this.voiceBrowserWindow
    if (!window || window.isDestroyed()) return
    // A command sent while the page is still loading reaches nobody, and a key press in that moment was lost
    // for good (dictation then waited forever on a page that never heard it start). Held, and sent once it has loaded.
    if (window.webContents.isLoading()) {
      this.commandsWhileLoading.push(command)
      if (this.commandsWhileLoading.length === 1) {
        window.webContents.once('did-finish-load', () => {
          const held = this.commandsWhileLoading.splice(0)
          for (const heldCommand of held) this.send(heldCommand)
        })
      }
      return
    }
    window.webContents.send(VOICE_COMMAND_CHANNEL, command)
  }

  destroy(): void {
    ipcMain.removeHandler(VOICE_ASK_DIRECT_CHANNEL)
    ipcMain.removeHandler(VOICE_QUESTION_LISTEN_CHANNEL)
    ipcMain.removeHandler(VOICE_ASK_HEARD_CHANNEL)
    ipcMain.removeAllListeners(VOICE_DICTATION_CHANNEL)
    ipcMain.removeHandler(VOICE_DICTATION_TOKEN_CHANNEL)
    ipcMain.removeHandler(VOICE_DICTATION_PHRASE_CHANNEL)
    ipcMain.removeAllListeners(VOICE_STATUS_CHANNEL)
    ipcMain.removeAllListeners(VOICE_LEVEL_CHANNEL)
    if (this.voiceBrowserWindow && !this.voiceBrowserWindow.isDestroyed()) this.voiceBrowserWindow.destroy()
    this.voiceBrowserWindow = null
  }
}

/** macOS asks for microphone access once; other platforms allow it. */
export async function ensureMicrophoneAccess(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true
  return systemPreferences.askForMediaAccess('microphone')
}

/** The heard question from the voice window, checked: a page is not trusted to send well-formed values. */
function readHeardQuestion(value: unknown): HeardQuestion | null {
  const heard = value as Partial<HeardQuestion> | null
  const text = typeof heard?.text === 'string' ? heard.text.trim() : ''
  if (!text) return null
  return {
    text,
    language: typeof heard?.language === 'string' ? heard.language : null,
    confidence: typeof heard?.confidence === 'number' && Number.isFinite(heard.confidence) ? heard.confidence : null
  }
}
