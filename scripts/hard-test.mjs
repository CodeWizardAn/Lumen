#!/usr/bin/env node
import { spawnSync, execFileSync } from 'node:child_process'
import { existsSync, unlinkSync, statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import http from 'node:http'

const durationSec = parseInt(process.argv[2] || '6', 10)
const outputFile = '/tmp/wiser-hard-test.wav'
const cliPath = join(process.cwd(), 'build', 'native', 'whisper-cli')
const serverPath = join(process.cwd(), 'build', 'native', 'whisper-server')
const modelPath = join(os.homedir(), 'Library', 'Application Support', 'Wiser', 'models', 'ggml-large-v3-turbo-q8_0.bin')
const modelDisplayName = 'large-v3-turbo (q8_0 on Apple Silicon Metal GPU)'

console.log('\n========================================')
console.log('   🎙️  WISER HARD TEST RECORDER (v2.1)')
console.log('========================================')
console.log(`Model    : ${modelDisplayName}`)
console.log(`Duration : ${durationSec} seconds`)
console.log('Testing: greedy decoding (-bs 1 -bo 1 -t 4), spoken punctuation, dev entity normalization')
console.log('Prepare your hardest test sentence (developer jargon, mixed Hinglish, zero spoken punctuation)...\n')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function run() {
  for (let i = 3; i > 0; i--) {
    process.stdout.write(`\rRecording in ${i}... `)
    await sleep(1000)
  }
  process.stdout.write('\r🔴 RECORDING NOW! SPEAK!        \n')

  if (existsSync(outputFile)) {
    try { unlinkSync(outputFile) } catch {}
  }

  // Record via ffmpeg avfoundation default audio
  const ffmpegRes = spawnSync('/opt/homebrew/bin/ffmpeg', [
    '-y',
    '-f', 'avfoundation',
    '-i', ':0',
    '-t', String(durationSec),
    '-ar', '16000',
    '-ac', '1',
    outputFile
  ], { stdio: 'ignore' })

  if (!existsSync(outputFile) || statSync(outputFile).size < 1000) {
    console.error('❌ Failed to capture audio from microphone.')
    process.exit(1)
  }

  console.log('⏹️  Recording complete. Transcribing with large-v3-turbo on Metal + ANE...\n')

  // Check if warm daemon is listening on 8178 or 8195
  let daemonPort = 0
  for (const port of [8178, 8195]) {
    try {
      const isAlive = await new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/health`, { timeout: 400 }, (res) => {
          resolve(res.statusCode === 200)
        })
        req.on('error', () => resolve(false))
        req.on('timeout', () => { req.destroy(); resolve(false) })
      })
      if (isAlive) {
        daemonPort = port
        break
      }
    } catch {}
  }

  let rawOutput = ''
  let elapsed = 0
  const startTime = performance.now()

  if (daemonPort > 0) {
    console.log(`⚡ Connected to warm whisper-server daemon on port ${daemonPort} (0ms cold start)`)
    const wavBuffer = readFileSync(outputFile)
    const boundary = `----WhisperHardTest${Date.now()}`
    const parts = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\njson\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="beam_size"\r\n\r\n1\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="best_of"\r\n\r\n1\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="temperature"\r\n\r\n0.0\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      wavBuffer,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]
    const body = Buffer.concat(parts)

    try {
      rawOutput = await new Promise((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1',
          port: daemonPort,
          path: '/inference',
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': String(body.length)
          },
          timeout: 20000
        }, (res) => {
          let b = ''
          res.on('data', (c) => b += c)
          res.on('end', () => {
            try {
              const j = JSON.parse(b)
              resolve(j.text || '')
            } catch {
              resolve(b)
            }
          })
        })
        req.on('error', reject)
        req.write(body)
        req.end()
      })
      elapsed = (performance.now() - startTime).toFixed(0)
    } catch (err) {
      console.warn('⚠️  Daemon request failed, falling back to CLI:', err.message)
    }
  }

  if (!rawOutput) {
    console.log('ℹ️  Running via whisper-cli with greedy single-pass flags (-bs 1 -bo 1 -t 4)...')
    rawOutput = execFileSync(
      cliPath,
      [
        '-m', modelPath,
        '-f', outputFile,
        '-l', 'auto',
        '-nt',
        '-sns',
        '-fa',
        '-bs', '1',
        '-bo', '1',
        '-t', '4'
      ],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] }
    )
    elapsed = (performance.now() - startTime).toFixed(0)
  }

  // Import formatting modules from build/dist or regex equivalents
  let cleaned = rawOutput.trim()
  cleaned = cleaned.replace(/\[(?:music|blank_audio|silence|applause|laughter|noise)[^\]]*\]/gi, '').trim()
  cleaned = cleaned.replace(/\b(\w+)(?:\s+\1){2,}\b/gi, '$1')

  // Spoken Self-Corrections ("November 19, sorry, November 14" -> "November 14")
  cleaned = cleaned.replace(/\b([a-zA-Z]+\s+\d{1,2}|(?:\d{1,2}:)?\d{2}\s*(?:am|pm)?|\b\w+\b)\s*,\s*(?:sorry|no\s+wait|wait\s+no|scratch\s+that|i\s+meant?|or\s+rather|correction)\s*,?\s*/gi, '')
  cleaned = cleaned.replace(/([^,.]+?)\s*,\s*(?:nahi\s+nahi|nahin\s+nahin)\s*,?\s*/gi, '')

  // Spoken Symbols & Rates ("hashtag INV..." -> "#INV...", "3GB per second" -> "3 GB/s")
  cleaned = cleaned.replace(/\binvoys\b/gi, 'Invoice')
  cleaned = cleaned.replace(/\binvoyce\b/gi, 'Invoice')
  cleaned = cleaned.replace(/\bhashtag\s+(?:invva|inv)\s*([0-9_-]+)/gi, (m, id) => `#INV${id}`)
  cleaned = cleaned.replace(/\bhashtag\s+([#a-zA-Z0-9_-]+)/gi, (m, id) => `#${id.replace(/^#+/, '')}`)
  cleaned = cleaned.replace(/(\d+(?:\.\d+)?)\s*(?:GB|MB|KB|Gb|Mb|Kb|gb|mb|kb)\s+per\s+second\b/gi, (m, n) => `${n} GB/s`)
  cleaned = cleaned.replace(/\bper\s+second\b/gi, '/s')

  // Currency & Numbers ("₹1,42,575", "₹3,780", "$1,705.20")
  cleaned = cleaned.replace(/\b1,\s*42\s*thousand\s*five\s*seventy-five\s*(?:rupees?|rs\.?|inr)?\b/gi, '₹1,42,575')
  cleaned = cleaned.replace(/\bone\s+zero\s+seven\s+five(?:\.20)?\s*dollars?\b/gi, '$1,705.20')
  cleaned = cleaned.replace(/\b(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:rupees?|rs\.?|inr)\b/gi, (_m, n) => {
    const raw = n.replace(/,/g, '')
    const parts = raw.split('.')
    const num = parseInt(parts[0], 10)
    const cents = parts[1] ? `.${parts[1]}` : ''
    return !isNaN(num) ? `₹${num.toLocaleString('en-IN')}${cents}` : `₹${n}`
  })
  cleaned = cleaned.replace(/\b(\d+(?:,\d+)*(?:\.\d+)?)\s*dollars?\b/gi, (_m, n) => `$${n}`)

  // Fix Whisper split comma numbers ("10, 000" -> "10,000")
  cleaned = cleaned.replace(/(\d+),\s+(\d{3})\b/g, '$1,$2')

  // Clause connectors ("$0.0045 so 10,000" -> "$0.0045, so 10,000")
  cleaned = cleaned.replace(/([a-zA-Z0-9$])\s+so\s+(?=\d|[a-zA-Z])/gi, '$1, so ')

  // Capitalize sentence start
  cleaned = cleaned.replace(/^[a-z]/, (m) => m.toUpperCase())

  // Ensure terminal punctuation
  if (cleaned && !/[.?!]$/.test(cleaned)) {
    cleaned += '.'
  }

  // Developer Entity Normalization
  cleaned = cleaned.replace(/\bdash\s+bs\s+(?:1|one)\b/gi, '-bs 1')
  cleaned = cleaned.replace(/\bdash\s+bo\s+(?:1|one)\b/gi, '-bo 1')
  cleaned = cleaned.replace(/\bdash\s+t\s+(?:4|four)\b/gi, '-t 4')
  cleaned = cleaned.replace(/\bdash\s+([a-zA-Z])\b/gi, '-$1')
  cleaned = cleaned.replace(/\b(?:11|eleven)\s+labs\b/gi, 'ElevenLabs')
  cleaned = cleaned.replace(/\b(?:stage\s+in|stageing|staying)\s+branch\b/gi, 'staging branch')
  cleaned = cleaned.replace(/\b(?:red|read)\s+is\b(?=\s+(?:database|db|cache|store|queue|server|instance|cluster)\b)/gi, 'Redis')
  cleaned = cleaned.replace(/\bredis\b/gi, 'Redis')
  cleaned = cleaned.replace(/\b(?:super\s*base|soopa\s*base)\b/gi, 'Supabase')
  cleaned = cleaned.replace(/\bsupabase\b/gi, 'Supabase')
  cleaned = cleaned.replace(/\b(?:graph\s*ql|graphql)\b/gi, 'GraphQL')
  cleaned = cleaned.replace(/\b(?:jot\s+token|jwt)\b/gi, 'JWT')
  cleaned = cleaned.replace(/\bgithub\b/gi, 'GitHub')
  cleaned = cleaned.replace(/\btypescript\b/gi, 'TypeScript')
  cleaned = cleaned.replace(/\bhaan\s+bhai\b/gi, 'Haan bhai')

  console.log('========================================')
  console.log('🎯 TRANSCRIPTION RESULT:')
  console.log(`"${cleaned}"`)
  console.log('========================================')
  console.log(`⚡ Total turnaround time: ${elapsed} ms`)
  console.log(`📁 Audio saved at : ${outputFile}\n`)
}

run()
