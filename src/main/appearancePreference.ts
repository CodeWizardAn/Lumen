import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { CaptureCuePreference, ConversationMemoryPreference, HistoryKeepPreference, DictationEnginePreference, DictationLanguagePreference, DictationMemoryPreference, DictationRecordingsPreference, MorningReminderPreference, ThemePreference, TutorModePreference, UpdateCheckPreference, WeeklyRecapPreference } from '../shared/ipc'
import { normalizeCustomWords } from '../shared/customWords'
import { normalizeSpokenShortcuts, type SpokenShortcut } from '../shared/spokenShortcuts'
import { normalizeSpokenLanguages } from '../shared/spokenLanguages'

const THEMES: readonly ThemePreference[] = ['system', 'light', 'dark']
const CAPTURE_CUES: readonly CaptureCuePreference[] = ['brief', 'off']
const MORNING_REMINDERS: readonly MorningReminderPreference[] = ['on', 'off']
const DICTATION_LANGUAGES: readonly DictationLanguagePreference[] = ['as-spoken', 'english']
const DICTATION_MEMORIES: readonly DictationMemoryPreference[] = ['on', 'off']
const CONVERSATION_MEMORIES: readonly ConversationMemoryPreference[] = ['on', 'off']
const DICTATION_RECORDINGS: readonly DictationRecordingsPreference[] = ['on', 'off']
const UPDATE_CHECKS: readonly UpdateCheckPreference[] = ['on', 'off']
const DICTATION_ENGINES: readonly DictationEnginePreference[] = ['cloud', 'device']
const WEEKLY_RECAPS: readonly WeeklyRecapPreference[] = ['on', 'off']
const TUTOR_MODES: readonly TutorModePreference[] = ['on', 'off']

function readStoredChoice<T extends string>(filename: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = readFileSync(join(app.getPath('userData'), filename), 'utf8').trim()
    return allowed.find((choice) => choice === stored) ?? fallback
  } catch {
    return fallback
  }
}

function saveStoredChoice<T extends string>(filename: string, value: T, allowed: readonly T[], fallback: T): T {
  const safe = allowed.find((choice) => choice === value) ?? fallback
  try {
    writeFileSync(join(app.getPath('userData'), filename), safe)
  } catch {
    // A full disk shouldn't break the window: the choice just doesn't stick.
  }
  return safe
}

/** Hub window color scheme preference (`system`, `light`, or `dark`). */
export function readThemePreference(): ThemePreference {
  return readStoredChoice('theme', THEMES, 'system')
}

export function saveThemePreference(theme: ThemePreference): ThemePreference {
  return saveStoredChoice('theme', theme, THEMES, 'system')
}

/** Whether a brief screen-capture toast shows when Wiser reads a display. */
export function readCaptureCuePreference(): CaptureCuePreference {
  return readStoredChoice('capture-cue', CAPTURE_CUES, 'brief')
}

export function saveCaptureCuePreference(cue: CaptureCuePreference): CaptureCuePreference {
  return saveStoredChoice('capture-cue', cue, CAPTURE_CUES, 'brief')
}

/** The once-a-day reminder of something they saved; on until they turn it off. */
export function readMorningReminderPreference(): MorningReminderPreference {
  return readStoredChoice('morning-reminder', MORNING_REMINDERS, 'on')
}

export function saveMorningReminderPreference(value: MorningReminderPreference): MorningReminderPreference {
  return saveStoredChoice('morning-reminder', value, MORNING_REMINDERS, 'on')
}

/** Whether dictation writes Hindi and Hinglish as English; as spoken until they choose it. */
export function readDictationLanguagePreference(): DictationLanguagePreference {
  return readStoredChoice('dictation-language', DICTATION_LANGUAGES, 'as-spoken')
}

export function saveDictationLanguagePreference(value: DictationLanguagePreference): DictationLanguagePreference {
  return saveStoredChoice('dictation-language', value, DICTATION_LANGUAGES, 'as-spoken')
}

/** Whether excerpts of their recent dictations go with a question. Off until they choose it: dictations can be private. */
export function readDictationMemoryPreference(): DictationMemoryPreference {
  return readStoredChoice('dictation-memory', DICTATION_MEMORIES, 'off')
}

export function saveDictationMemoryPreference(value: DictationMemoryPreference): DictationMemoryPreference {
  return saveStoredChoice('dictation-memory', value, DICTATION_MEMORIES, 'off')
}

/** Whether Wiser can look through their past conversations (a summary of each is kept on its server). On until they turn it off. */
const HISTORY_KEEPS: readonly HistoryKeepPreference[] = ['forever', 'year', 'quarter']
/** How long each choice keeps the history, in ms (null: forever). */
export const HISTORY_KEEP_MS: Record<HistoryKeepPreference, number | null> = { forever: null, year: 365 * 86_400_000, quarter: 91 * 86_400_000 }

/** How long the history on this Mac is kept. Forever unless they choose less. */
export function readHistoryKeepPreference(): HistoryKeepPreference {
  return readStoredChoice('history-keep', HISTORY_KEEPS, 'forever')
}

export function saveHistoryKeepPreference(value: HistoryKeepPreference): HistoryKeepPreference {
  return saveStoredChoice('history-keep', value, HISTORY_KEEPS, 'forever')
}

export function readConversationMemoryPreference(): ConversationMemoryPreference {
  return readStoredChoice('conversation-memory', CONVERSATION_MEMORIES, 'on')
}

export function saveConversationMemoryPreference(value: ConversationMemoryPreference): ConversationMemoryPreference {
  return saveStoredChoice('conversation-memory', value, CONVERSATION_MEMORIES, 'on')
}

/** Whether the recording of each dictation is kept for playback. Off until they choose it: a recording is their voice, and unlike text it cannot have secrets masked. */
export function readDictationRecordingsPreference(): DictationRecordingsPreference {
  return readStoredChoice('dictation-recordings', DICTATION_RECORDINGS, 'off')
}

export function saveDictationRecordingsPreference(value: DictationRecordingsPreference): DictationRecordingsPreference {
  return saveStoredChoice('dictation-recordings', value, DICTATION_RECORDINGS, 'off')
}

/**
 * Where dictation is heard: in the cloud, streamed as they speak, unless they choose this Mac (offline, slower).
 * WISER_ZERO_CLOUD=true keeps it on this Mac whatever is chosen, for a build that must never send speech anywhere.
 */
export function readDictationEnginePreference(): DictationEnginePreference {
  if (process.env.WISER_ZERO_CLOUD === 'true') return 'device'
  return readStoredChoice('dictation-engine', DICTATION_ENGINES, 'cloud')
}

export function saveDictationEnginePreference(value: DictationEnginePreference): DictationEnginePreference {
  return saveStoredChoice('dictation-engine', value, DICTATION_ENGINES, 'cloud')
}

/** Whether Wiser asks GitHub once in a while if a newer version is out. On unless they switch it off. */
export function readUpdateCheckPreference(): UpdateCheckPreference {
  return readStoredChoice('update-check', UPDATE_CHECKS, 'on')
}

export function saveUpdateCheckPreference(value: UpdateCheckPreference): UpdateCheckPreference {
  return saveStoredChoice('update-check', value, UPDATE_CHECKS, 'on')
}

/** Whether a quiet notification looks back on what they kept, once a week. On unless they switch it off. */
export function readWeeklyRecapPreference(): WeeklyRecapPreference {
  return readStoredChoice('weekly-recap', WEEKLY_RECAPS, 'on')
}

export function saveWeeklyRecapPreference(value: WeeklyRecapPreference): WeeklyRecapPreference {
  return saveStoredChoice('weekly-recap', value, WEEKLY_RECAPS, 'on')
}

/** The languages they speak, most used first: what dictation and spoken questions listen for. English and Hinglish until they choose. */
export function readSpokenLanguages(): string[] {
  try {
    return normalizeSpokenLanguages(readFileSync(join(app.getPath('userData'), 'spoken-languages'), 'utf8'))
  } catch {
    return normalizeSpokenLanguages(null)
  }
}

/** Names, products and jargon they want spelled right when they dictate, one per line in a file on this Mac. */
export function readCustomWords(): string[] {
  try {
    return normalizeCustomWords(readFileSync(join(app.getPath('userData'), 'custom-words'), 'utf8'))
  } catch {
    return []
  }
}

export function saveCustomWords(value: unknown): string[] {
  const safe = normalizeCustomWords(value)
  try {
    writeFileSync(join(app.getPath('userData'), 'custom-words'), safe.join('\n'))
  } catch {
    // A full disk shouldn't break the window: the words just don't stick.
  }
  return safe
}

/** Their spoken shortcuts: a phrase and the text written instead, in a file on this Mac. */
export function readSpokenShortcuts(): SpokenShortcut[] {
  try {
    return normalizeSpokenShortcuts(JSON.parse(readFileSync(join(app.getPath('userData'), 'spoken-shortcuts.json'), 'utf8')))
  } catch {
    return []
  }
}

export function saveSpokenShortcuts(value: unknown): SpokenShortcut[] {
  const safe = normalizeSpokenShortcuts(value)
  try {
    writeFileSync(join(app.getPath('userData'), 'spoken-shortcuts.json'), JSON.stringify(safe, null, 2))
  } catch {
    // A full disk shouldn't break the window: the shortcuts just don't stick.
  }
  return safe
}

export function saveSpokenLanguages(value: unknown): string[] {
  const safe = normalizeSpokenLanguages(value)
  try {
    writeFileSync(join(app.getPath('userData'), 'spoken-languages'), safe.join(','))
  } catch {
    // A full disk shouldn't break the window: the choice just doesn't stick.
  }
  return safe
}

/** Guided Mastery / Tutor mode: gives hints and asks check questions instead of dumping full solutions. */
export function readTutorModePreference(): TutorModePreference {
  return readStoredChoice('tutor-mode', TUTOR_MODES, 'off')
}

export function saveTutorModePreference(mode: TutorModePreference): TutorModePreference {
  return saveStoredChoice('tutor-mode', mode, TUTOR_MODES, 'off')
}
