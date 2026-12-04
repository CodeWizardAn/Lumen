import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { frontBundleId, NEVER_READ_BUNDLE_IDS } from './targetAnchor'

/**
 * Puts dictated words into the app they were spoken to, at that app's own
 * cursor, when the person has moved to another window before the words came
 * back.
 *
 * Dictation is pasted (clipboard + Cmd/Ctrl+V), which needs the app to be in
 * front: whatever is frontmost when the paste lands gets the text. Someone who
 * starts talking in Notes and switches to VS Code while a phrase is still being
 * transcribed would watch it land in their editor. This writes it where it
 * belongs instead, through Accessibility (ax-writer): no keystroke, no
 * clipboard, and the window never comes forward.
 *
 * Whether to write instead of paste is decided here, by asking which app is in front at that moment
 * (lsappinfo, ~20 ms). The front app Wiser keeps on hand is only polled while an answer is running, so
 * during a plain dictation it is unset or left over from the last answer: reading it would say "they are
 * still in that app" every time, and the words would go on being pasted wherever they had moved to.
 *
 * It only works where the app reports a real text field it will let us set
 * (native Cocoa apps: Notes, Mail, TextEdit, Pages, Xcode, Slack's native
 * fields). Chromium and Electron views refuse, or accept and change nothing,
 * and ax-writer reports that honestly rather than losing the words: the caller
 * then falls back to waiting for the app to come back to the front.
 */

/** The helper that writes into a window's focused field (build/native/ax-writer); unset in tests and off macOS. */
let textWriterPath: string | null = null

export function setTextWriterPath(path: string | null): void {
  textWriterPath = path && existsSync(path) ? path : null
}

/** It runs while they are typing in another app: never long enough to hold up what Wiser types next. */
const WRITE_TIMEOUT_MS = 2_000

/**
 * Writes `text` at the cursor of that process's focused field without bringing it forward, when that is
 * the app the words were spoken to and the user has since moved to another one. True only when the app
 * took it and the field actually changed; false means nothing was written anywhere, so the caller still
 * has the words and pastes them as it always has.
 */
export async function insertTextInBackground(
  pid: number | undefined,
  bundleId: string | undefined,
  text: string,
  log: (message: string) => void
): Promise<boolean> {
  if (!textWriterPath || !pid || !text) return false
  // Dictation never goes into a password manager, whatever field it says is focused.
  if (bundleId && NEVER_READ_BUNDLE_IDS.has(bundleId)) return false
  // Still in the app they spoke to: pasting is the better way in, and the only one its web views accept.
  const front = await frontBundleId().catch(() => null)
  if (front === null || front === bundleId) return false
  const output = await new Promise<string | null>((resolve) => {
    const child = execFile(textWriterPath!, [String(pid)], { timeout: WRITE_TIMEOUT_MS }, (error, stdout) =>
      resolve(error ? null : stdout)
    )
    // On stdin, never an argument: what someone dictates never appears in the process list.
    child.stdin?.end(text)
  })
  if (output === null) {
    log('could not write into the app the words were spoken to; waiting for it to come back instead')
    return false
  }
  try {
    const result = JSON.parse(output) as { ok?: unknown; reason?: unknown; role?: unknown }
    if (result.ok === true) {
      // Lengths and the kind of field only: what they dictated is theirs.
      log(`wrote ${text.length} characters into ${bundleId ?? 'that app'} (${String(result.role)}) without bringing it forward`)
      return true
    }
    log(`could not write into the app the words were spoken to: ${String(result.reason ?? 'it said no')}`)
    return false
  } catch {
    return false
  }
}
