import { keyCombo } from './keycaps'

/**
 * What Wiser did on the screen is kept as one short line per step ("Opened Sheets", `Clicked "Share"`; see
 * src/main/activityLabels.ts). The history draws those as a timeline, so each line is read back into a kind,
 * a verb and what it was done to.
 */

export type StepKind = 'click' | 'site' | 'app' | 'select' | 'keys' | 'type' | 'code' | 'edit' | 'folder' | 'other'

export interface Step {
  kind: StepKind
  /** What was done: "Clicked", "Typed", "Pressed". */
  verb: string
  /** What it was done to: the button, the app, the site, "38 characters". */
  object?: string
  /** Something to say quietly after it: "of code", "24 characters". */
  detail?: string
  /** A key combination, as caps. */
  keys?: string[]
}

const SITE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i

export function parseStep(line: string, mac = true): Step {
  const text = line.trim()
  let match: RegExpExecArray | null

  if ((match = /^(Double-clicked|Clicked) "(.*)"$/.exec(text))) return { kind: 'click', verb: match[1]!, object: match[2]! }
  if ((match = /^Opened (.+)$/.exec(text))) return { kind: SITE.test(match[1]!) ? 'site' : 'app', verb: 'Opened', object: match[1]! }
  if (text === 'Selected text') return { kind: 'select', verb: 'Selected text' }
  if ((match = /^Pressed (.+)$/.exec(text))) return { kind: 'keys', verb: 'Pressed', keys: keyCombo(match[1]!, mac) }
  if ((match = /^Planned a tidy of (.+)$/.exec(text))) return { kind: 'folder', verb: 'Planned a tidy of', object: match[1]! }
  if ((match = /^Wrote (\d+ characters?) of code$/.exec(text))) return { kind: 'code', verb: 'Wrote', object: match[1]!, detail: 'of code' }
  if ((match = /^Changed text \((.+)\)$/.exec(text))) return { kind: 'edit', verb: 'Changed text', detail: match[1]! }
  if ((match = /^Typed (.+)$/.exec(text))) return { kind: 'type', verb: 'Typed', object: match[1]! }

  return { kind: 'other', verb: text }
}
