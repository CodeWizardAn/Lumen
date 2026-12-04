#!/usr/bin/env node
// Reads Wiser's log and scores every walkthrough in it, the way docs/walkthrough-design.md measures
// them: per step, how the control was found, how the step ended, and how long from their click to
// the next light (the launch bar is under 2 s at the median); per walkthrough, whether it reached
// the end by itself. The walkthrough writes one line per thing that happens (src/main/walkthrough.ts
// -> `walkthrough: ...`), so this needs nothing but the log.
//
// What it cannot tell you is whether the RIGHT control was lit: that is yours to note while you run
// each of the ten, by hand.
//
//   node scripts/guide-check.mjs                the live log
//   node scripts/guide-check.mjs --previous     the log from before the last restart
//   node scripts/guide-check.mjs <path>         any saved log
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOG_DIRECTORY = join(homedir(), 'Library', 'Application Support', 'Wiser')
const argument = process.argv.slice(2).find((value) => !value.startsWith('--'))
const logPath = argument ?? join(LOG_DIRECTORY, process.argv.includes('--previous') ? 'wiser.previous.log' : 'wiser.log')
/** The design's bar: from their click to the next light, at the median. */
const TARGET_SECONDS = 2

if (!existsSync(logPath)) {
  console.error(`No log at ${logPath}`)
  process.exit(1)
}

const lines = readFileSync(logPath, 'utf8').split('\n')
const walkthroughs = []
let current = null

for (const line of lines) {
  const at = line.slice(0, 12)
  const text = line.slice(line.indexOf('walkthrough: ') + 'walkthrough: '.length)
  if (!line.includes('walkthrough: ')) continue
  if (text.startsWith('started') || text.startsWith('a new one replaces')) {
    if (text.startsWith('started')) {
      current = { at, typed: text.includes('typed'), steps: [], clicksBeside: 0, nudges: 0, ending: null, misses: [], late: 0, aheadMissed: 0, movedFrom: null }
      walkthroughs.push(current)
    }
    continue
  }
  if (!current) continue
  const lit = /^step (\d+)(?: of about (\d+))? "(.*)" lit \((measured, from the screen map|the model's box|nothing to light)(, caution)?(, ahead of the answer)?\)(?:, ([\d.]+) s after the last step ended)?/.exec(text)
  if (lit) {
    const step = { step: Number(lit[1]), of: lit[2] ? Number(lit[2]) : null, label: lit[3], found: lit[4], caution: Boolean(lit[5]), toLight: lit[7] ? Number(lit[7]) : null, ended: null, litFor: null, ahead: lit[6] ? 'unanswered' : null, answerAfter: null }
    // The answer moved a step lit ahead of it: one step, first lit when the ahead light came, now where the answer put it.
    if (current.movedFrom) {
      step.ahead = 'moved'
      step.answerAfter = step.toLight
      step.toLight = current.movedFrom.toLight
      current.steps[current.steps.indexOf(current.movedFrom)] = step
      current.movedFrom = null
    } else current.steps.push(step)
    continue
  }
  const right = /^step (\d+) "(.*)" lit ahead was right(?:, ([\d.]+) s after the last step ended)?/.exec(text)
  if (right) {
    const step = current.steps.at(-1)
    if (step) {
      step.ahead = 'right'
      step.answerAfter = right[3] ? Number(right[3]) : null
    }
    continue
  }
  if (text.startsWith('the answer moved step')) {
    current.movedFrom = current.steps.at(-1) ?? null
    continue
  }
  const ended = /^step (\d+) "(.*)" ended: ([\w-]+)(?: \("(.*)"\))?, ([\d.]+) s after it was lit/.exec(text)
  if (ended) {
    const step = current.steps.findLast((candidate) => candidate.step === Number(ended[1]))
    if (step) {
      step.ended = ended[3] + (ended[4] ? ` on "${ended[4]}"` : '')
      step.litFor = Number(ended[5])
    }
    continue
  }
  if (text.includes('came after they had moved on')) current.late += 1
  else if (text.includes('said to come next, isn')) current.aheadMissed += 1
  else if (text.startsWith('a click beside the lit step')) current.clicksBeside += 1
  else if (/not taken after .*nudged/.test(text)) current.nudges += 1
  else if (text.startsWith('no answer for the next step')) current.misses.push(text)
  else if (/^(done|stopped|handed over)/.test(text)) {
    current.ending = text.replace(/ after \d+ steps? taken, in /, ' · ')
    current = null
  }
}

if (walkthroughs.length === 0) {
  console.log(`No walkthroughs in ${logPath}. Ask Wiser "how do I…" about something on your screen, then run this again.`)
  process.exit(0)
}

const median = (values) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

console.log(`${walkthroughs.length} walkthrough${walkthroughs.length === 1 ? '' : 's'} in ${logPath}\n`)
const allToLight = []
let finishedAlone = 0
walkthroughs.forEach((walkthrough, index) => {
  const finished = walkthrough.ending?.startsWith('done') ?? false
  if (finished) finishedAlone += 1
  console.log(`#${index + 1} at ${walkthrough.at}${walkthrough.typed ? ' (typed)' : ''}: ${walkthrough.ending ?? 'still going, or the app stopped mid-way'}`)
  for (const step of walkthrough.steps) {
    if (step.toLight !== null) allToLight.push(step.toLight)
    const timing = step.toLight !== null ? `lit ${step.toLight.toFixed(1)} s after the last step${step.toLight > TARGET_SECONDS ? ' (slow)' : ''}` : 'first step'
    const outcome = step.ended ? `${step.ended} after ${step.litFor?.toFixed(1)} s` : 'not taken'
    const ahead = !step.ahead
      ? ''
      : step.ahead === 'unanswered'
        ? '; lit ahead, taken before its answer came'
        : `; lit ahead, the answer ${step.ahead === 'right' ? 'agreed' : 'moved it'}${step.answerAfter !== null ? ` at ${step.answerAfter.toFixed(1)} s` : ''}`
    console.log(`   step ${step.step}${step.of ? `/${step.of}` : ''} "${step.label}"${step.caution ? ' [caution]' : ''}: ${step.found}; ${timing}${ahead}; ${outcome}`)
  }
  const extras = [
    walkthrough.clicksBeside ? `${walkthrough.clicksBeside} click${walkthrough.clicksBeside === 1 ? '' : 's'} beside the light that changed nothing` : '',
    walkthrough.nudges ? `nudged ${walkthrough.nudges}×` : '',
    walkthrough.aheadMissed ? `the next control wasn't plainly on the new screen ${walkthrough.aheadMissed}×` : '',
    walkthrough.late ? `${walkthrough.late} answer${walkthrough.late === 1 ? '' : 's'} came after the step was taken` : '',
    ...walkthrough.misses
  ].filter(Boolean)
  if (extras.length) console.log(`   ${extras.join('; ')}`)
})

const steps = walkthroughs.flatMap((walkthrough) => walkthrough.steps)
const measured = steps.filter((step) => step.found.startsWith('measured')).length
const unlit = steps.filter((step) => step.found === 'nothing to light').length
const medianToLight = median(allToLight)
const litAhead = steps.filter((step) => step.ahead)
const answerTimes = steps.map((step) => step.answerAfter).filter((value) => value !== null)
console.log('\nSummary')
console.log(`   finished by themselves: ${finishedAlone} of ${walkthroughs.length} (launch bar: 9 of 10)`)
console.log(`   steps lit: ${steps.length}, measured on the screen map ${measured}, from the model's box ${steps.length - measured - unlit}, nothing to light ${unlit}`)
console.log(
  medianToLight === null
    ? '   click to next light: no second steps yet'
    : `   click to next light: median ${medianToLight.toFixed(1)} s over ${allToLight.length} (target under ${TARGET_SECONDS} s), slowest ${Math.max(...allToLight).toFixed(1)} s`
)
if (litAhead.length) {
  const agreed = litAhead.filter((step) => step.ahead === 'right').length
  const moved = litAhead.filter((step) => step.ahead === 'moved').length
  console.log(`   lit ahead of the answer: ${litAhead.length} of ${allToLight.length} next steps; the answer agreed ${agreed}, moved ${moved}, came too late ${litAhead.length - agreed - moved}`)
  if (answerTimes.length) console.log(`   the answer itself, after their click: median ${median(answerTimes).toFixed(1)} s (what the light would have waited for)`)
}
console.log('   Not in the log: whether the right control was lit. Note that per step as you go.')
