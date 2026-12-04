#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'

const cliPath = join(process.cwd(), 'build', 'native', 'whisper-cli')
const modelPath = join(os.homedir(), 'Library', 'Application Support', 'Wiser', 'models', 'ggml-large-v3-turbo-q8_0.bin')
const defaultSamplePath = join(process.cwd(), 'build', 'native', '.whisper-src', 'samples', 'jfk.wav')

const targetAudio = process.argv[2] || defaultSamplePath

console.log('\n=== Wiser Dictation Engine Test ===')
console.log(`whisper-cli : ${existsSync(cliPath) ? '✅ Ready' : '❌ Not Found'}`)
console.log(`model       : ${existsSync(modelPath) ? '✅ Ready (' + (statSync(modelPath).size / (1024 * 1024)).toFixed(1) + ' MB)' : '❌ Not Found'}`)
console.log(`audio sample: ${targetAudio}\n`)

if (!existsSync(cliPath)) {
  console.error('Error: whisper-cli not found. Run "npm run build:native" first.')
  process.exit(1)
}

if (!existsSync(modelPath)) {
  console.error(`Error: Model not found at ${modelPath}`)
  process.exit(1)
}

if (!existsSync(targetAudio)) {
  console.error(`Error: Audio file not found at ${targetAudio}`)
  process.exit(1)
}

const startTime = performance.now()
try {
  const stdout = execFileSync(
    cliPath,
    [
      '-m', modelPath,
      '-f', targetAudio,
      '-l', 'auto',
      '-nt',
      '-sns',
      '-fa'
    ],
    { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] }
  )

  const elapsed = (performance.now() - startTime).toFixed(1)
  console.log('--- Transcription Result ---')
  console.log(stdout.trim())
  console.log('----------------------------')
  console.log(`⚡ Inference time: ${elapsed} ms on Apple Silicon Metal GPU\n`)
} catch (error) {
  console.error('Inference failed:', error.message)
  process.exit(1)
}
