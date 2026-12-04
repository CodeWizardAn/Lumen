import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export type DictationKeyChoice = 'right-alt' | 'left-alt' | 'caps-lock' | 'right-ctrl' | 'f9'
export type AskKeyChoice = 'ctrl-alt' | 'f8'

export interface HotkeyPreference {
  dictationKey: DictationKeyChoice
  askKey: AskKeyChoice
}

const DEFAULT_HOTKEYS: HotkeyPreference = {
  dictationKey: 'right-alt',
  askKey: 'ctrl-alt'
}

const VALID_DICTATION_KEYS = new Set<DictationKeyChoice>(['right-alt', 'left-alt', 'caps-lock', 'right-ctrl', 'f9'])
const VALID_ASK_KEYS = new Set<AskKeyChoice>(['ctrl-alt', 'f8'])

function preferencePath(): string {
  return join(app.getPath('userData'), 'hotkeys.json')
}

export function readHotkeyPreference(): HotkeyPreference {
  try {
    const parsed = JSON.parse(readFileSync(preferencePath(), 'utf8')) as Partial<HotkeyPreference>
    return {
      dictationKey: parsed.dictationKey && VALID_DICTATION_KEYS.has(parsed.dictationKey) ? parsed.dictationKey : DEFAULT_HOTKEYS.dictationKey,
      askKey: parsed.askKey && VALID_ASK_KEYS.has(parsed.askKey) ? parsed.askKey : DEFAULT_HOTKEYS.askKey
    }
  } catch {
    return { ...DEFAULT_HOTKEYS }
  }
}

export function saveHotkeyPreference(next: Partial<HotkeyPreference>): HotkeyPreference {
  const current = readHotkeyPreference()
  const safe: HotkeyPreference = {
    dictationKey: next.dictationKey && VALID_DICTATION_KEYS.has(next.dictationKey) ? next.dictationKey : current.dictationKey,
    askKey: next.askKey && VALID_ASK_KEYS.has(next.askKey) ? next.askKey : current.askKey
  }
  writeFileSync(preferencePath(), JSON.stringify(safe, null, 2))
  return safe
}
