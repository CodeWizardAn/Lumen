import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { NEVER_READ_BUNDLE_IDS } from './targetAnchor'

/**
 * Presses a control in a native app by its name, through macOS Accessibility (ax-press).
 *
 * `press_in_page` covers a web page: the page finds its own button by the words on it. Everything that is
 * not a web page had nothing — the toolbar of a Mac app, a sidebar row, a tab, a menu item, the buttons of
 * a dialog — and Wiser's only honest answer there was to name the thing and leave the pressing to the hand,
 * because the alternative was aiming at a picture of it. This is the same bargain as the page one, made
 * with the app instead of the page: Wiser asks for the control called "Share" and asks that control to
 * press itself, so a window that is not in front still works, the pointer never moves, and a name that is
 * not there comes back as a refusal rather than a click somewhere unintended.
 *
 * When nothing of that name is there, the app hands back the controls it really has, nearest to the name
 * asked for first. That list is the useful part of a miss: it is what the window can actually do, said in
 * the window's own words, so the next try is made from what is there instead of the same guess again.
 */

/** The helper that presses a control by name (build/native/ax-press); unset in tests and off macOS. */
let controlPresserPath: string | null = null

export function setControlPresserPath(path: string | null): void {
  controlPresserPath = path && existsSync(path) ? path : null
}

/**
 * The helper waits up to 2.5 s for a Chromium app to build its tree and then walks for up to 3 s, so this
 * has to outlast both; a press the user is waiting on is better late than dropped.
 */
const PRESS_TIMEOUT_MS = 7_000

export type PressControlResult =
  | { ok: true; label: string; role: string }
  /** Nothing of that name: `nearest` is what the window does have, nearest to the name asked for first. */
  | { ok: false; reason: string; nearest: string[] }

export type LocateControlResult =
  | { ok: true; label: string; role: string; box: { x: number; y: number; width: number; height: number } }
  | { ok: false; reason: string; nearest: string[] }

/**
 * Presses the control called `name` in that process. `nearest` on a miss is the window's own vocabulary,
 * which is worth saying back: it is the difference between "that is not there" and "here is what is".
 */
export async function pressControlByName(pid: number | undefined, bundleId: string | undefined, name: string): Promise<PressControlResult> {
  return runAxPress(pid, bundleId, name, false)
}

/**
 * Finds the screen bounds of the control called `name` without pressing it (for measured screen marks and walkthroughs).
 */
export async function locateControlByName(pid: number | undefined, bundleId: string | undefined, name: string): Promise<LocateControlResult> {
  return runAxPress(pid, bundleId, name, true)
}

async function runAxPress(pid: number | undefined, bundleId: string | undefined, name: string, locateOnly: true): Promise<LocateControlResult>
async function runAxPress(pid: number | undefined, bundleId: string | undefined, name: string, locateOnly: false): Promise<PressControlResult>
async function runAxPress(
  pid: number | undefined,
  bundleId: string | undefined,
  name: string,
  locateOnly: boolean
): Promise<PressControlResult | LocateControlResult> {
  const wanted = name.trim()
  if (!controlPresserPath) return { ok: false, reason: 'pressing controls by name needs the macOS helper', nearest: [] }
  if (!pid || !wanted) return { ok: false, reason: 'no app to press anything in', nearest: [] }
  // The same apps Wiser never reads are the ones it never presses: a password manager's buttons are its own.
  if (bundleId && NEVER_READ_BUNDLE_IDS.has(bundleId)) return { ok: false, reason: 'not pressing anything in that app', nearest: [] }
  // Never --list or another option, whatever the model asked for: a control named like a flag is not one.
  if (wanted.startsWith('-')) return { ok: false, reason: 'not a control name', nearest: [] }

  const args = locateOnly ? [String(pid), wanted, '--locate'] : [String(pid), wanted]
  const output = await new Promise<string | null>((resolve) => {
    execFile(controlPresserPath!, args, { timeout: PRESS_TIMEOUT_MS }, (error, stdout) =>
      // A timeout still prints nothing useful, but a walk that ran out of budget may have printed its answer.
      resolve(error && !stdout ? null : stdout)
    )
  })
  if (output === null) return { ok: false, reason: 'the app did not answer in time', nearest: [] }
  try {
    const result = JSON.parse(output) as {
      ok?: unknown
      reason?: unknown
      label?: unknown
      role?: unknown
      nearest?: unknown
      box?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
    }
    if (result.ok === true) {
      const label = typeof result.label === 'string' ? result.label : wanted
      const role = typeof result.role === 'string' ? result.role : ''
      if (locateOnly) {
        const box = result.box
        if (
          box &&
          typeof box.x === 'number' &&
          typeof box.y === 'number' &&
          typeof box.width === 'number' &&
          typeof box.height === 'number' &&
          box.width > 0 &&
          box.height > 0
        ) {
          return { ok: true, label, role, box: { x: box.x, y: box.y, width: box.width, height: box.height } }
        }
        return { ok: false, reason: 'control has no screen bounds', nearest: [] }
      }
      return { ok: true, label, role }
    }
    const nearest = Array.isArray(result.nearest) ? result.nearest.filter((entry): entry is string => typeof entry === 'string') : []
    return { ok: false, reason: typeof result.reason === 'string' ? result.reason : 'it said no', nearest }
  } catch {
    return { ok: false, reason: 'the app answered with something unreadable', nearest: [] }
  }
}
