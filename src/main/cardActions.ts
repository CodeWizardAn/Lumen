import { execFile } from 'node:child_process'
import { access, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { app, clipboard, ClipboardItem, ipcMain, nativeImage, shell, type WebContents } from 'electron'
import { OVERLAY_CARD_ACTION_CHANNEL, type AnswerCard, type CardAction, type CardActionResult } from '../shared/ipc'
import { replaceInFile } from './fileEdits'
import type { FolderOrganizer, FolderPlan } from './folderOrganizer'
import type { HumanTypist } from './typeAtCursor'
import { openUpgrade } from './upgrade'

/**
 * What an answer card's buttons do: copy (as text, a pasteable table or an
 * image), save to Downloads, type into the app the user was in, or apply a
 * change. The overlay never takes focus, so "insert" lands in that app.
 * Logs say which action and how big, never the content.
 */
/** Does a plan they pressed Go on, or stops the one running (src/main/index.ts). */
export interface PlanRunner {
  run(card: Extract<AnswerCard, { kind: 'plan' }>): void
  stop(): void
}

/** Asks Wiser about a part of a 3D model they clicked on a card (src/main/index.ts). */
export interface PictureAsker {
  askAboutPart(card: Extract<AnswerCard, { kind: 'scene' }>, part: number): Promise<CardActionResult>
}

export interface ContextBridgeRunner {
  injectActiveContext(): Promise<{ success: boolean; charactersInserted?: number }>
  dismissActiveSuggestion?(): void
}

export function handleCardActions(
  isOverlay: (sender: WebContents) => boolean,
  humanTypist: HumanTypist,
  folderOrganizer: FolderOrganizer,
  plans: PlanRunner,
  log: (message: string) => void,
  scraps?: { openHub: () => void; openLink: (scrapId: string) => void },
  contextBridge?: ContextBridgeRunner | (() => ContextBridgeRunner | null | undefined),
  pictures?: PictureAsker
): void {
  ipcMain.handle(OVERLAY_CARD_ACTION_CHANNEL, async (event, action: CardAction): Promise<CardActionResult> => {
    if (!isOverlay(event.sender)) return { ok: false, message: 'Not allowed' }
    try {
      // A snapshot of the card is taken from the overlay that asked: exactly what's on screen, transparent corners and all.
      if (action.kind === 'copy-card-image') return await copyCardImage(event.sender, action.rect, log)
      if (action.kind === 'open-hub') {
        scraps?.openHub()
        return { ok: true, message: 'Opened Hub' }
      }
      if (action.kind === 'open-scrap-link') {
        if (typeof action.scrapId !== 'string') return { ok: false, message: 'Not allowed' }
        scraps?.openLink(action.scrapId)
        return { ok: true, message: 'Opened' }
      }
      if (action.kind === 'run-plan') {
        plans.run(action.card)
        return { ok: true, message: 'Starting' }
      }
      if (action.kind === 'stop-plan') {
        plans.stop()
        return { ok: true, message: 'Stopped' }
      }
      if (action.kind === 'ask-about-part') {
        const { card, part } = action
        if (!pictures || card?.kind !== 'scene' || !Array.isArray(card.objects) || !Number.isInteger(part) || !card.objects[part]) return { ok: false, message: "Couldn't ask about that part." }
        return await pictures.askAboutPart(card, part)
      }
      if (action.kind === 'inject-context') {
        const bridge = typeof contextBridge === 'function' ? contextBridge() : contextBridge
        if (bridge) {
          const res = await bridge.injectActiveContext()
          return { ok: res.success, message: res.success ? 'Injected context' : "Couldn't inject context" }
        }
        return { ok: false, message: 'No active context' }
      }
      return await runCardAction(action, humanTypist, folderOrganizer, log)
    } catch (error) {
      log(`card ${action.kind} failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, message: "Couldn't do that" }
    }
  })
}

async function copyCardImage(overlay: WebContents, rect: { x: number; y: number; width: number; height: number }, log: (message: string) => void): Promise<CardActionResult> {
  const area = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width: Math.round(rect.width), height: Math.round(rect.height) }
  if (area.width <= 0 || area.height <= 0) return { ok: false, message: "Couldn't copy" }
  const image = await overlay.capturePage(area)
  if (image.isEmpty()) return { ok: false, message: "Couldn't copy" }
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })])
  log(`card: copied the card as an image (${area.width}x${area.height})`)
  return { ok: true, message: 'Copied' }
}

/** Brings an app to the front by its bundle id or process name. */
function bringAppForward(bundleId: string): Promise<void> {
  if (process.platform === 'win32') {
    const procName = bundleId.replace(/\.exe$/i, '')
    const script = `
      $proc = Get-Process -Name "${procName}" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
      if ($proc) {
        Add-Type -TypeDefinition @"
          using System;
          using System.Runtime.InteropServices;
          public class WinFwd {
            [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
            [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
          }
"@ -ErrorAction SilentlyContinue
        [WinFwd]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
        [WinFwd]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
      }
    `
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 3_000 }, () => resolve())
    })
  }
  if (process.platform !== 'darwin' || !/^[\w.-]{3,120}$/.test(bundleId)) return Promise.resolve()
  return new Promise((resolve) => execFile('open', ['-b', bundleId], { timeout: 3_000 }, () => resolve()))
}

async function runCardAction(action: CardAction, humanTypist: HumanTypist, folderOrganizer: FolderOrganizer, log: (message: string) => void): Promise<CardActionResult> {
  switch (action.kind) {
    case 'copy-text':
      await clipboard.write([new ClipboardItem({ 'text/plain': action.text, ...(action.html ? { 'text/html': action.html } : {}) })])
      log(`card: copied ${action.text.length} characters`)
      return { ok: true, message: 'Copied' }
    // Handled before this switch, with what they need from the caller.
    case 'copy-card-image':
      return { ok: false, message: "Couldn't copy" }
    case 'run-plan':
    case 'stop-plan':
    case 'inject-context':
    case 'ask-about-part':
      return { ok: false, message: "Couldn't do that" }
    case 'copy-image': {
      const image = nativeImage.createFromDataURL(action.pngDataUrl)
      if (image.isEmpty()) return { ok: false, message: "Couldn't copy" }
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })])
      log('card: copied an image')
      return { ok: true, message: 'Copied' }
    }
    case 'save-file': {
      const filePath = await freeFilePath(app.getPath('downloads'), safeFileName(action.fileName))
      const contents = action.pngDataUrl ? nativeImage.createFromDataURL(action.pngDataUrl).toPNG() : (action.text ?? '')
      await writeFile(filePath, contents)
      shell.showItemInFolder(filePath)
      log(`card: saved ${basename(filePath)}`)
      return { ok: true, message: 'Saved to Downloads' }
    }
    case 'insert':
      log(`card: ${action.paste ? 'pasting' : 'inserting'} ${action.text.length} characters at the cursor`)
      if (action.paste) humanTypist.enqueuePaste(action.text)
      else humanTypist.enqueue(action.text, 'text')
      return { ok: true, message: 'Inserting' }
    case 'open-source': {
      const host = await openWebPage(action.url)
      if (!host) return { ok: false, message: 'Not a web page' }
      log(`card: opening the source on ${host}`)
      return { ok: true, message: 'Opened in your browser' }
    }
    case 'upgrade':
      await openUpgrade(log)
      return { ok: true, message: 'Opened in your browser' }
    case 'focus-app':
      await bringAppForward(action.bundleId)
      log('card: brought the app back to carry on')
      return { ok: true, message: 'Switched' }
    case 'open-hub':
    case 'open-scrap-link':
      return { ok: true, message: 'Opened' }
    case 'apply': {
      log(`card: applying a change (${action.before.length} → ${action.after.length} characters)`)
      // A saved file's change is made on disk, from whichever app they're in.
      if (action.inFile) {
        const changed = await replaceInFile(action.inFile, action.before, action.after, action.all === true).catch(() => 0)
        return changed > 0 ? { ok: true, message: 'Done', ...(action.redraw ? { card: action.redraw } : {}) } : { ok: false, message: 'The file has changed since' }
      }
      // A change to another app's text is made there: it comes forward, and typing waits until it has.
      if (action.inApp) await bringAppForward(action.inApp)
      // Settles when the replace has run, or not at all if a new question cancels it: then just say it's underway.
      const found = await Promise.race([
        new Promise<boolean>((resolve) => {
          humanTypist.enqueue(action.after, 'replace', { find: action.before, all: action.all === true, onNotFound: () => resolve(false), targetApp: action.inApp })
          humanTypist.enqueueTask(async () => {
            resolve(true)
            return true
          })
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), APPLY_RESULT_WAIT_MS))
      ])
      if (found === null) return { ok: true, message: 'Applying' }
      return found ? { ok: true, message: 'Done', ...(action.redraw ? { card: action.redraw } : {}) } : { ok: false, message: "Couldn't find it, select it first" }
    }
    case 'organize-apply': {
      const plan = folderOrganizer.summary(action.planId)
      const { moved, skipped } = await folderOrganizer.apply(action.planId)
      const result = `Moved ${moved} ${moved === 1 ? 'file' : 'files'} into ${plan?.groups.length ?? 0} folders${skipped ? ` (${skipped} had changed, so they stayed)` : ''}.`
      return { ok: true, message: 'Tidied', card: plan && organizeCard(plan, 'done', result) }
    }
    case 'organize-undo': {
      const plan = folderOrganizer.summary(action.planId)
      const { restored } = await folderOrganizer.undo(action.planId)
      return { ok: true, message: 'Put back', card: plan && organizeCard(plan, 'undone', `Put ${restored} ${restored === 1 ? 'file' : 'files'} back where they were.`) }
    }
  }
}

/** The tidy card for a plan: the plan itself, or (with `result`) what happened. */
export function organizeCard(plan: FolderPlan, state: 'plan' | 'done' | 'undone', result?: string): AnswerCard {
  return {
    id: `organize-${plan.id}`,
    kind: 'organize',
    title: state === 'plan' ? `Tidy up ${plan.folderLabel}` : `${plan.folderLabel} ${state === 'done' ? 'tidied' : 'put back'}`,
    planId: plan.id,
    folderLabel: plan.folderLabel,
    groups: plan.groups,
    fileCount: plan.fileCount,
    state,
    ...(result ? { result } : {})
  }
}

const APPLY_RESULT_WAIT_MS = 20_000

/** Letters, digits and a few separators only: the name comes from the model. */
function safeFileName(fileName: string): string {
  const cleaned = fileName.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80)
  return cleaned && !cleaned.startsWith('.') ? cleaned : 'wiser-card.txt'
}

/** "table.csv", then "table (2).csv", so nothing in Downloads is overwritten. */
async function freeFilePath(folder: string, fileName: string): Promise<string> {
  const extension = extname(fileName)
  const stem = fileName.slice(0, fileName.length - extension.length)
  for (let copyNumber = 1; copyNumber < 100; copyNumber += 1) {
    const candidate = join(folder, copyNumber === 1 ? fileName : `${stem} (${copyNumber})${extension}`)
    const exists = await access(candidate).then(
      () => true,
      () => false
    )
    if (!exists) return candidate
  }
  return join(folder, `${stem} ${Date.now()}${extension}`)
}

/**
 * Opens a web page in their browser: only https, since the link comes from the server and nothing else (a file, an
 * app's own scheme) is ever opened from a card. Resolves with the page's host, or null when it wasn't opened.
 */
export async function openWebPage(link: string): Promise<string | null> {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  await shell.openExternal(url.toString())
  return url.hostname
}
