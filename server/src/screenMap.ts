import type { StoredScreenMap } from './screenStore'

/**
 * The screen map (built on the Mac, src/main/screenMap.ts): everything on the screen a person could name, numbered,
 * each with exactly where it is. The model is given the list and names a thing by its number; the box used to mark
 * or press it is the measured one, looked up here. A small model reads a list and picks "#12" reliably; it does not
 * reliably estimate where #12 is from a downscaled picture, which is what made marks land beside things.
 */

/** As many as the app sends at most (MAX_SCREEN_MAP_ITEMS); more is a malformed upload. */
const MAX_MAP_ITEMS = 400
/** A thing's name as the map gives it, at most (the app sends 160). */
const MAX_ITEM_NAME = 160
/** The list as text, at most: about 6,000 tokens. */
const MAX_MAP_TEXT = 24_000
/** How long a question waits for the map of its capture, which is built while they speak. */
export const SCREEN_MAP_WAIT_MS = 1_500
/** After a step, the screen is read again: the map of that new screen follows its screenshot. */
export const SCREEN_MAP_LOOK_AGAIN_WAIT_MS = 2_500

/** What the list is: said once, with the list, so the model knows the numbers are measurements and how to use them. */
export const SCREEN_MAP_INTRO =
  'Everything on their screen that their Mac could name, numbered in reading order, each with where its middle is (% across, % down the screenshot). The Mac measured these, so they are exact. To mark or click something in this list, give its number (item, or [[circle #12|label]] in your words) instead of a box; give a box only for something that is not in the list.'

type Box = StoredScreenMap['items'][number]['box']

/** The app's upload, checked: numbered boxes in fractions of the screenshot, and the list as text. */
export function parseScreenMapUpload(value: unknown): Omit<StoredScreenMap, 'savedAtMs'> | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  if (typeof input['text'] !== 'string' || !input['text'].trim() || !Array.isArray(input['items'])) return null
  const items = (input['items'] as unknown[]).slice(0, MAX_MAP_ITEMS).flatMap((raw) => {
    const item = raw as Record<string, unknown> | null
    const id = item?.['id']
    const box = parseFractionBox(item?.['box'])
    const name = typeof item?.['name'] === 'string' ? item['name'].slice(0, MAX_ITEM_NAME) : ''
    return typeof id === 'number' && Number.isInteger(id) && id > 0 && box ? [{ id, box, ...(name ? { name } : {}) }] : []
  })
  if (!items.length) return null
  return { items, text: input['text'].slice(0, MAX_MAP_TEXT) }
}

/** The measured box of thing #id on the current map, or null when there is no map or no such number. */
export function boxOfItem(map: Pick<StoredScreenMap, 'items'> | null, id: unknown): Box | null {
  const wanted = typeof id === 'string' ? Number(id.replace(/^#/, '')) : id
  if (!map || typeof wanted !== 'number' || !Number.isInteger(wanted)) return null
  return map.items.find((item) => item.id === wanted)?.box ?? null
}

/** What thing #id is called on the current map: the words to say and log when the model gave only its number. */
export function nameOfItem(map: Pick<StoredScreenMap, 'items'> | null, id: unknown): string | null {
  const wanted = typeof id === 'string' ? Number(id.replace(/^#/, '')) : id
  if (!map || typeof wanted !== 'number') return null
  return map.items.find((item) => item.id === wanted)?.name ?? null
}

function parseFractionBox(value: unknown): Box | null {
  const box = value as Record<string, unknown> | null
  if (!box) return null
  const [top, left, bottom, right] = [box['top'], box['left'], box['bottom'], box['right']]
  if (![top, left, bottom, right].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return null
  return (bottom as number) > (top as number) && (right as number) > (left as number)
    ? { top: top as number, left: left as number, bottom: bottom as number, right: right as number }
    : null
}
