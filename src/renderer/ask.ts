import type { WiserAskBridge } from '../shared/ipc'
import { buddyById } from './buddies'

declare global {
  interface Window {
    wiserAsk: WiserAskBridge
  }
}

/**
 * The silent ask pill: type, Enter to ask, Esc to put it away. The last
 * question comes back with ↑, for asking again after a small change.
 */

const formElement = document.querySelector<HTMLFormElement>('.ask')!
const inputElement = document.querySelector<HTMLInputElement>('.ask__input')!
const penElement = document.querySelector<HTMLButtonElement>('.ask__pen')!
// ⌘D on a Mac; Ctrl+D elsewhere (there the Meta key is the Windows key, and on a Mac Ctrl+D deletes forward in a field).
const isMac = navigator.userAgent.includes('Macintosh')
penElement.title = `Circle something (${isMac ? '⌘D' : 'Ctrl+D'})`
let lastQuestion = ''
/** Waiting for them to draw, or already circled: either way Esc puts the pen away before it closes the pill. */
let penState: 'off' | 'armed' | 'circled' = 'off'

function showPen(state: 'off' | 'armed' | 'circled'): void {
  penState = state
  penElement.dataset['state'] = state
  penElement.setAttribute('aria-pressed', String(state !== 'off'))
}

/** Arms the pen (draw one ring on the screen), or puts it away and forgets the ring. */
function togglePen(): void {
  const arm = penState === 'off'
  showPen(arm ? 'armed' : 'off')
  window.wiserAsk.setPen(arm)
  inputElement.focus()
}

window.wiserAsk.onPenState(({ armed, hasCircle }) => showPen(armed ? 'armed' : hasCircle ? 'circled' : 'off'))
penElement.addEventListener('mousedown', (event) => event.preventDefault())
penElement.addEventListener('click', togglePen)

window.wiserAsk.onOpen(({ buddy, name, followUpTitle, prefill }) => {
  const picked = buddyById(buddy)
  const shortTitle = followUpTitle ? followUpTitle.replace(/\$+/g, '').slice(0, 40) : null
  inputElement.placeholder = shortTitle
    ? `Follow up on "${shortTitle}", or ask something new…`
    : name
      ? `Ask Wiser, ${name}… (silent)`
      : picked
        ? `Ask ${picked.name}… (silent)`
        : 'Ask or tell Wiser…'
  const starter = prefill?.trim() ?? ''
  inputElement.value = starter
  showPen('off')
  formElement.classList.toggle('has-text', starter !== '')
  // Replay the arrival each time it opens.
  formElement.style.animation = 'none'
  void formElement.offsetWidth
  formElement.style.animation = ''
  inputElement.focus()
  if (starter) inputElement.setSelectionRange(starter.length, starter.length)
})

inputElement.addEventListener('input', () => formElement.classList.toggle('has-text', inputElement.value.trim() !== ''))

formElement.addEventListener('submit', (event) => {
  event.preventDefault()
  const question = inputElement.value.trim()
  if (!question) return
  lastQuestion = question
  window.wiserAsk.submit(question)
})

inputElement.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    // First Esc takes the pen back; the next one closes the pill.
    if (penState !== 'off') {
      showPen('off')
      window.wiserAsk.setPen(false)
    } else window.wiserAsk.close()
  }
  if (event.key.toLowerCase() === 'd' && (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    togglePen()
  }
  if (event.key === 'ArrowUp' && !inputElement.value && lastQuestion) {
    event.preventDefault()
    inputElement.value = lastQuestion
    formElement.classList.add('has-text')
  }
})
