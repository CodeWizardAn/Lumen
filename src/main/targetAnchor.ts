import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { maskSecrets } from './secretScan'

/**
 * Who a question belongs to, not just what was painted on screen: the app and
 * window it was asked from (so Wiser never types into another app), and, for
 * editors and terminals, the ground truth behind the pixels: the whole open
 * file, or the terminal's recent output, not just the lines that fit on screen.
 */

import type { Observation } from './actionVerify'

export interface TargetAnchor {
  bundleId: string
  appName: string
  windowTitle: string | null
  /** The file the window shows, when the app says (AXDocument) or its title gives it away. */
  documentPath: string | null
  /** Its process, for reading the window's text (ax-reader). */
  pid?: number
}

/** What's behind the screenshot: the open file, the terminal's scrollback, or the window's text. */
export interface GroundTruth {
  kind: 'file' | 'terminal' | 'text'
  /** e.g. "src/main/auth.ts", "Terminal" or "Mail". */
  label: string
  text: string
  /** Where the file is, on this Mac only (never uploaded); set when its edits can be made on disk. */
  filePath?: string
}

/** Editors whose window title is "file — folder"; their open file is read whole. */
const EDITOR_BUNDLE_IDS = new Set([
  'com.microsoft.VSCode',
  'com.microsoft.VSCodeInsiders',
  'com.todesktop.230313mzl4w4u92', // Cursor
  'com.exafunction.windsurf',
  'dev.zed.Zed',
  'com.sublimetext.4',
  'com.apple.dt.Xcode',
  'com.apple.TextEdit',
  'Code',
  'Code.exe',
  'Cursor',
  'Cursor.exe',
  'Windsurf',
  'notepad',
  'notepad.exe',
  'sublime_text'
])
const TERMINAL_SCRIPTS: Record<string, string> = {
  'com.apple.Terminal': 'tell application "Terminal" to get contents of selected tab of front window',
  'com.googlecode.iterm2': 'tell application "iTerm2" to get contents of current session of current window'
}
/** Text files worth reading whole; anything else (images, PDFs, binaries) is left to the screenshot. */
const TEXT_EXTENSIONS = new Set(
  'ts tsx js jsx mjs cjs json py rb go rs java kt swift c h cc cpp hpp cs php html css scss md mdx txt yml yaml toml sql sh zsh vue svelte astro xml csv ini cfg gradle dart lua r scala ex exs'.split(' ')
)
/** Never sent, whatever the window shows: keys, secrets and their usual homes. */
export const SECRET_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore)|id_(rsa|ed25519|ecdsa)(\.pub)?|credentials(\.json)?|\.npmrc|\.netrc|secrets?\.(json|ya?ml|toml))$/i
const MAX_FILE_BYTES = 200_000
const MAX_TERMINAL_CHARACTERS = 6_000
/** Where projects usually live, searched for the folder in an editor's title. */
const PROJECT_ROOTS = ['dev', 'Developer', 'Projects', 'code', 'src', 'Documents', 'Desktop', 'repos', 'work']
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', 'target', '.venv', 'venv', '__pycache__', 'Pods'])
/** A file search inside a project gives up after this many folders. */
const MAX_FOLDERS_SEARCHED = 4_000

function run(command: string, args: string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => execFile(command, args, { timeout: timeoutMs, maxBuffer: 4_000_000 }, (error, stdout) => resolve(error ? null : stdout)))
}

function getWindowsFrontmostScriptPath(): string {
  const candidatePaths = [
    join(process.resourcesPath, 'scripts', 'windows-frontmost.ps1'),
    join(process.cwd(), 'scripts', 'windows-frontmost.ps1'),
    join(__dirname, '../../scripts/windows-frontmost.ps1')
  ]
  for (const p of candidatePaths) {
    if (existsSync(p)) return p
  }
  return candidatePaths[1]!
}

/** The app and window in front right now (macOS & Windows; ~0.3 s, so it runs beside the screen capture). */
export async function captureTargetAnchor(): Promise<TargetAnchor | null> {
  if (process.platform === 'win32') {
    const scriptPath = getWindowsFrontmostScriptPath()
    if (existsSync(scriptPath)) {
      const output = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], 3_000)
      if (output) {
        const [bundleId = '', appName = '', pid = '', windowTitle = ''] = output.trim().split('\t')
        if (bundleId && bundleId !== 'Idle') {
          return { bundleId, appName, windowTitle: windowTitle || null, documentPath: null, pid: Number(pid) || undefined }
        }
      }
    }
    return null
  }
  if (process.platform !== 'darwin') return null
  const output = await run(
    'osascript',
    [
      '-e', 'tell application "System Events"',
      '-e', 'set p to first application process whose frontmost is true',
      '-e', 'set out to (bundle identifier of p) & tab & (name of p) & tab & (unix id of p)',
      '-e', 'try',
      '-e', 'set w to window 1 of p',
      '-e', 'set out to out & tab & (name of w)',
      '-e', 'try',
      '-e', 'set out to out & tab & (value of attribute "AXDocument" of w)',
      '-e', 'end try',
      '-e', 'end try',
      '-e', 'end tell',
      '-e', 'return out'
    ],
    3_000
  )
  if (!output) return null
  const [bundleId = '', appName = '', pid = '', windowTitle = '', document = ''] = output.trim().split('\t')
  if (!bundleId) return null
  const documentPath = document.startsWith('file://') ? safeFilePath(document) : null
  return { bundleId, appName, windowTitle: windowTitle || null, documentPath, pid: Number(pid) || undefined }
}

/**
 * The file or terminal output behind the window, when there is one worth sending; else, with
 * `withWindowText`, the window's own text (only for the app asked from, never a window beside it).
 */
export async function readGroundTruth(anchor: TargetAnchor, log: (message: string) => void, withWindowText = false): Promise<GroundTruth | null> {
  const terminalScript = TERMINAL_SCRIPTS[anchor.bundleId]
  if (terminalScript) {
    const output = await run('osascript', ['-e', terminalScript], 3_000)
    if (!output?.trim()) return null
    return { kind: 'terminal', label: anchor.appName, text: withoutSecrets(output.trimEnd().slice(-MAX_TERMINAL_CHARACTERS), 'the terminal output', log).text }
  }
  const filePath = anchor.documentPath ?? (EDITOR_BUNDLE_IDS.has(anchor.bundleId) && anchor.windowTitle ? findFileFromTitle(anchor.windowTitle) : null)
  if (!filePath) return withWindowText ? readWindowText(anchor, log) : null
  if (SECRET_FILE.test(filePath) || !TEXT_EXTENSIONS.has(extname(filePath).slice(1).toLowerCase())) return null
  try {
    if ((await stat(filePath)).size > MAX_FILE_BYTES) return null
    const onDisk = await readFile(filePath, 'utf8')
    // Names and sizes only in the log: the code is theirs.
    log(`read the open file (${basename(filePath)}, ${onDisk.length} characters)`)
    const { text, masked } = withoutSecrets(onDisk, 'the open file', log)
    // A file with unsaved edits in its editor is changed by typing there: writing it on disk would clash with them.
    // One with secrets masked is never written on disk either: what the model saw has holes in it.
    const hasUnsavedEdits = /^[●•*]/.test(anchor.windowTitle ?? '')
    return { kind: 'file', label: projectRelative(filePath), text, ...(hasUnsavedEdits || masked ? {} : { filePath }) }
  } catch {
    return null
  }
}

/** The helper that reads a window's text (build/native/ax-reader); set at launch, unset in tests and off macOS. */
let textReaderPath: string | null = null

/**
 * A quick reading of one window, for checking that an action did something.
 *
 * Deliberately not readGroundTruth: that one opens the file an editor is showing and runs a script
 * at a terminal, which is right for answering a question and far too slow and too broad for a check
 * that happens either side of every press. This asks the app only what it reports to a screen
 * reader, with no wait for a page to settle, because the waiting is done by reading again.
 *
 * Nothing read here is sent anywhere. Two readings are compared and both are discarded, so the
 * masking the question path needs does not apply; the never-read list is still honoured, because an
 * app on it should not be read at all.
 */
export async function observeWindow(anchor: TargetAnchor | null | undefined): Promise<Observation | null> {
  if (!anchor || !textReaderPath || !anchor.pid) return null
  if (NEVER_READ_BUNDLE_IDS.has(anchor.bundleId)) return null
  const output = await run(textReaderPath, [String(anchor.pid), '0'], 1_500)
  if (!output) return null
  try {
    const result = JSON.parse(output) as { text?: unknown; window?: unknown; app?: unknown }
    const text = typeof result.text === 'string' ? result.text : ''
    if (!text.trim()) return null
    return {
      text,
      window: typeof result.window === 'string' ? result.window : undefined,
      app: typeof result.app === 'string' ? result.app : undefined
    }
  } catch {
    return null
  }
}

export function setTextReaderPath(path: string | null): void {
  textReaderPath = path && existsSync(path) ? path : null
}

/** Apps whose windows hold secrets: never read, whatever is asked. */
export const NEVER_READ_BUNDLE_IDS = new Set([
  'com.1password.1password',
  'com.agilebits.onepassword7',
  'com.bitwarden.desktop',
  'com.apple.keychainaccess',
  'com.apple.Passwords',
  'com.dashlane.dashlanephonefinal',
  'com.lastpass.LastPass',
  'org.keepassxc.keepassxc'
])
/** How long the reader may wait for a Chromium page still being built; it runs while the screenshot uploads. */
const TEXT_READ_WAIT_MS = 600
const MAX_WINDOW_TEXT_CHARACTERS = 40_000

/**
 * The window's text as the app reports it to screen readers: exact words, text scrolled out of view,
 * fields as "[Subject] …". Password fields are never read (ax-reader skips them).
 */
async function readWindowText(anchor: TargetAnchor, log: (message: string) => void): Promise<GroundTruth | null> {
  if (!textReaderPath || !anchor.pid || NEVER_READ_BUNDLE_IDS.has(anchor.bundleId)) return null
  const output = await run(textReaderPath, [String(anchor.pid), String(TEXT_READ_WAIT_MS)], 3_000)
  if (!output) return null
  try {
    const result = JSON.parse(output) as { text?: unknown; focused?: { label?: unknown; value?: unknown; selected?: unknown } }
    const text = typeof result.text === 'string' ? result.text.trim() : ''
    const focused = result.focused ?? {}
    // The selection is not in here: it goes with the question on its own (readSelectionForQuestion), whatever app
    // this is, so it reaches the model even when the window is an editor with a file behind it or reports no text.
    const lines = [
      ...(typeof focused.label === 'string' && focused.label ? [`(The cursor is in: [${focused.label}]${typeof focused.value === 'string' ? ` ${focused.value.slice(0, 200)}` : ''})`] : []),
      text
    ].filter(Boolean)
    if (!text) return null
    // Sizes only in the log: what's in their window is theirs.
    log(`read the window's text (${text.length} characters)`)
    return { kind: 'text', label: anchor.appName, text: withoutSecrets(lines.join('\n').slice(0, MAX_WINDOW_TEXT_CHARACTERS), "the window's text", log).text }
  } catch {
    return null
  }
}

/**
 * What they have selected, to go with the question: the referent of "this" in "change this to Tuesday", exact and
 * free, where the screenshot has only pixels. Masked and capped, since it is sent; the raw read below is the one the
 * typist compares a selection against at the moment of an edit.
 */
export async function readSelectionForQuestion(anchor: TargetAnchor, log: (message: string) => void): Promise<string | null> {
  const selected = await readSelectedText(anchor.pid, anchor.bundleId).catch(() => null)
  if (!selected) return null
  // Lengths only in the log: what they selected is theirs.
  log(`they have ${selected.length} characters selected in ${anchor.appName}`)
  return withoutSecrets(selected.slice(0, MAX_SELECTION_CHARACTERS), 'the selected text', log).text
}

/** Longer than this, "change this" is not what they mean, and the window text covers it anyway. */
const MAX_SELECTION_CHARACTERS = 4_000

/**
 * The text selected in that app's focused field right now, as it reports it to screen readers, or null (nothing
 * selected, the app says nothing, a password manager). Asked again at the moment of an edit, since the selection may
 * have changed since the question; it does not wait for a page still being built.
 */
export async function readSelectedText(pid: number | undefined, bundleId: string | undefined): Promise<string | null> {
  if (!textReaderPath || !pid || (bundleId && NEVER_READ_BUNDLE_IDS.has(bundleId))) return null
  const output = await run(textReaderPath, [String(pid), '0'], 3_000)
  if (!output) return null
  try {
    const selected = (JSON.parse(output) as { focused?: { selected?: unknown } }).focused?.selected
    return typeof selected === 'string' && selected.trim() ? selected : null
  } catch {
    return null
  }
}

/** "● auth.ts — wisey — Visual Studio Code" → the newest auth.ts inside a folder called wisey. */
export function findFileFromTitle(windowTitle: string): string | null {
  const parts = windowTitle
    .replace(/^[●•*]\s*/, '')
    .split(/\s+[—–-]\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const [fileName, folderName] = parts
  if (!fileName || !folderName || !/\.\w+$/.test(fileName) || fileName.includes('/')) return null
  const home = homedir()
  const folder = [...PROJECT_ROOTS.map((root) => join(home, root, folderName)), join(home, folderName)].find((candidate) => isDirectory(candidate))
  if (!folder) return null
  return newestFileNamed(folder, fileName)
}

function newestFileNamed(folder: string, fileName: string): string | null {
  const pending = [folder]
  let foldersSearched = 0
  let newest: { path: string; modifiedAt: number } | null = null
  while (pending.length > 0 && foldersSearched < MAX_FOLDERS_SEARCHED) {
    const current = pending.shift()!
    foldersSearched += 1
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name) && !entry.name.startsWith('.')) pending.push(join(current, entry.name))
      } else if (entry.name === fileName) {
        const path = join(current, entry.name)
        const modifiedAt = statSync(path).mtimeMs
        if (!newest || modifiedAt > newest.modifiedAt) newest = { path, modifiedAt }
      }
    }
  }
  return newest?.path ?? null
}

function isDirectory(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

function safeFilePath(fileUrl: string): string | null {
  try {
    return fileURLToPath(fileUrl)
  } catch {
    return null
  }
}

/** `text` with anything secret-looking masked (src/main/secretScan.ts); only the kinds go in the log, never the values. */
function withoutSecrets(text: string, what: string, log: (message: string) => void): { text: string; masked: boolean } {
  const { text: safe, kinds } = maskSecrets(text)
  if (kinds.length > 0) log(`masked secret-looking text in ${what} (${kinds.join(', ')})`)
  return { text: safe, masked: kinds.length > 0 }
}

/** "~/dev/wisey/src/main/auth.ts" → "wisey/src/main/auth.ts": enough to name it, no home folder. */
function projectRelative(filePath: string): string {
  const home = homedir()
  const relative = filePath.startsWith(home) ? filePath.slice(home.length + 1) : filePath
  const parts = relative.split(/[\\/]/)
  return parts.length > 1 && PROJECT_ROOTS.includes(parts[0]!) ? parts.slice(1).join('/') : relative
}

/** Another window beside the one asked from (split screen: VS Code left, Chrome right), and what's behind it. */
export interface OtherWindow {
  appName: string
  bundleId: string
  title: string
  /** Where it sits on the screen asked from: "left half", "right half", "top", "bottom", "full screen" or "behind". */
  side: string
  pid?: number
  groundTruth: GroundTruth | null
}

/**
 * The window server's list of on-screen windows, front to back (CGWindowList, ~0.3 s; System Events
 * takes ~3 s). Normal-layer windows big enough to read; titles need Screen Recording, which Wiser has.
 */
const VISIBLE_WINDOWS_SCRIPT = `
ObjC.import('CoreGraphics'); ObjC.import('AppKit')
const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || []
list.filter((w) => w.kCGWindowLayer === 0).map((w) => {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID)
  const b = w.kCGWindowBounds
  return [app.isNil() ? '' : ObjC.unwrap(app.bundleIdentifier), w.kCGWindowOwnerName, w.kCGWindowName || '', b.X, b.Y, b.Width, b.Height, w.kCGWindowOwnerPID].join('\\t')
}).join('\\n')`
const MAX_OTHER_WINDOWS = 3
/** Smaller than this, it's a toolbar or a palette, not something being worked on. */
const MIN_WINDOW_SIZE = { width: 300, height: 200 }
/** A window mostly under the ones in front of it isn't really on screen. */
const MAX_COVERED_FRACTION = 0.85

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Other windows visible beside the front one, nearest first (one per app), with the open file or
 * terminal output of up to one editor or terminal among them. `display`: the screen asked from.
 */
export async function readOtherWindows(front: TargetAnchor, display: Rect, ignoredBundleIds: Set<string>, log: (message: string) => void): Promise<OtherWindow[]> {
  if (process.platform !== 'darwin') return []
  const output = await run('osascript', ['-l', 'JavaScript', '-e', VISIBLE_WINDOWS_SCRIPT], 2_000)
  if (!output) return []
  const others: OtherWindow[] = []
  for (const window of pickOtherWindows(output, front.bundleId, display, ignoredBundleIds)) {
    const groundTruth = others.some((other) => other.groundTruth) ? null : await readGroundTruth({ ...window, windowTitle: window.title, documentPath: null }, log)
    others.push({ ...window, groundTruth })
  }
  return others
}

/** From the window server's list (front to back, "bundle id, app, title, x, y, width, height" per line): the other windows really on screen. */
export function pickOtherWindows(windowList: string, frontBundleId: string, display: Rect, ignoredBundleIds: Set<string>): Array<Omit<OtherWindow, 'groundTruth'>> {
  const windows = windowList
    .trim()
    .split('\n')
    .map((line) => {
      const [bundleId = '', appName = '', title = '', ...numbers] = line.split('\t')
      const [x = 0, y = 0, width = 0, height = 0, pid = 0] = numbers.map(Number)
      return { bundleId, appName, title, rect: { x, y, width, height }, pid }
    })
    .filter(({ rect }) => rect.width >= MIN_WINDOW_SIZE.width && rect.height >= MIN_WINDOW_SIZE.height && overlapArea(rect, display) > 0)
  const frontWindow = windows.find((window) => window.bundleId === frontBundleId)
  const seenApps = new Set([frontBundleId, ...ignoredBundleIds])
  const others: Array<Omit<OtherWindow, 'groundTruth'>> = []
  for (const [index, window] of windows.entries()) {
    if (others.length >= MAX_OTHER_WINDOWS) break
    if (!window.bundleId || seenApps.has(window.bundleId) || !window.title) continue
    seenApps.add(window.bundleId)
    const covered = Math.max(0, ...windows.slice(0, index).map((above) => overlapArea(above.rect, window.rect))) / (window.rect.width * window.rect.height)
    if (covered > MAX_COVERED_FRACTION) continue
    others.push({ appName: window.appName, bundleId: window.bundleId, title: window.title, side: sideOf(window.rect, frontWindow?.rect ?? null, display), ...(window.pid ? { pid: window.pid } : {}) })
  }
  return others
}

function overlapArea(first: Rect, second: Rect): number {
  const width = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x)
  const height = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y)
  return width > 0 && height > 0 ? width * height : 0
}

/** Where a window sits: "behind" the front one when they mostly overlap, else by its place on the screen. */
function sideOf(rect: Rect, frontRect: Rect | null, display: Rect): string {
  if (frontRect && overlapArea(rect, frontRect) > 0.5 * Math.min(rect.width * rect.height, frontRect.width * frontRect.height)) return 'behind'
  const centerX = rect.x + rect.width / 2 - display.x
  const centerY = rect.y + rect.height / 2 - display.y
  const isWide = rect.width >= display.width * 0.7
  const isTall = rect.height >= display.height * 0.7
  if (isWide && isTall) return 'full screen'
  if (!isWide) return centerX < display.width / 2 ? 'left half' : 'right half'
  return centerY < display.height / 2 ? 'top' : 'bottom'
}

/** Below this height a window is a tooltip, which comes and goes with the pointer, not something a click opened. */
const MIN_OPENED_WINDOW_HEIGHT = 30

/**
 * The windows on the screen now, as text that changes when one opens or closes. A menu, a popover or a panel (Control
 * Center) that a click opened is a window of its own, though the app in front and its title stay the same
 * (ax-reader --windows, ~0.1 s). `ownPid`: Wiser's, whose own windows (the light, the buddy) don't count. Null when
 * it can't be read.
 */
export async function onScreenWindows(ownPid: number): Promise<string | null> {
  if (!textReaderPath) return null
  const output = await run(textReaderPath, ['--windows'], 1_000)
  if (output === null) return null
  return output
    .split('\n')
    .filter((line) => {
      const [pid, , , , , , height] = line.split('\t').map(Number)
      return line.length > 0 && pid !== ownPid && (height ?? 0) >= MIN_OPENED_WINDOW_HEIGHT
    })
    .sort()
    .join('\n')
}

/** The app in front right now, by bundle id (~15 ms: `lsappinfo`, no AppleScript). */
export async function frontBundleId(): Promise<string | null> {
  if (process.platform === 'win32') {
    const anchor = await captureTargetAnchor()
    return anchor?.bundleId ?? null
  }
  if (process.platform !== 'darwin') return null
  const front = (await run('lsappinfo', ['front'], 1_000))?.trim()
  if (!front) return null
  const info = await run('lsappinfo', ['info', '-only', 'bundleid', front], 1_000)
  return /bundleID="([^"]+)"/.exec(info ?? '')?.[1] ?? null
}

/** One thing in a window as the app reports it to Accessibility, with its frame in screen points. */
export interface WindowMapItem {
  kind: 'control' | 'field' | 'text' | 'heading' | 'image'
  /** The Accessibility role: "AXButton", "AXTextArea". */
  role: string
  name: string
  box: { x: number; y: number; width: number; height: number }
}

/** How long reading a window's map may take; it runs while the keys are still held. */
const WINDOW_MAP_TIMEOUT_MS = 2_500
const WINDOW_MAP_KINDS = new Set<WindowMapItem['kind']>(['control', 'field', 'text', 'heading', 'image'])

/**
 * Everything visible in the front window of `pid` that a person could name, with where it is (ax-reader --map).
 * Password fields are never read. Null when the helper is missing, the app didn't answer, or it isn't macOS.
 */
export async function readWindowMap(pid: number | undefined): Promise<WindowMapItem[] | null> {
  if (!textReaderPath || !pid) return null
  const output = await run(textReaderPath, [String(pid), '0', '--map'], WINDOW_MAP_TIMEOUT_MS)
  if (!output) return null
  try {
    const parsed = JSON.parse(output) as { ok?: unknown; items?: unknown }
    if (parsed.ok !== true || !Array.isArray(parsed.items)) return null
    const items: WindowMapItem[] = []
    for (const raw of parsed.items as Array<Record<string, unknown>>) {
      const box = raw['box'] as Record<string, unknown> | undefined
      const kind = raw['kind'] as WindowMapItem['kind']
      if (!WINDOW_MAP_KINDS.has(kind) || typeof raw['name'] !== 'string' || !box) continue
      const [x, y, width, height] = [box['x'], box['y'], box['width'], box['height']]
      if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') continue
      items.push({ kind, role: typeof raw['role'] === 'string' ? raw['role'] : '', name: raw['name'], box: { x, y, width, height } })
    }
    return items
  } catch {
    return null
  }
}
