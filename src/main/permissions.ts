import { desktopCapturer, shell, systemPreferences } from 'electron'

const isMac = process.platform === 'darwin'

/**
 * macOS gates the global keyboard hook behind Accessibility. Passing
 * `promptUser: true` shows the system dialog once if access is missing.
 * Windows has no equivalent gate.
 */
export function hasAccessibilityPermission(promptUser: boolean): boolean {
  if (!isMac) return true
  return systemPreferences.isTrustedAccessibilityClient(promptUser)
}

/** macOS Screen Recording status. Windows always allows capture. */
export function hasScreenRecordingPermission(): boolean {
  if (!isMac) return true
  return systemPreferences.getMediaAccessStatus('screen') === 'granted'
}

/** 'granted', 'denied' or 'not-determined' (never asked). Both macOS and Windows have a privacy switch. */
export function getMicrophoneStatus(): 'granted' | 'denied' | 'not-determined' {
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (status === 'granted' || status === 'not-determined') return status
  return status === 'unknown' ? 'granted' : 'denied'
}

/**
 * Asking for a screen source is what adds Wiser to macOS's Screen Recording
 * list (and shows the system prompt the first time).
 */
export function registerForScreenRecording(): void {
  if (isMac) void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
}

export function openMicrophoneSettings(): void {
  void shell.openExternal(
    isMac ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone' : 'ms-settings:privacy-microphone'
  )
}

/** Where the input device (which microphone) is chosen. */
export function openSoundSettings(): void {
  void shell.openExternal(isMac ? 'x-apple.systempreferences:com.apple.preference.sound?input' : 'ms-settings:sound')
}

export function openAccessibilitySettings(): void {
  if (isMac) void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
}

export function openScreenRecordingSettings(): void {
  if (isMac) void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
}
