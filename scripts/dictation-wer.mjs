#!/usr/bin/env node
/**
 * How good is dictation, as a number.
 *
 * Reads fixtures/dictation/manifest.json: recordings in the user's own voice and conditions,
 * each with what was actually said. Runs whisper-cli over them once per decoder configuration
 * and reports word error rate, punctuation agreement, and hallucination on non-speech.
 *
 * Nothing here decides what Wiser ships; it only measures, so a change to the decoder can be
 * argued from a number instead of an impression. The configurations are the experiment, and
 * they live in CONFIGS below: one declared table, nothing scattered through the file.
 *
 *   node scripts/dictation-wer.mjs                  # every config, every fixture
 *   node scripts/dictation-wer.mjs --config base    # one config
 *   node scripts/dictation-wer.mjs --tag noisy      # only fixtures carrying a tag
 */
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import os from 'node:os'

const run = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MODELS = join(os.homedir(), 'Library', 'Application Support', 'Wiser', 'models')
const CLI = join(ROOT, 'build', 'native', 'whisper-cli')
const MANIFEST = join(ROOT, 'fixtures', 'dictation', 'manifest.json')
const SILERO = join(MODELS, 'ggml-silero-v5.1.2.bin')

/** The style sentence primes punctuation: Whisper writes in the register it is shown. */
const STYLE_PROMPT =
  "Hi, I'll ask Wiser to review the PR and deploy the React component. Haan, main kal tak bhej dunga, thanks!"

/**
 * The decoder settings worth comparing. `model` names a file in the models directory; a config
 * whose model is missing is skipped and said so, rather than silently scored against another one.
 */
const CONFIGS = {
  shipping: {
    describe: 'what Wiser runs today: turbo q8, greedy, no context, word-list prompt',
    model: 'ggml-large-v3-turbo-q8_0.bin',
    args: ['-bs', '1', '-bo', '1', '-mc', '0', '-et', '2.60', '-lpt', '-1.00', '-nth', '0.60', '-sns'],
    prompt: 'wordlist'
  },
  'turbo-beam': {
    describe: 'same model, beam search and context restored',
    model: 'ggml-large-v3-turbo-q8_0.bin',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-et', '2.60', '-lpt', '-1.00', '-nth', '0.60', '-sns'],
    prompt: 'style'
  },
  'turbo-beam-vad': {
    describe: 'turbo, beam search, real Silero VAD in front of the decoder',
    model: 'ggml-large-v3-turbo-q8_0.bin',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'style'
  },
  'turbo-beam-vad-en': {
    describe: 'as above, but told the speech is English instead of detecting it per clip',
    model: 'ggml-large-v3-turbo-q8_0.bin',
    language: 'en',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'style'
  },
  'prompt-none': {
    describe: 'no prompt at all: what the model does unaided',
    model: 'ggml-large-v3-turbo-q8_0.bin', language: 'en',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'none'
  },
  'prompt-style': {
    describe: 'one punctuated sentence: style to copy, no vocabulary pushed',
    model: 'ggml-large-v3-turbo-q8_0.bin', language: 'en',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'style'
  },
  'prompt-wordlist': {
    describe: 'a bare comma list of 52 terms: what the app builds today',
    model: 'ggml-large-v3-turbo-q8_0.bin', language: 'en',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'wordlist'
  },
  'prompt-both': {
    describe: 'sentence first, then a short list: style kept, a few terms primed',
    model: 'ggml-large-v3-turbo-q8_0.bin', language: 'en',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'styleThenWords'
  },
  'large-v3': {
    describe: 'full large-v3 f16, beam search, VAD: the accuracy ceiling',
    model: 'ggml-large-v3.bin',
    args: ['-bs', '5', '-bo', '5', '-mc', '-1', '-sns', '--vad', '-vm', SILERO, '-vt', '0.50'],
    prompt: 'style'
  }
}

/** A word sequence to compare: case and punctuation removed, so WER measures words heard. */
function words(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/** Levenshtein over words, returning the edits that make the heard sequence into the said one. */
function distance(said, heard) {
  const rows = said.length + 1
  const cols = heard.length + 1
  let previous = new Int32Array(cols)
  let current = new Int32Array(cols)
  for (let j = 0; j < cols; j++) previous[j] = j
  for (let i = 1; i < rows; i++) {
    current[0] = i
    for (let j = 1; j < cols; j++) {
      const substitution = previous[j - 1] + (said[i - 1] === heard[j - 1] ? 0 : 1)
      current[j] = Math.min(substitution, previous[j] + 1, current[j - 1] + 1)
    }
    ;[previous, current] = [current, previous]
  }
  return previous[cols - 1]
}

/**
 * Where the punctuation fell: the mark after each word, by word position. Counting marks alone
 * would score a model that sprays commas in the wrong places above one that places them right,
 * so position is what is compared. It only means anything while WER is low enough that the two
 * word sequences still line up; past roughly 20% WER, read the WER and ignore this.
 */
function markPositions(text) {
  const places = new Set()
  let index = -1
  for (const token of text.split(/\s+/).filter(Boolean)) {
    if (/[\p{L}\p{N}]/u.test(token)) index++
    const mark = token.match(/([.,!?;:])+$/)
    if (mark && index >= 0) places.add(`${index}${mark[0].slice(-1)}`)
  }
  return places
}

/**
 * Whether a recording holds what it claims to. A clip far shorter than its text could be spoken in,
 * or as quiet as the room, is a recording that failed rather than a model that misheard, and scoring
 * it buries a real result under a dud. Found one of these claiming the VAD had broken; it had not.
 *
 * A clip meant to hold no speech is left alone however loud it is: music or typing is the point of
 * those, and whether they were recorded right shows in whether words get invented over them.
 */
function suspect(audioPath, text) {
  let seconds = 0, dB = 0
  try {
    seconds = Number(execFileSync('ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audioPath],
      { encoding: 'utf8' }).trim())
    const probe = execFileSync('sh',
      ['-c', `ffmpeg -i "$1" -af volumedetect -f null - 2>&1`, 'sh', audioPath],
      { encoding: 'utf8' })
    dB = Number((probe.match(/mean_volume:\s*(-?[\d.]+)/) ?? [])[1] ?? 0)
  } catch { return null } // No ffmpeg: say nothing rather than guess.
  const spoken = text.trim().split(/\s+/).filter(Boolean).length
  // Nobody dictates faster than about five words a second, so less than that is a clip cut short.
  if (spoken && seconds < spoken / 5) return `${seconds.toFixed(1)}s for ${spoken} words: cut short?`
  if (spoken && dB < -50) return `${dB.toFixed(0)} dB average: nothing was said?`
  return null
}

/**
 * The prompt shapes what comes out: Whisper continues in the register and vocabulary it is shown.
 * These are the forms worth telling apart, so the cost of priming with a word list can be read as
 * a number rather than argued from first principles.
 */
const PROMPTS = {
  none: () => '',
  style: () => STYLE_PROMPT,
  // What the app builds today: a bare comma list, here at the size the screen harvest reaches.
  wordlist: () => JARGON.join(', '),
  styleThenWords: () => `${STYLE_PROMPT} ${JARGON.slice(0, 12).join(', ')}.`
}

/** Stands in for the screen harvest: the shape and size of list the app assembles, not its content. */
const JARGON = [
  'TypeScript', 'JavaScript', 'Python', 'React', 'Next.js', 'Electron', 'Node.js', 'GitHub',
  'VS Code', 'Cursor', 'Copilot', 'ChatGPT', 'Claude', 'Gemini', 'API', 'JSON', 'PR', 'Git',
  'bug', 'refactor', 'Supabase', 'GraphQL', 'JWT', 'Redis', 'ElevenLabs', '-bs 1', 'staging branch',
  'commit', 'endpoint', 'OAuth', 'Docker', 'deploy', 'handshake', 'webhook', 'migration', 'schema',
  'pipeline', 'runtime', 'bundler', 'linter', 'payload', 'nullable', 'dependency', 'middleware',
  'serverless', 'container', 'namespace', 'compiler', 'repository', 'branch', 'rebase', 'stash'
]

async function transcribe(config, audioPath, promptTerms) {
  const temp = mkdtempSync(join(os.tmpdir(), 'wiser-wer-'))
  const out = join(temp, 'out')
  const prompt = (PROMPTS[config.prompt] ?? PROMPTS.none)()
  try {
    await run(CLI, [
      '-m', join(MODELS, config.model),
      '-f', audioPath,
      '-l', config.language ?? 'auto', '-otxt', '-nt', '-t', '8', '-fa',
      ...(prompt ? ['--prompt', prompt] : []),
      ...config.args,
      '-of', out
    ], { maxBuffer: 1 << 24 })
    return readFileSync(`${out}.txt`, 'utf8').trim()
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const only = argv.includes('--config') ? argv[argv.indexOf('--config') + 1] : null
  const tag = argv.includes('--tag') ? argv[argv.indexOf('--tag') + 1] : null

  if (!existsSync(CLI)) { console.error(`No whisper-cli at ${CLI}. Run: npm run build:native`); process.exit(1) }
  if (!existsSync(MANIFEST)) {
    console.error(`No fixture manifest at ${MANIFEST}.`)
    console.error('Record some dictations first, then describe them there. See fixtures/dictation/README.md.')
    process.exit(1)
  }

  const all = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  const fixtures = (tag ? all.filter((f) => (f.tags ?? []).includes(tag)) : all)
    .map((f) => ({ ...f, path: resolve(dirname(MANIFEST), f.audio) }))
    .filter((f) => { if (!existsSync(f.path)) { console.error(`skipping, no such recording: ${f.audio}`); return false } return true })

  if (!fixtures.length) { console.error('No fixtures to run.'); process.exit(1) }

  const doubtful = fixtures.map((f) => [f, suspect(f.path, f.text)]).filter(([, why]) => why)
  if (doubtful.length) {
    console.log('\nThese recordings do not match what they say; record them again before trusting the numbers:')
    for (const [fixture, why] of doubtful) console.log(`  ${fixture.id}  ${why}`)
  }

  const names = only ? [only] : Object.keys(CONFIGS)
  console.log(`\n${fixtures.length} recordings${tag ? ` tagged ${tag}` : ''}\n`)

  const summary = []
  for (const name of names) {
    const config = CONFIGS[name]
    if (!config) { console.error(`No config called ${name}. Have: ${Object.keys(CONFIGS).join(', ')}`); continue }
    if (!existsSync(join(MODELS, config.model))) { console.log(`— ${name}: skipped, ${config.model} is not downloaded\n`); continue }

    console.log(`${name} — ${config.describe}`)
    let saidWords = 0, edits = 0, hits = 0, saidMarks = 0, heardMarks = 0, ghosts = 0, silent = 0, ms = 0
    for (const fixture of fixtures) {
      const startedAt = Date.now()
      const heard = await transcribe(config, fixture.path, fixture.promptTerms)
      ms += Date.now() - startedAt
      const said = words(fixture.text)
      const got = words(heard)
      // A fixture with no words said measures hallucination instead: anything heard is invented.
      if (said.length === 0) { silent++; if (got.length) ghosts++; continue }
      saidWords += said.length
      edits += distance(said, got)
      const wanted = markPositions(fixture.text)
      const placed = markPositions(heard)
      saidMarks += wanted.size
      heardMarks += placed.size
      for (const place of placed) if (wanted.has(place)) hits++
      if (argv.includes('--verbose')) {
        console.log(`    said:  ${fixture.text}`)
        console.log(`    heard: ${heard}\n`)
      }
    }
    const wer = saidWords ? (edits / saidWords) * 100 : 0
    // F1 over placed marks: rewards putting the right mark in the right place, nothing else.
    const precision = heardMarks ? hits / heardMarks : 0
    const recall = saidMarks ? hits / saidMarks : 0
    const punct = precision + recall ? (2 * precision * recall) / (precision + recall) * 100 : 0
    summary.push({ name, wer, punct, ghosts, silent, ms })
    console.log(`    WER ${wer.toFixed(1)}%   punctuation F1 ${punct.toFixed(0)}%` +
      (silent ? `   hallucinated on ${ghosts}/${silent} non-speech` : '') +
      `   ${(ms / fixtures.length / 1000).toFixed(1)}s per clip\n`)
  }

  if (summary.length > 1) {
    console.log('—'.repeat(72))
    const best = summary.reduce((a, b) => (b.wer < a.wer ? b : a))
    for (const row of summary) {
      console.log(`  ${row.name.padEnd(16)} WER ${row.wer.toFixed(1).padStart(5)}%` +
        `  punctF1 ${row.punct.toFixed(0).padStart(4)}%  ${(row.ms / fixtures.length / 1000).toFixed(1)}s` +
        (row === best ? '   <- lowest WER' : ''))
    }
    console.log('')
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
