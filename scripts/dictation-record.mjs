#!/usr/bin/env node
/**
 * Records the fixture set: the recordings the word error rate is measured against.
 *
 * Shows one line at a time from fixtures/dictation/prompts.json, records while you read it,
 * and writes fixtures/dictation/manifest.json as it goes. The three "say nothing" clips are
 * how hallucination on noise gets measured, so they matter as much as the spoken ones.
 *
 * Enter starts a clip, Enter stops it. "s" skips, "r" re-records the last one, "q" saves and quits.
 * Quitting part-way is fine: what has been recorded is already in the manifest.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import readline from 'node:readline'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIR = join(ROOT, 'fixtures', 'dictation')
const PROMPTS = join(DIR, 'prompts.json')
const MANIFEST = join(DIR, 'manifest.json')
const AUDIO = join(DIR, 'audio')
/** What whisper.cpp wants: 16 kHz, mono, signed 16-bit. Anything else it resamples, losing a little. */
const FFMPEG_ARGS = ['-f', 'avfoundation', '-i', ':0', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-y']

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const ask = (q) => new Promise((done) => rl.question(q, done))

/** One clip, from Enter to Enter. ffmpeg stops cleanly on "q", which flushes the wav header. */
function record(outPath) {
  return new Promise((done, fail) => {
    const ff = spawn('ffmpeg', [...FFMPEG_ARGS, outPath], { stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    ff.stderr.on('data', (chunk) => { stderr += chunk })
    const stop = () => { try { ff.stdin.write('q') } catch { ff.kill('SIGINT') } }
    rl.once('line', stop)
    ff.on('close', (code) => {
      rl.removeListener('line', stop)
      if (code === 0 || existsSync(outPath)) done()
      else fail(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`))
    })
    ff.on('error', fail)
  })
}

async function main() {
  if (!existsSync(PROMPTS)) { console.error(`No prompt list at ${PROMPTS}`); process.exit(1) }
  mkdirSync(AUDIO, { recursive: true })
  const prompts = JSON.parse(readFileSync(PROMPTS, 'utf8'))
  const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : []
  const byId = new Map(manifest.map((entry) => [entry.id, entry]))

  console.log(`\n${prompts.length} clips. Enter starts, Enter stops. "s" skips, "r" redoes, "q" saves and quits.`)
  console.log(`Speak the way you normally dictate: same distance, same pace, no reading voice.\n`)

  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i]
    const outPath = join(AUDIO, `${prompt.id}.wav`)
    if (byId.has(prompt.id) && existsSync(outPath)) { console.log(`  ${prompt.id}  already recorded, skipping`); continue }

    console.log(`\n[${i + 1}/${prompts.length}] ${prompt.id}  (${(prompt.tags ?? []).join(', ')})`)
    if (prompt.say) console.log(`\n   "${prompt.say}"\n`)
    if (prompt.note) console.log(`   ** ${prompt.note} **\n`)

    const answer = (await ask('   Enter to record (s skip, q quit): ')).trim().toLowerCase()
    if (answer === 'q') break
    if (answer === 's') continue

    console.log('   recording... Enter to stop')
    try { await record(outPath) } catch (error) { console.error(`   failed: ${error.message}`); continue }

    const after = (await ask('   saved. Enter to keep, r to redo: ')).trim().toLowerCase()
    if (after === 'r') { i--; continue }

    byId.set(prompt.id, {
      id: prompt.id,
      audio: `audio/${prompt.id}.wav`,
      // `expect` is the written form when it differs from what is read aloud (numbers, money, dates).
      text: prompt.expect ?? prompt.say ?? '',
      tags: prompt.tags ?? []
    })
    writeFileSync(MANIFEST, JSON.stringify([...byId.values()], null, 2) + '\n')
  }

  writeFileSync(MANIFEST, JSON.stringify([...byId.values()], null, 2) + '\n')
  console.log(`\n${byId.size} clips in ${MANIFEST}`)
  console.log(`Now run: node scripts/dictation-wer.mjs\n`)
  rl.close()
}

main().catch((error) => { console.error(error); process.exit(1) })
