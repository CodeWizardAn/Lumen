import type { BuddyId } from '../shared/ipc'
import bunnySticker from './stickers/bunny.webp?inline'
import capybaraSticker from './stickers/capybara.webp?inline'
import catSticker from './stickers/cat.webp?inline'
import pandaSticker from './stickers/panda.webp?inline'
import pigSticker from './stickers/pig.webp?inline'

/**
 * The five buddies the user can pick as their Wiser, as die-cut stickers
 * (cut from src/avatars with a white keyline). Each has a name, a one-line
 * personality and a ribbon color that tints the board once it's chosen.
 */

export interface Buddy {
  id: BuddyId
  name: string
  line: string
  sticker: string
  /** The ribbon: fills and lit marks. */
  color: string
  /** A pale wash of the ribbon for the board behind it. */
  wash: string
}

export const BUDDIES: Buddy[] = [
  { id: 'cat', name: 'Peach', line: 'Curious about everything on your screen.', sticker: catSticker, color: '#ec8a3c', wash: '#fbeee3' },
  { id: 'bunny', name: 'Hop', line: 'Quick ears. Types as fast as you talk.', sticker: bunnySticker, color: '#5b7cf0', wash: '#e9eefd' },
  { id: 'panda', name: 'Bao', line: 'Reads stack traces for fun.', sticker: pandaSticker, color: '#2c2c2e', wash: '#eceef1' },
  { id: 'pig', name: 'Momo', line: 'Turns any mess into a tidy list.', sticker: pigSticker, color: '#e8587e', wash: '#fbe9ef' },
  { id: 'capybara', name: 'Kapi', line: 'Never in a hurry. Somehow always on time.', sticker: capybaraSticker, color: '#a8683f', wash: '#f4ece6' }
]

export function buddyById(id: BuddyId | null): Buddy | undefined {
  return BUDDIES.find((buddy) => buddy.id === id)
}

/** The board takes on the buddy's colors. */
export function applyBuddyColors(buddy: Buddy | undefined): void {
  const root = document.documentElement
  root.style.setProperty('--buddy', buddy?.color ?? '#1d1d1f')
  root.style.setProperty('--buddy-wash', buddy?.wash ?? '#eef0f4')
}

/**
 * Hotkeys as Mac keycaps: "⌃ Control + ⌥ Option" → two keys, symbol over word.
 * Labels come from the main process (platform-specific), never from the user.
 */
export function keycapsHtml(label: string): string {
  return label
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const symbol = /[⌃⌥⌘⇧]/.exec(part)?.[0]
      const word = part.replace(/[⌃⌥⌘⇧]/, '').replace(/\s+/g, ' ').trim().toLowerCase()
      return `<span class="key${word.length > 8 ? ' key--wide' : ''}">${symbol ? `<span class="key__symbol">${symbol}</span>` : ''}<span class="key__word">${word}</span></span>`
    })
    .join('<span class="key-plus" aria-hidden="true">+</span>')
}
