import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { screen } from 'electron'

/**
 * Clicks (or double-clicks) at a point on screen, then puts the pointer back
 * where it was: to put the cursor in the code editor Wiser writes into, and for
 * the clicks the user asks Wiser to make.
 *
 * uiohook-napi can press keys but not click, so this goes through the OS:
 * CoreGraphics events from a JavaScript-for-Automation script on macOS (needs
 * the Accessibility permission Wiser already has for its hotkey), and user32
 * from PowerShell on Windows. `point` is in Electron screen coordinates.
 */

const CLICK_TIMEOUT_MS = 5_000

const MAC_CLICK_SCRIPT = `
ObjC.import('CoreGraphics')
function run(argv) {
  const target = { x: Number(argv[0]), y: Number(argv[1]) }
  const clickCount = Number(argv[2])
  const pointerWasAt = $.CGEventGetLocation($.CGEventCreate(null))
  for (let clickNumber = 1; clickNumber <= clickCount; clickNumber++) {
    for (const eventType of [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
      const mouseEvent = $.CGEventCreateMouseEvent(null, eventType, target, $.kCGMouseButtonLeft)
      // The second click of a double-click says so, or apps see two single clicks.
      $.CGEventSetIntegerValueField(mouseEvent, $.kCGMouseEventClickState, clickNumber)
      $.CGEventPost($.kCGHIDEventTap, mouseEvent)
      delay(0.04)
    }
  }
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pointerWasAt, $.kCGMouseButtonLeft))
}`

function getWindowsClickScriptPath(): string {
  const candidatePaths = [
    join(process.resourcesPath, 'scripts', 'windows-click.ps1'),
    join(process.cwd(), 'scripts', 'windows-click.ps1'),
    join(__dirname, '../../scripts/windows-click.ps1')
  ]
  for (const p of candidatePaths) {
    if (existsSync(p)) return p
  }
  return candidatePaths[1]!
}

export function clickAt(point: { x: number; y: number }, clickCount: 1 | 2 = 1): Promise<void> {
  if (process.platform === 'darwin') {
    return run('osascript', ['-l', 'JavaScript', '-e', MAC_CLICK_SCRIPT, String(Math.round(point.x)), String(Math.round(point.y)), String(clickCount)])
  }
  if (process.platform === 'win32') {
    // SetCursorPos takes physical pixels; Electron's points are scaled per display.
    const physicalPoint = screen.dipToScreenPoint(point)
    const scriptPath = getWindowsClickScriptPath()
    return run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-x',
      String(Math.round(physicalPoint.x)),
      '-y',
      String(Math.round(physicalPoint.y)),
      '-clickCount',
      String(clickCount)
    ])
  }
  return Promise.reject(new Error(`clicking isn't supported on ${process.platform}`))
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: CLICK_TIMEOUT_MS }, (error) => (error ? reject(error) : resolve()))
  })
}
