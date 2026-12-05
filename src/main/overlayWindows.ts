import { join } from 'node:path'
import { BrowserWindow, globalShortcut, ipcMain, screen, type Display } from 'electron'
import {
  OVERLAY_GUIDE_ACTION_CHANNEL,
  type GuideAction,
  OVERLAY_PEN_NOTE_CHANNEL,
  OVERLAY_POINTER_MODE_CHANNEL,
  OVERLAY_DISMISS_CARD_CHANNEL,
  OVERLAY_SCREEN_MARK_CHANNEL,
  OVERLAY_ANSWER_CARD_CHANNEL,
  OVERLAY_AWAY_CHANNEL,
  OVERLAY_MOTION_CHANNEL,
  OVERLAY_SCREEN_SEEN_CHANNEL,
  type MotionPreference,
  OVERLAY_STATE_CHANNEL,
  OVERLAY_VOICE_LEVEL_CHANNEL,
  type BuddyTone,
  type OverlayPointerMode,
  OVERLAY_CIRCLE_CHANNEL,
  OVERLAY_DRAW_CHANNEL,
  type OverlayCircleReport,
  type OverlayDrawState,
  type OverlayState,
  type ScreenMarkOverlayEvent,
  type AnswerCard,
  type AnswerCardOverlayEvent,
  type VoiceLevel
} from '../shared/ipc'
import type { ScreenMark } from './screenMarksChannel'
import type { WalkthroughView } from './walkthrough'
import { readBuddyOpacity } from './buddyPreference'
import { readCaptureCuePreference } from './appearancePreference'
import { readMotionPreference } from './motionPreference'
import { mouseCatchingFor } from './overlayPointer'

const CURSOR_FOLLOW_INTERVAL_MS = 16
/**
 * The longest the pen may hold the mouse across the whole screen. Nobody holds
 * the ask keys for a minute, so reaching this means the key-up was lost and the
 * overlays are swallowing clicks the user means for their own apps: an invisible
 * frozen desktop. The pen is put away instead (asking again re-arms it).
 */
const PEN_ARMED_WATCHDOG_MS = 60_000
const CONTENT_PROTECTION_SETTLE_MS = 34

/** What to show next to the cursor; cursor coordinates are filled in per display. */
export type CursorOverlayContent = { kind: 'idle' } | { kind: 'buddy'; tone: BuddyTone; caption: string | null }

/**
 * One transparent, click-through, always-on-top window per display. Only the
 * window on the display under the cursor draws anything; the rest stay idle.
 */
export class OverlayWindowManager {
  private overlayWindowsByDisplayId = new Map<number, BrowserWindow>()
  private currentContent: CursorOverlayContent = { kind: 'idle' }
  /** The display Wiser captured for the answer under way, while it lasts (the companion's red dot, the frame round it). */
  private seenDisplayId: number | null = null
  /** How visible the cursor buddy is (tray → Buddy at the cursor). */
  private buddyOpacity = readBuddyOpacity()
  /** How much the overlays move (tray → Motion). */
  private motionPreference: MotionPreference = readMotionPreference()
  /** Whether the short "Seeing this screen" note shows when a display is captured ('brief' or 'off'); the corners and the red dot always do. */
  private captureCuePreference = readCaptureCuePreference()
  private cursorFollowTimer: NodeJS.Timeout | null = null
  private circleListener: ((report: OverlayCircleReport, display: { displayId: number; width: number; height: number }) => void) | null = null
  private penNoteListener: ((note: string) => void) | null = null
  /** The pen is armed (see setDrawing): the overlays hold the mouse, and a card's pointer messages must not take it back. */
  private isPenArmed = false
  private penWatchdogTimer: NodeJS.Timeout | null = null
  /**
   * What each overlay's cards last asked for. Putting the pen away goes back to this: handing every overlay to the app
   * underneath left a card under a resting pointer unclickable (its close button did nothing) until the pointer left it
   * and came back, since the card never heard the pointer leave.
   */
  private pointerModes = new WeakMap<BrowserWindow, OverlayPointerMode>()
  private isEscapeRegistered = false
  private penWatchdogListener: (() => void) | null = null
  private guideActionListener: ((action: GuideAction) => void) | null = null

  constructor() {
    // Circle to ask: what the pen did, with the size of the display it was drawn on (the overlay covers exactly one).
    ipcMain.on(OVERLAY_CIRCLE_CHANNEL, (event, report: OverlayCircleReport) => {
      const entry = [...this.overlayWindowsByDisplayId.entries()].find(([, window]) => window.webContents === event.sender)
      if (!entry || report?.phase === undefined) return
      const [displayId, overlayWindow] = entry
      const { width, height } = overlayWindow.getBounds()
      this.circleListener?.(report, { displayId, width, height })
    })
    // The walkthrough bar's buttons: only from an overlay, and only the three there are.
    ipcMain.on(OVERLAY_GUIDE_ACTION_CHANNEL, (event, action: unknown) => {
      if (!this.isOverlay(event.sender)) return
      if (action === 'stop' || action === 'next' || action === 'hand-over') this.guideActionListener?.(action)
    })
    // What the pen sees, a line at a time, for the log (it is how a ring that never arrives gets found).
    ipcMain.on(OVERLAY_PEN_NOTE_CHANNEL, (_event, note: unknown) => {
      if (typeof note === 'string') this.penNoteListener?.(note.slice(0, 120))
    })
    // Each overlay says when the pointer reaches its card; only then does it catch the mouse.
    ipcMain.on(OVERLAY_POINTER_MODE_CHANNEL, (event, pointerMode: OverlayPointerMode) => {
      const overlayWindow = [...this.overlayWindowsByDisplayId.values()].find((window) => window.webContents === event.sender)
      if (!overlayWindow || overlayWindow.isDestroyed()) return
      this.pointerModes.set(overlayWindow, pointerMode)
      this.syncEscapeShortcut()
      const catching = mouseCatchingFor(pointerMode, this.isPenArmed)
      if (!catching) return
      if (catching.ignore) overlayWindow.setIgnoreMouseEvents(true, { forward: catching.forward })
      else overlayWindow.setIgnoreMouseEvents(false)
    })
  }

  /** Register global Escape only while at least one overlay has an active card/pill on screen. */
  private syncEscapeShortcut(): void {
    const hasInteractiveOverlay = [...this.overlayWindowsByDisplayId.values()].some((overlayWindow) => {
      if (overlayWindow.isDestroyed()) return false
      const mode = this.pointerModes.get(overlayWindow)
      return mode === 'watch' || mode === 'interactive'
    })
    if (hasInteractiveOverlay && !this.isEscapeRegistered) {
      this.isEscapeRegistered = globalShortcut.register('Escape', () => {
        for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
          if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_DISMISS_CARD_CHANNEL)
        }
      })
    } else if (!hasInteractiveOverlay && this.isEscapeRegistered) {
      globalShortcut.unregister('Escape')
      this.isEscapeRegistered = false
    }
  }

  onCircle(listener: (report: OverlayCircleReport, display: { displayId: number; width: number; height: number }) => void): void {
    this.circleListener = listener
  }

  onPenNote(listener: (note: string) => void): void {
    this.penNoteListener = listener
  }

  /** The pen was armed far too long (see PEN_ARMED_WATCHDOG_MS): put it away and let go of the mouse. */
  onPenWatchdog(listener: () => void): void {
    this.penWatchdogListener = listener
  }

  /**
   * Arms the pen: every overlay catches the mouse (so a drag draws, and doesn't select or move anything in the
   * app underneath) until it's put away; `once`: until one stroke is drawn. Put away, clicks pass through again.
   */
  setDrawing(active: boolean, once = false): void {
    this.isPenArmed = active
    if (this.penWatchdogTimer) clearTimeout(this.penWatchdogTimer)
    this.penWatchdogTimer = active
      ? setTimeout(() => {
          this.penWatchdogTimer = null
          // Let go of the mouse here and now, whatever the listener does with the rest of the question's state.
          this.setDrawing(false)
          this.penWatchdogListener?.()
        }, PEN_ARMED_WATCHDOG_MS)
      : null
    const state: OverlayDrawState = { active, once }
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (overlayWindow.isDestroyed()) continue
      // A circle drawn on a zoomed overlay is cut from the wrong part of the screen.
      if (active) this.keepActualSize(overlayWindow)
      if (active) overlayWindow.setIgnoreMouseEvents(false)
      else {
        // Back to what its cards asked for: a card under the pointer keeps its clicks.
        const catching = mouseCatchingFor(this.pointerModes.get(overlayWindow) ?? 'watch', false)!
        if (catching.ignore) overlayWindow.setIgnoreMouseEvents(true, { forward: catching.forward })
        else overlayWindow.setIgnoreMouseEvents(false)
      }
      overlayWindow.webContents.send(OVERLAY_DRAW_CHANNEL, state)
    }
  }

  createOverlaysForAllDisplays(): void {
    this.destroyAllOverlays()
    for (const display of screen.getAllDisplays()) {
      this.overlayWindowsByDisplayId.set(display.id, this.createOverlayWindow(display))
    }
  }

  /**
   * Wiser just captured this display for the answer. The corner marks and the companion's red dot are the promise that
   * it only looks when asked, so they always show for the whole answer; the setting turns off only the short note.
   */
  markScreenSeen(displayId: number): void {
    this.seenDisplayId = displayId
    const announce = this.captureCuePreference !== 'off'
    for (const [overlayDisplayId, overlayWindow] of this.overlayWindowsByDisplayId) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_SCREEN_SEEN_CHANNEL, overlayDisplayId === displayId, announce)
    }
  }

  setCaptureCuePreference(cue: 'brief' | 'off'): void {
    this.captureCuePreference = cue
  }

  /** The answer is over: nothing is being looked at any more. */
  private clearScreenSeen(): void {
    if (this.seenDisplayId === null) return
    this.seenDisplayId = null
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_SCREEN_SEEN_CHANNEL, false)
    }
  }

  setBuddyOpacity(opacity: number): void {
    this.buddyOpacity = opacity
  }

  setMotionPreference(preference: MotionPreference): void {
    this.motionPreference = preference
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_MOTION_CHANNEL, preference)
    }
  }

  private awayLabel: string | null = null

  /** The user is in another app while an answer works: marks hide and the buddy parks with this label. */
  setAway(label: string | null): void {
    if (label === this.awayLabel) return
    this.awayLabel = label
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_AWAY_CHANNEL, label)
    }
  }

  showContent(content: CursorOverlayContent): void {
    this.currentContent = content
    if (content.kind === 'idle') {
      this.clearScreenSeen()
    } else {
      const cursorDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
      const overlayWindow = this.overlayWindowsByDisplayId.get(cursorDisplayId)
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        if (!overlayWindow.isVisible()) overlayWindow.showInactive()
        overlayWindow.setAlwaysOnTop(true, 'screen-saver')
      }
    }
    this.sendContentAtCurrentCursor()
    if (content.kind === 'idle') this.stopFollowingCursor()
    else this.startFollowingCursor()
  }

  /** Forwarded only to the display the buddy is on, and only while it's showing. */
  sendVoiceLevel(voiceLevel: VoiceLevel): void {
    if (this.currentContent.kind === 'idle') return
    const cursorDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
    const overlayWindow = this.overlayWindowsByDisplayId.get(cursorDisplayId)
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_VOICE_LEVEL_CHANNEL, voiceLevel)
  }

  /**
   * Draws a mark on the display the screenshot was taken of. The mark's box is
   * in fractions of that screenshot, which covers the display's full bounds.
   */
  showScreenMark(displayId: number, mark: ScreenMark): void {
    const overlayWindow = this.overlayWindowsByDisplayId.get(displayId)
    if (!overlayWindow || overlayWindow.isDestroyed()) return
    this.keepActualSize(overlayWindow)
    const { width: displayWidth, height: displayHeight } = overlayWindow.getBounds()
    const screenMarkEvent: ScreenMarkOverlayEvent = {
      kind: 'mark',
      index: mark.index,
      markKind: mark.kind,
      label: mark.label,
      tone: mark.tone === 'mistake' ? 'mistake' : undefined,
      x: mark.box.left * displayWidth,
      y: mark.box.top * displayHeight,
      width: (mark.box.right - mark.box.left) * displayWidth,
      height: (mark.box.bottom - mark.box.top) * displayHeight
    }
    overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, screenMarkEvent)
  }

  /** Shows the card next to the cursor, on the display the cursor is on now. */
  /** Whether IPC came from one of Wiser's overlay windows. */
  isOverlay(sender: Electron.WebContents): boolean {
    return [...this.overlayWindowsByDisplayId.values()].some((overlayWindow) => !overlayWindow.isDestroyed() && overlayWindow.webContents === sender)
  }

  showAnswerCard(card: AnswerCard): void {
    const cursorPoint = screen.getCursorScreenPoint()
    const overlayWindow = this.overlayWindowsByDisplayId.get(screen.getDisplayNearestPoint(cursorPoint).id)
    if (!overlayWindow || overlayWindow.isDestroyed()) return
    const windowBounds = overlayWindow.getBounds()
    const answerCardEvent: AnswerCardOverlayEvent = {
      ...card,
      cursorX: cursorPoint.x - windowBounds.x,
      cursorY: cursorPoint.y - windowBounds.y
    }
    overlayWindow.webContents.send(OVERLAY_ANSWER_CARD_CHANNEL, answerCardEvent)
  }

  /**
   * Wiser's pointer at a spot on the screen (screen points, as the mouse uses): where it is about to press, the press
   * itself, or gone. Only the overlay of the display the spot is on shows it.
   */
  showPointer(point: { x: number; y: number }, phase: 'aim' | 'press' | 'gone', label: string): void {
    const displayId = screen.getDisplayNearestPoint(point).id
    for (const [id, overlayWindow] of this.overlayWindowsByDisplayId) {
      if (overlayWindow.isDestroyed()) continue
      if (id !== displayId) {
        if (phase === 'gone') continue
        overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, { kind: 'pointer', phase: 'gone', x: 0, y: 0, label } satisfies ScreenMarkOverlayEvent)
        continue
      }
      this.keepActualSize(overlayWindow)
      const bounds = overlayWindow.getBounds()
      const event: ScreenMarkOverlayEvent = { kind: 'pointer', phase, x: point.x - bounds.x, y: point.y - bounds.y, label }
      overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, event)
    }
  }

  /**
   * A walkthrough's step (src/main/walkthrough.ts), lit on the display it is on (the cursor's, when there is nothing
   * to light); the other displays let go of any earlier one. Null ends it everywhere.
   */
  showGuide(view: WalkthroughView | null): void {
    const center = view?.rect ? { x: view.rect.x + view.rect.width / 2, y: view.rect.y + view.rect.height / 2 } : screen.getCursorScreenPoint()
    const displayId = view ? screen.getDisplayNearestPoint(center).id : null
    for (const [id, overlayWindow] of this.overlayWindowsByDisplayId) {
      if (overlayWindow.isDestroyed()) continue
      if (!view || id !== displayId) {
        overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, { kind: 'guide-end' } satisfies ScreenMarkOverlayEvent)
        continue
      }
      this.keepActualSize(overlayWindow)
      const bounds = overlayWindow.getBounds()
      const event: ScreenMarkOverlayEvent = {
        kind: 'guide',
        spot: view.rect ? { x: view.rect.x - bounds.x, y: view.rect.y - bounds.y, width: view.rect.width, height: view.rect.height } : null,
        label: view.label,
        step: view.step,
        of: view.of,
        caution: view.caution,
        canHandOver: view.canHandOver,
        phase: view.phase
      }
      overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, event)
    }
  }

  /** A button on the walkthrough's bar. */
  onGuideAction(listener: (action: GuideAction) => void): void {
    this.guideActionListener = listener
  }

  /**
   * Whether a click at this screen point lands on Wiser itself (a card, the walkthrough's bar, the pen) rather than the
   * app underneath: the overlay there is taking the mouse.
   */
  takesClicksAt(point: { x: number; y: number }): boolean {
    if (this.isPenArmed) return true
    const overlayWindow = this.overlayWindowsByDisplayId.get(screen.getDisplayNearestPoint(point).id)
    return Boolean(overlayWindow && !overlayWindow.isDestroyed() && this.pointerModes.get(overlayWindow) === 'interactive')
  }

  /** Wiser points at a part of the 3D model on its card: whichever overlay has the card holds the part up. */
  showCardPart(part: number): void {
    const event: ScreenMarkOverlayEvent = { kind: 'card-part', part }
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, event)
    }
  }

  clearScreenMarks(): void {
    const clearEvent: ScreenMarkOverlayEvent = { kind: 'clear' }
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.webContents.send(OVERLAY_SCREEN_MARK_CHANNEL, clearEvent)
    }
  }

  /**
   * Runs a screen capture with Wiser's own overlay left out of it, so the AI
   * never sees (and points at) the buddy, its caption or old marks. Excluded
   * only for the capture itself, so the buddy still shows up in the user's own
   * screen recordings.
   */
  async withOverlaysHiddenFromCapture<T>(capture: () => Promise<T>): Promise<T> {
    const overlayWindows = [...this.overlayWindowsByDisplayId.values()].filter((overlayWindow) => !overlayWindow.isDestroyed())
    for (const overlayWindow of overlayWindows) overlayWindow.setContentProtection(true)
    // Give the window server a frame to apply it before the capture starts.
    await new Promise((resolve) => setTimeout(resolve, CONTENT_PROTECTION_SETTLE_MS))
    try {
      return await capture()
    } finally {
      for (const overlayWindow of overlayWindows) {
        if (!overlayWindow.isDestroyed()) overlayWindow.setContentProtection(false)
      }
    }
  }

  /**
   * Lets a click Wiser makes itself pass through every overlay (including a card under the pointer).
   * Never while the pen is armed: the person is drawing a ring for their next question, and handing
   * the mouse to the app underneath would lose the stroke (the same race as a card's pointer message,
   * see mouseCatchingFor). An action from the last answer running on into a new press must not take
   * the pen's mouse away.
   */
  makeAllClickThrough(): boolean {
    if (this.isPenArmed) return false
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.setIgnoreMouseEvents(true, { forward: true })
    }
    return true
  }

  destroyAllOverlays(): void {
    if (this.isEscapeRegistered) {
      globalShortcut.unregister('Escape')
      this.isEscapeRegistered = false
    }
    this.stopFollowingCursor()
    for (const overlayWindow of this.overlayWindowsByDisplayId.values()) {
      if (!overlayWindow.isDestroyed()) overlayWindow.destroy()
    }
    this.overlayWindowsByDisplayId.clear()
  }

  /**
   * The overlay lies exactly over the screen: a mark at 600 points across must be drawn 600 points across. A zoomed
   * overlay draws everything bigger and lower-right (measured on 25 Nov: the overlay was at 120%, 1066x666 CSS pixels
   * on a 1280x800 screen, so every mark landed 20% off). Chromium remembers zoom per address, and all of Wiser's
   * windows share one, so ⌘+ in the Hub zooms the overlay too; it's put back to 100% whenever it is about to draw.
   */
  private keepActualSize(overlayWindow: BrowserWindow): void {
    const contents = overlayWindow.webContents
    if (contents.isDestroyed() || contents.getZoomFactor() === 1) return
    this.penNoteListener?.(`the overlay was zoomed to ${Math.round(contents.getZoomFactor() * 100)}%; put back to 100% so marks land where they belong`)
    contents.setZoomFactor(1)
  }

  private createOverlayWindow(display: Display): BrowserWindow {
    const overlayWindow = new BrowserWindow({
      ...display.bounds,
      title: '',
      // macOS panels float above fullscreen apps without stealing focus.
      ...(process.platform === 'darwin'
        ? {
            type: 'panel',
            hiddenInMissionControl: true,
            roundedCorners: false
          }
        : {}),
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    if (process.platform === 'darwin') {
      overlayWindow.excludedFromShownWindowsMenu = true
    }

    overlayWindow.setIgnoreMouseEvents(true)
    overlayWindow.setAlwaysOnTop(true, 'screen-saver')
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    overlayWindow.once('ready-to-show', () => overlayWindow.showInactive())
    // Before anything is shown, so the first card already moves the way they chose.
    overlayWindow.webContents.on('did-finish-load', () => {
      this.keepActualSize(overlayWindow)
      overlayWindow.webContents.send(OVERLAY_MOTION_CHANNEL, this.motionPreference)
    })
    // Pinching a trackpad over it must not zoom it either.
    void overlayWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)

    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    if (devServerUrl) void overlayWindow.loadURL(`${devServerUrl}/overlay.html`)
    else void overlayWindow.loadFile(join(__dirname, '../renderer/overlay.html'))

    return overlayWindow
  }

  private sendContentAtCurrentCursor(): void {
    const cursorPoint = screen.getCursorScreenPoint()
    const cursorDisplayId = screen.getDisplayNearestPoint(cursorPoint).id

    for (const [displayId, overlayWindow] of this.overlayWindowsByDisplayId) {
      if (overlayWindow.isDestroyed()) continue
      const windowBounds = overlayWindow.getBounds()
      const overlayState: OverlayState =
        displayId === cursorDisplayId && this.currentContent.kind !== 'idle'
          ? { ...this.currentContent, cursorX: cursorPoint.x - windowBounds.x, cursorY: cursorPoint.y - windowBounds.y, looking: this.seenDisplayId !== null, buddyOpacity: this.buddyOpacity }
          : { kind: 'idle' }
      overlayWindow.webContents.send(OVERLAY_STATE_CHANNEL, overlayState)
    }
  }

  private startFollowingCursor(): void {
    if (this.cursorFollowTimer) return
    this.cursorFollowTimer = setInterval(() => this.sendContentAtCurrentCursor(), CURSOR_FOLLOW_INTERVAL_MS)
  }

  private stopFollowingCursor(): void {
    if (!this.cursorFollowTimer) return
    clearInterval(this.cursorFollowTimer)
    this.cursorFollowTimer = null
  }
}

