import type { AnswerCard, BuddyId, TourKeys, WiserTourBridge } from '../src/shared/ipc'
import shell from '../src/renderer/tour.html?raw'
import '../src/renderer/tour.css'

/**
 * The real tour (src/renderer/tour.ts) in a browser, with a stand-in for the main process. `preview.card('chart')`
 * plays "Wiser showed a card", the way the app tells the tour. Open it at /tour.html (`npm run preview:ui`).
 * `?buddy=cat`.
 */

const params = new URLSearchParams(location.search)
const listeners = new Set<(cardKind: AnswerCard['kind']) => void>()
const keys: TourKeys = { ask: '⌃ Control + ⌥ Option', dictate: 'right ⌥ Option', handsFree: 'Double-tap right ⌥ Option', silent: '⌃ Control + ⇧ Shift + Space' }

const bridge: WiserTourBridge = {
  getBuddy: async () => ((params.get('buddy') as BuddyId | null) ?? 'cat'),
  onCardShown: (listener) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  getKeys: async () => keys,
  close: () => console.log('close')
}
;(window as unknown as { wiserTour: WiserTourBridge }).wiserTour = bridge
;(window as unknown as { preview: unknown }).preview = { card: (kind: AnswerCard['kind']) => listeners.forEach((listener) => listener(kind)) }

const parsed = new DOMParser().parseFromString(shell, 'text/html')
document.body.replaceChildren(...Array.from(parsed.body.children).filter((node) => node.tagName !== 'SCRIPT'))
await import('../src/renderer/tour')
