/**
 * Wiser's English speaking voices, the one list the tray, Settings and the saved choice all read. The names
 * match the server's (server/src/index.ts, ENGLISH_VOICES), which knows who voices each. They are
 * the English voices the user picked by ear in Deepgram's playground (2 Dec 2026), all Aura-2: one voice provider,
 * streamed uncompressed. Hindi and Hinglish answers are spoken by a Deepgram Hindi voice whichever is picked.
 */
export const ENGLISH_VOICES = [
  { name: 'odysseus', label: 'Odysseus' },
  { name: 'aries', label: 'Aries' },
  { name: 'hermes', label: 'Hermes' },
  { name: 'luna', label: 'Luna' },
  { name: 'phoebe', label: 'Phoebe' }
] as const

export type EnglishVoiceName = (typeof ENGLISH_VOICES)[number]['name']

/** Voices Wiser had before, and the one each saved choice now means. */
export const RETIRED_VOICES: Record<string, EnglishVoiceName> = {
  orion: 'odysseus',
  iris: 'luna',
  chris: 'odysseus',
  mike: 'odysseus',
  serafina: 'luna',
  miles: 'odysseus',
  hannah: 'luna',
  nikhil: 'odysseus',
  naveen: 'odysseus',
  drew: 'odysseus',
  anjali: 'luna',
  meena: 'luna',
  priya: 'luna'
}
