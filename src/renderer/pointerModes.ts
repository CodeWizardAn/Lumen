import type { OverlayPointerMode } from '../shared/ipc'

/**
 * More than one part of the overlay can want the mouse: the answer cards, and the button that clears Wiser's marks.
 * Each says what it needs here and the overlay asks for the most any of them needs, so one handing the mouse back
 * never takes it from the other. pass-through < watch (hear where the pointer is) < interactive (take the click).
 */
const RANK: Record<OverlayPointerMode, number> = { 'pass-through': 0, watch: 1, interactive: 2 }
const wanted = new Map<string, OverlayPointerMode>()
let lastSent: OverlayPointerMode | null = null

export function setPointerModeFor(source: string, mode: OverlayPointerMode): void {
  wanted.set(source, mode)
  let strongest: OverlayPointerMode = 'pass-through'
  for (const each of wanted.values()) if (RANK[each] > RANK[strongest]) strongest = each
  // The cards re-send their mode after every change; the window is only told when the answer changes.
  if (strongest === lastSent && source !== 'cards') return
  lastSent = strongest
  window.wiser?.setPointerMode(strongest)
}
