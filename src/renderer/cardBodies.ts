import katex from 'katex'
import 'katex/dist/katex.min.css'
import type { AnswerCard, CardAction } from '../shared/ipc'
import { CARD_KIND_NAMES } from '../shared/activity'
import { linkSite, SCRAP_CATEGORY_META } from '../shared/scraps'
import { voicePill } from './voicePill'
import { CHART_HEIGHT, CHART_WIDTH, renderChartSvg, SERIES_COLORS } from './cardChart'
import { hasPicture, renderVisualBody, visualAsPng, type LiveCardBody } from './visualCard'

/**
 * What each kind of answer card shows, and what its buttons hand to the main
 * process. Every piece of model text goes through renderRichText (escaped,
 * with KaTeX math and `code`); no other markup is ever trusted.
 */

export interface CardButton {
  label: string
  icon: keyof typeof ICONS
  isPrimary?: boolean
  action: () => CardAction | Promise<CardAction>
}

/** How each kind of card introduces itself: its name, its icon, and the hue of its tone. */
export const KIND_LOOKS: Record<AnswerCard['kind'], { label: string; icon: keyof typeof ICONS; hue: number }> = {
  steps: { label: CARD_KIND_NAMES.steps, icon: 'steps', hue: 300 },
  plan: { label: CARD_KIND_NAMES.plan, icon: 'plan', hue: 330 },
  scene: { label: CARD_KIND_NAMES.scene, icon: 'scene', hue: 0 },
  diff: { label: CARD_KIND_NAMES.diff, icon: 'diff', hue: 40 },
  notes: { label: CARD_KIND_NAMES.notes, icon: 'notes', hue: 80 },
  organize: { label: CARD_KIND_NAMES.organize, icon: 'organize', hue: 115 },
  chart: { label: CARD_KIND_NAMES.chart, icon: 'chart', hue: 155 },
  table: { label: CARD_KIND_NAMES.table, icon: 'table', hue: 190 },
  diagram: { label: CARD_KIND_NAMES.diagram, icon: 'diagram', hue: 215 },
  draft: { label: CARD_KIND_NAMES.draft, icon: 'draft', hue: 245 },
  reply: { label: CARD_KIND_NAMES.reply, icon: 'reply', hue: 272 },
  scrap: { label: CARD_KIND_NAMES.scrap, icon: 'scrap', hue: 75 }
}

/** Line icons from Lucide (ISC license), drawn on a 24 grid with currentColor. */
export const ICONS = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  insert: '<path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/>',
  apply: '<path d="M20 6 9 17l-5-5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  camera: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
  stop: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
  steps: '<path d="M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2"/>',
  table: '<path d="M3 9h18"/><path d="M9 3v18"/><rect x="3" y="3" width="18" height="18" rx="2"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  draft: '<path d="M13 21h8"/><path d="m15 5 4 4"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  diff: '<circle cx="5" cy="6" r="3"/><path d="M12 6h5a2 2 0 0 1 2 2v7"/><path d="m15 9-3-3 3-3"/><circle cx="19" cy="18" r="3"/><path d="M12 18H7a2 2 0 0 1-2-2V9"/><path d="m9 15 3 3-3 3"/>',
  notes: '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
  reply: '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
  organize: '<path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"/><path d="M2 13h10"/><path d="m9 16 3-3-3-3"/>',
  plan: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
  diagram: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
  scene: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  prev: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  replay: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  scrap: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  link: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'
}

export function icon(name: keyof typeof ICONS, size = 16, strokeWidth = 2): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
}

/** The card's content; parts with `reveal` appear one after another. */
export function renderCardBody(card: AnswerCard): HTMLElement {
  switch (card.kind) {
    case 'steps':
      return stepsBody(card)
    case 'table':
      return tableBody(card)
    case 'chart':
      return chartBody(card)
    case 'draft':
      return element('div', 'card-draft reveal', renderRichText(card.text))
    case 'diff':
      return diffBody(card)
    case 'notes':
      return notesBody(card)
    case 'reply':
      return element('div', 'card-draft reveal', renderRichText(card.text))
    case 'organize':
      return organizeBody(card)
    case 'plan':
      return planBody(card)
    case 'diagram':
    case 'scene':
      return renderVisualBody(card)
    case 'scrap':
      return scrapBody(card)
  }
}

/** `body`: the card's rendered body, for buttons that take what it drew (a picture). */
export function cardButtons(card: AnswerCard, body: Element | null = null): CardButton[] {
  const fileStem = slug(card.title) || card.kind
  switch (card.kind) {
    case 'steps':
      return [{ label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: stepsAsText(card) }) }]
    case 'table':
      return [
        // Tab-separated rows pasted at the cursor fill a spreadsheet's cells (Sheets, Excel, Numbers).
        { label: 'Paste into sheet', icon: 'insert', isPrimary: true, action: () => ({ kind: 'insert', text: tableAsTsv(card), paste: true }) },
        { label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: tableAsTsv(card), html: tableAsHtml(card) }) },
        { label: 'Export CSV', icon: 'download', action: () => ({ kind: 'save-file', fileName: `${fileStem}.csv`, text: tableAsCsv(card.columns, card.rows) }) }
      ]
    case 'chart':
      return [
        { label: 'Copy image', icon: 'image', isPrimary: true, action: async () => ({ kind: 'copy-image', pngDataUrl: await chartAsPng(card) }) },
        { label: 'Save PNG', icon: 'download', action: async () => ({ kind: 'save-file', fileName: `${fileStem}.png`, pngDataUrl: await chartAsPng(card) }) },
        {
          label: 'CSV',
          icon: 'table',
          action: () => ({
            kind: 'save-file',
            fileName: `${fileStem}.csv`,
            text: tableAsCsv(['', ...card.series.map((series) => series.name || card.unit || 'Value')], card.labels.map((label, index) => [label, ...card.series.map((series) => String(series.values[index]))]))
          })
        }
      ]
    case 'draft':
      return [
        { label: 'Insert here', icon: 'insert', isPrimary: true, action: () => ({ kind: 'insert', text: card.text }) },
        { label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: card.text }) }
      ]
    case 'diff':
      return [
        // Once made, the same change runs in reverse: Undo puts the old text back.
        card.applied
          ? {
              label: 'Undo change',
              icon: 'undo',
              isPrimary: true,
              action: () => ({ kind: 'apply', before: card.after, after: card.before, all: card.all, redraw: { ...card, applied: false }, inApp: card.source?.bundleId, inFile: card.file })
            }
          : {
              // From another app's window, the change is made there, wherever they are now (a saved file: on disk, no switching).
              label: card.source && !card.file ? `Apply in ${card.source.appName}` : 'Apply',
              icon: 'apply',
              isPrimary: true,
              action: () => ({ kind: 'apply', before: card.before, after: card.after, all: card.all, redraw: { ...card, applied: true }, inApp: card.source?.bundleId, inFile: card.file })
            },
        { label: 'Copy new', icon: 'copy', action: () => ({ kind: 'copy-text', text: card.after }) }
      ]
    case 'notes':
      return [
        { label: 'Copy', icon: 'copy', isPrimary: true, action: () => ({ kind: 'copy-text', text: notesAsMarkdown(card) }) },
        { label: 'Save .md', icon: 'download', action: () => ({ kind: 'save-file', fileName: `${fileStem}.md`, text: notesAsMarkdown(card) }) }
      ]
    case 'reply':
      // Waiting for an app: the one thing to do is go back to it.
      if (card.offersUpgrade) {
        return [{ label: 'Upgrade to Pro', icon: 'apply', isPrimary: true, action: () => ({ kind: 'upgrade' }) }]
      }
      if (card.switchTo) {
        const { appName, bundleId } = card.switchTo
        return [{ label: `Switch to ${appName}`, icon: 'insert', isPrimary: true, action: () => ({ kind: 'focus-app', bundleId }) }]
      }
      if (card.id?.startsWith('context-suggestion')) {
        return [
          { label: 'Inject (Tab)', icon: 'insert', isPrimary: true, action: () => ({ kind: 'inject-context' }) },
          { label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: card.text }) }
        ]
      }
      return [
        { label: 'Copy', icon: 'copy', isPrimary: true, action: () => ({ kind: 'copy-text', text: card.text }) },
        { label: 'Insert here', icon: 'insert', action: () => ({ kind: 'insert', text: card.text }) }
      ]
    case 'organize':
      if (card.state === 'plan' && card.fileCount > 0) {
        return [{ label: `Tidy ${card.fileCount} files`, icon: 'organize', isPrimary: true, action: () => ({ kind: 'organize-apply', planId: card.planId }) }]
      }
      return card.state === 'done' ? [{ label: 'Undo', icon: 'undo', action: () => ({ kind: 'organize-undo', planId: card.planId }) }] : []
    case 'plan':
      // Nothing happens until Go; while it runs, Stop (moving the mouse before a click stops it too).
      if (card.state === 'proposed') return [{ label: `Go: do ${card.steps.length} steps`, icon: 'apply', isPrimary: true, action: () => ({ kind: 'run-plan', card }) }]
      if (card.state === 'running') return [{ label: 'Stop', icon: 'stop', action: () => ({ kind: 'stop-plan' }) }]
      return [{ label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: card.steps.map((step, index) => `${index + 1}. ${step}`).join('\n') }) }]
    case 'diagram':
    case 'scene': {
      // Nothing to hand out until it's finished drawing.
      if (card.isLive || !hasPicture(card)) return []
      const buttons: CardButton[] = [
        { label: 'Copy image', icon: 'image', isPrimary: true, action: async () => ({ kind: 'copy-image', pngDataUrl: await visualAsPng(body, plain(card.title)) }) },
        { label: 'Save PNG', icon: 'download', action: async () => ({ kind: 'save-file', fileName: `${fileStem}.png`, pngDataUrl: await visualAsPng(body, plain(card.title)) }) }
      ]
      if (card.kind === 'diagram') {
        buttons.push({
          label: 'SVG',
          icon: 'download',
          action: async () => {
            const live = body as LiveCardBody | null
            await live?.whenReady?.()
            const svg = live?.pictureSvg?.()
            if (!svg) throw new Error('nothing drawn yet')
            return { kind: 'save-file', fileName: `${fileStem}.svg`, text: svg }
          }
        })
      }
      return buttons
    }
    case 'scrap': {
      const copyText = [card.title, card.said && card.said !== card.note ? `“${card.said}”` : '', card.note, card.url].filter(Boolean).join('\n')
      const copy: CardButton = { label: 'Copy', icon: 'copy', action: () => ({ kind: 'copy-text', text: copyText }) }
      const scrapbook: CardButton = { label: 'Scrapbook', icon: 'scrap', action: () => ({ kind: 'open-hub' }) }
      const scrapId = card.scrapId
      // From a page: opening it again is what a recalled scrap is most likely for.
      if (card.url && scrapId) {
        const openLink: CardButton = { label: 'Open link', icon: 'link', action: () => ({ kind: 'open-scrap-link', scrapId }) }
        return card.mode === 'saved' ? [{ ...scrapbook, isPrimary: true }, openLink, copy] : [{ ...openLink, isPrimary: true }, copy, scrapbook]
      }
      return card.mode === 'saved'
        ? [{ ...scrapbook, isPrimary: true }, copy]
        : [{ ...copy, isPrimary: true }, { label: 'Insert', icon: 'insert', action: () => ({ kind: 'insert', text: card.note }) }, scrapbook]
    }
  }
}

// ---------- bodies ----------

/**
 * Where an answer's facts came from, as one quiet line at the bottom of its card: "Source: Wikipedia · Bernoulli's
 * principle ↗", opening the article. The licence its words are reused under rides on the line's tooltip.
 */
export function referenceLine(reference: NonNullable<AnswerCard['reference']>, open: (url: string) => void): HTMLElement {
  const line = element('p', 'answer-card__reference')
  const link = element('button', 'answer-card__reference-link', `${escapeHtml(reference.title)}${icon('link', 12)}`) as HTMLButtonElement
  link.type = 'button'
  link.title = `Read "${reference.title}" on ${reference.site}${reference.licence ? ` (text under ${reference.licence})` : ''}`
  link.addEventListener('click', (event) => {
    event.stopPropagation()
    open(reference.url)
  })
  line.append(element('span', 'answer-card__reference-site', `Source: ${escapeHtml(reference.site)} ·`), link)
  return line
}

/** A saved scrap: where it went (or what it is), the circled crop if there was one, and the note. */
function scrapBody(card: Extract<AnswerCard, { kind: 'scrap' }>): HTMLElement {
  const wrapper = element('div', 'card-scrap')
  const meta = SCRAP_CATEGORY_META[card.category]
  const bar = element('div', 'card-scrap__meta reveal')
  const label = card.mode === 'saved' ? `Saved to ${meta.label}` : meta.singular
  bar.append(element('span', 'card-scrap__pill', `<i class="scrap-dot" style="--scrap-hue: ${meta.hue}" aria-hidden="true"></i>${escapeHtml(label)}`))
  // Where it came from: the site when there's a page, else the app.
  const from = (card.url && linkSite(card.url)) || card.sourceApp
  if (from) bar.append(element('span', 'card-scrap__source', escapeHtml(from)))
  wrapper.append(bar)

  if (card.imageDataUrl) {
    const thumb = document.createElement('img')
    thumb.className = 'card-scrap__image reveal'
    thumb.src = card.imageDataUrl
    thumb.alt = card.title
    wrapper.append(thumb)
  }

  // Their voice, then their words as they said them; then what Wiser made of them.
  if (card.audioDataUrl) {
    const source = card.audioDataUrl
    const pill = voicePill(card.audioMs ?? 0, async () => source)
    pill.classList.add('reveal')
    wrapper.append(pill)
  }
  if (card.said && card.said !== card.note) {
    const said = element('blockquote', 'card-scrap__said reveal')
    said.textContent = card.said
    wrapper.append(said)
  }
  wrapper.append(element('div', 'card-scrap__note card-draft reveal', renderRichText(card.note)))
  return wrapper
}

/** Where the files would go (or went): one row per folder, with a few of the names. */
function organizeBody(card: Extract<AnswerCard, { kind: 'organize' }>): HTMLElement {
  const wrapper = element('div', 'card-organize')
  const summary =
    card.result ??
    (card.fileCount > 0
      ? `${card.fileCount} loose files in ${card.folderLabel} into ${card.groups.length} folders. Nothing moves until you tidy.`
      : `${card.folderLabel} is already tidy: no loose files to sort.`)
  wrapper.append(element('p', 'card-organize__summary reveal', escapeHtml(summary)))
  if (card.state === 'plan') {
    const list = element('ul', 'card-organize__groups')
    for (const group of card.groups) {
      const row = element('li', 'card-organize__group reveal')
      row.append(
        element('span', 'card-organize__icon', icon('organize')),
        element('span', 'card-organize__name', escapeHtml(group.name)),
        element('span', 'card-organize__count', String(group.count)),
        element('span', 'card-organize__examples', escapeHtml(group.examples.join(', ') + (group.count > group.examples.length ? ', …' : '')))
      )
      list.append(row)
    }
    wrapper.append(list)
  }
  return wrapper
}

/** The steps as a checklist: ticked when done, the one underway highlighted, then what Wiser said at the end. */
function planBody(card: Extract<AnswerCard, { kind: 'plan' }>): HTMLElement {
  const wrapper = element('div', `card-plan is-${card.state}`)
  const list = element('ol', 'card-plan__steps')
  card.steps.forEach((step, index) => {
    const status = index < card.done ? 'is-done' : index === card.done && card.state === 'running' ? 'is-current' : 'is-pending'
    const row = element('li', `card-plan__step reveal ${status}`)
    row.append(element('span', 'card-plan__check', status === 'is-done' ? icon('check', 12, 3) : String(index + 1)), element('span', 'card-plan__text', renderRichText(step)))
    list.append(row)
  })
  wrapper.append(list)
  const note = card.result ?? (card.state === 'proposed' ? 'Nothing happens until you press Go. Stop it any time from this card.' : null)
  if (note) wrapper.append(element('p', 'card-plan__note reveal', escapeHtml(note)))
  return wrapper
}

/** Answers this short read as a figure; longer ones as a sentence. */
const FIGURE_ANSWER_CHARACTERS = 14

function stepsBody(card: Extract<AnswerCard, { kind: 'steps' }>): HTMLElement {
  const wrapper = element('div', 'card-steps')
  const list = element('ol', 'card-steps__list')
  card.steps.forEach((step) => {
    const row = element('li', 'card-steps__step reveal')
    row.append(element('span', 'card-steps__text', renderRichText(step)))
    list.append(row)
  })
  wrapper.append(list)
  if (card.answer) {
    const isFigure = plain(card.answer).length <= FIGURE_ANSWER_CHARACTERS
    const answer = element('p', `card-answer reveal${isFigure ? ' is-figure' : ''}`)
    answer.append(element('span', 'card-answer__label', 'Answer'), element('span', 'card-answer__value', renderRichText(card.answer)))
    wrapper.append(answer)
  }
  return wrapper
}

const NUMERIC_CELL = /^[-+−]?[₹$€£]?\s?[\d,]*\.?\d+\s?(%|[kKmMbB]|cr|L|lakh)?$/

function tableBody(card: Extract<AnswerCard, { kind: 'table' }>): HTMLElement {
  const scroller = element('div', 'card-table')
  const table = element('table')
  const head = element('thead')
  const headRow = element('tr')
  // A column of numbers is right-aligned, heading included, so digits line up.
  const isNumberColumn = card.columns.map((_, columnIndex) => {
    const cells = card.rows.map((row) => (row[columnIndex] ?? '').trim()).filter(Boolean)
    return cells.length > 0 && cells.filter((cell) => NUMERIC_CELL.test(cell)).length / cells.length >= 0.75
  })
  card.columns.forEach((column, columnIndex) => headRow.append(element('th', isNumberColumn[columnIndex] ? 'is-number' : '', renderRichText(column))))
  head.append(headRow)
  const body = element('tbody')
  card.rows.forEach((row) => {
    const rowElement = element('tr', 'reveal')
    card.columns.forEach((_, columnIndex) => {
      const cell = row[columnIndex] ?? ''
      rowElement.append(element('td', isNumberColumn[columnIndex] ? 'is-number' : '', renderRichText(cell)))
    })
    body.append(rowElement)
  })
  table.append(head, body)
  scroller.append(table)
  return scroller
}

function chartBody(card: Extract<AnswerCard, { kind: 'chart' }>): HTMLElement {
  const wrapper = element('div', 'card-chart')
  wrapper.innerHTML = renderChartSvg(card)
  if (card.chartType !== 'pie' && card.series.length > 1) {
    const legend = element('div', 'card-chart__legend')
    card.series.forEach((series, index) => {
      const item = element('span', 'card-chart__legend-item')
      const swatch = element('i')
      swatch.style.background = SERIES_COLORS[index]!
      item.append(swatch, document.createTextNode(series.name))
      legend.append(item)
    })
    wrapper.append(legend)
  }
  return wrapper
}

function diffBody(card: Extract<AnswerCard, { kind: 'diff' }>): HTMLElement {
  const isMultiline = card.before.includes('\n') || card.after.includes('\n')
  const wrapper = element('div', `card-diff reveal ${isMultiline ? 'is-lines' : 'is-words'}`)
  if (isMultiline) {
    for (const [change, line] of diffTokens(card.before.split('\n'), card.after.split('\n'))) {
      const row = element('div', `card-diff__line is-${change}`)
      row.append(element('span', 'card-diff__gutter', change === 'added' ? '+' : change === 'removed' ? '−' : ''), element('code', '', escapeHtml(line) || ' '))
      wrapper.append(row)
    }
    return wrapper
  }
  // Words and the spaces between them, so the sentence reads naturally with changes marked.
  const tokens = (text: string): string[] => text.match(/\s+|[^\s]+/g) ?? []
  for (const [change, token] of diffTokens(tokens(card.before), tokens(card.after))) {
    wrapper.append(change === 'same' ? document.createTextNode(token) : element(change === 'added' ? 'ins' : 'del', '', escapeHtml(token)))
  }
  return wrapper
}

function notesBody(card: Extract<AnswerCard, { kind: 'notes' }>): HTMLElement {
  const wrapper = element('div', 'card-notes')
  if (card.points.length) {
    const list = element('ul', 'card-notes__points')
    card.points.forEach((point) => list.append(element('li', 'reveal', renderRichText(point))))
    wrapper.append(list)
  }
  if (card.flashcards.length) wrapper.append(flashcardDeck(card.flashcards))
  return wrapper
}

/** One card at a time: tap to flip, arrows to move through the deck. */
function flashcardDeck(flashcards: Array<{ front: string; back: string }>): HTMLElement {
  const deck = element('div', 'flashcards reveal')
  const cardElement = element('button', 'flashcard')
  cardElement.setAttribute('type', 'button')
  const front = element('div', 'flashcard__face flashcard__front')
  const back = element('div', 'flashcard__face flashcard__back')
  cardElement.append(front, back)
  const counter = element('span', 'flashcards__counter')
  const previous = element('button', 'flashcards__nav', icon('prev'))
  const next = element('button', 'flashcards__nav', icon('next'))
  previous.setAttribute('type', 'button')
  next.setAttribute('type', 'button')
  previous.setAttribute('aria-label', 'Previous card')
  next.setAttribute('aria-label', 'Next card')
  let index = 0
  const show = (newIndex: number): void => {
    index = (newIndex + flashcards.length) % flashcards.length
    cardElement.classList.remove('is-flipped')
    front.innerHTML = `<span class="flashcard__hint">Question</span><span class="flashcard__text">${renderRichText(flashcards[index]!.front)}</span>`
    back.innerHTML = `<span class="flashcard__hint">Answer</span><span class="flashcard__text">${renderRichText(flashcards[index]!.back)}</span>`
    counter.textContent = `${index + 1} / ${flashcards.length}`
  }
  cardElement.addEventListener('click', () => cardElement.classList.toggle('is-flipped'))
  previous.addEventListener('click', () => show(index - 1))
  next.addEventListener('click', () => show(index + 1))
  const controls = element('div', 'flashcards__controls')
  controls.append(previous, counter, next)
  deck.append(cardElement, controls)
  show(0)
  return deck
}

// ---------- exports ----------

function stepsAsText(card: Extract<AnswerCard, { kind: 'steps' }>): string {
  const steps = card.steps.map((step, index) => `${index + 1}. ${plain(step)}`).join('\n')
  return `${card.title}\n\n${steps}${card.answer ? `\n\nAnswer: ${plain(card.answer)}` : ''}`
}

function tableAsTsv(card: Extract<AnswerCard, { kind: 'table' }>): string {
  return [card.columns, ...card.rows].map((row) => row.map((cell) => plain(cell).replace(/[\t\n]+/g, ' ')).join('\t')).join('\n')
}

function tableAsHtml(card: Extract<AnswerCard, { kind: 'table' }>): string {
  const cells = (row: string[], tag: string): string => row.map((cell) => `<${tag}>${escapeHtml(plain(cell))}</${tag}>`).join('')
  return `<table><thead><tr>${cells(card.columns, 'th')}</tr></thead><tbody>${card.rows.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tbody></table>`
}

function tableAsCsv(columns: string[], rows: string[][]): string {
  const quote = (cell: string): string => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)
  return [columns, ...rows].map((row) => row.map((cell) => quote(plain(cell))).join(',')).join('\n')
}

function notesAsMarkdown(card: Extract<AnswerCard, { kind: 'notes' }>): string {
  const points = card.points.map((point) => `- ${plain(point)}`).join('\n')
  const flashcards = card.flashcards.map((flashcard) => `**Q:** ${plain(flashcard.front)}\n**A:** ${plain(flashcard.back)}`).join('\n\n')
  return [`# ${card.title}`, points, flashcards && `## Flashcards\n\n${flashcards}`].filter(Boolean).join('\n\n')
}

/** The chart as the card shows it (its tone round a white panel, with the title), at 2x for a crisp paste. */
async function chartAsPng(card: Extract<AnswerCard, { kind: 'chart' }>): Promise<string> {
  const scale = 2
  const inset = 6
  const padding = 18
  const titleHeight = 30
  const legendHeight = card.chartType !== 'pie' && card.series.length > 1 ? 26 : 0
  const panelWidth = CHART_WIDTH + padding * 2
  const panelHeight = CHART_HEIGHT + padding * 2 + titleHeight + legendHeight
  const canvas = document.createElement('canvas')
  canvas.width = (panelWidth + inset * 2) * scale
  canvas.height = (panelHeight + inset * 2) * scale
  const context = canvas.getContext('2d')!
  context.scale(scale, scale)
  context.fillStyle = `oklch(0.948 0.025 ${KIND_LOOKS.chart.hue})`
  context.beginPath()
  context.roundRect(0, 0, panelWidth + inset * 2, panelHeight + inset * 2, 22)
  context.fill()
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.roundRect(inset, inset, panelWidth, panelHeight, 16)
  context.fill()
  const left = inset + padding
  const top = inset + padding
  context.fillStyle = '#18181b'
  context.font = "600 15px 'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif"
  context.fillText(plain(card.title), left, top + 14)
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderChartSvg(card))}`
  await image.decode()
  context.drawImage(image, left, top + titleHeight, CHART_WIDTH, CHART_HEIGHT)
  if (legendHeight) {
    let x = left
    const y = top + titleHeight + CHART_HEIGHT + 16
    context.font = "500 12px 'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif"
    card.series.forEach((series, index) => {
      context.fillStyle = SERIES_COLORS[index]!
      context.beginPath()
      context.roundRect(x, y - 9, 10, 10, 3)
      context.fill()
      context.fillStyle = '#5f5f66'
      context.fillText(series.name, x + 16, y)
      x += 28 + context.measureText(series.name).width
    })
  }
  return canvas.toDataURL('image/png')
}

// ---------- helpers ----------

/** Longest-common-subsequence diff; past a few hundred tokens it just shows old then new. */
function diffTokens(before: string[], after: string[]): Array<['same' | 'added' | 'removed', string]> {
  if (before.length * after.length > 250_000) return [...before.map((token) => ['removed', token] as ['removed', string]), ...after.map((token) => ['added', token] as ['added', string])]
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i]![j] = before[i] === after[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!)
    }
  }
  const result: Array<['same' | 'added' | 'removed', string]> = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      result.push(['same', before[i]!])
      i++
      j++
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) result.push(['removed', before[i++]!])
    else result.push(['added', after[j++]!])
  }
  while (i < before.length) result.push(['removed', before[i++]!])
  while (j < after.length) result.push(['added', after[j++]!])
  return result
}

/**
 * Model text → safe HTML: fenced ```code``` blocks with a Copy button,
 * $$display$$ and $inline$ math through KaTeX, `code` as inline code,
 * everything else escaped.
 */
export function renderRichText(text: string): string {
  const fencePattern = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g
  let html = ''
  let lastIndex = 0
  for (const match of text.matchAll(fencePattern)) {
    html += renderInlineRichText(text.slice(lastIndex, match.index))
    const lang = (match[1] ?? '').trim() || 'code'
    const code = (match[2] ?? '').replace(/\r?\n$/, '')
    html +=
      `<div class="code-block">` +
      `<div class="code-block__head"><span class="code-block__lang">${escapeHtml(lang)}</span>` +
      `<button type="button" class="code-block__copy" aria-label="Copy code">Copy</button></div>` +
      `<pre class="code-block__pre"><code>${escapeHtml(code)}</code></pre>` +
      `</div>`
    lastIndex = (match.index ?? 0) + match[0].length
  }
  return html + renderInlineRichText(text.slice(lastIndex))
}

function renderInlineRichText(text: string): string {
  const cleaned = stripScreenMarkTags(text)
  const segmentPattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|`([^`\n]+)`/g
  let html = ''
  let lastIndex = 0
  for (const match of cleaned.matchAll(segmentPattern)) {
    html += escapeHtml(cleaned.slice(lastIndex, match.index))
    const [, displayMath, inlineMath, code] = match
    if (displayMath !== undefined) html += renderMath(displayMath, true)
    else if (inlineMath !== undefined) html += renderMath(inlineMath, false)
    else html += `<code>${escapeHtml(code ?? '')}</code>`
    lastIndex = (match.index ?? 0) + match[0].length
  }
  return html + escapeHtml(cleaned.slice(lastIndex))
}

/** Wire click delegation for `.code-block__copy` buttons inside `root`. */
export function attachCodeCopyHandler(root: HTMLElement, onCopy: (text: string) => void): void {
  root.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.code-block__copy')
    if (!button) return
    event.stopPropagation()
    const code = button.closest('.code-block')?.querySelector('code')?.textContent ?? ''
    if (!code) return
    onCopy(code)
    button.textContent = 'Copied!'
    button.classList.add('is-copied')
    setTimeout(() => {
      button.textContent = 'Copy'
      button.classList.remove('is-copied')
    }, 1_400)
  })
}

/** Strips leaked screen-mark directives (e.g. `[[circle 400,500,600,700|label]]` -> `label`). */
function stripScreenMarkTags(text: string): string {
  return text
    .replace(/\[\[[^\]|]{1,120}\|([^\]]{1,200})\]\]/g, '$1')
    .replace(/\[\[(?:circle|box|arrow|point|highlight|part|mark|spot|ring|underline)\b[^\]]{0,120}\]\]/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
}

/** Text for copying: math, code markers, and screen-mark tags removed. */
function plain(text: string): string {
  return stripScreenMarkTags(text)
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
}

function renderMath(tex: string, displayMode: boolean): string {
  // throwOnError false: a typo in the model's LaTeX shows as red source text, never breaks the card.
  return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html', strict: 'ignore' })
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)
}

function slug(text: string): string {
  return plain(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}

/** An element with a class and optional trusted HTML (always built from escaped text above). */
export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = '', html?: string): HTMLElementTagNameMap[Tag] {
  const created = document.createElement(tag)
  if (className) created.className = className
  if (html !== undefined) created.innerHTML = html
  return created
}
