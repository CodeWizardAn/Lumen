// The overlay's own stylesheet (a <link> can't reach above the preview's root).
import '../src/renderer/overlay.css'
import type { AnswerCard, AnswerCardOverlayEvent, BuddyTone, CardAction, CardActionResult, MotionPreference, OverlayState, ScreenMarkOverlayEvent, VoiceLevel, WiserOverlayBridge } from '../src/shared/ipc'

/**
 * The real overlay (lens, captions, marks, frame, cards) over a stand-in app,
 * with stand-in bridges playing the main process. "Ask" plays a whole answer;
 * the other buttons show each card kind or put the lens in one mood.
 * `?card=steps&tone=ready&dark=1&motion=reduced&at=600,320` opens straight into
 * one (and window.preview drives it from scripts).
 */

const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))
const source = { appName: 'Docs', bundleId: 'com.google.Chrome', label: 'Docs · Question 7' }

const SAMPLES: Record<string, AnswerCard> = {
  stepsSourced: {
    kind: 'steps',
    title: "Bernoulli's principle",
    steps: ['Faster-moving fluid has lower pressure', 'Air over a curved wing moves faster than air under it', 'The pressure difference pushes the wing up'],
    answer: null,
    reference: { site: 'Wikipedia', title: "Bernoulli's principle", url: "https://en.wikipedia.org/wiki/Bernoulli's_principle", licence: 'CC BY-SA 4.0' }
  },
  steps: {
    kind: 'steps',
    title: 'Local maximum of $f(x) = x^3 - 6x^2 + 9x + 1$',
    steps: ["Differentiate: $f'(x) = 3x^2 - 12x + 9$", 'Set it to zero: $3(x - 1)(x - 3) = 0$, so $x = 1$ or $x = 3$', "$f''(1) = -6 < 0$, so $x = 1$ is a maximum", '$f(1) = 1 - 6 + 9 + 1 = 5$'],
    answer: '5',
    source
  },
  stepsLong: {
    kind: 'steps',
    title: 'How fast the ladder slides down',
    steps: ['Let $x$ be the foot\'s distance and $y$ the top\'s height: $x^2 + y^2 = 25$', 'Differentiate in time: $2x\\,\\dot x + 2y\\,\\dot y = 0$', 'At $x = 3$, $y = 4$ and $\\dot x = 2$: $\\dot y = -\\frac{3 \\cdot 2}{4}$'],
    answer: 'The top slides down at 1.5 m/s',
    source
  },
  table: {
    kind: 'table',
    title: 'Revenue by quarter',
    columns: ['Quarter', 'Revenue (₹ cr)', 'Orders', 'Growth'],
    rows: [
      ['Q1', '12', '1,840', '—'],
      ['Q2', '15', '2,210', '+25%'],
      ['Q3', '14', '2,050', '−6.7%'],
      ['Q4', '19', '2,960', '+35.7%']
    ],
    source: { appName: 'Sheets', bundleId: 'com.google.Chrome', label: 'Sheets · Q3 Review' }
  },
  chart: {
    kind: 'chart',
    title: 'Revenue by quarter, ₹ crore',
    chartType: 'bar',
    labels: ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [{ name: 'Revenue', values: [12, 15, 14, 19] }],
    unit: '₹ cr',
    source: { appName: 'Sheets', bundleId: 'com.google.Chrome', label: 'Sheets · Q3 Review' }
  },
  line: {
    kind: 'chart',
    title: 'Orders against returns',
    chartType: 'line',
    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
    series: [
      { name: 'Orders', values: [120, 160, 150, 210, 260, 240] },
      { name: 'Returns', values: [20, 18, 26, 22, 30, 24] }
    ],
    unit: null
  },
  scrap: {
    kind: 'scrap',
    mode: 'saved',
    title: 'Indigo chore jacket',
    category: 'inspo',
    note: 'Boxy indigo chore jacket with patch pockets, from the Uniqlo U lookbook. About ₹3,990.',
    sourceApp: 'Safari',
    url: 'https://www.uniqlo.com/in/en/products/E471765-000',
    scrapId: 'jacket',
    savedAt: Date.now()
  },
  recalled: {
    kind: 'scrap',
    mode: 'recalled',
    title: 'Apartment tool library',
    category: 'idea',
    said: 'startup idea, a tool library for apartment buildings, nobody actually needs their own drill',
    audioDataUrl: 'data:audio/webm;base64,GkXfow==',
    audioMs: 9_400,
    note: 'You were thinking about sharing tools per building: one lobby locker, scan to borrow. Still a good fit for a weekend test with your own society.',
    sourceApp: 'Wiser voice',
    savedAt: Date.now() - 3 * 24 * 3_600_000
  },
  pie: {
    kind: 'chart',
    title: 'Where the time went',
    chartType: 'pie',
    labels: ['Meetings', 'Deep work', 'Email', 'Review'],
    series: [{ name: '', values: [9, 14, 6, 4] }],
    unit: 'h'
  },
  draft: {
    kind: 'draft',
    title: 'Reply to Ravi',
    text: "Hi Ravi,\n\nThursday at 4 works for me. I'll bring the Q4 numbers and we can go through the pricing deck together.\n\nSee you then,\nYash",
    source: { appName: 'Mail', bundleId: 'com.apple.mail', label: 'Mail · Catch-up this week?' }
  },
  diff: {
    kind: 'diff',
    title: 'Return the total after the loop',
    before: 'function cartTotal(items) {\n  let total = 0\n  for (const item of items) {\n    total += item.price * item.qty\n  }\n}',
    after: 'function cartTotal(items) {\n  let total = 0\n  for (const item of items) {\n    total += item.price * item.qty\n  }\n  return total\n}',
    source: { appName: 'Code', bundleId: 'com.microsoft.VSCode', label: 'Code · cart.js' }
  },
  words: {
    kind: 'diff',
    title: 'Tighter opening line',
    before: 'I wanted to reach out to see if you might possibly have some time this week.',
    after: 'Do you have time this week?',
    source: { appName: 'Mail', bundleId: 'com.apple.mail', label: 'Mail · New message' }
  },
  notes: {
    kind: 'notes',
    title: 'Photosynthesis in brief',
    points: ['Light reactions in the thylakoids make ATP and NADPH', 'The Calvin cycle in the stroma fixes $CO_2$ into sugar', 'Oxygen is the by-product of splitting water'],
    flashcards: [
      { front: 'Where does the Calvin cycle happen?', back: 'In the stroma of the chloroplast' },
      { front: 'What splits water?', back: 'Photosystem II, in the light reactions' }
    ]
  },
  recap: {
    kind: 'notes',
    title: 'Your week in Wiser',
    points: [
      'You kept 6 things this week: 3 ideas, 2 to read and 1 fix.',
      'Apartment tool-library micro-rental (idea, 3 hours ago)',
      'Warm paper and vermilion collage hero (inspiration, yesterday)',
      'Electron overlay click-through issue (fix, yesterday)',
      'Why the Calvin cycle needs ATP (to read, 2 days ago)',
      'Pricing page: lead with the free tier (idea, 3 days ago)',
      'Notes on weekly planning (to read, 5 days ago)'
    ],
    flashcards: []
  },
  sourced: {
    kind: 'reply',
    title: 'Alexander Graham Bell',
    text: 'Alexander Graham Bell is credited with inventing the first practical telephone, patented in 1876. He was a Scottish-born inventor and scientist.',
    reference: { site: 'Wikipedia', title: 'Alexander Graham Bell', url: 'https://en.wikipedia.org/wiki/Alexander_Graham_Bell', licence: 'CC BY-SA 4.0' }
  },
  reply: {
    kind: 'reply',
    title: 'What this error means',
    text: "TypeError: cannot read 'map' of undefined means `items` is empty on the first render. Give it a default: `const items = props.items ?? []`."
  },
  organize: {
    kind: 'organize',
    title: 'Tidy Downloads',
    planId: 'plan-1',
    folderLabel: 'Downloads',
    groups: [
      { name: 'Screenshots', count: 42, examples: ['Screen Shot 2026-11-02.png', 'Screen Shot 2026-11-03.png'] },
      { name: 'Invoices', count: 9, examples: ['invoice-0921.pdf', 'Razorpay receipt.pdf'] },
      { name: 'Installers', count: 6, examples: ['Figma.dmg', 'Zoom.pkg'] }
    ],
    fileCount: 57,
    state: 'plan'
  },
  plan: {
    kind: 'plan',
    title: 'Book the 4 pm slot with Ravi',
    steps: ['Open Calendar', 'Find Thursday, 4 pm', 'Create the event “Pricing deck review”', 'Invite ravi@northwind.in'],
    state: 'proposed',
    done: 0
  },
  diagram: {
    kind: 'diagram',
    title: 'The TCP handshake',
    steps: ['The client asks to connect: SYN', 'The server agrees: SYN-ACK', 'The client confirms: ACK, and data can flow'],
    svg:
      '<svg viewBox="0 0 800 500"><defs><marker id="a" refX="8" refY="5" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0L10 5L0 10z" fill="#F5F5F7"/></marker></defs>' +
      '<rect x="60" y="60" width="160" height="380" rx="18" fill="#2C2C2E" stroke="#0A84FF" stroke-width="2"/><text x="140" y="100" text-anchor="middle" font-size="20" fill="#F5F5F7">Client</text>' +
      '<rect x="580" y="60" width="160" height="380" rx="18" fill="#2C2C2E" stroke="#30D158" stroke-width="2"/><text x="660" y="100" text-anchor="middle" font-size="20" fill="#F5F5F7">Server</text>' +
      '<g data-step="1"><line x1="220" y1="170" x2="580" y2="210" stroke="#F5F5F7" stroke-width="3" marker-end="url(#a)"/><text x="400" y="170" text-anchor="middle" font-size="18" fill="#FFD60A">SYN</text></g>' +
      '<g data-step="2"><line x1="580" y1="270" x2="220" y2="310" stroke="#F5F5F7" stroke-width="3" marker-end="url(#a)"/><text x="400" y="270" text-anchor="middle" font-size="18" fill="#FFD60A">SYN-ACK</text></g>' +
      '<g data-step="3"><line x1="220" y1="370" x2="580" y2="410" stroke="#F5F5F7" stroke-width="3" marker-end="url(#a)"/><text x="400" y="370" text-anchor="middle" font-size="18" fill="#FFD60A">ACK</text></g></svg>'
  },
  scene: {
    kind: 'scene',
    title: 'F-35B lift fan and swivelling nozzle',
    steps: [
      'The drive shaft transfers power forward from the main engine',
      'The counter-rotating lift fan blows cool air straight down',
      'The three-bearing swivel nozzle vector-thrusts hot exhaust downward'
    ],
    objects: [
      { shape: 'capsule', position: [0, 0, 0], size: [1.4, 7, 1.4], rotation: [90, 0, 0], color: '#8E8E93', opacity: 0.35, step: 0, label: 'Fuselage', spin: null, points: null },
      { shape: 'cylinder', position: [0, 0.4, 1.6], size: [1.2, 0.8, 1.2], rotation: [0, 0, 0], color: '#64D2FF', opacity: 1, step: 2, label: 'Lift fan', spin: 'y', points: null },
      { shape: 'cylinder', position: [0, 0.3, -0.2], size: [0.2, 2.6, 0.2], rotation: [90, 0, 0], color: '#FFD60A', opacity: 1, step: 1, label: 'Drive shaft', spin: 'z', points: null },
      { shape: 'cylinder', position: [0, 0, -1.8], size: [1.1, 2.2, 1.1], rotation: [90, 0, 0], color: '#FF9F0A', opacity: 1, step: 1, label: 'Main engine', spin: null, points: null },
      { shape: 'cone', position: [0, -0.7, -3.2], size: [0.9, 1.2, 0.9], rotation: [180, 0, 0], color: '#FF375F', opacity: 1, step: 3, label: 'Swivel nozzle', spin: null, points: null },
      { shape: 'arrow', position: [0, -0.2, 1.6], size: [0.12, 0, 0], rotation: [0, 0, 0], color: '#64D2FF', opacity: 0.9, step: 2, label: null, spin: null, points: [[0, -0.2, 1.6], [0, -2, 1.6]] },
      { shape: 'arrow', position: [0, -1.2, -3.2], size: [0.12, 0, 0], rotation: [0, 0, 0], color: '#FF375F', opacity: 0.9, step: 3, label: null, spin: null, points: [[0, -1.2, -3.2], [0, -2.8, -3.2]] }
    ]
  }
}

// ---------- stand-in bridges: the preview plays the main process ----------

type Listener<T> = ((value: T) => void) | null
const listeners: {
  state: Listener<OverlayState>
  voice: Listener<VoiceLevel>
  mark: Listener<ScreenMarkOverlayEvent>
  card: Listener<AnswerCardOverlayEvent>
  seen: ((seen: boolean, announce?: boolean) => void) | null
  motion: Listener<MotionPreference>
  draw: Listener<{ active: boolean; once: boolean }>
} = { state: null, voice: null, mark: null, card: null, seen: null, motion: null, draw: null }
const subscribe =
  <K extends keyof typeof listeners>(key: K) =>
  (listener: NonNullable<(typeof listeners)[K]>): (() => void) => {
    ;(listeners as Record<string, unknown>)[key] = listener
    return () => undefined
  }

// What the pen saw and what it made of it, kept the way main's log keeps them, so the stroke
// stress test (scripts/pen-stress.mjs) can read them back out of the page.
const penNotes: string[] = []
/** Buttons pressed on a walkthrough's bar. */
const guideActions: string[] = []
const penCircles: unknown[] = []

const bridge: WiserOverlayBridge = {
  onOverlayState: subscribe('state'),
  onVoiceLevel: subscribe('voice'),
  onAway: () => () => undefined,
  onMotionPreference: subscribe('motion'),
  onScreenSeen: subscribe('seen'),
  onScreenMark: subscribe('mark'),
  onAnswerCard: subscribe('card'),
  runCardAction: (action) => runCardAction(action),
  setPointerMode: () => undefined,
  onDismissCard: () => () => undefined,
  onDrawState: subscribe('draw'),
  reportCircle: (report) => void penCircles.push(report),
  notePen: (note) => void penNotes.push(note),
  guideAction: (action) => void guideActions.push(action)
}
;(window as unknown as { wiser: WiserOverlayBridge }).wiser = bridge
await import('../src/renderer/overlay')
const { setMotionPreference } = await import('../src/renderer/motion')

// The cursor and the lens's mood, sent the way main sends them: every 16 ms while it shows.
let cursor = { x: 560, y: 260 }
let content: { tone: BuddyTone; caption: string | null } | null = null
let looking = false
const sendState = (): void => {
  listeners.state?.(content ? { kind: 'buddy', ...content, cursorX: cursor.x, cursorY: cursor.y, looking, buddyOpacity: 1 } : { kind: 'idle' })
}
setInterval(sendState, 16)
window.addEventListener('pointermove', (event) => {
  if ((event.target as HTMLElement).closest('.controls')) return
  cursor = { x: event.clientX, y: event.clientY }
})
const setMood = (tone: BuddyTone | null, caption: string | null = null): void => {
  content = tone ? { tone, caption } : null
  if (!tone) {
    looking = false
    listeners.seen?.(false)
  }
}
// A voice, roughly: syllables at about 6 a second, phrases rising and falling.
setInterval(() => {
  const tone = content?.tone
  if (tone !== 'listening' && tone !== 'speaking') return
  const time = performance.now() / 1000
  const syllable = Math.max(0, Math.sin(time * 13.1 + Math.sin(time * 1.7) * 1.4)) ** 1.5
  const level = syllable * (0.55 + 0.45 * Math.sin(time * 1.9 + 1)) * 0.12 + Math.random() * 0.01
  listeners.voice?.({ source: tone === 'listening' ? 'user' : 'agent', level })
}, 40)

const show = async (card: AnswerCard): Promise<void> => {
  listeners.card?.({ ...card, cursorX: cursor.x, cursorY: cursor.y })
}

/** A whole answer: press, capture, listen, think, speak with a mark, then the card. */
async function playAsk(): Promise<void> {
  listeners.mark?.({ kind: 'clear' })
  setMood('waking', 'keep holding…')
  await sleep(380)
  looking = true
  listeners.seen?.(true)
  setMood('listening', 'speak now')
  await sleep(2400)
  setMood('thinking')
  await sleep(1600)
  setMood('speaking')
  await sleep(700)
  const target = document.getElementById('target-eq')!.getBoundingClientRect()
  listeners.mark?.({ kind: 'mark', index: 0, markKind: 'circle', label: 'Differentiate this', x: target.left, y: target.top, width: target.width, height: target.height })
  await sleep(3200)
  setMood('ready')
  await show(SAMPLES['steps']!)
  await sleep(2600)
  setMood(null)
}

async function runCardAction(action: CardAction): Promise<CardActionResult> {
  await sleep(220)
  switch (action.kind) {
    case 'copy-text':
    case 'copy-image':
    case 'copy-card-image':
      return { ok: true, message: 'Copied' }
    case 'save-file':
      return { ok: true, message: 'Saved to Downloads' }
    case 'insert':
      return { ok: true, message: 'Inserted' }
    case 'apply':
      return { ok: true, message: 'Applied', card: action.redraw }
    case 'organize-apply':
      return { ok: true, message: 'Tidied', card: { ...(SAMPLES['organize'] as Extract<AnswerCard, { kind: 'organize' }>), state: 'done', result: 'Moved 57 files into 3 folders.' } }
    case 'run-plan':
      void runPlan(action.card)
      return { ok: true, message: 'Started' }
    default:
      return { ok: false, message: "Can't do that here" }
  }
}

async function runPlan(card: Extract<AnswerCard, { kind: 'plan' }>): Promise<void> {
  const id = 'plan-run'
  for (let done = 0; done <= card.steps.length; done++) {
    const finished = done === card.steps.length
    await show({ ...card, id, state: finished ? 'done' : 'running', done, result: finished ? 'Booked Thursday 4 pm and invited Ravi.' : undefined })
    await sleep(900)
  }
}

// ---------- controls ----------

const controls = document.getElementById('controls') as HTMLElement
const app = document.getElementById('app') as HTMLElement
const addButton = (label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement => {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.addEventListener('click', () => onClick(button))
  controls.append(button)
  return button
}
const divider = (): void => void controls.append(document.createElement('hr'))

addButton('Ask', () => void playAsk())
addButton('3 cards', () => void playStack())
divider()
const TONES: BuddyTone[] = ['waking', 'listening', 'thinking', 'speaking', 'ready', 'error']
for (const tone of TONES) addButton(tone, () => setMood(tone, tone === 'error' ? "I can't hear your mic. Check the input in Sound settings, then hold again." : null))
addButton('hide', () => setMood(null))
divider()
for (const name of Object.keys(SAMPLES)) addButton(name, () => void show(SAMPLES[name]!))
divider()
addButton('plan, running', () => void runPlan({ ...(SAMPLES['plan'] as Extract<AnswerCard, { kind: 'plan' }>) }))
addButton('reply, live', () => void streamReply())
divider()
const darkButton = addButton('Dark app', (button) => {
  const dark = app.classList.toggle('is-dark')
  button.setAttribute('aria-pressed', String(dark))
})
const motionButton = addButton('Reduced motion', (button) => {
  const reduced = button.getAttribute('aria-pressed') !== 'true'
  button.setAttribute('aria-pressed', String(reduced))
  setMotionPreference(reduced ? 'reduced' : 'full')
})

/** Three answers in a row: each one folds the one before it into a pill. */
async function playStack(): Promise<void> {
  for (const name of ['steps', 'chart', 'draft']) {
    await show(SAMPLES[name]!)
    await sleep(1900)
  }
}

async function streamReply(): Promise<void> {
  const words = 'Your build fails because the `dist` folder is ignored by the deploy step. Add it to the include list in `vercel.json`, then push again.'.split(' ')
  for (let count = 1; count <= words.length; count++) {
    await show({ kind: 'reply', id: 'live-reply', isLive: count < words.length, title: 'Why the deploy failed', text: words.slice(0, count).join(' ') })
    await sleep(70)
  }
}

// ---------- start from the URL ----------

const params = new URLSearchParams(location.search)
const motion = (params.get('motion') as MotionPreference | null) ?? 'full'
setMotionPreference(motion)
motionButton.setAttribute('aria-pressed', String(motion === 'reduced'))
if (params.get('dark') === '1') {
  app.classList.add('is-dark')
  darkButton.setAttribute('aria-pressed', 'true')
}
const at = params.get('at')?.split(',').map(Number)
if (at && at.length === 2) cursor = { x: at[0]!, y: at[1]! }
const firstTone = params.get('tone') as BuddyTone | null
if (firstTone) setMood(firstTone)
const first = params.get('card')
if (first && SAMPLES[first]) void show(SAMPLES[first])

// For scripted screenshots.
;(window as unknown as { preview: unknown }).preview = {
  show: (name: string, x?: number, y?: number) => {
    if (x !== undefined && y !== undefined) cursor = { x, y }
    return show(SAMPLES[name]!)
  },
  moveTo: (x: number, y: number) => {
    cursor = { x, y }
  },
  setMood,
  playAsk,
  playStack,
  seen: (seen: boolean, announce = true) => {
    looking = seen
    listeners.seen?.(seen, announce)
  },
  /** Arm the circle pen as if ⌃⌥ were held (false puts it away). */
  pen: (active: boolean) => listeners.draw?.({ active, once: false }),
  /** Every pen note and circle report since clearPen(), for scripts/pen-stress.mjs. */
  penNotes,
  penCircles,
  clearPen: () => {
    penNotes.length = 0
    penCircles.length = 0
  },
  /** A walkthrough's step, lit as main would send it (null ends it); and the bar's buttons pressed since. */
  guide: (event: Extract<ScreenMarkOverlayEvent, { kind: 'guide' }> | null) => listeners.mark?.(event ?? { kind: 'guide-end' }),
  guideActions,
  runPlan: ({ ...(SAMPLES['plan'] as Extract<AnswerCard, { kind: 'plan' }>) }),
  streamReply
}
