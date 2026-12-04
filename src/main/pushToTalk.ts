import { EventEmitter } from 'node:events'
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from 'uiohook-napi'
import type { TourKeys } from '../shared/ipc'
import type { AskKeyChoice, DictationKeyChoice, HotkeyPreference } from './hotkeyPreference'

const CONTROL_KEYCODES = new Set<number>([UiohookKey.Ctrl, UiohookKey.CtrlRight])
// Option on macOS reports as Alt.
const ALT_KEYCODES = new Set<number>([UiohookKey.Alt, UiohookKey.AltRight])

const DICTATION_KEYCODE_MAP: Record<DictationKeyChoice, number> = {
  'right-alt': UiohookKey.AltRight,
  'left-alt': UiohookKey.Alt,
  'caps-lock': UiohookKey.CapsLock,
  'right-ctrl': UiohookKey.CtrlRight,
  f9: UiohookKey.F9
}

const DICTATION_KEY_LABELS: Record<DictationKeyChoice, string> = {
  'right-alt': process.platform === 'darwin' ? 'right ⌥ Option' : 'right Alt',
  'left-alt': process.platform === 'darwin' ? 'left ⌥ Option' : 'left Alt',
  'caps-lock': 'Caps Lock',
  'right-ctrl': 'right Ctrl',
  f9: 'F9'
}

export const PUSH_TO_TALK_LABEL = process.platform === 'darwin' ? 'Hold ⌃ Control + ⌥ Option' : 'Hold Ctrl + Alt'
export const DICTATION_LABEL = process.platform === 'darwin' ? 'Hold right ⌥ Option' : 'Hold right Alt'

/** Canonical shortcut labels shown in both the 60-second tour and Hub Settings. */
export function shortcutKeys(prefs?: HotkeyPreference): TourKeys {
  const isMac = process.platform === 'darwin'
  const dictateLabel = DICTATION_KEY_LABELS[prefs?.dictationKey ?? 'right-alt']
  const askLabel =
    prefs?.askKey === 'f8'
      ? 'F8'
      : PUSH_TO_TALK_LABEL.replace(/^Hold /, '')
  return {
    ask: askLabel,
    dictate: dictateLabel,
    handsFree: `Double-tap ${dictateLabel}`,
    silent: isMac ? '⌃ Control + ⇧ Shift + Space' : 'Ctrl + Shift + Space'
  }
}

/**
 * Right Option alone starts dictation once it's been held this long, so Option
 * used for a character (⌥E for é) or a shortcut never records (OpenWhispr waits
 * 150 ms). Released sooner, with nothing else pressed, it's a tap: two start
 * hands-free dictation.
 */
const DICTATION_HOLD_MS = 250

interface PushToTalkEvents {
  press: []
  release: []
  /** The combo turned out to be part of a normal shortcut (e.g. Ctrl+Alt+T). */
  cancel: []
  /** Right Alt went down and could become a dictation: open the microphone now, before we know. */
  'dictation-arm': []
  /** It turned out not to be one (a tap, or part of a shortcut): throw away what was captured. */
  'dictation-disarm': []
  'dictation-start': []
  'dictation-end': []
  /** Another key joined right Option (a character, a shortcut, or Ctrl for the ask combo): not dictation. */
  'dictation-cancel': []
  /** Right Option pressed and let go quickly, alone. */
  'dictation-tap': []
}

/**
 * System-wide push-to-talk on Ctrl+Alt (Control+Option on macOS), and
 * dictation on right Alt (right Option) held by itself.
 *
 * Uses a global keyboard hook instead of Electron's globalShortcut because
 * globalShortcut only reports key-down; push-to-talk needs the release.
 * The hook only listens. It never blocks or rewrites keystrokes.
 */
export class PushToTalkMonitor extends EventEmitter<PushToTalkEvents> {
  private isControlHeld = false
  private isLeftAltHeld = false
  private isRightAltHeld = false
  private isPushToTalkActive = false
  // After a cancel, ignore the combo until a modifier is released. Windows
  // auto-repeats held modifiers, which would otherwise re-trigger a press.
  private isSuppressedUntilModifierRelease = false
  private isHookRunning = false
  private dictationHoldTimer: NodeJS.Timeout | null = null
  private isDictating = false
  /** The microphone was opened on a right Alt keydown that has not yet become (or failed to become) a dictation. */
  private isDictationArmed = false
  // A key other than right Alt was pressed during this hold: no dictation until it's let go.
  private isDictationSuppressedUntilRelease = false

  private dictationKeyChoice: DictationKeyChoice = 'right-alt'
  private askKeyChoice: AskKeyChoice = 'ctrl-alt'
  private isAskKeyHeld = false

  /** Optional sink for raw key events, to diagnose platform-specific hook behavior. */
  onRawKeyEvent: ((description: string) => void) | null = null

  setHotkeys(prefs: HotkeyPreference): void {
    this.dictationKeyChoice = prefs.dictationKey
    this.askKeyChoice = prefs.askKey
  }

  private get dictationKeycode(): number {
    return DICTATION_KEYCODE_MAP[this.dictationKeyChoice]
  }

  start(): void {
    if (this.isHookRunning) return
    uIOhook.on('keydown', (event) => {
      this.reportRawKeyEvent('down', event)
      this.handleKeyDown(event)
    })
    uIOhook.on('keyup', (event) => {
      this.reportRawKeyEvent('up', event)
      this.handleKeyUp(event)
    })
    uIOhook.start()
    this.isHookRunning = true
  }

  /** False while Ctrl or Alt is physically held (simulated keystrokes would combine with them). */
  areModifiersReleased(): boolean {
    return !this.isControlHeld && !this.isAltHeld
  }

  private get isAltHeld(): boolean {
    return this.isLeftAltHeld || this.isRightAltHeld
  }

  stop(): void {
    if (!this.isHookRunning) return
    uIOhook.stop()
    this.isHookRunning = false
  }

  private reportRawKeyEvent(direction: 'down' | 'up', event: UiohookKeyboardEvent): void {
    if (!this.onRawKeyEvent) return
    // Only the push-to-talk modifiers are identified; never record which other keys were typed.
    const isPushToTalkModifier = CONTROL_KEYCODES.has(event.keycode) || ALT_KEYCODES.has(event.keycode)
    if (!isPushToTalkModifier && !this.isControlHeld && !this.isAltHeld) return
    const keyName = isPushToTalkModifier ? `code=${event.keycode}` : 'other key'
    this.onRawKeyEvent(`key ${direction} ${keyName} flags ctrl=${event.ctrlKey} alt=${event.altKey}`)
  }

  /**
   * The modifier state the OS itself reports, carried on every key event.
   * Our own Ctrl/Alt flags are added up from key events, so a key-up that
   * never arrives (macOS Secure Input, the Mac locking, focus moving to a
   * password field) leaves them stuck held: push-to-talk never releases, the
   * pen keeps the mouse over the whole screen, and typing waits ten seconds
   * for keys nobody is holding. Every later key event says what is really
   * down, so the next keystroke heals it.
   */
  private resyncModifiers(event: UiohookKeyboardEvent): void {
    // These flags are about the other modifiers while a key is pressed; platforms
    // disagree on whether Ctrl's own event counts Ctrl, so only other keys are trusted.
    if (CONTROL_KEYCODES.has(event.keycode) || ALT_KEYCODES.has(event.keycode)) return
    if (this.isControlHeld && !event.ctrlKey) this.isControlHeld = false
    if (this.isAltHeld && !event.altKey) {
      this.isLeftAltHeld = false
      this.isRightAltHeld = false
      this.clearDictationHoldTimer()
      if (this.isDictating) {
        this.isDictating = false
        this.emit('dictation-end')
      }
    }
    if (!this.areModifiersReleased()) return
    this.isSuppressedUntilModifierRelease = false
    this.isDictationSuppressedUntilRelease = false
    if (this.isPushToTalkActive) {
      this.isPushToTalkActive = false
      this.onRawKeyEvent?.('modifiers were stuck held: releasing push-to-talk')
      this.emit('release')
    }
  }

  private handleKeyDown(event: UiohookKeyboardEvent): void {
    this.resyncModifiers(event)
    this.trackDictationKeyDown(event.keycode)
    if (this.askKeyChoice === 'f8' && event.keycode === UiohookKey.F8) {
      this.isAskKeyHeld = true
      if (!this.isPushToTalkActive && !this.isSuppressedUntilModifierRelease) {
        this.isPushToTalkActive = true
        this.emit('press')
      }
      return
    }
    if (CONTROL_KEYCODES.has(event.keycode)) {
      this.isControlHeld = true
    } else if (event.keycode === UiohookKey.AltRight) {
      this.isRightAltHeld = true
    } else if (ALT_KEYCODES.has(event.keycode)) {
      this.isLeftAltHeld = true
    } else {
      if (this.isPushToTalkActive) {
        this.isPushToTalkActive = false
        this.isSuppressedUntilModifierRelease = true
        this.emit('cancel')
      }
      return
    }

    if (this.askKeyChoice !== 'ctrl-alt') return
    const isComboHeld = process.platform === 'win32'
      ? (this.isControlHeld && this.isLeftAltHeld)
      : (this.isControlHeld && this.isAltHeld)
    if (isComboHeld && !this.isPushToTalkActive && !this.isSuppressedUntilModifierRelease) {
      this.isPushToTalkActive = true
      this.emit('press')
    }
  }

  private handleKeyUp(event: UiohookKeyboardEvent): void {
    this.resyncModifiers(event)
    if (event.keycode === this.dictationKeycode) this.endDictationHold()
    if (this.askKeyChoice === 'f8' && event.keycode === UiohookKey.F8) {
      this.isAskKeyHeld = false
      this.isSuppressedUntilModifierRelease = false
      if (this.isPushToTalkActive) {
        this.isPushToTalkActive = false
        this.emit('release')
      }
      return
    }
    if (CONTROL_KEYCODES.has(event.keycode)) {
      this.isControlHeld = false
    } else if (event.keycode === UiohookKey.AltRight) {
      this.isRightAltHeld = false
    } else if (ALT_KEYCODES.has(event.keycode)) {
      this.isLeftAltHeld = false
    } else {
      return
    }

    this.isSuppressedUntilModifierRelease = false
    if (this.isPushToTalkActive && !this.isAskKeyHeld) {
      this.isPushToTalkActive = false
      this.emit('release')
    }
  }

  /**
   * Right Alt pressed with nothing else held starts the hold; any other key
   * pressed meanwhile (Ctrl included, which makes it the ask combo) ends it.
   * Windows repeats a held key's keydown, so a repeat of right Alt is ignored.
   */
  private isDictationTriggerHeld = false

  private trackDictationKeyDown(keycode: number): void {
    const targetCode = this.dictationKeycode
    if (keycode === targetCode) {
      if (this.isDictationTriggerHeld) return
      // On Windows, AltGr triggers a synthetic Ctrl down event.
      // Do not count that synthetic Ctrl as another key held when dictationKey is right-alt.
      const isAnythingElseHeld =
        this.dictationKeyChoice === 'right-alt' && process.platform === 'win32'
          ? this.isLeftAltHeld
          : (this.isControlHeld || this.isLeftAltHeld || this.isRightAltHeld)
      if (isAnythingElseHeld || this.isDictationSuppressedUntilRelease) return
      this.isDictationTriggerHeld = true
      // The microphone opens on this keydown, not when the hold is confirmed a quarter of a second later:
      // people start talking as they press, and everything before the mic was live used to be lost.
      this.isDictationArmed = true
      this.emit('dictation-arm')
      this.dictationHoldTimer = setTimeout(() => {
        this.dictationHoldTimer = null
        this.isDictating = true
        this.emit('dictation-start')
      }, DICTATION_HOLD_MS)
      return
    }
    if (!this.isDictationTriggerHeld) return
    // On Windows, AltGr generates synthetic Ctrl events while held - do NOT cancel dictation!
    if (this.dictationKeyChoice === 'right-alt' && process.platform === 'win32' && CONTROL_KEYCODES.has(keycode)) return
    this.isDictationSuppressedUntilRelease = true
    this.clearDictationHoldTimer()
    if (this.isDictating) {
      this.isDictating = false
      this.emit('dictation-cancel')
    } else {
      // Trigger turned out to be part of a shortcut: nothing was dictated, so nothing is kept.
      this.disarmDictation()
    }
  }

  /** Closes the microphone opened on the keydown, when the press never became a dictation. */
  private disarmDictation(): void {
    if (!this.isDictationArmed) return
    this.isDictationArmed = false
    this.emit('dictation-disarm')
  }

  private endDictationHold(): void {
    this.isDictationTriggerHeld = false
    // Still waiting to become a hold, and nothing else was pressed: a tap.
    const wasTap = this.dictationHoldTimer !== null && !this.isDictationSuppressedUntilRelease
    this.clearDictationHoldTimer()
    this.isDictationSuppressedUntilRelease = false
    // A tap starts hands-free dictation; emit tap first so double-tap can start session before disarming
    if (wasTap) this.emit('dictation-tap')
    if (!this.isDictating) this.disarmDictation()
    if (!this.isDictating) return
    this.isDictationArmed = false
    this.isDictating = false
    this.emit('dictation-end')
  }

  private clearDictationHoldTimer(): void {
    if (this.dictationHoldTimer) clearTimeout(this.dictationHoldTimer)
    this.dictationHoldTimer = null
  }
}
