#!/usr/bin/env node
// Reads Wiser's log and says, for every time the pen was armed, how far the stroke got and what
// stopped it. The pen notes its own progress (src/renderer/drawCircle.ts -> `pen: ...` lines), so a
// ring that never arrives can be told apart from a ring that was never drawn.
//
//   node scripts/pen-check.mjs                 the live log, newest attempts last
//   node scripts/pen-check.mjs --previous      the log from before the last restart
//   node scripts/pen-check.mjs <path>          any saved log
//   node scripts/pen-check.mjs --watch         keeps reading as you press the keys
import { existsSync, readFileSync, watchFile } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOG_DIRECTORY = join(homedir(), 'Library', 'Application Support', 'Wiser')
const argument = process.argv.slice(2).find((value) => !value.startsWith('--'))
const isPrevious = process.argv.includes('--previous')
const isWatching = process.argv.includes('--watch')
const logPath = argument ?? join(LOG_DIRECTORY, isPrevious ? 'wiser.previous.log' : 'wiser.log')

/** A stroke this short is a click, not a ring: ANNOUNCE_AFTER_PX in drawCircle.ts. */
const RING_MINIMUM_PX = 30

const has = (notes, text) => notes.some((note) => note.includes(text))

/**
 * What stopped this attempt, and what to do about it. The order is the order the pen reports things
 * in, so the first thing missing is the thing that broke.
 */
function verdict(attempt) {
  const { notes, sentCrop } = attempt
  // A loop closed with no button held: the pen's other way in, and the one most hands reach for.
  const closed = notes.find((note) => note.startsWith('a ring closed with no button held') || note.startsWith('the keys went up round an open loop'))
  if (closed) {
    const pixels = Number(/\((\d+) px\)/.exec(closed)?.[1] ?? 0)
    if (!sentCrop) return [`a ring was drawn with no button (${pixels} px) but no crop was sent`, 'The renderer closed the loop and reported it; main never sent the circled area.']
    return [`OK: a ring drawn with no button held, ${pixels} px, crop sent`, null]
  }
  if (has(notes, 'but the pen was not armed')) {
    return ['a press arrived while the pen was not armed', 'The button went down on the overlay after it had been put away: the arming and the press are racing, or the keys were let go first.']
  }
  if (!has(notes, 'the overlay got the pen')) {
    return ['the overlay never got the pen', 'Main armed it but no overlay window took the draw state. The overlay for this display is missing or did not load.']
  }
  const pressed = notes.find((note) => note.startsWith('button down ('))
  if (!pressed) {
    if (has(notes, 'the loop was never closed')) {
      return ['a loop was started with no button held and never closed', 'The cursor turned far enough to look like circling, then the keys were let go before the loop came round. Bring the line back to where it started.']
    }
    if (has(notes, 'never came round far enough')) {
      return ['the line never came round far enough', 'The cursor moved while the pen was out but never turned most of the way round anything, so there was nothing to crop.']
    }
    if (has(notes, 'a crossing too small')) {
      return ['the loop was too small to be a ring', 'The line crossed itself, but round too little to be a circle round anything. Draw a bigger loop.']
    }
    if (has(notes, 'button not pressed') || has(notes, 'a loop is taking shape')) {
      return ['moved over the overlay without drawing a ring', 'The cursor moved with no button held, which is a fine way to circle, but no loop ever closed and no button was pressed either.']
    }
    if (has(notes, 'button down but no stroke began')) {
      return ['the press never reached the canvas', 'The pointer moved over the overlay with a button held, but pointerdown did not arrive: something is sitting above the draw layer and taking the press.']
    }
    if (has(notes, 'the pointer reached the overlay')) {
      return ['the pointer arrived and then nothing', 'The overlay is getting mouse events but neither a move nor a press followed.']
    }
    const travelled = Number(/the cursor travelled (\d+) px/.exec(notes.find((note) => note.includes('the cursor travelled')) ?? '')?.[1] ?? -1)
    if (travelled === 0 || (travelled > 0 && travelled < 20)) {
      return [`the cursor barely moved (${travelled} px), so nothing was drawn`, 'Not a fault: the pen was out but the hand stayed still, so this was a question without a circle.']
    }
    if (travelled >= 20) {
      return [`the overlay is not catching the mouse (the cursor moved ${travelled} px and the overlay saw none of it)`, 'The cursor travelled across the screen while the pen was armed and not one pointer event reached the overlay. The window is still ignoring mouse events while armed.']
    }
    return ['no pointer events reached the overlay', 'The pen was armed and nothing arrived. This log predates cursor tracking, so it cannot say whether the overlay missed the mouse or the hand simply never moved: run it again on a fresh log.']
  }
  const lifted = notes.find((note) => note.startsWith('lifted after'))
  if (has(notes, 'the system cancelled the stroke')) {
    return ['the system cancelled the stroke', 'macOS took the pointer capture away mid-stroke.']
  }
  if (!lifted) return ['the stroke never ended', 'The button went down and no lift was seen: the keys were let go mid-stroke, or the log stops here.']
  const pixels = Number(/lifted after (\d+) px/.exec(lifted)?.[1] ?? 0)
  if (pixels < RING_MINIMUM_PX) {
    return [`a click, not a ring (${pixels} px)`, `The stroke was shorter than ${RING_MINIMUM_PX} px, so it counts as a click. Draw a bigger loop.`]
  }
  if (!sentCrop) {
    return [`a ring was drawn (${pixels} px) but no crop was sent`, 'The renderer finished the ring and reported it; main never sent the circled area. The break is on the main side, after reportCircle.']
  }
  return [`OK: ring of ${pixels} px, crop sent`, null]
}

function report() {
  if (!existsSync(logPath)) {
    console.error(`No log at ${logPath}\nRun the app once (npm run dev) and press the keys.`)
    process.exit(1)
  }
  const lines = readFileSync(logPath, 'utf8').split('\n')
  const attempts = []
  for (const line of lines) {
    const penNote = /\[wiser\] pen: (.*)$/.exec(line)
    const at = /^(\d\d:\d\d:\d\d\.\d\d\d)/.exec(line)?.[1] ?? '--:--:--'
    if (penNote) {
      const note = penNote[1]
      if (note === 'armed') attempts.push({ at, notes: [], sentCrop: null })
      else attempts.at(-1)?.notes.push(note)
      continue
    }
    if (line.includes('circled area sent')) {
      const attempt = attempts.at(-1)
      if (attempt) attempt.sentCrop = /circled area sent \(([^)]*)\)/.exec(line)?.[1] ?? 'yes'
    }
  }

  console.log(`${logPath}\n${attempts.length} time${attempts.length === 1 ? '' : 's'} the pen was armed\n`)
  if (attempts.length === 0) {
    console.log('No "pen: armed" line in this log, so the keys for circle to ask were never held during this run.')
    console.log(`Hold ⌃ Control + ⌥ Option, circle something, let go. Then run this again.`)
    return
  }
  const fixes = new Map()
  for (const [index, attempt] of attempts.entries()) {
    const [summary, fix] = verdict(attempt)
    // A press where the hand never moved is not a failure, just not a drawing.
    const isNothingDrawn = summary.startsWith('the cursor barely moved')
    const mark = isNothingDrawn ? '–' : fix ? '×' : '✓'
    console.log(`${mark} ${String(index + 1).padStart(3)}. ${attempt.at}  ${summary}`)
    for (const note of attempt.notes) console.log(`         · ${note}`)
    if (attempt.sentCrop) console.log(`         · crop sent (${attempt.sentCrop})`)
    if (fix && !isNothingDrawn) fixes.set(summary, fix)
  }
  const judged = attempts.filter((attempt) => !verdict(attempt)[0].startsWith('the cursor barely moved'))
  const good = judged.filter((attempt) => !verdict(attempt)[1]).length
  const stillOnes = attempts.length - judged.length
  console.log(`\n${good} of ${judged.length} drawings reached the server as a circled area.${stillOnes ? ` (${stillOnes} more had the pen out with the hand still, which is not a drawing.)` : ''}`)
  for (const [summary, fix] of fixes) console.log(`\n${summary}\n  ${fix}`)
}

report()
if (isWatching) {
  console.log('\nwatching… press ⌃⌥ and circle; Ctrl+C to stop\n')
  watchFile(logPath, { interval: 500 }, () => {
    console.clear()
    report()
  })
}
