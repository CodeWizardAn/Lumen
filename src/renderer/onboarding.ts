import '@fontsource-variable/fredoka'
import type { BuddyId, OnboardingAction, OnboardingStatus, ProfileUse, UserProfile, WiserOnboardingBridge } from '../shared/ipc'
import { applyBuddyColors, BUDDIES, buddyById, keycapsHtml, type Buddy } from './buddies'
import { finishMicrophoneCheck, meterLevel, microphoneCheckDevice, SpeechDetector, startMicrophoneCheck } from './microphoneCheck'
import { enableSticker3D } from './tilt3d'

declare global {
  interface Window {
    wiserOnboarding: WiserOnboardingBridge
  }
}

/**
 * The welcome window, a sticker board in three parts. Pick: five buddies on a
 * sticker sheet; the one you click peels off. Meet: it asks your name and what
 * you'll mostly do together (kept on this Mac). Setup: your buddy talks you
 * through three permission slips, which get stamped as they're granted (in
 * System Settings, outside this window, so it checks every second). The
 * microphone slip is stamped once the microphone has actually heard them: a
 * level meter moves while they say hello, or says why it can't (the wrong input
 * is the usual reason). Then the 60-second tour.
 */

const STATUS_POLL_INTERVAL_MS = 1_000
/** No sound this long after it starts listening: say so, while there's still something to do about it. */
const MIC_SILENT_AFTER_MS = 7_000
/** The beat the meter holds at its peak before the slip is stamped. */
const MIC_HEARD_PAUSE_MS = 380
/** How tall each bar of the meter gets at full volume: tallest in the middle. */
const MIC_METER_SHAPE = [0.45, 0.62, 0.8, 0.94, 1, 0.94, 0.8, 0.62, 0.45]
const MIC_METER_REST = 0.16

type StepName = 'microphone' | 'accessibility' | 'screen'
type StepState = 'done' | 'current' | 'waiting'

interface StepButton {
  label: string
  /** Something the main process does (open a settings page...), or something this window does. */
  action?: OnboardingAction
  run?: () => void
  isPrimary?: boolean
}

/** Off until the microphone is allowed; then listening; silent when nothing came through; heard (or skipped) stamps the slip. */
type MicTest = 'off' | 'listening' | 'silent' | 'heard' | 'skipped'

const welcomeElement = document.querySelector<HTMLElement>('.welcome')!
const pickSection = document.querySelector<HTMLElement>('.pick')!
const setupSection = document.querySelector<HTMLElement>('.setup')!
const sheetElement = document.querySelector<HTMLElement>('.sheet')!
const continueButton = document.querySelector<HTMLButtonElement>('[data-action="continue"]')!
const switchButton = document.querySelector<HTMLButtonElement>('[data-action="switch"]')!
const finishButton = document.querySelector<HTMLButtonElement>('[data-action="finish"]')!
const sayElement = document.querySelector<HTMLElement>('.setup__say')!
const setupSticker = document.querySelector<HTMLImageElement>('.setup__sticker')!
const meetSection = document.querySelector<HTMLElement>('.meet')!
const meetForm = document.querySelector<HTMLFormElement>('.meet__form')!
const meetSticker = document.querySelector<HTMLImageElement>('.meet__sticker')!
const meetSay = document.querySelector<HTMLElement>('.meet__say')!
const nameInput = document.querySelector<HTMLInputElement>('#meet-name')!
const useButtons = [...document.querySelectorAll<HTMLButtonElement>('.meet__use')]
const progressElement = document.querySelector<HTMLElement>('.setup__progress')!
const progressSegments = [...progressElement.querySelectorAll<HTMLElement>('i')]
const micSlip = document.querySelector<HTMLElement>('[data-step="microphone"]')!
const micMeter = document.querySelector<HTMLElement>('.mic-test__meter')!
const micStatus = document.querySelector<HTMLElement>('.mic-test__status')!
const micBars = MIC_METER_SHAPE.map(() => {
  const bar = document.createElement('span')
  bar.className = 'mic-test__bar'
  micMeter.append(bar)
  return bar
})

let pickedBuddy: Buddy | undefined
let lastRenderedKey = ''
let lastDoneSteps = new Set<StepName>()
let hasRenderedSetup = false
let micTest: MicTest = 'off'
let micIsStarting = false
let micDevice = ''
let micSpeech = new SpeechDetector()
let micSilentTimer: ReturnType<typeof setTimeout> | null = null
let micHeardTimer: ReturnType<typeof setTimeout> | null = null
let profile: UserProfile = { name: null, use: null }

// ---------- Pick ----------

function renderSheet(): void {
  for (const buddy of BUDDIES) {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'sheet__item'
    item.setAttribute('role', 'radio')
    item.setAttribute('aria-checked', 'false')
    item.dataset['buddy'] = buddy.id
    const sticker = document.createElement('img')
    sticker.className = 'sticker sheet__sticker'
    sticker.src = buddy.sticker
    sticker.alt = ''
    const name = document.createElement('span')
    name.className = 'sheet__name'
    name.textContent = buddy.name
    const line = document.createElement('span')
    line.className = 'sheet__line'
    line.textContent = buddy.line
    item.append(sticker, name, line)
    item.setAttribute('aria-label', `${buddy.name}: ${buddy.line}`)
    enableSticker3D(item, { maxAngle: 18, scale: 1.06 })
    item.addEventListener('click', () => pick(buddy.id))
    item.addEventListener('keydown', (event) => moveSelection(event, buddy.id))
    sheetElement.append(item)
  }
}

function pick(buddyId: BuddyId): void {
  pickedBuddy = buddyById(buddyId)
  applyBuddyColors(pickedBuddy)
  sheetElement.dataset['picked'] = buddyId
  for (const item of sheetElement.querySelectorAll<HTMLElement>('.sheet__item')) {
    const isPicked = item.dataset['buddy'] === buddyId
    item.setAttribute('aria-checked', String(isPicked))
    item.tabIndex = isPicked ? 0 : -1
  }
  continueButton.disabled = false
  continueButton.textContent = `Continue with ${pickedBuddy!.name}`
}

/** Arrow keys move along the sheet, like any radio group. */
function moveSelection(event: KeyboardEvent, buddyId: BuddyId): void {
  const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  event.preventDefault()
  const index = BUDDIES.findIndex((buddy) => buddy.id === buddyId)
  const next = BUDDIES[(index + step + BUDDIES.length) % BUDDIES.length]!
  pick(next.id)
  sheetElement.querySelector<HTMLElement>(`[data-buddy="${next.id}"]`)?.focus()
}

/** The picked sticker travels from the sheet onto the board (a view transition), and it says hello. */
async function goToMeet(): Promise<void> {
  if (!pickedBuddy) return
  await window.wiserOnboarding.setBuddy(pickedBuddy.id)
  const pickedSticker = sheetElement.querySelector<HTMLElement>(`[data-buddy="${pickedBuddy.id}"] .sheet__sticker`)
  const showMeet = (): void => {
    if (pickedSticker) pickedSticker.style.viewTransitionName = ''
    showPhase('meet')
    nameInput.focus()
  }
  if (pickedSticker && 'startViewTransition' in document) {
    pickedSticker.style.viewTransitionName = 'buddy'
    document.startViewTransition(showMeet)
  } else {
    showMeet()
  }
}

/** One phase on the board at a time; the buddy's sticker and name follow it. */
function showPhase(phase: 'pick' | 'meet' | 'setup'): void {
  pickSection.hidden = phase !== 'pick'
  meetSection.hidden = phase !== 'meet'
  setupSection.hidden = phase !== 'setup'
  welcomeElement.dataset['phase'] = phase
  if (phase !== 'setup') stopMicTest()
  if (phase === 'pick' || !pickedBuddy) return
  for (const sticker of [meetSticker, setupSticker]) {
    sticker.src = pickedBuddy.sticker
    sticker.hidden = false
  }
  document.querySelectorAll<HTMLElement>('.bubble__name').forEach((nameElement) => (nameElement.textContent = pickedBuddy!.name))
  if (phase === 'meet') {
    nameInput.value = profile.name ?? ''
    useButtons.forEach((button) => button.setAttribute('aria-checked', String(button.dataset['use'] === profile.use)))
    renderMeetLine()
  } else {
    lastRenderedKey = ''
    void refresh()
  }
}

function backToPick(): void {
  showPhase('pick')
  sheetElement.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
}

// ---------- Meet ----------

function renderMeetLine(): void {
  const name = nameInput.value.trim()
  meetSay.textContent = name
    ? `Nice to meet you, ${name}! What will we mostly get up to?`
    : `Hi, I'm ${pickedBuddy?.name ?? 'your buddy'}! I'll sit by your cursor. What should I call you?`
}

function pickUse(use: ProfileUse): void {
  useButtons.forEach((button) => button.setAttribute('aria-checked', String(button.dataset['use'] === use)))
}

/** Saved on this Mac; the buddy uses it to talk to them like it knows them. */
async function finishMeet(): Promise<void> {
  const use = (useButtons.find((button) => button.getAttribute('aria-checked') === 'true')?.dataset['use'] as ProfileUse | undefined) ?? null
  profile = { name: nameInput.value.trim() || null, use }
  await window.wiserOnboarding.setProfile(profile)
  if ('startViewTransition' in document) document.startViewTransition(() => showPhase('setup'))
  else showPhase('setup')
}

// ---------- Setup ----------

async function refresh(): Promise<void> {
  if (welcomeElement.dataset['phase'] !== 'setup') return
  const status = await window.wiserOnboarding.getStatus()
  // Re-render only when something changed, so a button isn't replaced under the pointer.
  const renderKey = JSON.stringify([status, micTest, micDevice])
  if (renderKey === lastRenderedKey) return
  lastRenderedKey = renderKey
  renderSetup(status)
}

function renderSetup(status: OnboardingStatus): void {
  const isMac = status.platform === 'mac'
  document.querySelectorAll<HTMLElement>('[data-mac-only]').forEach((step) => (step.hidden = !isMac))
  document.querySelectorAll<HTMLElement>('[data-push-to-talk]').forEach((keys) => {
    keys.innerHTML = keycapsHtml(status.pushToTalkLabel.replace(/^Hold /, ''))
  })

  const micIsAllowed = status.microphone === 'granted'
  const done: Record<StepName, boolean> = {
    // Allowed isn't enough: the stamp comes when it has heard them (or they chose to go on without).
    microphone: micIsAllowed && (micTest === 'heard' || micTest === 'skipped'),
    accessibility: !isMac || status.accessibility,
    screen: !isMac || status.screenRecording
  }
  // One step is current at a time: the first one not done yet.
  let currentStep: StepName | null = null
  for (const stepName of ['microphone', 'accessibility', 'screen'] as StepName[]) {
    const state: StepState = done[stepName] ? 'done' : currentStep ? 'waiting' : 'current'
    if (state === 'current') currentStep = stepName
    renderStep(stepName, state, buttonsFor(stepName, status))
  }

  // Something new got stamped: the buddy hops.
  const nowDone = new Set((Object.keys(done) as StepName[]).filter((stepName) => done[stepName]))
  if (hasRenderedSetup && [...nowDone].some((stepName) => !lastDoneSteps.has(stepName))) hop()
  lastDoneSteps = nowDone
  hasRenderedSetup = true

  // The microphone slip listens while it is the one being done.
  micSlip.dataset['mic'] = micIsAllowed ? micTest : 'off'
  micStatus.textContent = micStatusLine()
  if (currentStep === 'microphone' && micIsAllowed) void startMicTest()
  else stopMicTest()

  sayElement.textContent = buddyLine(currentStep, status)
  // The bar under the title fills a segment for every slip stamped.
  progressSegments.forEach((segment, index) => (segment.dataset['on'] = String(index < nowDone.size)))
  progressElement.setAttribute('aria-valuenow', String(nowDone.size))
  // When the last slip is stamped the button wakes up: a glint passes over it, once.
  const wasDisabled = finishButton.disabled
  finishButton.disabled = currentStep !== null
  finishButton.classList.toggle('is-ready', wasDisabled && currentStep === null)
}

function buddyLine(currentStep: StepName | null, status: OnboardingStatus): string {
  const keys = status.pushToTalkLabel.replace(/^Hold /, '')
  switch (currentStep) {
    case 'microphone':
      if (status.microphone === 'denied') return 'Your mic is turned off for Wiser. Open Settings and switch it on, and I can hear you.'
      if (status.microphone === 'granted') {
        return micTest === 'silent'
          ? "Hmm, I can't hear anything. Is that the microphone you meant to use?"
          : `${profile.name ? `${profile.name}, say` : 'Say'} hello, so I know I can hear you. Only for this test, I'm not keeping it.`
      }
      return `${profile.name ? `Okay ${profile.name}, ` : ''}three quick things so I can help. First, your mic. I only listen while you hold the keys.`
    case 'accessibility':
      return `Now the hotkey. I watch for ${keys} and nothing else you type.`
    case 'screen':
      return "Last one: your screen. I look only when you ask, and forget it within two minutes."
    case null:
      return `All set${profile.name ? `, ${profile.name}` : ''}! Let me show you around. It takes a minute.`
  }
}

function buttonsFor(stepName: StepName, status: OnboardingStatus): StepButton[] {
  switch (stepName) {
    case 'microphone':
      if (status.microphone === 'denied') return [{ label: 'Open Settings', action: 'open-microphone-settings', isPrimary: true }]
      if (status.microphone === 'granted') {
        return micTest === 'silent'
          ? [
              { label: 'Open Sound settings', action: 'open-sound-settings', isPrimary: true },
              { label: 'Try again', run: retryMicTest },
              { label: 'Continue anyway', run: skipMicTest }
            ]
          : [{ label: 'Skip', run: skipMicTest }]
      }
      return [{ label: 'Allow microphone', action: 'request-microphone', isPrimary: true }]
    case 'accessibility':
      return [{ label: 'Open Settings', action: 'open-accessibility', isPrimary: true }]
    case 'screen':
      return [
        { label: 'Open Settings', action: 'open-screen-recording', isPrimary: true },
        { label: 'Restart Wiser', action: 'restart' }
      ]
  }
}

function renderStep(stepName: StepName, state: StepState, buttons: StepButton[]): void {
  const stepElement = document.querySelector<HTMLElement>(`[data-step="${stepName}"]`)
  if (!stepElement) return
  stepElement.dataset['state'] = state
  const actionsElement = stepElement.querySelector<HTMLElement>('.slip__actions')!
  actionsElement.replaceChildren()
  if (state !== 'current') return
  for (const button of buttons) {
    const buttonElement = document.createElement('button')
    buttonElement.type = 'button'
    buttonElement.className = button.isPrimary ? 'button button--dark' : 'button'
    buttonElement.textContent = button.label
    buttonElement.addEventListener('click', () => {
      if (button.run) button.run()
      else if (button.action) void window.wiserOnboarding.perform(button.action).then(refresh)
    })
    actionsElement.append(buttonElement)
  }
}

// ---------- Microphone test ----------

function setMicTest(next: MicTest): void {
  if (micTest === next) return
  micTest = next
  lastRenderedKey = ''
  void refresh()
}

function micStatusLine(): string {
  if (micTest === 'silent') {
    return micDevice ? `Nothing is coming through from ${micDevice}. Is it muted, or the wrong one?` : "I couldn't open the microphone."
  }
  return micDevice ? `Say hello. Listening to ${micDevice}.` : 'Say hello.'
}

async function startMicTest(): Promise<void> {
  if (micTest !== 'off' || micIsStarting) return
  micIsStarting = true
  micSpeech = new SpeechDetector()
  try {
    await startMicrophoneCheck(onMicLevel)
    // They may have gone back while it opened.
    if (welcomeElement.dataset['phase'] !== 'setup') return stopMicStream()
    micDevice = microphoneCheckDevice()
    micSilentTimer = setTimeout(() => {
      if (micTest === 'listening') setMicTest('silent')
    }, MIC_SILENT_AFTER_MS)
    setMicTest('listening')
  } catch {
    micDevice = ''
    setMicTest('silent')
  } finally {
    micIsStarting = false
  }
}

function onMicLevel(rmsLevel: number): void {
  const level = meterLevel(rmsLevel)
  micBars.forEach((bar, index) => (bar.style.transform = `scaleY(${MIC_METER_REST + (1 - MIC_METER_REST) * level * MIC_METER_SHAPE[index]!})`))
  if (!micSpeech.push(rmsLevel) || micHeardTimer || (micTest !== 'listening' && micTest !== 'silent')) return
  // Let the bars reach their peak for a beat, then stamp the slip.
  micHeardTimer = setTimeout(() => {
    micHeardTimer = null
    stopMicStream()
    setMicTest('heard')
  }, MIC_HEARD_PAUSE_MS)
}

/** Lets go of the microphone (the system's recording light goes out) and rests the meter. */
function stopMicStream(): void {
  if (micSilentTimer) clearTimeout(micSilentTimer)
  micSilentTimer = null
  if (micHeardTimer) clearTimeout(micHeardTimer)
  micHeardTimer = null
  finishMicrophoneCheck()
  micBars.forEach((bar) => (bar.style.transform = ''))
}

/** Leaving the setup, or the microphone being taken away: stop listening, and listen again when it's the one being done. */
function stopMicTest(): void {
  if (micTest !== 'listening' && micTest !== 'silent' && !micIsStarting) return
  stopMicStream()
  if (micTest === 'listening' || micTest === 'silent') micTest = 'off'
}

function skipMicTest(): void {
  stopMicStream()
  setMicTest('skipped')
}

function retryMicTest(): void {
  stopMicStream()
  micDevice = ''
  setMicTest('off')
}

function hop(): void {
  setupSticker.classList.remove('is-hopping')
  void setupSticker.offsetWidth
  setupSticker.classList.add('is-hopping')
}

// ---------- Start ----------

renderSheet()
enableSticker3D(meetSticker, { maxAngle: 16, scale: 1.05 })
enableSticker3D(setupSticker, { maxAngle: 16, scale: 1.05 })
continueButton.addEventListener('click', () => void goToMeet())
nameInput.addEventListener('input', renderMeetLine)
useButtons.forEach((button) => button.addEventListener('click', () => pickUse(button.dataset['use'] as ProfileUse)))
meetForm.addEventListener('submit', (event) => {
  event.preventDefault()
  void finishMeet()
})
switchButton.addEventListener('click', backToPick)
window.addEventListener('pagehide', stopMicStream)
finishButton.addEventListener('click', () => void window.wiserOnboarding.perform('finish'))

const welcomeRoot = document.querySelector<HTMLElement>('.welcome')
const scrollDownButton = document.querySelector<HTMLButtonElement>('#onboarding-scroll-btn')

function updateScrollDownButton(): void {
  if (!welcomeRoot || !scrollDownButton) return
  const remaining = welcomeRoot.scrollHeight - welcomeRoot.clientHeight - welcomeRoot.scrollTop
  scrollDownButton.hidden = remaining <= 24
}

scrollDownButton?.addEventListener('click', () => {
  if (!welcomeRoot) return
  welcomeRoot.scrollBy({ top: Math.max(240, welcomeRoot.clientHeight * 0.65), behavior: 'smooth' })
})
welcomeRoot?.addEventListener('scroll', updateScrollDownButton, { passive: true })
window.addEventListener('resize', updateScrollDownButton)
if (welcomeRoot) {
  const phaseObserver = new MutationObserver(() => {
    requestAnimationFrame(updateScrollDownButton)
  })
  phaseObserver.observe(welcomeRoot, { attributes: true, attributeFilter: ['data-phase'] })
  requestAnimationFrame(updateScrollDownButton)
}

// Opened again from the tray: the buddy is already chosen, so go on from where they got to.
void Promise.all([window.wiserOnboarding.getBuddy(), window.wiserOnboarding.getProfile()]).then(([buddyId, savedProfile]) => {
  profile = savedProfile
  if (!buddyId) return
  pick(buddyId)
  showPhase(profile.name || profile.use ? 'setup' : 'meet')
})
setInterval(() => void refresh(), STATUS_POLL_INTERVAL_MS)
