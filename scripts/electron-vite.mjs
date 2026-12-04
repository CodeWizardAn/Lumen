// Runs electron-vite with ELECTRON_RUN_AS_NODE removed from the environment.
//
// VS Code (and editors built on it) set ELECTRON_RUN_AS_NODE=1, and terminals
// opened from them inherit it. With it set, Electron boots as plain Node and
// `require('electron').app` is undefined. `env -u` would fix this on macOS but
// not on Windows, hence a script.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

delete process.env.ELECTRON_RUN_AS_NODE

const localCmd = join(process.cwd(), 'node_modules', '.bin', 'electron-vite.cmd')
const bin = process.platform === 'win32' && existsSync(localCmd) ? localCmd : 'electron-vite'

const electronViteProcess = spawn(bin, process.argv.slice(2), {
  stdio: 'inherit',
  shell: process.platform === 'win32'
})

electronViteProcess.on('exit', (exitCode) => process.exit(exitCode ?? 1))
