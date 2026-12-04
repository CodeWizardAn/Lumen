import type { DictationRecordingsPreference } from './ipc'

/**
 * The recording of a dictation, only if they switched on "Keep a recording of each dictation" in Settings. It is
 * their voice, and unlike the words it cannot have secrets masked, so the default is to keep none: the one place
 * a dictation's audio can reach the history is through this.
 */
export function recordingToKeep<T>(preference: DictationRecordingsPreference, recording: T | undefined): T | undefined {
  return preference === 'on' ? recording : undefined
}
