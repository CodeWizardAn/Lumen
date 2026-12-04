#!/usr/bin/env node
// Throws names at the real ax-press, app by app, and says which ones found their control.
//
// press_control is only as good as two things, and neither shows in a unit test: whether an app
// reports its controls to Accessibility at all, and whether a name that is slightly wrong comes back
// with the right one at the top of what the window offers instead. This asks every app that is open
// right now, so the answer is about this Mac and these apps rather than a fixture.
//
// Nothing is pressed unless you ask for it. By default every check is a question — a listing, or a
// name chosen so it CANNOT match — so it is safe to run while you are working. `--press` adds the one
// real press, in a TextEdit document this script opens and closes itself, never in your own windows.
//
//   node scripts/press-check.mjs                  every open app: coverage, then near-miss ranking
//   node scripts/press-check.mjs --app Finder      just that one (matches on part of the name)
//   node scripts/press-check.mjs --labels 10       10 names mangled per app (default 5)
//   node scripts/press-check.mjs --press           also do one real press, in its own TextEdit doc
//   node scripts/press-check.mjs --quiet           the table and the verdict, no per-name lines
import { execFile, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const HELPER = 'build/native/ax-press'
/** The helper waits up to 2.5 s for a Chromium tree and walks for up to 3; this has to outlast both. */
const TIMEOUT_MS = 9_000

const flag = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}
const onlyApp = flag('app', null)
const labelCount = Number(flag('labels', 5))
const wantsPress = process.argv.includes('--press')
const isQuiet = process.argv.includes('--quiet')

if (process.platform !== 'darwin') {
  console.error('ax-press is macOS only.')
  process.exit(1)
}
if (!existsSync(HELPER)) {
  console.error(`No ${HELPER}. Build it first:\n  node scripts/build-native.mjs`)
  process.exit(1)
}

/** One run of the helper. Never throws: a helper that times out or says nothing is a result too. */
function ask(pid, argument) {
  return new Promise((done) => {
    const startedAt = Date.now()
    execFile(HELPER, [String(pid), argument], { timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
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

/** Every app with a window on screen right now, by name and pid. */
function openApps() {
  const script =
    'tell application "System Events" to get name of every application process whose background only is false'
  const pidScript =
    'tell application "System Events" to get unix id of every application process whose background only is false'
  const split = (text) => text.trim().split(',').map((part) => part.trim()).filter(Boolean)
  const names = split(execFileSync('osascript', ['-e', script], { encoding: 'utf8' }))
  const pids = split(execFileSync('osascript', ['-e', pidScript], { encoding: 'utf8' }))
  return names
    .map((name, index) => ({ name, pid: Number(pids[index]) }))
    .filter((app) => Number.isFinite(app.pid))
    .filter((app) => !onlyApp || app.name.toLowerCase().includes(onlyApp.toLowerCase()))
}

/**
 * Names a hand or a microphone would produce for `label` but an app would not: a letter gone, two
 * letters swapped, the tail cut, the case flattened. Generated from the label itself rather than
 * listed anywhere, so every app is tested in its own vocabulary.
 */
function mangles(label) {
  const middle = Math.floor(label.length / 2)
  const dropped = label.slice(0, middle) + label.slice(middle + 1)
  const swapped = label.slice(0, middle) + label.slice(middle + 1, middle + 2) + label[middle] + label.slice(middle + 2)
  return [
    { how: 'a letter gone', text: dropped },
    { how: 'two letters swapped', text: swapped },
    { how: 'the tail cut', text: label.slice(0, Math.max(3, label.length - 2)) },
    { how: 'flattened case', text: label.toLowerCase() }
  ]
}

/** Where `label` comes in the names the window offered back; -1 when it never did. */
const rankOf = (nearest, label) => (nearest ?? []).findIndex((entry) => entry.toLowerCase() === label.toLowerCase())

const rows = []
const ranking = { asked: 0, first: 0, offered: 0, missing: 0, matchedAnyway: 0 }

for (const app of openApps()) {
  const listing = await ask(app.pid, '--list')
  const row = {
    app: app.name,
    controls: listing.count ?? 0,
    inWindows: listing.inWindows ?? 0,
    seen: listing.seen ?? 0,
    ms: listing.ms,
    note: listing.failed ?? (listing.ok ? '' : 'said no')
  }
  rows.push(row)

  // Only names the app itself reported, long enough that a mangled one is still recognisable, each
  // label once: a window with forty "Close" buttons would otherwise spend the whole run on one word.
  const labels = []
  const taken = new Set()
  for (const control of listing.controls ?? []) {
    const label = (control.label ?? '').trim()
    const key = label.toLowerCase()
    if (label.length < 5 || label.length > 40 || taken.has(key)) continue
    taken.add(key)
    labels.push(label)
    if (labels.length === labelCount) break
  }

  for (const label of labels) {
    for (const { how, text } of mangles(label)) {
      // A mangle that still reads as the real name would be pressed, and pressing is not this
      // script's business: those are skipped rather than risked.
      const wouldPress = text.toLowerCase() === label.toLowerCase() || label.toLowerCase().includes(text.toLowerCase())
      if (wouldPress) {
        ranking.matchedAnyway += 1
        continue
      }
      const result = await ask(app.pid, text)
      ranking.asked += 1
      if (result.ok === true) {
        // It pressed something. That is a real finding: a name this wrong should not have matched.
        console.log(`  !! ${app.name}: "${text}" (${how}) PRESSED "${result.label}" — too loose`)
        continue
      }
      const rank = rankOf(result.nearest, label)
      if (rank === 0) ranking.first += 1
      else if (rank > 0) ranking.offered += 1
      else ranking.missing += 1
      if (!isQuiet) {
        const verdict = rank === 0 ? 'first' : rank > 0 ? `offered (#${rank + 1})` : 'NOT OFFERED'
        console.log(`  ${app.name}: "${text}" (${how}) → ${verdict}  [${label}]`)
      }
    }
  }
}

console.log('\n  app                      controls  inWindows   seen    ms  note')
for (const row of rows.sort((a, b) => b.controls - a.controls)) {
  console.log(
    `  ${row.app.slice(0, 22).padEnd(22)}  ${String(row.controls).padStart(8)}  ${String(row.inWindows).padStart(9)}  ${String(row.seen).padStart(5)}  ${String(row.ms).padStart(4)}  ${row.note}`
  )
}

const blind = rows.filter((row) => row.controls === 0)
console.log(`\n  ${rows.length} apps asked, ${rows.length - blind.length} answered with controls.`)
if (blind.length) console.log(`  nothing to press in: ${blind.map((row) => row.app).join(', ')}  (Electron and other AX-blind views)`)
const slow = rows.filter((row) => row.ms > 3_000)
if (slow.length) console.log(`  slow to answer (>3 s): ${slow.map((row) => `${row.app} ${row.ms}ms`).join(', ')}`)

if (ranking.asked) {
  const hit = ranking.first + ranking.offered
  const pct = (part) => `${Math.round((part / ranking.asked) * 100)}%`
  console.log(
    `\n  near-miss names: ${ranking.asked} asked, ${ranking.first} ranked the real control first (${pct(ranking.first)}), ` +
      `${ranking.offered} offered it lower down, ${ranking.missing} never offered it (${pct(ranking.missing)}).`
  )
  console.log(`  ${hit} of ${ranking.asked} (${pct(hit)}) gave the model a name worth trying again with.`)
  if (ranking.matchedAnyway) console.log(`  ${ranking.matchedAnyway} mangles skipped: they still read as the real name, so they would have pressed it.`)
}

if (!wantsPress) {
  console.log('\n  Nothing was pressed. Add --press for one real press, in a TextEdit document this script opens itself.')
  process.exit(0)
}

// ---------- the one real press ----------
// In a document this script opens and closes, because a press is the one thing that cannot be tried
// in someone's own window: the point of press_control is that the app really does act.
console.log('\n  pressing for real, in its own TextEdit document…')
const countWindows = () => {
  try {
    return Number(execFileSync('osascript', ['-e', 'tell application "System Events" to count windows of process "TextEdit"'], { encoding: 'utf8' }).trim())
  } catch {
    return -1
  }
}
try {
  execFileSync('open', ['-a', 'TextEdit', '-n'], { stdio: 'ignore' })
  await new Promise((done) => setTimeout(done, 2_500))
  const pid = Number(execFileSync('pgrep', ['-x', 'TextEdit'], { encoding: 'utf8' }).trim().split('\n')[0])
  const before = countWindows()
  const pressed = await ask(pid, 'New')
  await new Promise((done) => setTimeout(done, 1_500))
  const after = countWindows()
  const worked = pressed.ok === true && after > before
  const missed = await ask(pid, 'Nwe Dcoument Zzz')
  console.log(`  pressed "New": ${JSON.stringify(pressed.ok === true ? { label: pressed.label, role: pressed.role } : pressed)} in ${pressed.ms}ms`)
  console.log(`  a name that matches nothing took ${missed.ms}ms and offered ${(missed.nearest ?? []).length} names back`)
  console.log(`  TextEdit windows ${before} → ${after}: ${worked ? 'the app really acted' : 'NO CHANGE — the press did not land'}`)
  closeTextEdit()
  process.exit(worked ? 0 : 1)
} catch (error) {
  console.log(`  could not run the real press: ${error.message}`)
  closeTextEdit()
  process.exit(1)
}

/**
 * Shuts the document this script opened. `close every document without saving` is what you would reach
 * for and it hangs: TextEdit does not answer that one while an untitled window is open, and the script
 * then waits on it for ever. Quitting the app closes them and does answer.
 */
function closeTextEdit() {
  try {
    execFileSync('osascript', ['-e', 'quit app "TextEdit"'], { stdio: 'ignore', timeout: 6_000 })
  } catch {
    console.log('  TextEdit did not quit when asked; close it yourself.')
  }
}
