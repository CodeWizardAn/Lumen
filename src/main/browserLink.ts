import { execFile } from 'node:child_process'
import { maskSecrets } from './secretScan'

/**
 * The address of the page in front, for a scrap saved from a browser ("save this" keeps where it came from).
 * Asked of the browser itself with AppleScript, only when a scrap is saved: macOS asks once per browser
 * whether Wiser may. Private (incognito) windows are never read, and only web pages are kept.
 */

export const SAFARI_IDS = new Set(['com.apple.Safari', 'com.apple.SafariTechnologyPreview'])
/** Chromium browsers share Chrome's scripting words ("active tab of front window"). */
export const CHROMIUM_IDS = new Set([
  'com.google.Chrome',
  'com.google.Chrome.beta',
  'com.brave.Browser',
  'com.microsoft.edgemac',
  'com.vivaldi.Vivaldi',
  'com.thebrowser.Browser',
  'chrome',
  'chrome.exe',
  'msedge',
  'msedge.exe',
  'brave',
  'brave.exe',
  'vivaldi',
  'vivaldi.exe'
])
const MAX_LINK_LENGTH = 2_000
/** Query fields (and fragments) that hold a credential rather than say which page it is. */
const SECRET_FIELD = /token|auth|session|secret|password|passwd|api[_-]?key|signature|^sig$|^code$|otp|nonce|credential/i

export function isBrowser(bundleId: string | undefined): boolean {
  return Boolean(bundleId && (SAFARI_IDS.has(bundleId) || CHROMIUM_IDS.has(bundleId)))
}

/** The page's address in the browser's front window, or null (not a browser, a private window, not a web page, or not allowed). */
export async function readBrowserLink(bundleId: string | undefined): Promise<string | null> {
  if (process.platform !== 'darwin' || !bundleId || !isBrowser(bundleId)) return null
  // `application id` only ever names the browser they were just using, so nothing is launched.
  const script = SAFARI_IDS.has(bundleId)
    ? [`tell application id "${bundleId}"`, 'return URL of front document', 'end tell']
    : [
        `tell application id "${bundleId}"`,
        // Incognito stays private. Arc has no "mode", so a missing one counts as an ordinary window.
        'try',
        'if mode of front window is "incognito" then return ""',
        'end try',
        'return URL of active tab of front window',
        'end tell'
      ]
  const output = await new Promise<string | null>((resolve) =>
    execFile('osascript', script.flatMap((line) => ['-e', line]), { timeout: 2_000 }, (error, stdout) => resolve(error ? null : stdout))
  )
  return output ? keepableLink(output.trim()) : null
}

/** A web address worth keeping: http(s) only, no login details, secrets in it masked, not absurdly long. */
export function keepableLink(raw: string): string | null {
  let address: URL
  try {
    address = new URL(raw)
  } catch {
    return null
  }
  if (address.protocol !== 'https:' && address.protocol !== 'http:') return null
  address.username = ''
  address.password = ''
  // Sign-in and share links carry one-time codes and session tokens in their fields: those never go into a scrap.
  for (const name of [...address.searchParams.keys()]) if (SECRET_FIELD.test(name)) address.searchParams.delete(name)
  if (address.hash.length > 1 && SECRET_FIELD.test(address.hash)) address.hash = ''
  const link = maskSecrets(address.toString()).text
  return link.length <= MAX_LINK_LENGTH ? link : null
}
