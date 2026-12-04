import '../src/renderer/ask.css'
import type { AskOpenInfo, AskPenState, WiserAskBridge } from '../src/shared/ipc'
import shell from '../src/renderer/ask.html?raw'

let openListener: ((info: AskOpenInfo) => void) | null = null
let penListener: ((state: AskPenState) => void) | null = null

const bridge: WiserAskBridge = {
  onOpen: (listener) => {
    openListener = listener
    return () => {
      openListener = null
    }
  },
  submit: (text) => console.log('ask submit:', text),
  close: () => console.log('ask close'),
  setPen: (armed) => {
    penListener?.({ armed, hasCircle: false })
  },
  onPenState: (listener) => {
    penListener = listener
    return () => {
      penListener = null
    }
  }
}

;(window as unknown as { wiserAsk: WiserAskBridge }).wiserAsk = bridge

const parsed = new DOMParser().parseFromString(shell, 'text/html')
document.getElementById('stage')!.replaceChildren(...Array.from(parsed.body.children).filter((node) => node.tagName !== 'SCRIPT'))
await import('../src/renderer/ask')

const params = new URLSearchParams(location.search)
openListener?.({ buddy: 'cat', name: 'Yash', followUpTitle: params.get('followup') })
const initial = params.get('text')
if (initial) {
  const input = document.querySelector<HTMLInputElement>('.ask__input')
  if (input) {
    input.value = initial
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
}
