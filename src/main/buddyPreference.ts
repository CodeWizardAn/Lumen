import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, type WebContents } from 'electron'
import { BUDDY_GET_CHANNEL, BUDDY_SET_CHANNEL, type BuddyId } from '../shared/ipc'

/** The mascot the user picked in the welcome window, kept in userData like the voice. */

const BUDDY_IDS: readonly BuddyId[] = ['capybara', 'panda', 'pig', 'cat', 'bunny']

function preferencePath(): string {
  return join(app.getPath('userData'), 'buddy')
}

export function readBuddyPreference(): BuddyId | null {
  try {
    const storedBuddy = readFileSync(preferencePath(), 'utf8').trim()
    return BUDDY_IDS.find((buddy) => buddy === storedBuddy) ?? null
  } catch {
    return null
  }
}

/** Only Wiser's own windows (welcome, tour) may read or change it. */
export function handleBuddyPreference(
  isWiserWindow: (sender: WebContents) => boolean,
  log: (message: string) => void,
  onChanged: (buddy: BuddyId) => void
): void {
  ipcMain.handle(BUDDY_GET_CHANNEL, (event) => {
    if (!isWiserWindow(event.sender)) throw new Error('Not a Wiser window')
    return readBuddyPreference()
  })
  ipcMain.handle(BUDDY_SET_CHANNEL, (event, buddy: BuddyId) => {
    if (!isWiserWindow(event.sender) || !BUDDY_IDS.includes(buddy)) throw new Error('Not allowed')
    writeFileSync(preferencePath(), buddy)
    log(`buddy set to ${buddy}`)
    onChanged(buddy)
  })
}

const BUDDY_OPACITIES = [1, 0.6, 0.3]

function opacityPath(): string {
  return join(app.getPath('userData'), 'buddy-opacity')
}

/** How visible the cursor buddy is: full, subtle or faint (tray). */
export function readBuddyOpacity(): number {
  try {
    const stored = Number(readFileSync(opacityPath(), 'utf8').trim())
    return BUDDY_OPACITIES.find((opacity) => Math.abs(opacity - stored) < 0.01) ?? 1
  } catch {
    return 1
  }
}

export function saveBuddyOpacity(opacity: number): void {
  writeFileSync(opacityPath(), String(BUDDY_OPACITIES.find((choice) => Math.abs(choice - opacity) < 0.01) ?? 1))
}
