#!/usr/bin/env node
// Throws strokes at the real pen, by the hundred, and says which ones became a ring.
//
// The pen's renderer (src/renderer/drawCircle.ts) is the part that decides whether a drag is a ring
// and where that ring is. This drives it in a browser over the preview page, with no Electron, no
// microphone and no server, so a shaky hand, a slow hand, a tiny loop or a loop that never closes
// can each be tried a hundred times and compared. What it CANNOT tell you is whether the Electron
// overlay is catching the mouse at all in the real app: that only shows in the app's own log, which
// scripts/pen-check.mjs reads.
//
//   node scripts/pen-stress.mjs                every shape, 5 of each
//   node scripts/pen-stress.mjs --repeat 50    50 of each (a few seconds)
//   node scripts/pen-stress.mjs --only wobble
//   node scripts/pen-stress.mjs --head         watch it draw in a real window
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PREVIEW_URL = 'http://localhost:5287/'
const DEBUG_PORT = 9333
/** Matches ANNOUNCE_AFTER_PX in drawCircle.ts: a drag shorter than this is a click. */
const RING_MINIMUM_PX = 30
const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
]

const flag = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}
const repeat = Number(flag('repeat', 5))
const only = flag('only', null)
const isHeaded = process.argv.includes('--head')

// ---------- the shapes a hand actually makes ----------

/**
 * Each shape is given the rectangle it is meant to circle and returns the points of the drag, in
 * page coordinates, with how long to wait between them. `expect` is what the pen should make of it.
 */
const VIEWPORT = { width: 1470, height: 956 }
/** A row of text in the middle of the screen, the kind of thing people circle. */
const TARGET = { left: VIEWPORT.width / 2 - 140, top: VIEWPORT.height / 2 - 30, right: VIEWPORT.width / 2 + 140, bottom: VIEWPORT.height / 2 + 30 }
const centre = { x: (TARGET.left + TARGET.right) / 2, y: (TARGET.top + TARGET.bottom) / 2 }

const ellipse = ({ steps = 48, turn = 1, radiusX = 180, radiusY = 70, wobble = 0, from = -Math.PI / 2 }) =>
  Array.from({ length: steps }, (_, step) => {
    const angle = from + (turn * 2 * Math.PI * step) / (steps - 1)
    const shake = wobble ? (Math.sin(step * 2.3) + Math.sin(step * 5.7)) * wobble : 0
    return {
      x: centre.x + Math.cos(angle) * (radiusX + shake),
      y: centre.y + Math.sin(angle) * (radiusY + shake)
    }
  })

const SHAPES = {
  circle: { what: 'a clean loop round the target', points: ellipse({}), gap: 8, expect: 'ring' },
  wobble: { what: 'a shaky hand-drawn loop', points: ellipse({ wobble: 14, steps: 70 }), gap: 10, expect: 'ring' },
  fast: { what: 'a quick flick of a loop', points: ellipse({ steps: 12 }), gap: 1, expect: 'ring' },
  slow: { what: 'a slow, deliberate loop', points: ellipse({ steps: 90 }), gap: 28, expect: 'ring' },
  open: { what: 'a loop left open, three quarters round', points: ellipse({ turn: 0.75 }), gap: 8, expect: 'ring' },
  twice: { what: 'round twice, the way people do when unsure', points: ellipse({ turn: 2, steps: 80 }), gap: 8, expect: 'ring' },
  big: { what: 'a loop round half the screen', points: ellipse({ radiusX: 520, radiusY: 300 }), gap: 6, expect: 'ring' },
  tiny: { what: 'a loop too small to count', points: ellipse({ radiusX: 3, radiusY: 2, steps: 8 }), gap: 8, expect: 'click' },
  tap: { what: 'a plain click, no movement', points: [centre, centre], gap: 8, expect: 'click' },
  underline: { what: 'a line under it instead of a loop', points: Array.from({ length: 20 }, (_, step) => ({ x: TARGET.left + (step * (TARGET.right - TARGET.left)) / 19, y: TARGET.bottom + 8 })), gap: 8, expect: 'ring', holdsTarget: false },
  paused: { what: 'a loop with a long pause halfway', points: ellipse({ steps: 40 }), gap: 8, pauseAt: 20, pauseMs: 900, expect: 'ring' },
  'hover-loop': { what: 'NO BUTTON: a loop round the target', points: ellipse({}), gap: 8, expect: 'ring', hover: true },
  'hover-shaky': { what: 'NO BUTTON: a shaky loop', points: ellipse({ wobble: 14, steps: 70 }), gap: 10, expect: 'ring', hover: true },
  'hover-approach': { what: 'NO BUTTON: move in from afar, then loop', points: [...Array.from({ length: 25 }, (_, step) => ({ x: 60 + (step * (centre.x - 60)) / 24, y: 60 + (step * (centre.y - 60)) / 24 })), ...ellipse({})], gap: 7, expect: 'ring', hover: true },
  'hover-twice': { what: 'NO BUTTON: round twice', points: ellipse({ turn: 2, steps: 80 }), gap: 8, expect: 'ring', hover: true },
  'hover-kinky': {
    what: 'NO BUTTON: a loop that kinks on the way round',
    points: ellipse({ steps: 60 }).flatMap((point, step) =>
      step % 15 === 7 ? [point, { x: point.x + 7, y: point.y + 7 }, { x: point.x + 13, y: point.y - 6 }, { x: point.x + 1, y: point.y - 9 }, point] : [point]
    ),
    gap: 8,
    expect: 'ring',
    hover: true
  },
  'hover-threequarters': { what: 'NO BUTTON: three quarters round, then let go', points: ellipse({ turn: 0.85, steps: 44 }), gap: 8, expect: 'ring', hover: true },
  'hover-small': { what: 'NO BUTTON: a loop too small to hold anything', points: ellipse({ radiusX: 17, radiusY: 12, steps: 26 }), gap: 8, expect: 'click', hover: true },
  'hover-open': { what: 'NO BUTTON: a half turn, then let go', points: ellipse({ turn: 0.5 }), gap: 8, expect: 'click', hover: true },
  'hover-straight': { what: 'NO BUTTON: just moving the cursor across', points: Array.from({ length: 40 }, (_, step) => ({ x: 120 + step * 30, y: centre.y })), gap: 6, expect: 'click', hover: true },
  backtrack: { what: 'round, then back the way it came', points: [...ellipse({ turn: 0.6, steps: 24 }), ...ellipse({ turn: 0.6, steps: 24 }).reverse()], gap: 8, expect: 'ring' }
}

// ---------- a very small CDP client ----------

async function connect(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl)
  const pending = new Map()
  let nextId = 0
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error('could not open the debugger socket')), { once: true })
  })
  socket.addEventListener('message', (message) => {
    const reply = JSON.parse(message.data)
    const waiting = pending.get(reply.id)
    if (!waiting) return
    pending.delete(reply.id)
    if (reply.error) waiting.reject(new Error(reply.error.message))
    else waiting.resolve(reply.result)
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })
  return { send, close: () => socket.close() }
}

/** Runs an expression in the page and gives back its value. */
const evaluate = async (cdp, expression) => {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? 'the page threw')
  return result.value
}

const mouse = (cdp, type, { x, y }, isDown = true) =>
  cdp.send('Input.dispatchMouseEvent', {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: isDown ? 'left' : 'none',
    buttons: isDown && type !== 'mouseReleased' ? 1 : 0,
    clickCount: 1,
    // Control+Option held, the way the pen is armed in the app.
    modifiers: 2 | 1
  })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------- one stroke ----------

async function drawOne(cdp, shape) {
  await evaluate(cdp, 'window.preview.clearPen(), window.preview.pen(true), null')
  const [first, ...rest] = shape.points
  // A move before the press, the way a hand arrives at the place it is going to circle.
  await mouse(cdp, 'mouseMoved', first, false)
  if (!shape.hover) await mouse(cdp, 'mousePressed', first)
  for (const [index, point] of rest.entries()) {
    await mouse(cdp, 'mouseMoved', point, !shape.hover)
    await sleep(shape.gap)
    if (shape.pauseAt === index) await sleep(shape.pauseMs)
  }
  if (!shape.hover) await mouse(cdp, 'mouseReleased', shape.points.at(-1))
  await sleep(40)
  if (shape.hover) {
    // Letting ⌃⌥ go: a loop that never closed has to be taken back here.
    await evaluate(cdp, 'window.preview.pen(false), null')
    await sleep(20)
  }
  const notes = await evaluate(cdp, 'window.preview.penNotes.slice()')
  const circles = await evaluate(cdp, 'window.preview.penCircles.slice()')
  await evaluate(cdp, 'window.preview.pen(false), null')

  // Every ring this one gesture produced: more than one means a single circle was sent several times.
  const rings = circles.filter((report) => report.phase === 'done' && report.stroke)
  const done = circles.find((report) => report.phase === 'done')
  const ring = rings[rings.length - 1]?.stroke ?? done?.stroke ?? null
  const lifted = notes.find((note) => note.startsWith('lifted after'))
  const closed = notes.find((note) => note.startsWith('a ring closed'))
  const pixels = Math.round(ring?.length ?? Number(/(\d+) px/.exec(lifted ?? closed ?? '')?.[1] ?? 0))
  return { ring, ringCount: rings.length, pixels, notes, announcedWhileDrawing: circles.some((report) => report.phase === 'drawing') }
}

/** Does the ring the pen reported actually hold what the stroke went round? */
function holdsTheTarget(ring) {
  if (!ring) return false
  const grew = { left: Math.min(ring.left, ring.right), right: Math.max(ring.left, ring.right), top: Math.min(ring.top, ring.bottom), bottom: Math.max(ring.top, ring.bottom) }
  return grew.left <= centre.x && grew.right >= centre.x && grew.top <= centre.y && grew.bottom >= centre.y
}

// ---------- run ----------

const browserPath = CHROMES.find((path) => existsSync(path))
if (!browserPath) {
  console.error(`No Chrome-like browser found. Looked in:\n${CHROMES.map((path) => `  ${path}`).join('\n')}`)
  process.exit(1)
}

// The preview server, started here unless it is already up.
let preview = null
const isPreviewUp = async () => {
  try {
    await fetch(PREVIEW_URL, { signal: AbortSignal.timeout(800) })
    return true
  } catch {
    return false
  }
}
if (!(await isPreviewUp())) {
  console.log('starting the preview server (npm run preview:ui)…')
  preview = spawn('npm', ['run', 'preview:ui'], { cwd: process.cwd(), stdio: 'ignore', detached: false })
  for (let tries = 0; tries < 40; tries += 1) {
    await sleep(500)
    if (await isPreviewUp()) break
  }
  if (!(await isPreviewUp())) {
    console.error('the preview server never came up on :5287')
    preview?.kill()
    process.exit(1)
  }
}

const profile = mkdtempSync(join(tmpdir(), 'wiser-pen-'))
const browser = spawn(
  browserPath,
  [
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    ...(isHeaded ? ['--window-size=1470,956'] : ['--headless=new']),
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--force-device-scale-factor=1',
    PREVIEW_URL
  ],
  { stdio: 'ignore' }
)

const stop = () => {
  browser.kill()
  if (preview) {
    preview.kill()
    // Vite's child survives a kill of the npm wrapper.
    try {
      execFileSync('pkill', ['-f', 'preview/vite.config.ts'], { stdio: 'ignore' })
    } catch {}
  }
}
process.on('exit', stop)
process.on('SIGINT', () => process.exit(130))

let page = null
for (let tries = 0; tries < 40 && !page; tries += 1) {
  await sleep(300)
  try {
    const targets = await (await fetch(`http://localhost:${DEBUG_PORT}/json/list`)).json()
    page = targets.find((target) => target.type === 'page' && target.url.startsWith(PREVIEW_URL))
  } catch {}
}
if (!page) {
  console.error('the browser never reported a page for the preview')
  process.exit(1)
}

const cdp = await connect(page.webSocketDebuggerUrl)
await cdp.send('Runtime.enable')
await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
// The preview is a module that awaits imports: wait for its debug handle rather than a fixed pause.
for (let tries = 0; tries < 60; tries += 1) {
  if (await evaluate(cdp, 'Boolean(window.preview && window.preview.clearPen)')) break
  await sleep(200)
}
if (!(await evaluate(cdp, 'Boolean(window.preview && window.preview.clearPen)'))) {
  console.error('window.preview.clearPen is missing: is preview/preview.ts the version with pen recording?')
  process.exit(1)
}

// The preview's control panel sits over the page; a stroke must reach the pen, not a button.
await evaluate(cdp, "document.querySelectorAll('.controls').forEach((panel) => (panel.style.display = 'none')), null")
// Armed first: the draw layer only takes the mouse while the pen is out, which is the point of it.
await evaluate(cdp, 'window.preview.pen(true), null')
const seenBy = await evaluate(cdp, `(() => { const element = document.elementFromPoint(${Math.round(centre.x)}, ${Math.round(centre.y)}); return element ? element.id || element.className || element.tagName : 'nothing' })()`)
await evaluate(cdp, 'window.preview.pen(false), null')
if (!String(seenBy).includes('draw-layer')) {
  console.error(`The middle of the page belongs to "${seenBy}", not the pen's draw layer: a stroke there would not reach the pen.`)
  process.exit(1)
}

const chosen = Object.entries(SHAPES).filter(([name]) => !only || name.includes(only))
if (chosen.length === 0) {
  console.error(`no shape matches "${only}". Try: ${Object.keys(SHAPES).join(', ')}`)
  process.exit(1)
}
console.log(`${browserPath.split('/').pop()}${isHeaded ? '' : ' (headless)'} · ${repeat} of each shape · a ring must be at least ${RING_MINIMUM_PX} px\n`)
console.log(`${'shape'.padEnd(17)}${'what a hand is doing'.padEnd(43)}${'rings'.padEnd(8)}${'px'.padEnd(7)}holds the target`)

let failures = 0
const shown = new Set()
for (const [name, shape] of chosen) {
  let rings = 0
  let held = 0
  let pixelTotal = 0
  const trouble = new Set()
  for (let round = 0; round < repeat; round += 1) {
    const result = await drawOne(cdp, shape)
    pixelTotal += result.pixels
    if (result.ring) {
      rings += 1
      if (holdsTheTarget(result.ring)) held += 1
    }
    const wantsRing = shape.expect === 'ring'
    if (wantsRing !== Boolean(result.ring)) trouble.add(wantsRing ? 'no ring where one was wanted' : 'a ring from what should have been a click')
    if (wantsRing && shape.holdsTarget !== false && result.ring && !holdsTheTarget(result.ring)) trouble.add('the ring missed what was circled')
    if (wantsRing && result.ring && !result.announcedWhileDrawing) trouble.add('the server was never told a ring was coming')
    if (result.ringCount > 1) trouble.add(`one gesture sent ${result.ringCount} rings, so the crop is a sliver of what was circled`)
    // The pen's own account of a trial that went wrong, which is where the reason usually is.
    if (trouble.size && !shown.has(name)) {
      shown.add(name)
      for (const note of result.notes) trouble.add(`pen said: ${note}`)
    }
  }
  const wanted = shape.expect === 'ring' ? repeat : 0
  const isGood = rings === wanted && !trouble.size && (shape.expect !== 'ring' || shape.holdsTarget === false || held === repeat)
  if (!isGood) failures += 1
  console.log(
    `${(isGood ? '✓ ' : '× ') + name.padEnd(15)}${shape.what.padEnd(43)}${`${rings}/${repeat}`.padEnd(8)}${String(Math.round(pixelTotal / repeat)).padEnd(7)}${shape.expect === 'ring' && shape.holdsTarget !== false ? `${held}/${repeat}` : '—'}`
  )
  for (const note of trouble) console.log(`${' '.repeat(17)}· ${note}`)
}

console.log(`\n${chosen.length - failures} of ${chosen.length} shapes behaved. ${failures ? 'A × above is a real pen bug, in the renderer, reproducible without the app.' : 'The stroke side of the pen is sound; if circling fails in the app, it is the overlay not getting the mouse (scripts/pen-check.mjs).'}`)
cdp.close()
process.exit(failures ? 1 : 0)
