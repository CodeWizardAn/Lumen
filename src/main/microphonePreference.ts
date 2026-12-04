import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

const DEFAULT_MICROPHONE = 'auto'

function preferencePath(): string {
  return join(app.getPath('userData'), 'microphone')
}

export function readMicrophonePreference(): string {
  try {
    const stored = readFileSync(preferencePath(), 'utf8').trim()
    return stored || DEFAULT_MICROPHONE
  } catch {
    return DEFAULT_MICROPHONE
  }
}

export function saveMicrophonePreference(deviceId: string): string {
  const safe = deviceId.trim() || DEFAULT_MICROPHONE
  writeFileSync(preferencePath(), safe)
  return safe
}
