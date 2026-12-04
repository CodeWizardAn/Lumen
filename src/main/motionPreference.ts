import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { MotionPreference } from '../shared/ipc'

/** How much Wiser moves (tray → Motion), kept in userData like the buddy's opacity. */

export const MOTION_PREFERENCES: ReadonlyArray<{ name: MotionPreference; label: string }> = [
  { name: 'system', label: 'Follow system' },
  { name: 'full', label: 'Full' },
  { name: 'reduced', label: 'Reduced' }
]

function preferencePath(): string {
  return join(app.getPath('userData'), 'motion')
}

export function readMotionPreference(): MotionPreference {
  try {
    const stored = readFileSync(preferencePath(), 'utf8').trim()
    return MOTION_PREFERENCES.find((choice) => choice.name === stored)?.name ?? 'system'
  } catch {
    return 'system'
  }
}

export function saveMotionPreference(preference: MotionPreference): void {
  writeFileSync(preferencePath(), MOTION_PREFERENCES.find((choice) => choice.name === preference)?.name ?? 'system')
}
