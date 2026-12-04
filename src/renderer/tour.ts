import '@fontsource-variable/fredoka'
import type { AnswerCard, BuddyTone, TourKeys, WiserTourBridge } from '../shared/ipc'
import { applyBuddyColors, BUDDIES, buddyById, keycapsHtml, type Buddy } from './buddies'
import { Companion, drawCompanion } from './companion'
import { enableSticker3D } from './tilt3d'

declare global {
  interface Window {
    wiserTour: WiserTourBridge
  }
}

/**
 * The 60-second tour, on the sticker board: the user's buddy talks them
 * through four sample screens taped to the board, each with one thing to try
 * with the real Wiser. A step is done when its card shows up (any card counts: the user
 * got an answer) or, for dictation, when words land in the note; then the next
 * one slides in. It starts by introducing the capsule that sits beside their
 * cursor, played by the real capsule. All the sample content is ours, written here.
 */

/** Long enough to enjoy the card before the screen changes under it. */
const NEXT_STEP_AFTER_MS = 2_400
/** Dictated words in the note: this many characters means it worked. */
const DICTATED_CHARACTERS = 12

interface Step {
  /** The station's name on the path. */
  station: string
  title: string
  lede: string
  /** Which hotkey: ask Wiser out loud, dictate, or type a question silently. 'meet' is nothing to try: the capsule is shown. */
  gesture: 'ask' | 'dictate' | 'silent' | 'meet'
  say: string
  appTitle: string
  /** Trusted markup: the sample screen, written here. */
  screen: string
  /** The card kinds this step hopes for (any card still completes it). */
  expects: Array<AnswerCard['kind']>
  doneMessage: string
  /** What to do, while it waits, when it is more than asking (the walkthrough: click what lights up). */
  hint?: string
}

/** What the capsule beside the cursor is doing, said in a few words: the rows beside it in the first step. */
const CAPSULE_MOODS = [
  { id: 'rest', name: 'Waiting', line: 'A quiet capsule by your cursor. Nothing is listening.' },
  { id: 'listening', name: 'Listening', line: 'A dot that pulses while you hold the keys, and grows with your voice.' },
  { id: 'thinking', name: 'Thinking', line: 'Three dots bob while it works out your answer.' },
  { id: 'speaking', name: 'Speaking', line: 'Bars dance with its voice.' },
  { id: 'looking', name: 'Red dot', line: 'It looked at your screen for this answer. Never otherwise.' },
  { id: 'error', name: 'A dash', line: 'Something went wrong. Ask again.' }
]

/** The capsule's day in one loop, played by the real thing: which mood, for how long, how loud, and which rows to light. */
const CAPSULE_SHOWREEL: Array<{ tone: BuddyTone; looking: boolean; seconds: number; voice: (seconds: number) => number; rows: string[] }> = [
  { tone: 'ready', looking: false, seconds: 2.2, voice: () => 0, rows: ['rest'] },
  // They start quietly (a heartbeat) and get louder: dots join in from the middle.
  { tone: 'listening', looking: false, seconds: 3.4, voice: (t) => Math.min(1, t / 1.4) * (0.55 + 0.4 * Math.sin(t * 6.2) * Math.sin(t * 2.4)), rows: ['listening'] },
  { tone: 'thinking', looking: true, seconds: 2.2, voice: () => 0, rows: ['thinking', 'looking'] },
  { tone: 'speaking', looking: true, seconds: 3.2, voice: (t) => 0.55 + 0.35 * Math.sin(t * 6.5) * Math.sin(t * 2.1), rows: ['speaking', 'looking'] },
  { tone: 'error', looking: false, seconds: 2, voice: () => 0, rows: ['error'] }
]
/** The canvas is this many CSS pixels across, and the capsule is drawn this many times its natural size. */
const CAPSULE_CANVAS = { width: 360, height: 120, zoom: 2.6 }

const STEPS: Step[] = [
  {
    station: 'Meet',
    title: 'Meet the capsule',
    lede: 'This small capsule follows your cursor and shows what Wiser is doing, so you never have to wonder.',
    gesture: 'meet',
    say: '',
    appTitle: 'Next to your cursor',
    expects: [],
    doneMessage: '',
    screen: `
      <div class="capsule-demo">
        <div class="capsule-demo__stage"><canvas class="capsule-demo__canvas" aria-hidden="true"></canvas></div>
        <ul class="capsule-demo__moods">
          ${CAPSULE_MOODS.map((mood) => `<li><button type="button" class="capsule-demo__mood" data-mood="${mood.id}" data-on="false"><strong>${mood.name}</strong><span>${mood.line}</span></button></li>`).join('')}
        </ul>
      </div>`
  },
  {
    station: 'Ask',
    title: 'Ask about your screen',
    lede: 'Wiser sees what you see. Ask, and the answer appears right next to your cursor. Can’t talk? Press ⌃⇧Space and type instead.',
    gesture: 'ask',
    say: '“Chart this.”',
    appTitle: 'Q3 Review — Sheets',
    expects: ['chart'],
    doneMessage: 'A chart from the numbers on screen. Copy it as an image or save it.',
    screen: `
      <div class="sheet">
        <div class="sheet__toolbar"><span>File</span><span>Edit</span><span>View</span><span>Insert</span><span>Format</span><span>Data</span></div>
        <table class="sheet__grid">
          <thead><tr><th></th><th>A</th><th>B</th><th>C</th></tr></thead>
          <tbody>
            <tr><th>1</th><td class="is-head">Quarter</td><td class="is-head">Revenue (₹ cr)</td><td class="is-head">Orders</td></tr>
            <tr><th>2</th><td>Q1</td><td class="is-number">12</td><td class="is-number">1,840</td></tr>
            <tr><th>3</th><td>Q2</td><td class="is-number">15</td><td class="is-number">2,210</td></tr>
            <tr><th>4</th><td>Q3</td><td class="is-number">14</td><td class="is-number">2,050</td></tr>
            <tr><th>5</th><td>Q4</td><td class="is-number">19</td><td class="is-number">2,960</td></tr>
            <tr><th>6</th><td></td><td></td><td></td></tr>
          </tbody>
        </table>
      </div>`
  },
  {
    station: 'Show me',
    title: 'Get shown how',
    lede: 'Ask how to do something and Wiser lights up the real button on your screen, then waits for your click. It never clicks for you.',
    gesture: 'ask',
    say: '“How do I add a chart here?”',
    appTitle: 'Trip budget — Sheets',
    expects: [],
    hint: 'Keep your cursor over the sample, ask, then click what lights up.',
    doneMessage: 'That’s a walkthrough. Ask “how do I…” in any app, and Wiser lights each step and waits for you.',
    // A working menu: Insert opens it, and Chart puts a chart in. What Wiser lights is whatever it finds on this screen.
    screen: `
      <div class="sheet">
        <div class="sheet__toolbar">
          <span>File</span><span>Edit</span><span>View</span>
          <span class="sheet__menu-anchor"><button type="button" class="sheet__menu-button" data-menu="insert">Insert</button>
            <span class="sheet__menu" role="menu" hidden>
              <button type="button" role="menuitem">Table</button>
              <button type="button" role="menuitem" data-insert="chart">Chart</button>
              <button type="button" role="menuitem">Image</button>
              <button type="button" role="menuitem">Link</button>
            </span>
          </span>
          <span>Format</span><span>Data</span>
        </div>
        <table class="sheet__grid">
          <thead><tr><th></th><th>A</th><th>B</th></tr></thead>
          <tbody>
            <tr><th>1</th><td class="is-head">Goa trip</td><td class="is-head">Spent (₹)</td></tr>
            <tr><th>2</th><td>Travel</td><td class="is-number">6,400</td></tr>
            <tr><th>3</th><td>Stay</td><td class="is-number">9,800</td></tr>
            <tr><th>4</th><td>Food</td><td class="is-number">4,200</td></tr>
            <tr><th>5</th><td>Fun</td><td class="is-number">3,100</td></tr>
          </tbody>
        </table>
        <div class="sheet__chart" hidden aria-label="Chart of the trip budget">
          <span style="--share: 65%">Travel</span><span style="--share: 100%">Stay</span><span style="--share: 43%">Food</span><span style="--share: 32%">Fun</span>
        </div>
      </div>`
  },
  {
    station: 'Dictate',
    title: 'Dictate a list',
    lede: 'Hold the key and talk. Wiser types where your cursor is, and spoken lists become real lists.',
    gesture: 'dictate',
    say: '“Today. First, send the deck. Second, call Ravi. Third, ship the demo.”',
    appTitle: 'Untitled — Notes',
    expects: [],
    doneMessage: 'Double-tap right Option next time for hands-free: it types as you pause.',
    screen: `
      <div class="note">
        <textarea class="note__text" placeholder="Click here, then hold the key and talk…" spellcheck="false"></textarea>
      </div>`
  },
  {
    station: 'Remember',
    title: 'Keep what matters',
    lede: 'Say “save this” and Wiser keeps it in your Scrapbook. Months later, ask “what was that book I saved?” and it’s back.',
    gesture: 'ask',
    say: '“Save this.”',
    appTitle: 'Books worth reading — Safari',
    expects: ['scrap'],
    doneMessage: `Saved to your Scrapbook, on this ${/Mac/i.test(navigator.platform) ? 'Mac' : /Win/i.test(navigator.platform) ? 'Windows PC' : 'device'}. Delete it there any time.`,
    screen: `
      <div class="lesson">
        <div class="lesson__tag">Book · Design</div>
        <p class="lesson__equation">The Design of Everyday Things</p>
        <p class="lesson__question">Don Norman</p>
        <p>Why doors get pushed when they should be pulled, and how good design makes the right thing obvious.</p>
      </div>`
  }
]

const CHECK_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.5 4 4 8-9" /></svg>'

const stationsElement = document.querySelector<HTMLOListElement>('.stations ol')!
const bubbleElement = document.querySelector<HTMLElement>('.guide__bubble')!
const buddyNameElement = document.querySelector<HTMLElement>('.bubble__name')!
const titleElement = document.querySelector<HTMLElement>('.guide__title')!
const ledeElement = document.querySelector<HTMLElement>('.guide__lede')!
const askElement = document.querySelector<HTMLElement>('.guide__ask')!
const keysElement = document.querySelector<HTMLElement>('.guide__ask .keys')!
const sayElement = document.querySelector<HTMLElement>('.guide__say')!
const howElement = document.querySelector<HTMLElement>('.guide__how')!
const sayLabelElement = document.querySelector<HTMLElement>('.guide__say-label')!
const holdMeterElement = document.querySelector<HTMLElement>('.hold-meter')!
const statusElement = document.querySelector<HTMLElement>('.guide__status')!
const statusTextElement = document.querySelector<HTMLElement>('.guide__status-text')!
const stickerElement = document.querySelector<HTMLImageElement>('.guide__sticker')!
const skipButton = document.querySelector<HTMLButtonElement>('[data-action="skip"]')!
const closeButton = document.querySelector<HTMLButtonElement>('[data-action="close"]')!
const appTitleElement = document.querySelector<HTMLElement>('.app-window__title')!
const appContentElement = document.querySelector<HTMLElement>('.app-window__content')!
const appWindowElement = document.querySelector<HTMLElement>('.app-window')!

let keys: TourKeys = { ask: '⌃ Control + ⌥ Option', dictate: 'right ⌥ Option', handsFree: 'Double-tap right ⌥ Option', silent: '⌃ Control + ⇧ Shift + Space' }
let buddy: Buddy = BUDDIES[0]!
let stepIndex = 0
let isStepDone = false
let nextStepTimer: ReturnType<typeof setTimeout> | null = null

function showStep(index: number): void {
  stepIndex = index
  isStepDone = false
  if (nextStepTimer) clearTimeout(nextStepTimer)
  stopCapsuleShowreel()
  renderStations()
  replay(bubbleElement, 'is-arriving')
  if (index >= STEPS.length) {
    showFinish()
    return
  }
  const step = STEPS[index]!
  const isMeet = step.gesture === 'meet'
  titleElement.textContent = step.title
  ledeElement.textContent = step.lede
  askElement.hidden = isMeet
  keysElement.innerHTML = keycapsHtml(step.gesture === 'ask' ? keys.ask : step.gesture === 'silent' ? keys.silent : keys.dictate)
  // Holding keys and talking, or pressing a shortcut and typing.
  const isSilent = step.gesture === 'silent'
  howElement.textContent = isSilent ? 'Press' : 'Hold'
  sayLabelElement.textContent = isSilent ? 'and type' : 'and say'
  keysElement.classList.toggle('keys--held', !isSilent)
  holdMeterElement.hidden = isSilent
  sayElement.textContent = step.say
  if (isMeet) statusElement.hidden = true
  else {
    setStatus(
      'waiting',
      step.hint
        ? step.hint
        : step.gesture === 'ask'
        ? 'Keep your cursor over the sample, then ask.'
        : isSilent
          ? 'Keep your cursor over the code, press the keys, type, then Enter.'
          : 'Click into the note first, then hold the key.'
    )
  }
  skipButton.hidden = false
  skipButton.textContent = isMeet ? 'Got it' : 'Skip this one'

  replay(appWindowElement, 'is-entering')
  appTitleElement.textContent = step.appTitle
  appContentElement.innerHTML = step.screen
  if (isMeet) playCapsuleShowreel(appContentElement)
  wireSampleMenu(appContentElement)
  const note = appContentElement.querySelector<HTMLTextAreaElement>('.note__text')
  if (note) {
    note.focus()
    note.addEventListener('input', () => {
      if (note.value.trim().length >= DICTATED_CHARACTERS) completeStep()
    })
  }
}

/** The sample's Insert menu works like a real one: it opens on a click, and its Chart puts a chart in, which ends the step. */
function wireSampleMenu(screen: HTMLElement): void {
  const button = screen.querySelector<HTMLButtonElement>('.sheet__menu-button')
  const menu = screen.querySelector<HTMLElement>('.sheet__menu')
  if (!button || !menu) return
  button.addEventListener('click', () => {
    menu.hidden = !menu.hidden
    button.setAttribute('aria-expanded', String(!menu.hidden))
  })
  for (const item of menu.querySelectorAll<HTMLButtonElement>('button')) {
    item.addEventListener('click', () => {
      menu.hidden = true
      button.setAttribute('aria-expanded', 'false')
      if (item.dataset['insert'] !== 'chart') return
      const chart = screen.querySelector<HTMLElement>('.sheet__chart')
      if (chart) chart.hidden = false
      completeStep()
    })
  }
}

function completeStep(): void {
  // A card that shows up while the capsule is being introduced is not this step's doing.
  if (isStepDone || stepIndex >= STEPS.length || STEPS[stepIndex]!.gesture === 'meet') return
  isStepDone = true
  setStatus('done', STEPS[stepIndex]!.doneMessage)
  replay(stickerElement, 'is-hopping')
  stationsElement.children[stepIndex]?.setAttribute('data-state', 'done')
  skipButton.textContent = 'Next'
  nextStepTimer = setTimeout(() => showStep(stepIndex + 1), NEXT_STEP_AFTER_MS)
}

let capsuleFrame: number | null = null

/** The real capsule, drawn on the sample screen, going through its moods; a row of the list jumps to its mood. */
function playCapsuleShowreel(screen: HTMLElement): void {
  const canvas = screen.querySelector<HTMLCanvasElement>('.capsule-demo__canvas')
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const rows = [...screen.querySelectorAll<HTMLElement>('[data-mood]')]
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const pixelRatio = window.devicePixelRatio || 1
  const { width, height, zoom } = CAPSULE_CANVAS
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  canvas.width = Math.round(width * pixelRatio)
  canvas.height = Math.round(height * pixelRatio)

  const companion = new Companion()
  let scene = 0
  let sceneStartedAt = 0
  let hasStarted = false
  let lastAt = 0
  const input = (seconds: number) => {
    const segment = CAPSULE_SHOWREEL[scene]!
    return { tone: segment.tone, voice: segment.voice(seconds), looking: segment.looking, reduced, shut: 0, gazeX: 0, gazeY: 0, velocityX: 0, velocityY: 0 }
  }
  const startScene = (index: number, now: number): void => {
    scene = index
    sceneStartedAt = now
    const lit = CAPSULE_SHOWREEL[index]!.rows
    for (const row of rows) row.dataset['on'] = String(lit.includes(row.dataset['mood'] ?? ''))
  }
  for (const row of rows) {
    row.addEventListener('click', () => {
      const wanted = CAPSULE_SHOWREEL.findIndex((segment) => segment.rows.includes(row.dataset['mood'] ?? ''))
      if (wanted >= 0) startScene(wanted, lastAt)
    })
  }

  const frame = (nowMilliseconds: number): void => {
    const now = nowMilliseconds / 1000
    const delta = lastAt ? Math.min(0.05, now - lastAt) : 1 / 60
    lastAt = now
    if (!hasStarted) {
      hasStarted = true
      startScene(0, now)
      companion.snapTo(input(0))
    } else if (now - sceneStartedAt > CAPSULE_SHOWREEL[scene]!.seconds) {
      startScene((scene + 1) % CAPSULE_SHOWREEL.length, now)
    }
    companion.step(delta, input(now - sceneStartedAt))
    context.setTransform(pixelRatio * zoom, 0, 0, pixelRatio * zoom, 0, 0)
    context.clearRect(0, 0, width / zoom, height / zoom)
    // The capsule is drawn centred in a square: put that square in the middle of the (wider) canvas.
    const side = height / zoom
    context.translate((width / zoom - side) / 2, 0)
    drawCompanion(context, side, 1, companion.pose())
    capsuleFrame = requestAnimationFrame(frame)
  }
  capsuleFrame = requestAnimationFrame(frame)
}

function stopCapsuleShowreel(): void {
  if (capsuleFrame !== null) cancelAnimationFrame(capsuleFrame)
  capsuleFrame = null
}

function showFinish(): void {
  titleElement.textContent = 'That’s me, on any screen.'
  ledeElement.textContent = 'Same keys in every app. Here’s everything on one page, for later.'
  askElement.hidden = true
  statusElement.hidden = true
  skipButton.hidden = true
  closeButton.textContent = 'Start using Wiser'
  closeButton.classList.remove('button--quiet')
  closeButton.classList.add('button--primary')
  replay(stickerElement, 'is-hopping')
  replay(appWindowElement, 'is-entering')
  appTitleElement.textContent = 'Cheat sheet'
  appContentElement.innerHTML = `
    <ul class="cheats">
      <li><span class="keys">${keycapsHtml(keys.ask)}</span><span><strong>Hold to ask</strong> about anything on screen: explain, fix, chart, reply, solve.</span></li>
      <li><span class="cheats__phrase">“How do I…?”</span><span><strong>Get shown how.</strong> Wiser lights each button in turn and waits for your click.</span></li>
      <li><span class="keys">${keycapsHtml(keys.silent)}</span><span><strong>Can’t talk?</strong> Type your question; the answer comes back as a card, no sound.</span></li>
      <li><span class="keys">${keycapsHtml(keys.dictate)}</span><span><strong>Hold to dictate.</strong> Your words, typed where your cursor is. ${keys.handsFree} for hands-free.</span></li>
      <li><span class="cheats__phrase">“Save this”</span><span><strong>Remember.</strong> It goes in your Scrapbook; ask for it back any time, however long ago.</span></li>
      <li><span class="cheats__phrase">Menu bar → Open Wiser Hub</span><span><strong>Nothing is lost.</strong> Every conversation, dictation and save, kept on this ${/Mac/i.test(navigator.platform) ? 'Mac' : /Win/i.test(navigator.platform) ? 'Windows PC' : 'device'}.</span></li>
    </ul>`
}

function setStatus(state: 'waiting' | 'done', message: string): void {
  statusElement.hidden = false
  statusElement.dataset['state'] = state
  statusTextElement.textContent = message
}

function renderStations(): void {
  const stations = [...STEPS.map((step) => step.station), 'Done']
  stationsElement.replaceChildren(
    ...stations.map((label, index) => {
      const station = document.createElement('li')
      station.className = 'station'
      station.dataset['state'] = index < stepIndex ? 'done' : index === stepIndex ? 'current' : 'next'
      station.innerHTML = `<span class="station__dot">${CHECK_ICON}</span>`
      station.append(label)
      if (index === stepIndex) station.setAttribute('aria-current', 'step')
      return station
    })
  )
}

/** Restarts a one-shot animation class. */
function replay(element: HTMLElement, className: string): void {
  element.classList.remove(className)
  void element.offsetWidth
  element.classList.add(className)
}

window.wiserTour.onCardShown(() => completeStep())
skipButton.addEventListener('click', () => showStep(stepIndex + 1))
closeButton.addEventListener('click', () => window.wiserTour.close())

void Promise.all([window.wiserTour.getKeys().catch(() => keys), window.wiserTour.getBuddy().catch(() => null)]).then(([platformKeys, buddyId]) => {
  keys = platformKeys
  buddy = buddyById(buddyId) ?? buddy
  applyBuddyColors(buddy)
  buddyNameElement.textContent = buddy.name
  stickerElement.src = buddy.sticker
  stickerElement.hidden = false
  enableSticker3D(stickerElement, { maxAngle: 16, scale: 1.06 })
  showStep(0)
})
