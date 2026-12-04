/**
 * The card Wiser shows next to the cursor: whatever shape the answer needs.
 * The model picks the kind and fills it in through the show_card tool, in the
 * same response as its spoken answer:
 *
 *   steps  worked solution (math, physics, a fix), with the final answer
 *   table  rows and columns pulled from the screen or made to compare things
 *   chart  numbers on screen as bars, a line or a pie
 *   draft  text written for them (a reply, an email, a summary) to insert
 *   diff   a change to text or code on screen, before and after, to apply
 *   notes  key points and flashcards (revision notes, a summary to keep)
 *
 * Text fields may use $...$ / $$...$$ for math and `backticks` for code.
 */

import type { VisualCard } from './visuals'

/** Where an answer's facts came from (wikipedia.ts), shown as a line at the bottom of its card. */
export interface CardReference {
  site: string
  title: string
  url: string
  licence?: string
}

export type AnswerCard =
  | { kind: 'steps'; title: string; steps: string[]; answer: string | null }
  | { kind: 'table'; title: string; columns: string[]; rows: string[][] }
  | { kind: 'chart'; title: string; chartType: 'bar' | 'line' | 'pie'; labels: string[]; series: Array<{ name: string; values: number[] }>; unit: string | null }
  | { kind: 'draft'; title: string; text: string }
  | { kind: 'diff'; title: string; before: string; after: string }
  | { kind: 'notes'; title: string; points: string[]; flashcards: Array<{ front: string; back: string }> }
  /** From propose_plan, not show_card: the steps of a task, for them to approve (Go) before any is done. */
  | { kind: 'plan'; title: string; steps: string[]; state: 'proposed'; done: number }
  /** Made by Wiser, not show_card: a looked-up answer's words, when it made no card of its own to carry its source. */
  | { kind: 'reply'; title: string; text: string }
  /** From show_visual: a picture that explains (server/src/visuals.ts). */
  | VisualCard

const LIMITS = { steps: 8, columns: 8, rows: 60, labels: 24, series: 4, points: 12, flashcards: 12, textLength: 6000 }

/** The show_card tool's parameters: one flat object, with the fields each kind uses. */
export const SHOW_CARD_PARAMETERS = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['steps', 'table', 'chart', 'draft', 'diff', 'notes'] },
    title: { type: 'string', description: 'A few words.' },
    steps: { type: 'array', items: { type: 'string' }, description: 'steps: 2-6 short steps, what to do and why.' },
    answer: { type: 'string', description: 'steps: the final result on its own, e.g. "$x = 3$" or "50 m" (shown highlighted). Always fill it when there is one.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'table: column headings.' },
    rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'table: one array of cells per row.' },
    chart_type: { type: 'string', enum: ['bar', 'line', 'pie'], description: 'chart.' },
    labels: { type: 'array', items: { type: 'string' }, description: 'chart: category or x-axis labels.' },
    series: {
      type: 'array',
      items: { type: 'object', properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } }, required: ['name', 'values'] },
      description: 'chart: one or more series, one value per label.'
    },
    unit: { type: 'string', description: 'chart: unit of the values, e.g. "%" or "₹ cr".' },
    text: { type: 'string', description: 'draft: the full text, plain, ready to insert.' },
    before: { type: 'string', description: 'diff: the existing text or code, exactly as on screen.' },
    after: { type: 'string', description: 'diff: the changed version.' },
    points: { type: 'array', items: { type: 'string' }, description: 'notes: key points, one line each.' },
    flashcards: {
      type: 'array',
      items: { type: 'object', properties: { front: { type: 'string' }, back: { type: 'string' } }, required: ['front', 'back'] },
      description: 'notes: optional question/answer cards for revision.'
    }
  },
  required: ['kind', 'title']
}

/** The tool's arguments as a card, or null if they don't make one. */
export function toAnswerCard(args: Record<string, unknown>): AnswerCard | null {
  const title = text(args['title'], 120) ?? ''
  switch (args['kind']) {
    case 'steps': {
      const steps = textList(args['steps'], LIMITS.steps)
      return steps.length ? { kind: 'steps', title, steps, answer: text(args['answer'], 400) } : null
    }
    case 'table': {
      const columns = textList(args['columns'], LIMITS.columns)
      const rows = Array.isArray(args['rows'])
        ? args['rows']
            .filter(Array.isArray)
            .slice(0, LIMITS.rows)
            .map((row: unknown[]) => row.slice(0, Math.max(columns.length, 1)).map((cell) => (cell === null || cell === undefined ? '' : String(cell).slice(0, 300))))
        : []
      return columns.length && rows.length ? { kind: 'table', title, columns, rows } : null
    }
    case 'chart': {
      const labels = textList(args['labels'], LIMITS.labels)
      const series = (Array.isArray(args['series']) ? args['series'] : [])
        .slice(0, LIMITS.series)
        .map((entry: unknown) => {
          const { name, values } = (entry ?? {}) as { name?: unknown; values?: unknown }
          const numbers = Array.isArray(values) ? values.slice(0, labels.length).map(Number) : []
          return { name: text(name, 60) ?? '', values: numbers }
        })
        .filter((entry) => entry.values.length === labels.length && entry.values.every(Number.isFinite))
      const chartType = args['chart_type'] === 'line' || args['chart_type'] === 'pie' ? args['chart_type'] : 'bar'
      if (!labels.length || !series.length) return null
      // A pie shows one series of parts; more would be unreadable.
      return { kind: 'chart', title, chartType, labels, series: chartType === 'pie' ? series.slice(0, 1) : series, unit: text(args['unit'], 20) }
    }
    case 'draft': {
      const draft = text(args['text'], LIMITS.textLength)
      return draft ? { kind: 'draft', title, text: draft } : null
    }
    case 'diff': {
      const before = text(args['before'], LIMITS.textLength)
      const after = typeof args['after'] === 'string' ? args['after'].slice(0, LIMITS.textLength) : null
      return before && after !== null && after !== before ? { kind: 'diff', title, before, after } : null
    }
    case 'notes': {
      const points = textList(args['points'], LIMITS.points)
      const flashcards = (Array.isArray(args['flashcards']) ? args['flashcards'] : [])
        .map((entry: unknown) => {
          const { front, back } = (entry ?? {}) as { front?: unknown; back?: unknown }
          return { front: text(front, 300), back: text(back, 600) }
        })
        .filter((card): card is { front: string; back: string } => Boolean(card.front && card.back))
        .slice(0, LIMITS.flashcards)
      return points.length || flashcards.length ? { kind: 'notes', title, points, flashcards } : null
    }
    default:
      return null
  }
}

/**
 * Models often write LaTeX with single backslashes inside JSON strings, and
 * JSON reads "\frac" as form feed + "rac", "\times" as tab + "imes". A JSON
 * escape letter followed by more letters is LaTeX, so double its backslash.
 */
export function repairLatexEscapes(json: string): string {
  return json.replace(/(?<!\\)\\([bfnrt])(?=[a-zA-Z])/g, '\\\\$1')
}

function text(value: unknown, maxLength: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : null
}

function textList(value: unknown, maxItems: number): string[] {
  return Array.isArray(value) ? value.map((item) => text(item, 600)).filter((item): item is string => item !== null).slice(0, maxItems) : []
}
