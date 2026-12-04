import type { BuddyId, OnboardingAction, OnboardingStatus, UserProfile, WiserOnboardingBridge } from '../src/shared/ipc'
import shell from '../src/renderer/onboarding.html?raw'
import '../src/renderer/onboarding.css'

/**
 * The real welcome window (src/renderer/onboarding.ts) in a browser, with a stand-in for the main process and a
 * stand-in microphone whose volume the page controls (`preview.speak(true)`, `preview.mute()`), so the "say hello"
 * step can be watched hearing someone, and not hearing anyone. Open it at /onboarding.html (`npm run preview:ui`).
 * `?mic=granted|not-determined|denied`, `?buddy=cat`, `?fail=1` (the microphone can't be opened).
 */

const params = new URLSearchParams(location.search)
const status: OnboardingStatus = {
  platform: 'mac',
  microphone: (params.get('mic') as OnboardingStatus['microphone'] | null) ?? 'granted',
  accessibility: params.get('ax') === '1',
  screenRecording: params.get('screen') === '1',
  hasAnswered: false,
  pushToTalkLabel: 'Hold ⌃ Control + ⌥ Option'
}
let buddy: BuddyId | null = (params.get('buddy') as BuddyId | null) ?? 'cat'
let profile: UserProfile = { name: params.get('name') ?? 'Yash', use: 'code' }
const performed: OnboardingAction[] = []

const bridge: WiserOnboardingBridge = {
  getStatus: async () => ({ ...status }),
  perform: async (action) => {
    performed.push(action)
    if (action === 'request-microphone') status.microphone = 'granted'
  },
  getBuddy: async () => buddy,
  setBuddy: async (next) => void (buddy = next),
  getProfile: async () => profile,
  setProfile: async (next) => void (profile = next)
}
;(window as unknown as { wiserOnboarding: WiserOnboardingBridge }).wiserOnboarding = bridge

// A microphone made of a tone whose loudness the page decides.
let gain: GainNode | null = null
let opened = 0
const streams: MediaStream[] = []
const fakeDevices = {
  getUserMedia: async (): Promise<MediaStream> => {
    if (params.get('fail') === '1') throw new DOMException('Requested device not found', 'NotFoundError')
    const context = new AudioContext()
    const oscillator = context.createOscillator()
    oscillator.frequency.value = 180
    gain = context.createGain()
    gain.gain.value = 0
    const destination = context.createMediaStreamDestination()
    oscillator.connect(gain).connect(destination)
    oscillator.start()
    opened += 1
    const stream = destination.stream
    streams.push(stream)
    Object.defineProperty(stream.getAudioTracks()[0]!, 'label', { value: params.get('device') ?? 'MacBook Air Microphone' })
    return stream
  }
}
Object.defineProperty(navigator, 'mediaDevices', { value: fakeDevices, configurable: true })
;(window as unknown as { preview: unknown }).preview = {
  speak: (on: boolean) => void (gain && (gain.gain.value = on ? 0.3 : 0)),
  mute: () => void (gain && (gain.gain.value = 0)),
  grant: (key: 'accessibility' | 'screenRecording') => void (status[key] = true),
  performed: () => [...performed],
  opened: () => opened,
  /** How many microphone streams are still live (the system's recording light is on while any is). */
  live: () => streams.filter((stream) => stream.getTracks().some((track) => track.readyState === 'live')).length
}

const parsed = new DOMParser().parseFromString(shell, 'text/html')
document.body.replaceChildren(...Array.from(parsed.body.children).filter((node) => node.tagName !== 'SCRIPT'))
await import('../src/renderer/onboarding')
