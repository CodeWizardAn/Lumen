import type { ScreenAction, TypedTextKind } from './screenMarksChannel'

/**
 * What Wiser did, in a few words, for the history. Never what it typed or where a file is: a click is named by
 * the button it pressed, a typed text by its length, a page by its site, an app by its name.
 */

/** Said of a step that is happening ("Clicking …", on the companion's caption) or that happened (for the history). */
export type StepTense = 'doing' | 'done'

/** The verb for a step, in either tense: one wording for the caption and the history. */
const VERBS = {
  click: ['Clicking', 'Clicked'],
  'double-click': ['Double-clicking', 'Double-clicked'],
  open: ['Opening', 'Opened'],
  switch: ['Switching', 'Switched'],
  press: ['Pressing', 'Pressed'],
  select: ['Selecting', 'Selected'],
  plan: ['Planning', 'Planned'],
  scroll: ['Scrolling', 'Scrolled'],
  write: ['Writing', 'Wrote'],
  change: ['Changing', 'Changed'],
  type: ['Typing', 'Typed']
} as const

function verb(name: keyof typeof VERBS, tense: StepTense): string {
  return VERBS[name][tense === 'doing' ? 0 : 1]
}

export function describeAction(action: ScreenAction, tense: StepTense = 'done'): string {
  switch (action.kind) {
    case 'click': {
      const clicked = verb(action.double ? 'double-click' : 'click', tense)
      return action.label ? `${clicked} "${action.label.slice(0, 60)}"` : `${clicked} on screen`
    }
    case 'open-url':
      return `${verb('open', tense)} ${siteOf(action.url)}`
    case 'switch-tab':
      return `${verb('switch', tense)} to the ${action.text.slice(0, 40)} tab`
    case 'press-in-page':
      return `${verb('press', tense)} "${action.text.slice(0, 60)}" on the page`
    case 'press-control':
      return `${verb('press', tense)} "${action.text.slice(0, 60)}" in the app`
    case 'press-on-screen':
      return `${verb('press', tense)} "${action.text.slice(0, 60)}" on screen`
    case 'select':
      return `${verb('select', tense)} text`
    case 'keys':
      return `${verb('press', tense)} ${action.keys.slice(0, 30)}`
    case 'organize-folder':
      return `${verb('plan', tense)} a tidy of ${action.folder}`
    case 'open-app':
      return `${verb('open', tense)} ${action.name.slice(0, 40)}`
    case 'scroll':
      return `${verb('scroll', tense)} ${action.direction}`
    case 'new-tab':
      return action.url ? `${verb('open', tense)} new tab to ${siteOf(action.url)}` : `${verb('open', tense)} a new tab`
  }
}

export function describeTyping(kind: TypedTextKind | undefined, characters: number, tense: StepTense = 'done'): string {
  // While it happens, how much is beside the point; afterwards the length is what the history keeps.
  if (tense === 'doing') return kind === 'code' ? 'Writing the code' : kind === 'replace' ? 'Changing the text' : 'Typing'
  const count = `${characters} character${characters === 1 ? '' : 's'}`
  if (kind === 'code') return `${verb('write', tense)} ${count} of code`
  if (kind === 'replace') return `${verb('change', tense)} text (${count})`
  return `${verb('type', tense)} ${count}`
}

/** "github.com" from a link; "a page" when it can't tell. */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'a page'
  } catch {
    return 'a page'
  }
}
