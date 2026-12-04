#!/usr/bin/env node
/**
 * Cloud dictation, measured on recordings of the user's own voice (fixtures/dictation, made with
 * scripts/dictation-record.mjs). scripts/dictation-wer.mjs measures Whisper on this Mac; this one sends each clip to the
 * Wiser server the way the app does, so what it scores is what Deepgram and the tidy model write.
 *
 * Each clip goes through every setting below:
 *   - the English Deepgram is told to hear: "en", or the one this Mac is set to (System Settings → Language & Region),
 *   - as heard, or after the tidy model has read it.
 * So a misheard name can be traced to the hearing or to the tidying, and a change is argued from a number, not a feeling.
 *
 *   node scripts/dictation-cloud-wer.mjs                 # every spoken English clip
 *   node scripts/dictation-cloud-wer.mjs --tag names     # only clips with this tag
 *   node scripts/dictation-cloud-wer.mjs --verbose       # every clip's words, setting by setting
 *
 * The server must have the x-wiser-eval-english header (server/src/dictation.ts readEvalEnglish); before that is
 * deployed, both Englishes come back alike and the script says so. Clips the speaker said in Hinglish are left out:
 * they are heard by Whisper, not Deepgram.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIR = join(ROOT, 'fixtures', 'dictation')
const MANIFEST = join(DIR, 'manifest.json')
const DEVICE_ID_FILE = join(os.homedir(), 'Library', 'Application Support', 'Wiser', 'device-id')
const SERVER = (process.env.WISER_SERVER_URL || 'https://wiser-server.wiser-server.workers.dev').replace(/\/+$/, '')
/** Tags whose clips are not English heard by Deepgram. */
const NOT_DEEPGRAM_TAGS = new Set(['hinglish'])
const TIMEOUT_MS = 30_000

const argv = process.argv.slice(2)
const onlyTag = argv.includes('--tag') ? argv[argv.indexOf('--tag') + 1] : null
const verbose = argv.includes('--verbose')

/**
 * The Mac's own English ("en-IN" on a Mac set to India), or plain "en" when it is set to no region. Read from the Mac's
 * setting itself: Node's own locale comes from the shell (en-US under C.UTF-8 on the user's Mac, set to en_IN).
 */
function macEnglish() {
  try {
    const region = execFileSync('defaults', ['read', '-g', 'AppleLocale'], { encoding: 'utf8' }).trim().split(/[_@-]/)[1]
    return region && /^[A-Z]{2}$/.test(region) ? `en-${region}` : 'en'
  } catch {
    return 'en'
  }
}

const ENGLISHES = [...new Set(['en', macEnglish()])]
const SETTINGS = ENGLISHES.flatMap((english) => [
  { name: `${english}, as heard`, english, cleanup: false },
  { name: `${english}, tidied`, english, cleanup: true }
])

/** Words as compared: lower case, no punctuation, apostrophes kept inside words. */
function words(text) {
  return text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
}

/** Word-level edit distance, and which expected words were lost or changed. */
function compare(expected, heard) {
  const a = words(expected)
  const b = words(heard)
  const table = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) table[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      table[i][j] = Math.min(table[i - 1][j] + 1, table[i][j - 1] + 1, table[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  const missed = []
  let i = a.length
  let j = b.length
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && table[i][j] === table[i - 1][j - 1]) { i--; j--; continue }
    if (i > 0 && j > 0 && table[i][j] === table[i - 1][j - 1] + 1) { missed.unshift(`${a[i - 1]}→${b[j - 1]}`); i--; j--; continue }
    if (i > 0 && table[i][j] === table[i - 1][j] + 1) { missed.unshift(`${a[i - 1]}→∅`); i--; continue }
    missed.unshift(`∅→${b[j - 1]}`)
    j--
  }
  return { errors: table[a.length][b.length], total: a.length, missed }
}

async function hear(deviceId, clip, setting) {
  const audio = readFileSync(join(DIR, clip.audio))
  const response = await fetch(`${SERVER}/v1/devices/${deviceId}/dictate`, {
    method: 'POST',
    headers: {
      'content-type': 'audio/wav',
      'x-wiser-languages': 'en',
      'x-wiser-eval-english': setting.english,
      ...(setting.cleanup ? {} : { 'x-wiser-eval-cleanup': 'off' })
    },
    body: audio,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`server answered ${response.status}`)
  return ((await response.json()).text ?? '').trim()
}

async function main() {
  if (!existsSync(MANIFEST)) { console.error(`No recordings yet: run node scripts/dictation-record.mjs first.`); process.exit(1) }
  if (!existsSync(DEVICE_ID_FILE)) { console.error('No Wiser device id on this Mac: open Wiser once first.'); process.exit(1) }
  const deviceId = readFileSync(DEVICE_ID_FILE, 'utf8').trim()
  const clips = JSON.parse(readFileSync(MANIFEST, 'utf8')).filter(
    (clip) => clip.text && !clip.tags.some((tag) => NOT_DEEPGRAM_TAGS.has(tag)) && (!onlyTag || clip.tags.includes(onlyTag)) && existsSync(join(DIR, clip.audio))
  )
  if (clips.length === 0) { console.error('No clips to send.'); process.exit(1) }
  console.log(`\n${clips.length} clips × ${SETTINGS.length} settings, sent to ${SERVER}\n`)

  const totals = new Map(SETTINGS.map((setting) => [setting.name, { errors: 0, total: 0, failed: 0 }]))
  let differsByEnglish = false
  for (const clip of clips) {
    const heardBy = new Map()
    // One request at a time: nothing here is in a hurry, and the device's hourly limit is shared with real use.
    for (const setting of SETTINGS) {
      try {
        heardBy.set(setting.name, await hear(deviceId, clip, setting))
      } catch (error) {
        totals.get(setting.name).failed++
        heardBy.set(setting.name, null)
        console.log(`  ${clip.id}  ${setting.name}: failed (${error.message})`)
      }
    }
    const asHeard = SETTINGS.filter((setting) => !setting.cleanup).map((setting) => heardBy.get(setting.name))
    if (new Set(asHeard).size > 1) differsByEnglish = true
    const lines = []
    for (const setting of SETTINGS) {
      const heard = heardBy.get(setting.name)
      if (heard === null) continue
      const result = compare(clip.text, heard)
      const total = totals.get(setting.name)
      total.errors += result.errors
      total.total += result.total
      if (result.errors > 0 || verbose) lines.push(`    ${setting.name.padEnd(16)} ${result.errors ? result.missed.join('  ') : 'right'}${verbose ? `\n${' '.repeat(21)}"${heard}"` : ''}`)
    }
    if (lines.length) console.log(`  ${clip.id}  "${clip.text}"\n${lines.join('\n')}`)
  }

  console.log('\nWord error rate')
  for (const [name, total] of totals) {
    const rate = total.total ? ((100 * total.errors) / total.total).toFixed(1) : '—'
    console.log(`  ${name.padEnd(16)} ${rate}%  (${total.errors} of ${total.total} words${total.failed ? `, ${total.failed} clips failed` : ''})`)
  }
  if (ENGLISHES.length > 1 && !differsByEnglish)
    console.log(`\nEvery clip came back the same under ${ENGLISHES.join(' and ')}: either they hear alike, or the server does not have x-wiser-eval-english yet (deploy it).`)
  console.log('')
}

main().catch((error) => { console.error(error); process.exit(1) })
