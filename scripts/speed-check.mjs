#!/usr/bin/env node
// Reads Wiser's log and times every spoken question: from letting go of the keys to the first word spoken (the
// launch bar is about 2 s at the median), and where that time went: hearing the question, the server waiting for the
// screen and its map, the model (which one, when it started, its first chunk), then the voice. The server's part comes
// from its `answer timing:` line (server/src/index.ts publishes it; src/main/index.ts logs it), so this needs nothing
// but the log. Walkthrough steps have their own checker: npm run guide:check.
//
//   node scripts/speed-check.mjs                the live log
//   node scripts/speed-check.mjs --previous     the log from before the last restart
//   node scripts/speed-check.mjs <path>         any saved log
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOG_DIRECTORY = join(homedir(), 'Library', 'Application Support', 'Wiser')
const argument = process.argv.slice(2).find((value) => !value.startsWith('--'))
const logPath = argument ?? join(LOG_DIRECTORY, process.argv.includes('--previous') ? 'wiser.previous.log' : 'wiser.log')
/** The bar from the v1 plan: letting go to the first word, at the median. */
const TARGET_SECONDS = 2
/** Longer than this and the "answer" is something else (they asked again, the app slept). */
const MAX_SECONDS = 60

if (!existsSync(logPath)) {
  console.error(`No log at ${logPath}`)
  process.exit(1)
}

const seconds = (stamp) => {
  const [h, m, s] = stamp.split(':').map(Number)
  return h * 3600 + m * 60 + s
}

const questions = []
let open = null
for (const line of readFileSync(logPath, 'utf8').split('\n')) {
  const stamp = line.slice(0, 12)
  if (!/^\d\d:\d\d:\d\d\.\d{3}$/.test(stamp)) continue
  const at = seconds(stamp)
  if (line.includes('push-to-talk released')) {
    open = { stamp, releasedAt: at, heardAfter: null, server: null, answeredAt: null, firstAudio: null, firstWord: null }
    continue
  }
  if (!open) continue
  const heard = /question heard live, (\d+) ms after letting go/.exec(line)
  if (heard) open.heardAfter = Number(heard[1]) / 1000
  const timing = /answer timing: waited ([\d.?]+) s for the screen and ([\d.?]+) s for its map; (\S+) started in ([\d.?]+) s, first chunk at ([\d.?]+|\?)(?: s)?, done at ([\d.?]+) s; ([\d.?]+) s on the server/.exec(line)
  if (line.includes('voice: first audio arrived') && open.firstAudio === null) {
    open.firstAudio = at - open.releasedAt
    const voiceTiming = /\((.+?): first sentence ready at ([\d.]+) s, its first sound sent at ([\d.]+) s/.exec(line)
    if (voiceTiming) open.voice = { name: voiceTiming[1], sentence: Number(voiceTiming[2]), sound: Number(voiceTiming[3]) }
  }
  if (timing && !open.server) {
    open.answeredAt = at - open.releasedAt
    open.server = { screen: Number(timing[1]), map: Number(timing[2]), model: timing[3], started: Number(timing[4]), firstChunk: timing[5] === '?' ? null : Number(timing[5]), done: Number(timing[6]), total: Number(timing[7]) }
  }
  if (line.includes('voice: speaking')) {
    const firstWord = at - open.releasedAt
    if (firstWord > 0 && firstWord < MAX_SECONDS) {
      open.firstWord = firstWord
      questions.push(open)
    }
    open = null
  }
}

if (!questions.length) {
  console.log(`No spoken answers in ${logPath}. Hold Control + Option, ask something, then run this again.`)
  process.exit(0)
}

const median = (values) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const fixed = (value) => (value === null || value === undefined || Number.isNaN(value) ? '?' : value.toFixed(1))

console.log(`${questions.length} spoken answer${questions.length === 1 ? '' : 's'} in ${logPath}\n`)
for (const question of questions) {
  const parts = [`heard ${fixed(question.heardAfter)} s after letting go`]
  if (question.server) {
    const { screen, map, model, started, firstChunk } = question.server
    parts.push(`server waited ${fixed(screen)} s for the screen + ${fixed(map)} s for its map`, `${model} started in ${fixed(started)} s, first chunk ${fixed(firstChunk)} s`)
  } else parts.push('no server timing (server not deployed yet, or an older answer)')
  if (question.voice) parts.push(`${question.voice.name}: first sentence at ${fixed(question.voice.sentence)} s, its first sound at ${fixed(question.voice.sound)} s (server clock)`)
  if (question.answeredAt !== null && question.firstAudio !== null) parts.push(`voice audio ${fixed(question.firstAudio - question.answeredAt)} s after the answer, playing ${fixed(question.firstWord - question.firstAudio)} s after that`)
  console.log(`${question.stamp}  first word ${fixed(question.firstWord)} s${question.firstWord > TARGET_SECONDS ? ' (slow)' : ''}: ${parts.join('; ')}`)
}

const firstWords = questions.map((question) => question.firstWord)
const timed = questions.filter((question) => question.server)
console.log('\nSummary')
console.log(`   letting go to first word: median ${fixed(median(firstWords))} s over ${firstWords.length} (target about ${TARGET_SECONDS} s), slowest ${fixed(Math.max(...firstWords))} s`)
if (timed.length) {
  const pick = (key) => median(timed.map((question) => question.server[key]).filter((value) => value !== null))
  console.log(`   hearing the question: median ${fixed(median(questions.map((question) => question.heardAfter).filter((value) => value !== null)))} s`)
  console.log(`   server waiting for the screen: median ${fixed(pick('screen'))} s, then its map ${fixed(pick('map'))} s`)
  console.log(`   model starting: median ${fixed(pick('started'))} s, first chunk ${fixed(pick('firstChunk'))} s`)
  const voiced = questions.filter((question) => question.answeredAt !== null && question.firstAudio !== null)
  if (voiced.length) {
    console.log(`   voice: first audio median ${fixed(median(voiced.map((question) => question.firstAudio - question.answeredAt)))} s after the answer, then playing ${fixed(median(voiced.map((question) => question.firstWord - question.firstAudio)))} s later`)
  }
  const withVoice = questions.filter((question) => question.voice)
  if (withVoice.length) {
    console.log(`   on the server: first sentence of text at median ${fixed(median(withVoice.map((question) => question.voice.sentence)))} s, its first sound ${fixed(median(withVoice.map((question) => question.voice.sound - question.voice.sentence)))} s after that (${[...new Set(withVoice.map((question) => question.voice.name))].join(', ')})`)
  }
  const models = [...new Set(timed.map((question) => question.server.model))]
  console.log(`   answered by: ${models.map((model) => `${model} (${timed.filter((question) => question.server.model === model).length})`).join(', ')}`)
}
