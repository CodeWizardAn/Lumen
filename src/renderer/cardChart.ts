import type { AnswerCard } from '../shared/ipc'

/**
 * Charts for answer cards, drawn as plain SVG: bars, a line, or a donut.
 * Every color and font is an attribute, not CSS, so the same SVG copies out
 * as an image exactly as it looks. Entrance motion comes from CSS classes
 * (`chart-grow`, `chart-draw`), which a copied image simply leaves out.
 */

type ChartCard = Extract<AnswerCard, { kind: 'chart' }>

export const CHART_WIDTH = 420
export const CHART_HEIGHT = 230
/** Series colors: the chart's own green first, then blue, amber, violet; all read on the white panel. */
export const SERIES_COLORS = ['oklch(0.6 0.13 155)', 'oklch(0.58 0.14 250)', 'oklch(0.74 0.15 70)', 'oklch(0.58 0.16 300)']
const PIE_COLORS = [...SERIES_COLORS, 'oklch(0.63 0.17 15)', 'oklch(0.66 0.11 200)', 'oklch(0.7 0.15 45)', 'oklch(0.72 0.15 125)']
const AXIS_TEXT = '#71717a'
// On a card these follow its colours (--chart-label, --chart-grid); exported alone, as PNG or SVG, the fallbacks are
// the ones for a white page.
const LABEL_TEXT = 'var(--chart-label, #18181b)'
const GRID_LINE = 'var(--chart-grid, rgba(0,0,0,0.07))'
const FONT = "'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif"
const PLOT = { left: 44, right: 12, top: 30, bottom: 34 }

export function renderChartSvg(card: ChartCard): string {
  const body = card.chartType === 'pie' ? pieChart(card) : card.chartType === 'line' ? lineChart(card) : barChart(card)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" width="${CHART_WIDTH}" height="${CHART_HEIGHT}" font-family="${FONT}">${body}</svg>`
}

function barChart(card: ChartCard): string {
  const { scaleY, axis } = valueAxis(card)
  const plotWidth = CHART_WIDTH - PLOT.left - PLOT.right
  const groupWidth = plotWidth / card.labels.length
  const barWidth = Math.min(28, (groupWidth * 0.72) / card.series.length)
  const zeroY = scaleY(0)
  const bars = card.labels
    .map((label, labelIndex) =>
      card.series
        .map((series, seriesIndex) => {
          const value = series.values[labelIndex]!
          const x = PLOT.left + groupWidth * labelIndex + (groupWidth - barWidth * card.series.length) / 2 + barWidth * seriesIndex
          const y = Math.min(scaleY(value), zeroY)
          const height = Math.max(1, Math.abs(scaleY(value) - zeroY))
          const order = labelIndex * card.series.length + seriesIndex
          return `<rect class="chart-grow" style="--order:${order}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barWidth - 2).toFixed(1)}" height="${height.toFixed(1)}" rx="5" fill="${SERIES_COLORS[seriesIndex]}"><title>${escapeXml(`${series.name ? `${series.name}, ` : ''}${label}: ${formatValue(value, card.unit)}`)}</title></rect>`
        })
        .join('')
    )
    .join('')
  return axis + bars + categoryLabels(card.labels, groupWidth)
}

function lineChart(card: ChartCard): string {
  const { scaleY, axis } = valueAxis(card)
  const plotWidth = CHART_WIDTH - PLOT.left - PLOT.right
  const step = card.labels.length > 1 ? plotWidth / (card.labels.length - 1) : 0
  const xAt = (index: number): number => PLOT.left + (card.labels.length > 1 ? step * index : plotWidth / 2)
  const baseY = CHART_HEIGHT - PLOT.bottom
  const lines = card.series
    .map((series, seriesIndex) => {
      const points = series.values.map((value, index) => `${xAt(index).toFixed(1)},${scaleY(value).toFixed(1)}`)
      const color = SERIES_COLORS[seriesIndex]!
      const gradientId = `line-fill-${seriesIndex}`
      // A soft area under the first series only, so several lines stay readable.
      const area =
        seriesIndex === 0
          ? `<defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><polygon class="chart-fade" points="${xAt(0).toFixed(1)},${baseY} ${points.join(' ')} ${xAt(series.values.length - 1).toFixed(1)},${baseY}" fill="url(#${gradientId})"/>`
          : ''
      const dots = series.values
        .map(
          (value, index) =>
            `<circle class="chart-fade" cx="${xAt(index).toFixed(1)}" cy="${scaleY(value).toFixed(1)}" r="3.2" fill="${color}"><title>${escapeXml(`${series.name ? `${series.name}, ` : ''}${card.labels[index]}: ${formatValue(value, card.unit)}`)}</title></circle>`
        )
        .join('')
      return `${area}<polyline class="chart-draw" points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" pathLength="1"/>${dots}`
    })
    .join('')
  return axis + lines + categoryLabels(card.labels, step, true)
}

function pieChart(card: ChartCard): string {
  const values = card.series[0]!.values.map((value) => Math.max(0, value))
  const total = values.reduce((sum, value) => sum + value, 0) || 1
  const radius = 70
  const centerX = 112
  const centerY = CHART_HEIGHT / 2
  const circumference = 2 * Math.PI * radius
  let offset = 0
  const slices = values
    .map((value, index) => {
      const length = (value / total) * circumference
      const slice = `<circle class="chart-fade" style="--order:${index * 2}" cx="${centerX}" cy="${centerY}" r="${radius}" fill="none" stroke="${pieColor(index)}" stroke-width="30" stroke-dasharray="${length.toFixed(2)} ${(circumference - length).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${centerX} ${centerY})"><title>${escapeXml(`${card.labels[index]}: ${formatValue(value, card.unit)}`)}</title></circle>`
      offset += length
      return slice
    })
    .join('')
  const legend = card.labels
    .slice(0, 8)
    .map((label, index) => {
      const y = 30 + index * 23
      const percent = Math.round((values[index]! / total) * 100)
      return `<rect x="216" y="${y - 9}" width="10" height="10" rx="3" fill="${pieColor(index)}"/><text x="233" y="${y}" font-size="12" style="fill:${LABEL_TEXT}">${escapeXml(truncate(label, 18))}</text><text x="${CHART_WIDTH - 12}" y="${y}" font-size="12" fill="${AXIS_TEXT}" text-anchor="end">${percent}%</text>`
    })
    .join('')
  return slices + legend
}

/** Y axis with round tick values, always including zero. */
function valueAxis(card: ChartCard): { scaleY: (value: number) => number; axis: string } {
  const allValues = card.series.flatMap((series) => series.values)
  const low = Math.min(0, ...allValues)
  const high = Math.max(0, ...allValues)
  const tickStep = niceStep((high - low || 1) / 4)
  const axisLow = Math.floor(low / tickStep) * tickStep
  const axisHigh = Math.ceil(high / tickStep) * tickStep || tickStep
  const plotTop = PLOT.top
  const plotBottom = CHART_HEIGHT - PLOT.bottom
  const scaleY = (value: number): number => plotBottom - ((value - axisLow) / (axisHigh - axisLow)) * (plotBottom - plotTop)
  let axis = ''
  for (let tick = axisLow; tick <= axisHigh + tickStep / 2; tick += tickStep) {
    const y = scaleY(tick).toFixed(1)
    axis += `<line x1="${PLOT.left}" x2="${CHART_WIDTH - PLOT.right}" y1="${y}" y2="${y}" style="stroke:${GRID_LINE}"/><text x="${PLOT.left - 8}" y="${y}" dy="4" font-size="10.5" fill="${AXIS_TEXT}" text-anchor="end">${escapeXml(shortNumber(tick))}</text>`
  }
  // The unit once, above the value axis, rather than on every tick.
  if (card.unit) axis += `<text x="${PLOT.left - 8}" y="${plotTop - 16}" font-size="10" fill="${AXIS_TEXT}" text-anchor="end">${escapeXml(card.unit)}</text>`
  return { scaleY, axis }
}

function categoryLabels(labels: string[], spacing: number, centeredOnPoints = false): string {
  // Every label when they fit, otherwise every second or third.
  const every = Math.ceil(labels.length / Math.max(1, Math.floor((CHART_WIDTH - PLOT.left) / 46)))
  return labels
    .map((label, index) => {
      if (index % every !== 0) return ''
      const x = PLOT.left + (centeredOnPoints ? (labels.length > 1 ? spacing * index : (CHART_WIDTH - PLOT.left - PLOT.right) / 2) : spacing * index + spacing / 2)
      return `<text x="${x.toFixed(1)}" y="${CHART_HEIGHT - PLOT.bottom + 18}" font-size="10.5" fill="${AXIS_TEXT}" text-anchor="middle">${escapeXml(truncate(label, 10))}</text>`
    })
    .join('')
}

export function pieColor(index: number): string {
  return PIE_COLORS[index % PIE_COLORS.length]!
}

function niceStep(rough: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const normalized = rough / magnitude
  return (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude
}

function shortNumber(value: number): string {
  const size = Math.abs(value)
  if (size >= 1e9) return `${+(value / 1e9).toFixed(1)}B`
  if (size >= 1e6) return `${+(value / 1e6).toFixed(1)}M`
  if (size >= 1e4) return `${+(value / 1e3).toFixed(1)}k`
  return `${+value.toFixed(2)}`
}

function formatValue(value: number, unit: string | null): string {
  const number = value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  if (!unit) return number
  return unit === '%' ? `${number}%` : `${number} ${unit}`
}

function truncate(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)
}
