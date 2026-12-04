import { clipboard, ClipboardItem } from 'electron'
import { uIOhook, UiohookKey } from 'uiohook-napi'
import { daemonClient, DaemonClient } from './daemonClient'
import { comparableText, isOneWord, selectAllLandedInTheDocument, selectionIsTheOldText } from './selectionFirst'
import type { TypedTextKind } from './screenMarksChannel'

/**
 * Types text wherever the user's cursor is, in any app, at a human pace: word
 * by word, with a pause after punctuation and between lines, like a tutor
 * writing on a whiteboard. Each word is pasted (put on the clipboard, then
 * Cmd/Ctrl+V), which keeps Hindi, symbols and line breaks intact in every app;
 * the user's own clipboard is put back when typing ends. The overlay never
 * takes focus, so the words land in whatever the user was typing in.
 *
 * Code is written differently: select all in the focused editor, then paste
 * the full solution a line at a time. Typed at a cursor, code fights the
 * editor (auto-closed brackets, auto-indent) and lands wherever the cursor
 * happened to be; replacing the editor gives a clean, runnable file every
 * time, and a later answer simply rewrites it.
 *
 * Changing text that's already there (a replace) tries the surest way first
 * and falls back:
 *
 *   1. Already selected? Paste over the selection. No search, nothing to miss.
 *   2. Wiser knows where it is on screen (the person circled it, or the model
 *      pointed at it)? Click there: a double-click selects a single word
 *      outright, and for a phrase the click at least puts the cursor in the
 *      right field before the search runs.
 *   3. The app's own Find: Cmd/Ctrl+F, paste the old text, Enter, Escape, which
 *      leaves the match selected in Google Docs, Notes, VS Code and most
 *      editors.
 *
 * (Replacing inside a saved file open in an editor doesn't come here at all:
 * that is written straight to disk, see fileEdits.ts.) Whichever way the text
 * gets selected, the selection is read back and compared with the old text
 * before anything is pasted; if it isn't exactly that, nothing is typed, so a
 * missed find never damages the document.
 *
 * The same queue runs Wiser's other actions (select text, press a shortcut,
 * a click), so a chain like "select the title, then Cmd+B" happens in order,
 * and the user's dictation, which goes in as one paste.
 */

/** Long enough for slow apps (Google Docs, Word) to read the clipboard before it's restored. */
const CLIPBOARD_RESTORE_DELAY_MS = 800
const KEY_RELEASE_POLL_MS = 50
/** If the user keeps holding the hotkey, give up rather than paste into a shortcut. */
const KEY_RELEASE_TIMEOUT_MS = 10_000
/** Time for the pasteboard to settle before the paste keystroke, and for the app to read it after. */
const CLIPBOARD_SETTLE_MS = 40
const MIN_GAP_BETWEEN_PASTES_MS = 70
/** Human-ish rhythm: a base beat per word plus a little per letter, with jitter. */
const WORD_BASE_DELAY_MS = 60
const WORD_DELAY_PER_CHARACTER_MS = 9
const PAUSE_AFTER_PUNCTUATION_MS = 220
const PAUSE_BEFORE_NEW_LINE_MS = 380
/** Code goes in a line at a time: quick enough for a 30-line solution, slow enough to watch. */
const CODE_LINE_BASE_DELAY_MS = 90
const CODE_LINE_DELAY_PER_CHARACTER_MS = 3
/** Time for the editor to take focus after Wiser clicks into it. */
const EDITOR_FOCUS_SETTLE_MS = 150
/** Time for the app to put the cursor down, or select the word, after a click. */
const CLICK_SETTLE_MS = 180
/** Time for the editor to apply select-all before the first line replaces it. */
const SELECT_ALL_SETTLE_MS = 120
/** Find needs a moment to open its box, to search what was pasted, and to close leaving the match selected. */
const FIND_OPEN_SETTLE_MS = 450
const FIND_SEARCH_SETTLE_MS = 500
const FIND_CLOSE_SETTLE_MS = 350
/** Docs and Word put a copy on the clipboard a little after Cmd+C. */
const COPY_SETTLE_MS = 400
/** On the clipboard before the check's copy, so "nothing was selected" can't look like a match. */
const NOTHING_COPIED = '\u2063wiser-nothing-selected\u2063'
/** Time for the app to apply a shortcut (Docs reflows text after a font change) before the next step. */
const KEYS_SETTLE_MS = 250
/** A paused step gives up after this long away from its app. */
const WAIT_FOR_APP_TIMEOUT_MS = 10 * 60_000
const APP_FRONT_POLL_MS = 250
const APP_REFOCUS_SETTLE_MS = 300
/** A replace-all stops here even if Find keeps matching. */
const MAX_REPLACEMENTS = 30

/** Every format the clipboard held (text, rich text, images...), read out before we overwrite it. */
type SavedClipboard = Array<Record<string, Blob | string | Electron.ClipboardBookmark>>

/**
 * Types queued blocks one after another. Blocks belong to one answer (e.g.
 * "Step 1", "Step 2"); each one after the first starts on a new line.
 */
interface TypingBlock extends TypingOptions {
  text: string
  kind: TypedTextKind | 'select' | 'keys' | 'task' | 'paste'
  /** For a task: does it (a click after its grace period); false means the user stopped it, so the rest is dropped. */
  run?: () => Promise<boolean>
}

export interface TypingOptions {
  /** Runs right before writing, e.g. clicking into the editor the code is for. */
  prepare?: () => Promise<void>
  /** For a replace: the existing text to find and type over. */
  find?: string
  /** For a replace: every occurrence, not just the first. */
  all?: boolean
  /** For a replace: the old text wasn't found (or selected), so nothing was typed. */
  onNotFound?: () => void
  /**
   * For a replace: clicks where the text is on screen (1 click to put the cursor in its field, 2 to select the word
   * under it), and says whether the click happened. Set when the person circled the text or the model pointed at it.
   */
  clickInto?: (clickCount: 1 | 2) => Promise<boolean>
  /**
   * The app this step belongs to (bundle id). Nothing is typed or pressed while another app is in
   * front: an answer about VS Code must never land in Slack because the user switched meanwhile.
   */
  targetApp?: string
  /** The target process ID, if known. */
  targetPid?: number
  /** Delivery strategy override ('auto' | 'ax' | 'paste'). */
  deliveryStrategy?: 'auto' | 'ax' | 'paste'
  /**
   * For dictated text: puts it into the app it was spoken to, through Accessibility, with no keystroke
   * and no clipboard, so it lands where it was spoken rather than in the window they have moved to.
   * It checks for itself whether they have moved at all, and says false when they have not. True when
   * it wrote the words; false leaves the paste (and the pause) to run as before. See axWriter.ts.
   */
  backgroundWrite?: (text: string) => Promise<boolean>
}

export class HumanTypist {
  private queue: TypingBlock[] = []
  private isTyping = false
  private hasTypedInThisAnswer = false
  private cancelGeneration = 0
  private savedClipboard: SavedClipboard | null = null
  /** What Wiser last left on the clipboard; anything else there by restore time, the user copied. */
  private lastClipboardText: string | null = null

  /**
   * `areHotkeysReleased` must report false while Ctrl/Alt are held: a paste
   * keystroke sent then would become Ctrl+Alt+Cmd+V, a different shortcut.
   */
  /** The app the step being run belongs to, if any; checked before every keystroke. */
  private currentTargetApp: string | undefined
  private currentTargetPid: number | undefined
  private currentDeliveryStrategy: 'auto' | 'ax' | 'paste' | undefined

  constructor(
    private readonly areHotkeysReleased: () => boolean,
    private readonly log: (message: string) => void,
    /** Whether that app is in front now (cheap: kept up to date by a watcher). */
    private readonly isAppInFront: (bundleId: string) => boolean = () => true,
    /** Called once when a step waits for its app to come back to the front. */
    private readonly onWaitingForApp: (bundleId: string) => void = () => {},
    /** The text selected in the app's focused field right now, if it says (Accessibility), or null. See selectionFirst.ts. */
    private readonly readSelection: () => Promise<string | null> = async () => null,
    private readonly daemon: DaemonClient = daemonClient
  ) {}

  enqueue(text: string, kind: TypedTextKind = 'text', options: TypingOptions = {}): void {
    this.push({ text, kind, ...options })
  }

  /** Finds `text` and leaves it selected, for a shortcut that follows (e.g. Cmd+B). */
  enqueueSelect(text: string, onNotFound?: () => void, targetApp?: string): void {
    this.push({ text, kind: 'select', onNotFound, targetApp })
  }

  /**
   * All at once, as if pasted: dictated text should land the moment it's ready. `targetApp` is the app
   * it was spoken to, so a phrase still being transcribed when the user switches windows goes to that
   * app (`backgroundWrite`) instead of into whatever is in front now.
   */
  enqueuePaste(text: string, options: TypingOptions = {}): void {
    this.push({ text, kind: 'paste', ...options })
  }

  /** A shortcut like "cmd+shift+." in the focused app. */
  enqueueKeys(keys: string, targetApp?: string): void {
    this.push({ text: keys, kind: 'keys', targetApp })
  }

  /** Any other step, in turn with the rest; resolving false cancels what's queued after it. */
  enqueueTask(run: () => Promise<boolean>, targetApp?: string): void {
    this.push({ text: '', kind: 'task', run, targetApp })
  }

  private push(block: TypingBlock): void {
    this.queue.push(block)
    if (!this.isTyping) void this.typeQueue()
  }

  /** A new question: stop mid-word, drop what's queued, and give the clipboard back. */
  cancel(): void {
    this.cancelGeneration += 1
    this.queue = []
    this.hasTypedInThisAnswer = false
  }

  private async typeQueue(): Promise<void> {
    this.isTyping = true
    const generation = this.cancelGeneration
    try {
      if (!this.savedClipboard) {
        this.savedClipboard = await saveClipboard()
        // Nothing of Wiser's is on the clipboard yet in this run: a run that only clicks leaves theirs alone.
        this.lastClipboardText = null
      }
      while (this.queue.length > 0 && generation === this.cancelGeneration) {
        const block = this.queue.shift()!
        this.currentTargetApp = block.targetApp
        this.currentTargetPid = block.targetPid
        // Code and fixes to it are always a real paste: typed (or inserted through Accessibility, which an editor takes as
        // typing), a "{" makes the editor add its own "}", and the code ends with brackets it never had (26 Nov test).
        this.currentDeliveryStrategy = block.kind === 'code' || block.kind === 'replace' ? 'paste' : block.deliveryStrategy
        // A new line between typed blocks only when they follow each other directly.
        if (block.kind !== 'text') this.hasTypedInThisAnswer = false
        if (block.kind === 'task') {
          await this.waitForHotkeysReleased()
          if (!(await block.run!())) this.cancel()
          continue
        }
        if (block.kind === 'paste') {
          // Spoken to an app they have since left: write it there, rather than paste it into the one in front now.
          // It decides that for itself, by asking which app is in front just then (axWriter.ts): the front app
          // kept here is only watched while an answer runs, so for a dictation it would say they never moved.
          // Before the hotkey wait on purpose: this needs no keystroke, so a held key doesn't hold the words up.
          if (block.backgroundWrite && (await block.backgroundWrite(block.text))) continue
          await this.waitForHotkeysReleased(process.platform === 'win32')
          await this.paste(block.text)
          await sleep(CLIPBOARD_SETTLE_MS * 3)
          continue
        }
        if (block.kind === 'keys') {
          await this.waitForHotkeysReleased()
          pressKeys(block.text, this.log)
          await sleep(KEYS_SETTLE_MS)
          continue
        }
        if (block.kind === 'select') {
          if (!(await this.findAndSelect(block.text, generation))) {
            block.onNotFound?.()
            // What came next (a shortcut) was for that text: don't apply it to whatever is selected now.
            this.cancel()
          }
          continue
        }
        if (block.kind === 'code') {
          await this.replaceEditorWithCode(block.text, generation, block.prepare)
          continue
        }
        if (block.kind === 'replace' && block.find) {
          await this.replaceAllFound(block.find, block.text, Boolean(block.all), generation, block.onNotFound, block.clickInto)
          continue
        }
        const text = this.hasTypedInThisAnswer ? `\n${block.text}` : block.text
        this.hasTypedInThisAnswer = true
        await this.typeWords(text, generation)
      }
    } catch (error) {
      this.log(`could not type: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.isTyping = false
      const clipboardToRestore = this.savedClipboard
      this.savedClipboard = null
      const textWiserLeft = this.lastClipboardText
      // Only when Wiser put something on the clipboard in this run: otherwise it is still theirs, untouched.
      if (clipboardToRestore && textWiserLeft !== null) {
        setTimeout(async () => {
          // The user copied something in the meantime: theirs is newer than what we saved (as OpenWhispr does).
          if ((await clipboard.readText()) !== textWiserLeft) {
            this.log('not restoring the clipboard: it changed while typing')
            return
          }
          await restoreClipboard(clipboardToRestore)
        }, CLIPBOARD_RESTORE_DELAY_MS)
      }
      // Something was queued while we were finishing up.
      if (this.queue.length > 0 && generation === this.cancelGeneration) void this.typeQueue()
    }
  }

  private async typeWords(text: string, generation: number): Promise<void> {
    for (const piece of clauses(text)) {
      if (generation !== this.cancelGeneration) return
      // A beat before starting a new line, like moving the pen down.
      if (piece.startsWith('\n')) await sleep(PAUSE_BEFORE_NEW_LINE_MS)
      await this.waitForHotkeysReleased()
      await this.paste(piece)
      await sleep(Math.max(MIN_GAP_BETWEEN_PASTES_MS, humanDelayAfter(piece)))
    }
  }

  /**
   * One occurrence, or (`all`) each in turn until Find runs out. Every
   * replacement is checked like the first. A new text containing the old one
   * would be found again forever, so then only the first is changed.
   */
  private async replaceAllFound(
    oldText: string,
    newText: string,
    all: boolean,
    generation: number,
    onNotFound?: () => void,
    clickInto?: (clickCount: 1 | 2) => Promise<boolean>
  ): Promise<void> {
    const canRepeat = all && !comparableText(newText).includes(comparableText(oldText))
    let replacedCount = 0
    while (replacedCount < (canRepeat ? MAX_REPLACEMENTS : 1)) {
      if (generation !== this.cancelGeneration) return
      // Only the first replacement clicks: after it, the screen position Wiser was given is the text it just changed.
      if (!(await this.replaceFoundText(oldText, newText, generation, replacedCount === 0 ? clickInto : undefined))) break
      replacedCount += 1
    }
    // Lengths only: the document is the user's.
    this.log(`changed ${replacedCount} occurrence${replacedCount === 1 ? '' : 's'} (${oldText.length} → ${newText.length} characters)`)
    if (replacedCount === 0) onNotFound?.()
  }

  /** Finds the old text, checks it's what got selected, and pastes the new text over it. True if it did. */
  private async replaceFoundText(
    oldText: string,
    newText: string,
    generation: number,
    clickInto?: (clickCount: 1 | 2) => Promise<boolean>
  ): Promise<boolean> {
    // Already selected, exactly: paste over it. No Find box to open, type into and hope it selects the same text.
    if (await this.isAlreadySelected(oldText, generation)) {
      if (generation !== this.cancelGeneration) return false
      await this.waitForTargetApp()
      await this.paste(newText)
      await sleep(CLIPBOARD_SETTLE_MS * 3)
      return true
    }
    if (generation !== this.cancelGeneration) return false
    // Wiser was told where the text is: a double-click there can select it without any search.
    if (clickInto && (await this.selectWhereItIsOnScreen(oldText, generation, clickInto))) {
      if (generation !== this.cancelGeneration) return false
      await this.waitForTargetApp()
      await this.paste(newText)
      await sleep(CLIPBOARD_SETTLE_MS * 3)
      return true
    }
    if (generation !== this.cancelGeneration) return false
    if (!(await this.findAndSelect(oldText, generation))) return false
    await this.waitForTargetApp()
    // One paste, not word by word: Docs keeps the heading or cell's formatting, and nothing gets split.
    await this.paste(newText)
    await sleep(CLIPBOARD_SETTLE_MS * 3)
    return true
  }

  /**
   * Whether what is selected right now is exactly the text to change: first as the app reports its selection
   * (Accessibility, no keystroke), then by copying it (works in Google Docs, Chrome and the like). Says which told it,
   * so the log can. Nothing is typed.
   */
  private async selectionMatches(oldText: string, generation: number): Promise<'the app says so' | 'copied it to check' | null> {
    const fromDaemon = await this.daemon.readFocusedText().catch(() => null)
    if (selectionIsTheOldText(fromDaemon?.text ?? null, oldText)) return 'the app says so'
    if (selectionIsTheOldText(await this.readSelection().catch(() => null), oldText)) return 'the app says so'
    const copied = await this.copySelection(generation)
    return copied !== null && selectionIsTheOldText(copied, oldText) ? 'copied it to check' : null
  }

  /** What is selected right now, by copying it; null for nothing selected, or when the answer was cancelled. */
  private async copySelection(generation: number): Promise<string | null> {
    await this.waitForHotkeysReleased()
    if (generation !== this.cancelGeneration) return null
    // On the clipboard first, so "nothing was selected" can't look like a match.
    await clipboard.writeText(NOTHING_COPIED)
    await sleep(CLIPBOARD_SETTLE_MS)
    uIOhook.keyTap(UiohookKey.C, [commandKey()])
    await sleep(COPY_SETTLE_MS)
    const copied = await clipboard.readText()
    this.lastClipboardText = copied
    return copied === NOTHING_COPIED ? null : copied
  }

  /**
   * What the app says is selected, through Accessibility only. No Cmd+C, because the guard below runs with the
   * document's own select-all live: a copy there is harmless but slow, and an app that won't report its selection
   * gets the benefit of the doubt (null, and Find carries on) rather than a held-up replace.
   */
  private async readSelectionWithoutCopying(): Promise<string | null> {
    const fromDaemon = await this.daemon.readFocusedText().catch(() => null)
    if (fromDaemon?.text) return fromDaemon.text
    return this.readSelection().catch(() => null)
  }

  /** Whether the text to change is already selected, so it can be pasted over as it stands. */
  private async isAlreadySelected(oldText: string, generation: number): Promise<boolean> {
    const howItKnows = await this.selectionMatches(oldText, generation)
    if (howItKnows) this.log(`the text to change is already selected (${howItKnows}): pasting over it, no Find`)
    return howItKnows !== null
  }

  /**
   * Clicks where Wiser was told the text is. A single word: a double-click selects exactly it, so the replace needs no
   * search at all. A phrase: one click only puts the cursor in that field, which is still worth doing, because the
   * search that follows then runs in the right window and the right field instead of wherever focus happened to be.
   * True only when the word is now selected and is the text to change.
   */
  private async selectWhereItIsOnScreen(oldText: string, generation: number, clickInto: (clickCount: 1 | 2) => Promise<boolean>): Promise<boolean> {
    const selectsTheWholeThing = isOneWord(oldText)
    await this.waitForHotkeysReleased()
    if (generation !== this.cancelGeneration) return false
    if (!(await clickInto(selectsTheWholeThing ? 2 : 1))) return false
    await sleep(CLICK_SETTLE_MS)
    if (generation !== this.cancelGeneration) return false
    if (!selectsTheWholeThing) {
      this.log('put the cursor where the text is on screen; searching from there')
      return false
    }
    const howItKnows = await this.selectionMatches(oldText, generation)
    if (howItKnows) {
      this.log(`double-clicked the text where it is on screen and it is the text to change (${howItKnows}): pasting over it, no Find`)
      return true
    }
    this.log('what the double-click selected is not the text to change; searching for it instead')
    return false
  }

  /** Uses the app's Find to select the text, then checks the selection is exactly it. */
  private async findAndSelect(oldText: string, generation: number): Promise<boolean> {
    await this.waitForHotkeysReleased()
    if (generation !== this.cancelGeneration) return false
    uIOhook.keyTap(UiohookKey.F, [commandKey()])
    await sleep(FIND_OPEN_SETTLE_MS)
    // The find box may still hold the last search.
    uIOhook.keyTap(UiohookKey.A, [commandKey()])
    await sleep(SELECT_ALL_SETTLE_MS)
    if (generation !== this.cancelGeneration) return false
    // In an app with no find box, Cmd+F did nothing and that select-all caught the document: pasting the search text
    // now would replace everything the person wrote. Nothing has been typed yet, so it stops here instead.
    const whatSelectAllCaught = await this.readSelectionWithoutCopying()
    if (selectAllLandedInTheDocument(whatSelectAllCaught, oldText)) {
      // Leave the document as it was: collapse the select-all so no later keystroke of theirs wipes it.
      uIOhook.keyTap(UiohookKey.ArrowRight)
      this.log(`this app has no Find box (select-all caught ${whatSelectAllCaught!.length} characters of the document): nothing typed`)
      return false
    }
    await this.paste(oldText)
    await sleep(FIND_SEARCH_SETTLE_MS)
    uIOhook.keyTap(UiohookKey.Enter)
    await sleep(FIND_CLOSE_SETTLE_MS)
    uIOhook.keyTap(UiohookKey.Escape)
    await sleep(FIND_CLOSE_SETTLE_MS)
    if (generation !== this.cancelGeneration) return false

    // Only type over a selection that is exactly the old text.
    const selectedText = (await this.copySelection(generation)) ?? NOTHING_COPIED
    if (comparableText(selectedText) !== comparableText(oldText)) {
      // Lengths only: the document is the user's.
      this.log(
        `no more of the text to change (${oldText.length} characters): ${selectedText === NOTHING_COPIED ? 'nothing was selected' : `selection was ${selectedText.length} other characters`}`
      )
      return false
    }
    return true
  }

  private async replaceEditorWithCode(code: string, generation: number, prepare?: () => Promise<void>): Promise<void> {
    await this.waitForHotkeysReleased()
    if (generation !== this.cancelGeneration) return
    if (prepare) {
      await prepare()
      await sleep(EDITOR_FOCUS_SETTLE_MS)
      if (generation !== this.cancelGeneration) return
    }
    uIOhook.keyTap(UiohookKey.A, [commandKey()])
    await sleep(SELECT_ALL_SETTLE_MS)
    const lines = code.split('\n')
    for (const [lineIndex, line] of lines.entries()) {
      if (generation !== this.cancelGeneration) return
      await this.waitForHotkeysReleased()
      // Pasted, not typed: a paste doesn't trigger the editor's auto-closing or auto-indent.
      await this.paste(lineIndex === 0 ? line : `\n${line}`)
      const jitter = 0.75 + Math.random() * 0.5
      await sleep((CODE_LINE_BASE_DELAY_MS + line.trim().length * CODE_LINE_DELAY_PER_CHARACTER_MS) * jitter)
    }
  }

  private async paste(text: string): Promise<void> {
    if (process.platform !== 'win32') {
      try {
        // Their clipboard was saved when this run began and is put back once, after it ends (typeQueue): putting it
        // back after every piece let a browser's late paste take theirs instead of Wiser's (wiser-native-daemon).
        const res = await this.daemon.insertText(text, this.currentTargetPid, this.currentDeliveryStrategy, this.savedClipboard !== null)
        if (res && res.success) {
          this.log(`inserted ${text.length} characters via daemon (${res.methodUsed}) in ${res.elapsedMs}ms`)
          // Wiser's text is what the clipboard holds now: what the end of the run checks before putting theirs back.
          if (res.methodUsed.startsWith('pasteboard') && res.methodUsed !== 'pasteboard_promise') this.lastClipboardText = text
          return
        }
      } catch (err) {
        this.log(`daemon insertText fallback: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    await clipboard.writeText(text)
    this.lastClipboardText = text
    await sleep(CLIPBOARD_SETTLE_MS)
    uIOhook.keyTap(UiohookKey.V, [commandKey()])
  }

  /** Before any keystroke: the hotkeys are up, and the step's own app is the one in front. */
  private async waitForHotkeysReleased(skipTargetAppCheck = false): Promise<void> {
    const waitStartedAt = Date.now()
    while (!this.areHotkeysReleased()) {
      if (Date.now() - waitStartedAt > KEY_RELEASE_TIMEOUT_MS) throw new Error('hotkey still held, not typing')
      await sleep(KEY_RELEASE_POLL_MS)
    }
    if (!skipTargetAppCheck) {
      await this.waitForTargetApp()
    }
  }

  /** Paused, not typing into the wrong app: waits for them to come back (or a new question to cancel it). */
  private async waitForTargetApp(): Promise<void> {
    const targetApp = this.currentTargetApp
    if (!targetApp || this.isAppInFront(targetApp)) return
    const generation = this.cancelGeneration
    const waitStartedAt = Date.now()
    this.log('paused: the app this is for is not in front')
    this.onWaitingForApp(targetApp)
    while (!this.isAppInFront(targetApp)) {
      if (generation !== this.cancelGeneration) throw new Error('cancelled while waiting for its app')
      if (Date.now() - waitStartedAt > WAIT_FOR_APP_TIMEOUT_MS) throw new Error('its app never came back, dropped')
      await sleep(APP_FRONT_POLL_MS)
    }
    this.log('resumed: its app is back in front')
    // A moment for the window to take the keyboard after coming forward.
    await sleep(APP_REFOCUS_SETTLE_MS)
  }
}

const MODIFIER_KEYS: Record<string, () => number> = {
  cmd: commandKey,
  ctrl: () => UiohookKey.Ctrl,
  alt: () => UiohookKey.Alt,
  option: () => UiohookKey.Alt,
  shift: () => UiohookKey.Shift
}
/** Key names the server sends that aren't uiohook's own names. */
const KEY_ALIASES: Record<string, keyof typeof UiohookKey> = {
  esc: 'Escape', return: 'Enter', enter: 'Enter', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End',
  '.': 'Period', ',': 'Comma', '=': 'Equal', '-': 'Minus', '/': 'Slash', ';': 'Semicolon', "'": 'Quote', '[': 'BracketLeft', ']': 'BracketRight', '`': 'Backquote', '\\': 'Backslash'
}

/** Presses a shortcut like "cmd+shift+." once; an unknown key name presses nothing. */
function pressKeys(keys: string, log: (message: string) => void): void {
  const parts = keys.toLowerCase().split('+')
  const keyName = parts.pop() ?? ''
  const modifiers = parts.map((part) => MODIFIER_KEYS[part]?.())
  const uiohookName = KEY_ALIASES[keyName] ?? (/^([a-z0-9]|f\d{1,2})$/.test(keyName) ? (keyName.toUpperCase() as keyof typeof UiohookKey) : undefined)
  const keyCode = uiohookName ? UiohookKey[uiohookName] : undefined
  if (keyCode === undefined || modifiers.some((modifier) => modifier === undefined)) {
    log(`not pressing "${keys}": unknown key`)
    return
  }
  log(`pressing ${keys}`)
  uIOhook.keyTap(keyCode, modifiers as number[])
}

function commandKey(): number {
  return process.platform === 'darwin' ? UiohookKey.Meta : UiohookKey.Ctrl
}

/**
 * The text in clause-sized pieces, each carrying the whitespace before it: it
 * breaks after sentence and clause punctuation and before every line break.
 *
 * Every piece is one clipboard write and one Cmd+V, so a word at a time would
 * leave sixty single-word fragments in the clipboard history of anyone using
 * Raycast, Maccy, Paste or Alfred, and give a stray keystroke sixty chances to
 * land in the middle. A clause keeps the written-out-by-hand rhythm (the beat
 * after punctuation is where a typist pauses anyway) for about a tenth as many
 * pastes. Pieces joined back together are exactly the original text.
 */
export function clauses(text: string): string[] {
  const pieces: string[] = []
  // A word with the whitespace (spaces, line breaks) before it, as the clipboard used to get them one by one.
  for (const word of text.match(/\s*\S+/g) ?? []) {
    const openPiece = pieces.length > 0 ? pieces[pieces.length - 1]! : null
    // A line break starts its own piece: typing it is a beat of its own.
    if (openPiece === null || word.startsWith('\n') || endsClause(openPiece)) pieces.push(word)
    else pieces[pieces.length - 1] = openPiece + word
  }
  return pieces
}

/** Sentence and clause punctuation, including Devanagari's danda, at the very end of a piece. */
function endsClause(piece: string): boolean {
  return /[.!?:;,।]["')\]]?$/.test(piece.trimEnd())
}

function humanDelayAfter(piece: string): number {
  const word = piece.trim()
  const jitter = 0.75 + Math.random() * 0.5
  // The delay is a typist's, so it goes by the piece's last word, however long the clause is.
  const lastWord = word.split(/\s+/).pop() ?? word
  let delay = (WORD_BASE_DELAY_MS + lastWord.length * WORD_DELAY_PER_CHARACTER_MS) * jitter
  if (/[.!?:;,।]$/.test(word)) delay += PAUSE_AFTER_PUNCTUATION_MS
  return delay
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

/** Copies the data out now: the items `read()` returns point at the live clipboard. */
async function saveClipboard(): Promise<SavedClipboard> {
  const clipboardItems = await clipboard.read()
  return Promise.all(
    clipboardItems.map(async (clipboardItem) => {
      const payloads = await Promise.all(
        clipboardItem.types.map(async (mimeType) => [mimeType, await clipboardItem.getType(mimeType).catch(() => null)] as const)
      )
      return Object.fromEntries(payloads.filter(([, payload]) => payload !== null)) as SavedClipboard[number]
    })
  )
}

async function restoreClipboard(savedClipboard: SavedClipboard): Promise<void> {
  const nonEmptyItems = savedClipboard.filter((formats) => Object.keys(formats).length > 0)
  if (nonEmptyItems.length === 0) {
    clipboard.clear()
    return
  }
  await clipboard.write(nonEmptyItems.map((formats) => new ClipboardItem(formats)))
}
