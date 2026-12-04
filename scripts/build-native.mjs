// Builds Wiser's small macOS helpers from native/ into build/native/, as universal binaries (Apple
// silicon and Intel). Runs before `npm run dev` and the Mac installer; skips work when a helper is
// newer than its source, and does nothing off macOS.
//
//   ax-reader: the front window's text through the Accessibility API (src/main/targetAnchor.ts).
//   ax-writer: text into another app's focused field, without bringing it forward (src/main/axWriter.ts).
//   ax-press:  a control in a native app pressed by its name (src/main/axPress.ts).
//   ax-ocr:    words read off the screen itself, with where they are (src/main/screenText.ts).
//   wiser-native-daemon: persistent Swift daemon for instant AX/pasteboard injection and reads (src/main/daemonClient.ts).
//   wiser-notch: Wiser alive in the MacBook notch, the colour of what it is doing (src/main/notch.ts).
//   whisper-cli:         local speech-to-text inference with Metal support (src/main/localWhisper.ts).
//   whisper-server:      persistent in-memory Whisper inference server daemon (src/main/whisperServerDaemon.ts).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const HELPERS = ['ax-reader', 'ax-writer', 'ax-press', 'ax-ocr', 'wiser-native-daemon', 'wiser-notch', 'whisper-cli', 'whisper-server']
const ARCHITECTURES = ['arm64', 'x86_64']
const MINIMUM_MACOS = '12.0'

if (process.platform !== 'darwin') process.exit(0)
mkdirSync(join('build', 'native'), { recursive: true })

for (const helper of HELPERS) {
  if (helper === 'whisper-cli' || helper === 'whisper-server') {
    execFileSync(process.execPath, [join('scripts', 'build-whisper.mjs')], { stdio: 'inherit' })
    continue
  }
  const source = join('native', helper, 'main.swift')
  const output = join('build', 'native', helper)
  if (existsSync(output) && statSync(output).mtimeMs > statSync(source).mtimeMs) continue
  console.log(`building ${helper} (about a minute the first time)…`)
  const slices = ARCHITECTURES.map((architecture) => {
    const slice = `${output}-${architecture}`
    execFileSync('swiftc', ['-O', '-target', `${architecture}-apple-macos${MINIMUM_MACOS}`, '-o', slice, source], { stdio: 'inherit' })
    return slice
  })
  execFileSync('lipo', ['-create', '-output', output, ...slices], { stdio: 'inherit' })
  for (const slice of slices) rmSync(slice)
}
