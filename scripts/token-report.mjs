#!/usr/bin/env node
// What Wiser's models really used, from the server's token ledger (server/src/tokenUsage.ts), and what it would cost
// at the prices in scripts/model-prices.json: per question, per diagram, per 3D model, and in all. The numbers a
// price is worked out from.
//
//   node scripts/token-report.mjs              the last 7 days
//   node scripts/token-report.mjs --days 30
//
// Reads the operator token from server/.dev.vars (WISER_LLM_API_KEY), as eval/run.py does; it is never printed.
// WISER_EVAL_SERVER points it at another server (http://localhost:8787 for `wrangler dev`).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const server = process.env.WISER_EVAL_SERVER ?? 'https://wiser-server.wiser-server.workers.dev'
const daysAt = process.argv.indexOf('--days')
const days = daysAt > 0 ? Number(process.argv[daysAt + 1]) || 7 : 7

const varsPath = join(root, 'server', '.dev.vars')
const token = existsSync(varsPath)
  ? readFileSync(varsPath, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('WISER_LLM_API_KEY='))
      ?.slice('WISER_LLM_API_KEY='.length)
      .trim()
      .replace(/^["']|["']$/g, '')
  : undefined
if (!token) {
  console.error('WISER_LLM_API_KEY missing from server/.dev.vars')
  process.exit(1)
}

const prices = JSON.parse(readFileSync(join(root, 'scripts', 'model-prices.json'), 'utf8'))
const response = await fetch(`${server}/v1/tokens?days=${days}`, { headers: { authorization: `Bearer ${token}` } })
if (!response.ok) {
  console.error(`The server said ${response.status}: ${(await response.text()).slice(0, 200)}`)
  process.exit(1)
}
const { days: byDay } = await response.json()

// purpose → model → summed tally
const totals = new Map()
for (const tallies of Object.values(byDay)) {
  for (const [key, tally] of Object.entries(tallies)) {
    const [purpose, model] = key.split('|')
    const models = totals.get(purpose) ?? new Map()
    const sum = models.get(model) ?? { uses: 0, calls: 0, input: 0, cachedInput: 0, output: 0 }
    for (const field of Object.keys(sum)) sum[field] += tally[field] ?? 0
    models.set(model, sum)
    totals.set(purpose, models)
  }
}
if (!totals.size) {
  console.log(`Nothing recorded in the last ${days} days. Ask Wiser a few questions after deploying, then run this again.`)
  process.exit(0)
}

/** US dollars for a tally at a model's price; null when the price isn't in model-prices.json yet. */
const costOf = (model, tally) => {
  const price = prices.models[model]
  if (!price) return null
  return ((tally.input - tally.cachedInput) * price.input + tally.cachedInput * (price.cachedInput ?? price.input) + tally.output * price.output) / 1_000_000
}
const dollars = (value) => (value === null ? 'no price yet' : value < 0.01 ? `$${value.toFixed(5)}` : `$${value.toFixed(4)}`)
const rupees = (value) => (value === null || !prices.usdToInr ? '' : ` (₹${(value * prices.usdToInr).toFixed(2)})`)
const NAMES = { answer: 'Questions', diagram: 'Diagrams', scene: '3D models', topic: 'Topic checks', dictation: 'Dictation tidy-ups' }

console.log(`Token use, last ${days} days (${server})\n`)
let allCost = 0
let unpriced = false
for (const [purpose, models] of totals) {
  console.log(`${NAMES[purpose] ?? purpose}`)
  for (const [model, tally] of models) {
    const cost = costOf(model, tally)
    if (cost === null) unpriced = true
    else allCost += cost
    const each = tally.uses ? (value) => Math.round(value / tally.uses) : (value) => value
    console.log(
      `  ${model}: ${tally.uses} × — each reads ${each(tally.input)} tokens (${each(tally.cachedInput)} cached), writes ${each(tally.output)}, in ${(tally.calls / Math.max(1, tally.uses)).toFixed(1)} calls; ` +
        `${dollars(cost === null ? null : cost / Math.max(1, tally.uses))} each${rupees(cost === null ? null : cost / Math.max(1, tally.uses))}, ${dollars(cost)} in all`
    )
  }
}
console.log(`\nIn all, at paid prices: ${dollars(allCost)}${rupees(allCost)}${unpriced ? ' (plus the models with no price yet in scripts/model-prices.json)' : ''}`)
