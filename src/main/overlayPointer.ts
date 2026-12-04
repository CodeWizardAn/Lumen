import type { OverlayPointerMode } from '../shared/ipc'

/**
 * What an overlay window should do with the mouse when one of its answer cards reports where the pointer is.
 * Cards let clicks through except while the pointer is over one (`interactive`), but while the pen is armed (the keys
 * are held and the person is drawing a ring) the overlay has the whole mouse until the pen is put away: a card saying
 * "pass through" or "watch" at that moment used to hand the mouse back to the app underneath, and the stroke was never
 * drawn, so the question went out without a ring. Null: leave the mouse as it is.
 */
export function mouseCatchingFor(pointerMode: OverlayPointerMode, isPenArmed: boolean): { ignore: boolean; forward: boolean } | null {
  if (isPenArmed) return null
  if (pointerMode === 'interactive') return { ignore: false, forward: false }
  return { ignore: true, forward: pointerMode === 'watch' }
}
