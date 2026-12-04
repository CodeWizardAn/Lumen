/**
 * Keys as the small caps people read them in: "cmd+shift+." becomes ⌘ ⇧ . on a Mac, and Ctrl Shift . elsewhere.
 * Used for the "Pressed …" steps in the history and for the shortcuts beside it.
 */

const MAC_NAMES: Record<string, string> = {
  cmd: '⌘',
  command: '⌘',
  meta: '⌘',
  shift: '⇧',
  alt: '⌥',
  option: '⌥',
  opt: '⌥',
  ctrl: '⌃',
  control: '⌃',
  enter: '↵',
  return: '↵',
  esc: 'Esc',
  escape: 'Esc',
  tab: '⇥',
  space: 'Space',
  delete: '⌫',
  backspace: '⌫',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→'
}

const OTHER_NAMES: Record<string, string> = {
  cmd: 'Ctrl',
  command: 'Ctrl',
  meta: 'Win',
  shift: 'Shift',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  enter: 'Enter',
  return: 'Enter',
  esc: 'Esc',
  escape: 'Esc',
  tab: 'Tab',
  space: 'Space',
  delete: 'Del',
  backspace: 'Backspace',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→'
}

/** "cmd+shift+." → ["⌘", "⇧", "."]. A "+" that is itself the key ("cmd++") stays. */
export function keyCombo(keys: string, mac: boolean): string[] {
  const names = mac ? MAC_NAMES : OTHER_NAMES
  return keys
    .trim()
    .split(/\+(?=.)/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => names[part.toLowerCase()] ?? (part.length === 1 ? part.toUpperCase() : part[0]!.toUpperCase() + part.slice(1)))
}

/** A shortcut as the settings write it ("⌃ Control + ⌥ Option", "Double-tap right ⌥ Option") in caps, with a word before them if there is one. */
export function shortcutCaps(shortcut: string): { hint: string | null; keys: string[] } {
  let rest = shortcut.trim()
  let hint: string | null = null
  const lead = /^(Hold|Double-tap)\s+/i.exec(rest)
  if (lead) {
    hint = lead[1]![0]!.toUpperCase() + lead[1]!.slice(1).toLowerCase()
    rest = rest.slice(lead[0].length)
  }
  const keys = rest
    .split(/\s+\+\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    // "⌥ Option" is the symbol with its name: the symbol alone fits a cap, and "right ⌥ Option" keeps its "right".
    .map((part) => part.replace(/^((?:right|left)\s+)?([⌃⌥⇧⌘])\s+[A-Za-z]+$/, '$1$2'))
  return { hint, keys }
}
