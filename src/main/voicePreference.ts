import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

import { ENGLISH_VOICES, RETIRED_VOICES, type EnglishVoiceName } from '../shared/voices'

export { ENGLISH_VOICES }
export type EnglishVoice = EnglishVoiceName

/** Deepgram Aura-2 Odysseus, the user's pick (2 Dec 2026); Hindi and Hinglish answers get a Hindi voice anyway. */
const DEFAULT_VOICE: EnglishVoice = 'odysseus'

function preferencePath(): string {
  return join(app.getPath('userData'), 'voice')
}

export function readVoicePreference(): EnglishVoice {
  try {
    const storedVoice = readFileSync(preferencePath(), 'utf8').trim()
    // A voice Wiser no longer has reads as the one that replaced it.
    const current = RETIRED_VOICES[storedVoice] ?? storedVoice
    return ENGLISH_VOICES.find((voice) => voice.name === current)?.name ?? DEFAULT_VOICE
  } catch {
    return DEFAULT_VOICE
  }
}

/** Only a voice Wiser has is ever written; anything else is the default. Returns what was kept. */
export function saveVoicePreference(voice: EnglishVoice): EnglishVoice {
  const safe = ENGLISH_VOICES.find((choice) => choice.name === voice)?.name ?? DEFAULT_VOICE
  writeFileSync(preferencePath(), safe)
  return safe
}
