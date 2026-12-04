/**
 * Is there a newer Wiser than this one? The app has no automatic updater, so a copy installed once would stay as it is for
 * ever. Once a day it asks the public releases page on GitHub for the newest version and, if that is newer, says so in the
 * tray menu and the Hub with a link to download it. Nothing is installed by itself, and nothing about them is sent: GitHub
 * sees what any web request shows (an IP address, and the name "Wiser update check").
 */

export const LATEST_RELEASE_API = 'https://api.github.com/repos/yashjaiswal2818/wiser-releases/releases/latest'
/** Where they download it: the same installers the website offers. */
export const LATEST_RELEASE_PAGE = 'https://github.com/yashjaiswal2818/wiser-releases/releases/latest'

const FIRST_CHECK_DELAY_MS = 30_000
const CHECK_EVERY_MS = 12 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 8_000

/** "v0.4.2" or "0.4.2" as numbers. Null for anything else, including a pre-release such as "0.5.0-rc.1". */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** True only when both read as versions and the first is ahead: a tag it can't read never prompts anyone. */
export function isNewerVersion(latest: string, current: string): boolean {
  const next = parseVersion(latest)
  const now = parseVersion(current)
  if (!next || !now) return false
  for (let index = 0; index < 3; index += 1) {
    if (next[index]! !== now[index]!) return next[index]! > now[index]!
  }
  return false
}

/** The newest release's tag from GitHub, or null if it can't be had (offline, rate limited, no release yet). */
export async function fetchLatestTag(fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(LATEST_RELEASE_API, {
      // GitHub wants a name on every request; this one says what asked and nothing else (no version, no machine details).
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Wiser update check' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) return null
    const body = (await response.json()) as { tag_name?: unknown }
    return typeof body.tag_name === 'string' ? body.tag_name : null
  } catch {
    return null
  }
}

export interface AvailableUpdate {
  version: string
}

export interface UpdateCheckOptions {
  /** The version this copy of Wiser is. */
  currentVersion: string
  fetchLatestTag: () => Promise<string | null>
  /** Their Settings choice: nothing is asked of GitHub while it is off. */
  isEnabled: () => boolean
  /** The answer changed: the tray menu and the Hub redraw. */
  onChange: () => void
  log: (message: string) => void
}

export class UpdateCheck {
  private update: AvailableUpdate | null = null
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: UpdateCheckOptions) {}

  /** The newer version, once one is known and the check is on. */
  available(): AvailableUpdate | null {
    return this.options.isEnabled() ? this.update : null
  }

  /** Checks soon after launch, then twice a day. */
  start(): void {
    this.stop()
    const next = (delay: number): void => {
      this.timer = setTimeout(() => {
        void this.checkNow().finally(() => next(CHECK_EVERY_MS))
      }, delay)
      this.timer.unref?.()
    }
    next(FIRST_CHECK_DELAY_MS)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Asks now (also when they switch it on). Returns quietly if it is off or can't be answered. */
  async checkNow(): Promise<void> {
    if (!this.options.isEnabled()) return
    const tag = await this.options.fetchLatestTag()
    const found = tag && isNewerVersion(tag, this.options.currentVersion) ? { version: tag.replace(/^v/, '') } : null
    if (found?.version === this.update?.version) return
    // A failed check keeps what was known: going offline does not take back "an update is out".
    if (!found && !tag) return
    this.update = found
    if (found) this.options.log(`update: ${found.version} is out (this is ${this.options.currentVersion})`)
    this.options.onChange()
  }
}
