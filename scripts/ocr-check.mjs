#!/usr/bin/env node
// Asks the real ax-ocr where words are, then photographs that exact place to see if they are there.
//
// A box is easy to return and hard to trust: the arithmetic from Vision's fractions-of-an-image, measured
// from the bottom, to the screen's points, measured from the top, past a Retina display's two pixels per
// point, is four chances to be wrong and every one of them returns a plausible-looking rectangle. So this
// does not inspect the number. It takes the rectangle ax-ocr gives for some words, photographs the screen
// at precisely that rectangle, reads THAT, and asks whether the words are in it. Wrong arithmetic cannot
// survive the round trip.
//
// Two measurements matter and are reported separately:
//
//   whole lines     — the words Vision read as one line, asked for entire. The easy case.
//   words inside    — ONE word out of a longer line. This is the case that matters: Vision reads a row of
//                     separate buttons as a single line ("YouTube lJ wellfound"), and the middle of that
//                     line is the gap between two of them. A click there hits nothing.
//
// Everything is captured and checked in one run, seconds apart, because the screen moves: comparing a
// box against a screenshot taken a minute earlier reads text from whatever has since scrolled into that
// spot, which looks exactly like a coordinate bug and is not one.
//
// Nothing is ever clicked. It only looks.
//
//   node scripts/ocr-check.mjs              ten words, both kinds
//   node scripts/ocr-check.mjs --words 25   more of them
//   node scripts/ocr-check.mjs --quiet      the table and the verdict only
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HELPER = 'build/native/ax-ocr'
/** Room around a box before photographing it: Vision will not read a 50x9 point sliver on its own. */
const PADDING_POINTS = 12

const flag = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}
const wordCount = Number(flag('words', 10))
const isQuiet = process.argv.includes('--quiet')

if (process.platform !== 'darwin') {
  console.error('ax-ocr is macOS only.')
  process.exit(1)
}
if (!existsSync(HELPER)) {
  console.error(`No ${HELPER}. Build it first:\n  node scripts/build-native.mjs`)
  process.exit(1)
}

const workspace = mkdtempSync(join(tmpdir(), 'wiser-ocr-check-'))
process.on('exit', () => rmSync(workspace, { recursive: true, force: true }))

/** One run of the helper; never throws, because a helper that times out is a result too. */
function read(image, argument) {
  return new Promise((done) => {
    const startedAt = Date.now()
    execFile(HELPER, [image, argument], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      const ms = Date.now() - startedAt
      if (!stdout) return done({ ms, failed: error ? 'no answer' : 'empty answer' })
      try {
        done({ ms, ...JSON.parse(stdout) })
      } catch {
        done({ ms, failed: 'unreadable answer' })
      }
    })
  })
}

function capture(path, rect) {
  const args = ['-x', '-t', 'png']
  if (rect) args.push('-R', rect)
  else args.push('-D', '1')
  args.push(path)
  try {
    execFileSync('/usr/sbin/screencapture', args, { stdio: 'ignore', timeout: 15_000 })
    return existsSync(path)
  } catch {
    return false
  }
}

/**
 * Are the words read back from that rectangle?
 *
 * Judged loosely on purpose, because this is testing the arithmetic and not Vision's spelling. All the
 * lines found in the crop are run together first: a phrase can be read as one line on the whole screen
 * and as two in a close-up of itself ("Code File" became "Code" and "File"), and that is not a wrong
 * place. Punctuation is then dropped from both sides, because the same glyph read twice is not always
 * read the same ("C** pg.cpp" against "C+* pg.cpp"), and a mark Wiser never asked about should not
 * decide whether the rectangle was right. The first and last letter are allowed to be missing too:
 * Vision clips a letter at the edge of a crop.
 */
const holds = (lines, word) => {
  const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const haystack = plain(lines.join(' '))
  const wanted = plain(word)
  if (!wanted || !haystack) return false
  return haystack.includes(wanted) || (wanted.length >= 5 && haystack.includes(wanted.slice(1, -1)))
}

// ---------- read the screen as it is now ----------

const screenPath = join(workspace, 'screen.png')
if (!capture(screenPath)) {
  console.error('Could not photograph the screen. Does this terminal have Screen Recording permission?')
  process.exit(1)
}
const listing = await read(screenPath, '--list')
if (listing.failed || !listing.ok) {
  console.error(`ax-ocr could not read it: ${listing.failed ?? listing.reason ?? 'it said no'}`)
  process.exit(1)
}
console.log(`  read ${listing.count} lines off the screen in ${listing.ms}ms\n`)

// Lines read exactly once, so a hit cannot be a different copy of the same words somewhere else.
const seen = new Map()
for (const line of listing.lines) {
  const key = line.text.trim().toLowerCase()
  seen.set(key, (seen.get(key) ?? 0) + 1)
}
const unique = listing.lines.filter((line) => seen.get(line.text.trim().toLowerCase()) === 1)

/** The words to ask for: some whole lines, and some single words out of longer lines. */
const asks = []
for (const line of unique) {
  if (asks.length >= wordCount) break
  const text = line.text.trim()
  const words = text.split(/\s+/).filter((word) => word.length >= 5 && /^[\p{L}\p{N}]+$/u.test(word))
  // A single word out of a line of several is the case worth testing; it needs to appear once in the line.
  if (text.split(/\s+/).length >= 2 && words.length > 0) {
    const word = words.find((candidate) => text.toLowerCase().split(candidate.toLowerCase()).length === 2)
    if (word && seen.get(word.toLowerCase()) === undefined) {
      asks.push({ kind: 'words inside', ask: word, line: text })
      continue
    }
  }
  // Only lines that are really words. A row of toolbar icons comes back as "gJEI&*,Of/=" — Vision
  // guessing at pictures — and reads differently every time, so testing against it measures nothing
  // except its own noise. Mostly letters, digits and spaces, or it is not a line of text.
  const letters = (text.match(/[\p{L}\p{N} ]/gu) ?? []).length
  if (text.length >= 5 && text.length <= 40 && letters / text.length >= 0.75) {
    asks.push({ kind: 'whole line', ask: text, line: text })
  }
}

// ---------- ask, then photograph the answer ----------

const score = { 'whole line': { asked: 0, right: 0 }, 'words inside': { asked: 0, right: 0 } }
const missed = []
let notFound = 0

for (const [index, { kind, ask, line }] of asks.entries()) {
  const hit = await read(screenPath, ask)
  if (!hit.ok) {
    notFound += 1
    if (!isQuiet) console.log(`  ${kind.padEnd(13)} "${ask}" → not found (${hit.reason ?? hit.failed})`)
    continue
  }
  const box = hit.box
  const rect = [box.x - PADDING_POINTS, box.y - PADDING_POINTS, box.width + 2 * PADDING_POINTS, box.height + 2 * PADDING_POINTS].join(',')
  const cropPath = join(workspace, `crop-${index}.png`)
  if (!capture(cropPath, rect)) {
    if (!isQuiet) console.log(`  ${kind.padEnd(13)} "${ask}" → could not photograph ${rect}`)
    continue
  }
  const crop = await read(cropPath, '--list')
  const lines = (crop.lines ?? []).map((one) => one.text)
  const right = holds(lines, ask)
  score[kind].asked += 1
  if (right) score[kind].right += 1
  else missed.push({ kind, ask, line, point: hit.point, box, lines })
  if (!isQuiet) {
    console.log(
      `  ${kind.padEnd(13)} "${ask}" → (${hit.point.x},${hit.point.y}) ${right ? 'THERE' : 'NOT THERE'}${right ? '' : `  read instead: ${lines.slice(0, 3).join(' | ') || '(nothing)'}`}`
    )
  }
}

// ---------- the verdict ----------

console.log('\n  kind           asked  landed on the words')
for (const [kind, tally] of Object.entries(score)) {
  const percent = tally.asked ? `${Math.round((tally.right / tally.asked) * 100)}%` : '—'
  console.log(`  ${kind.padEnd(13)}  ${String(tally.asked).padStart(5)}  ${String(tally.right).padStart(5)}  ${percent}`)
}
if (notFound) console.log(`  ${notFound} of the words ax-ocr had just read were not found when asked for; that is a bug in matching, not in the arithmetic.`)

for (const miss of missed) {
  console.log(`\n  MISSED "${miss.ask}"`)
  console.log(`    read as part of: "${miss.line}"`)
  console.log(`    pointed at ${miss.point.x},${miss.point.y} (box ${miss.box.x},${miss.box.y} ${miss.box.width}x${miss.box.height})`)
  console.log(`    that place actually reads: ${miss.lines.slice(0, 4).join(' | ') || '(nothing)'}`)
}

const totalAsked = score['whole line'].asked + score['words inside'].asked
const totalRight = score['whole line'].right + score['words inside'].right
console.log(
  `\n  ${totalRight} of ${totalAsked} answers landed on the words they named.${missed.length ? ' A miss above is a coordinate bug, unless the screen moved under it.' : ''}`
)
console.log('  Nothing was clicked.')
process.exit(missed.length === 0 && totalAsked > 0 ? 0 : 1)
