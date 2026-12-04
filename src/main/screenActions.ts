import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { globalShortcut, screen, shell } from 'electron'
import type { AnswerCard } from '../shared/ipc'
import { clickAt } from './clickAt'
import { urlToOpen } from './outgoingUrl'

/** Where people keep projects and files, checked before asking Spotlight. */
const TARGET_FOLDERS = ['dev', 'Developer', 'Projects', 'code', 'Documents', 'Desktop', 'Downloads']
const SPOTLIGHT_SKIP = /\/(Library|node_modules|\.Trash|\.git)\/|\.app\//
const WINDOWS_APP_ALIASES: Record<string, string> = {
  'vs code': 'code',
  'visual studio code': 'code',
  'code': 'code',
  'cursor': 'cursor',
  'windsurf': 'windsurf',
  'chrome': 'chrome',
  'google chrome': 'chrome',
  'edge': 'msedge',
  'microsoft edge': 'msedge',
  'notepad': 'notepad',
  'calculator': 'calc',
  'terminal': 'wt',
  'windows terminal': 'wt',
  'powershell': 'powershell',
  'spotify': 'spotify',
  'explorer': 'explorer',
  'files': 'explorer'
}
/** Opening these runs something, whatever app it's opened in. */
const RUNNABLE_EXTENSIONS = new Set(['.app', '.command', '.sh', '.bash', '.zsh', '.tool', '.terminal', '.pkg', '.mpkg', '.workflow', '.scpt', '.applescript', '.jar'])

async function isSafeToOpen(path: string): Promise<boolean> {
  if (RUNNABLE_EXTENSIONS.has(extname(path).toLowerCase())) return false
  try {
    const info = await stat(path)
    // A folder is fine; a file with an execute bit is a program.
    return info.isDirectory() || (info.mode & 0o111) === 0
  } catch {
    return false
  }
}

/** An app's name as people say it: "Canva", "Visual Studio Code", "Notes". Nothing that could be a path or option. */
const APP_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .&+'-]{0,59}$/u

/**
 * Clicks and page opens Wiser makes for the user ("click Submit", "open GitHub
 * trending").
 *
 * Every click waits a 1.2s grace period with a halo, so they can step in (moving the mouse, Esc). A step the
 * model marked as one that can't be taken back (sending, paying, deleting) first waits for their yes (askFirst).
 */

/** Long enough to see the circle and react; short enough not to feel slow. */
export const CLICK_GRACE_MS = 1_200
export const POINTER_CHECK_MS = 50
/**
 * Pointer movement beyond this (points) means the user took over. A hand that has just circled
 * something is still moving, and 8 points of that drift was cancelling the very click it asked for,
 * so this is the distance of a deliberate reach for the mouse, not of a hand coming to rest.
 */
export const POINTER_MOVED_POINTS = 32
/** The hand is still settling from the gesture: movement in this first moment is not taking over. */
export const POINTER_SETTLE_MS = 350
export const AFTER_CLICK_SETTLE_MS = 300

export type ShowCardFn = (card: AnswerCard) => void

export interface ScreenActionsOptions {
  showCard?: ShowCardFn
}

/** The card for a step that waits on their yes: the model's own question, and how to answer it. */
export function createApprovalCard(question: string, appName?: string): Extract<AnswerCard, { kind: 'reply' }> {
  return {
    id: 'ask-first-approval',
    kind: 'reply',
    title: question,
    text: `${appName?.trim() ? `In ${appName.trim()}. ` : ''}Space to go ahead · Esc to stop.`
  }
}

export class ScreenActions {
  private cancelPendingClick: (() => void) | null = null
  private pendingApproval: { approve: () => void; abort: () => void } | null = null
  private showCard?: ShowCardFn

  constructor(
    private readonly log: (message: string) => void,
    optionsOrShowCard?: ShowCardFn | ScreenActionsOptions
  ) {
    if (typeof optionsOrShowCard === 'function') {
      this.showCard = optionsOrShowCard
    } else if (optionsOrShowCard && typeof optionsOrShowCard.showCard === 'function') {
      this.showCard = optionsOrShowCard.showCard
    }
  }

  setShowCard(showCard: ShowCardFn): void {
    this.showCard = showCard
  }

  /**
   * Clicks `point` after the 1.2s grace period, unless they stop it. A step that needed their yes has already had it
   * (askFirst, called before the step runs). False when they stopped it (moving the pointer, Esc).
   */
  async clickAfterGrace(
    point: { x: number; y: number },
    label: string,
    clickCount: 1 | 2,
    beforeClick: () => void,
    _context?: { appName?: string }
  ): Promise<boolean> {
    return this.runTier1GracePeriod(point, label, clickCount, beforeClick)
  }

  /**
   * Waits for their yes before a step that can't be taken back: the model's question on a card, Space to go ahead,
   * Esc to stop. True only on a yes; a new question or a press of the keys counts as no.
   */
  async askFirst(question: string, appName?: string): Promise<boolean> {
    this.cancel()
    this.log(`waiting for a yes: "${question}"${appName ? ` in ${appName}` : ''}`)
    this.showCard?.(createApprovalCard(question, appName))

    const outcome = await new Promise<'approve' | 'abort' | 'cancelled'>((resolve) => {
      let isSpaceRegistered = false
      let isEscRegistered = false

      const finish = (result: 'approve' | 'abort' | 'cancelled'): void => {
        if (isSpaceRegistered) {
          try {
            globalShortcut.unregister('Space')
          } catch {}
          isSpaceRegistered = false
        }
        if (isEscRegistered) {
          try {
            globalShortcut.unregister('Escape')
          } catch {}
          isEscRegistered = false
        }
        this.cancelPendingClick = null
        this.pendingApproval = null
        resolve(result)
      }

      try {
        isSpaceRegistered = globalShortcut.register('Space', () => finish('approve'))
      } catch (error) {
        this.log(`could not register Space shortcut: ${error instanceof Error ? error.message : String(error)}`)
      }

      try {
        isEscRegistered = globalShortcut.register('Escape', () => finish('abort'))
      } catch (error) {
        this.log(`could not register Escape shortcut: ${error instanceof Error ? error.message : String(error)}`)
      }

      this.cancelPendingClick = () => finish('cancelled')
      this.pendingApproval = {
        approve: () => finish('approve'),
        abort: () => finish('abort'),
      }
    })

    this.log(outcome === 'approve' ? `they said yes: "${question}"` : `stopped before "${question}" (${outcome})`)
    return outcome === 'approve'
  }

  /**
   * Clicks `point` after the 1.2s grace period unless the user cancels; `beforeClick` runs right before the click.
   * False when the user stopped it (moving pointer, Esc, or cancel).
   */
  private async runTier1GracePeriod(
    point: { x: number; y: number },
    label: string,
    clickCount: 1 | 2,
    beforeClick: () => void
  ): Promise<boolean> {
    this.cancel()
    let pointerAtStart = screen.getCursorScreenPoint()
    const waitStartedAt = Date.now()
    const outcome = await new Promise<'click' | 'pointer moved' | 'esc' | 'cancelled'>((resolve) => {
      let isEscRegistered = false
      const pointerTimer = setInterval(() => {
        const pointer = screen.getCursorScreenPoint()
        // While the hand is still settling, keep moving the mark it is measured against.
        if (Date.now() - waitStartedAt < POINTER_SETTLE_MS) {
          pointerAtStart = pointer
          return
        }
        if (Math.hypot(pointer.x - pointerAtStart.x, pointer.y - pointerAtStart.y) > POINTER_MOVED_POINTS) finish('pointer moved')
      }, POINTER_CHECK_MS)
      const graceTimer = setTimeout(() => finish('click'), CLICK_GRACE_MS)
      // Esc is caught only during these 1.2 s; another app holding it just means Esc doesn't cancel.
      try {
        isEscRegistered = globalShortcut.register('Escape', () => finish('esc'))
      } catch (error) {
        this.log(`could not register Escape for Tier 1: ${error instanceof Error ? error.message : String(error)}`)
      }
      const finish = (result: 'click' | 'pointer moved' | 'esc' | 'cancelled'): void => {
        clearInterval(pointerTimer)
        clearTimeout(graceTimer)
        if (isEscRegistered) {
          try {
            globalShortcut.unregister('Escape')
          } catch {}
          isEscRegistered = false
        }
        this.cancelPendingClick = null
        resolve(result)
      }
      this.cancelPendingClick = () => finish('cancelled')
    })
    if (outcome !== 'click') {
      this.log(`click on "${label}" cancelled (${outcome})`)
      return false
    }
    beforeClick()
    this.log(`${clickCount === 2 ? 'double-clicking' : 'clicking'} "${label}"`)
    try {
      await clickAt(point, clickCount)
    } catch (error) {
      this.log(`could not click "${label}": ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
    // Time for what the click opens or focuses before the next step types or presses keys.
    await new Promise((resolve) => setTimeout(resolve, AFTER_CLICK_SETTLE_MS))
    return true
  }

  /** Programmatically approves a pending Tier 2 action */
  approvePendingAction(): boolean {
    if (this.pendingApproval) {
      this.pendingApproval.approve()
      return true
    }
    return false
  }

  /** Programmatically aborts a pending Tier 2 action */
  abortPendingAction(): boolean {
    if (this.pendingApproval) {
      this.pendingApproval.abort()
      return true
    }
    return false
  }

  /** Whether a Tier 2 action is currently awaiting approval */
  hasPendingApproval(): boolean {
    return this.pendingApproval !== null
  }

  /** Opens a web page in the default browser; only an address that passes urlToOpen. */
  async openUrl(url: string): Promise<void> {
    const decision = urlToOpen(url)
    if ('refuse' in decision) {
      this.log(decision.refuse)
      return
    }
    // Host only in the log: the path can carry personal details.
    this.log(`opening a page on ${new URL(decision.open).hostname}`)
    await shell.openExternal(decision.open).catch((error: unknown) =>
      this.log(`could not open the page: ${error instanceof Error ? error.message : String(error)}`)
    )
  }

  /**
   * Opens (or brings forward) an app by name, optionally with a file, project or folder target.
   * macOS finds it by name with `open -a`, run directly (no shell). Windows isn't supported yet.
   */
  async openApp(name: string, target?: string): Promise<boolean> {
    if (!APP_NAME_PATTERN.test(name)) {
      this.log('not opening an app with an unusual name')
      return false
    }
    if (process.platform === 'win32') {
      const resolvedTarget = target ? await this.resolveTarget(target) : null
      const winApp = WINDOWS_APP_ALIASES[name.toLowerCase()] ?? name
      const what = `${name}${resolvedTarget ? ' with a file or folder' : target ? ' (its file or folder not found)' : ''}`
      const script = resolvedTarget
        ? `Start-Process "${winApp}" -ArgumentList @('${resolvedTarget.replace(/'/g, "''")}')`
        : `Start-Process "${winApp}"`
      return new Promise((done) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 10_000 }, (error) => {
          this.log(error ? `could not open ${what} on Windows: ${error.message}` : `opened ${what} on Windows`)
          done(!error)
        })
      })
    }
    if (process.platform !== 'darwin') {
      this.log('opening apps by name is macOS-only for now')
      return false
    }
    const resolvedTarget = target ? await this.resolveTarget(target) : null
    // If the target isn't found, the app still opens: that's most of what they asked for.
    const args = resolvedTarget ? ['-a', name, resolvedTarget] : ['-a', name]
    // App names only in the log: paths can carry personal details.
    const what = `${name}${resolvedTarget ? ' with a file or folder' : target ? ' (its file or folder not found)' : ''}`
    return new Promise((done) => {
      execFile('open', args, { timeout: 10_000 }, (error) => {
        this.log(error ? `could not open ${what}` : `opened ${what}`)
        done(!error)
      })
    })
  }

  /**
   * Finds the folder or file they named: a path, a folder of that name in the
   * usual places, or a Spotlight match by exact name. Only things in their
   * home folder, and never something that runs when opened (a .command file
   * in Terminal runs it), since the name comes from the model.
   */
  private async resolveTarget(target: string): Promise<string | null> {
    const home = homedir()
    const named = target.trim().replace(/^~(?=$|\/)/, home)
    if (!named || named.length > 200) return null
    const candidates = isAbsolute(named)
      ? [named]
      : [...TARGET_FOLDERS.map((folder) => join(home, folder, named)), join(home, named)]
    const found = candidates.find((candidate) => existsSync(candidate)) ?? (isAbsolute(named) ? null : await this.spotlightByName(named, home))
    if (!found) return null
    const resolved = resolve(found)
    if (!resolved.startsWith(home + sep) || !(await isSafeToOpen(resolved))) {
      this.log('not opening that target: outside the home folder, or something that runs')
      return null
    }
    return resolved
  }

  /** The shortest path whose name is exactly this, skipping app internals, caches and the bin. */
  private spotlightByName(name: string, home: string): Promise<string | null> {
    return new Promise((done) => {
      execFile('mdfind', ['-onlyin', home, '-name', name], { timeout: 3_000 }, (error, stdout) => {
        if (error) return done(null)
        const matches = stdout
          .split('\n')
          .filter((path) => path && basename(path).toLowerCase() === name.toLowerCase() && !SPOTLIGHT_SKIP.test(path))
          .sort((first, second) => first.length - second.length)
        done(matches[0] ?? null)
      })
    })
  }

  /** Drops a click that's still waiting (a new question, or the user stepped in). */
  cancel(): void {
    this.cancelPendingClick?.()
  }
}
