#!/usr/bin/env node
// Builds or prepares native whisper.cpp command-line tool (whisper-cli)
// and inference server daemon (whisper-server) for local speech-to-text inference
// on macOS with CoreML Apple Neural Engine (ANE) and Metal GPU acceleration.
// Supports both Apple Silicon (arm64) and Intel (x86_64) universal binaries.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import { join, resolve } from 'node:path'

const FORCE = process.argv.includes('--force')
const TARGET_DIR = resolve('build', 'native')
const TARGET_CLI = join(TARGET_DIR, 'whisper-cli')
const TARGET_SERVER = join(TARGET_DIR, 'whisper-server')
const WHISPER_REPO_URL = 'https://github.com/ggerganov/whisper.cpp.git'
const WHISPER_TAG = 'v1.9.5'

if (process.platform !== 'darwin') {
  console.log('Skipping whisper build: platform is not macOS.')
  process.exit(0)
}

/**
 * Checks if the whisper-cli executable exists, is runnable, exits 0 on --help,
 * and supports the required --prompt option.
 */
function verifyWhisperCli(binPath) {
  if (!existsSync(binPath)) return false
  try {
    chmodSync(binPath, 0o755)
    const res = spawnSync(binPath, ['--help'], {
      encoding: 'utf8',
      timeout: 15000
    })
    const output = `${res.stdout || ''}\n${res.stderr || ''}`
    const ok = res.status === 0 && output.includes('--prompt')
    return ok
  } catch {
    return false
  }
}

/**
 * Checks if the whisper-server executable exists, is runnable, exits 0 on --help,
 * and supports server options like --port or --inference-path.
 */
function verifyWhisperServer(binPath) {
  if (!existsSync(binPath)) return false
  try {
    chmodSync(binPath, 0o755)
    const res = spawnSync(binPath, ['--help'], {
      encoding: 'utf8',
      timeout: 15000
    })
    const output = `${res.stdout || ''}\n${res.stderr || ''}`
    const ok = res.status === 0 && (output.includes('--inference-path') || output.includes('--port'))
    return ok
  } catch {
    return false
  }
}

/**
 * Checks if CoreML framework is linked to the binary via otool -L.
 */
function isCoreMLCompiled(binPath) {
  if (!existsSync(binPath)) return false
  try {
    const res = spawnSync('otool', ['-L', binPath], {
      encoding: 'utf8',
      timeout: 5000
    })
    return res.status === 0 && res.stdout.includes('CoreML')
  } catch {
    return false
  }
}

// 1. Fast path: check if whisper-cli and whisper-server already exist, are operational, and have CoreML linked
if (!FORCE && verifyWhisperCli(TARGET_CLI) && verifyWhisperServer(TARGET_SERVER) && isCoreMLCompiled(TARGET_CLI)) {
  console.log(`whisper binaries are ready at ${TARGET_DIR} (CoreML linked, verified exit 0).`)
  process.exit(0)
}

console.log(`Preparing whisper-cli and whisper-server for macOS (CoreML + Metal)...`)
mkdirSync(TARGET_DIR, { recursive: true })

// 2. Check cached/staged build candidates before cloning or building from scratch
const candidatePairs = [
  {
    cli: '/tmp/whisper-test/build-univ/bin/whisper-cli',
    server: '/tmp/whisper-test/build-univ/bin/whisper-server'
  },
  {
    cli: '/tmp/whisper-test/build/bin/whisper-cli',
    server: '/tmp/whisper-test/build/bin/whisper-server'
  },
  {
    cli: '/tmp/whisper-test/build-static/bin/whisper-cli',
    server: '/tmp/whisper-test/build-static/bin/whisper-server'
  }
]

let staged = false
if (!FORCE) {
  for (const pair of candidatePairs) {
    if (
      existsSync(pair.cli) &&
      existsSync(pair.server) &&
      verifyWhisperCli(pair.cli) &&
      verifyWhisperServer(pair.server) &&
      isCoreMLCompiled(pair.cli)
    ) {
      console.log(`Found runnable candidates at ${pair.cli}; copying to ${TARGET_DIR}...`)
      copyFileSync(pair.cli, TARGET_CLI)
      copyFileSync(pair.server, TARGET_SERVER)
      chmodSync(TARGET_CLI, 0o755)
      chmodSync(TARGET_SERVER, 0o755)
      if (verifyWhisperCli(TARGET_CLI) && verifyWhisperServer(TARGET_SERVER) && isCoreMLCompiled(TARGET_CLI)) {
        staged = true
        break
      }
    }
  }
}

// 3. If still not staged, compile from whisper.cpp source with CoreML and Metal support
if (!staged) {
  const buildSrcDir = join(TARGET_DIR, '.whisper-src')
  const cmakeBuildDir = join(buildSrcDir, 'build')

  if (!existsSync(join(buildSrcDir, 'CMakeLists.txt'))) {
    console.log(`Cloning whisper.cpp (${WHISPER_TAG}) into ${buildSrcDir}...`)
    mkdirSync(buildSrcDir, { recursive: true })
    execFileSync('git', ['clone', '--depth', '1', '-b', WHISPER_TAG, WHISPER_REPO_URL, buildSrcDir], {
      stdio: 'inherit'
    })
  }

  console.log('Configuring whisper.cpp with CMake (Metal + CoreML enabled)...')
  mkdirSync(cmakeBuildDir, { recursive: true })

  const cmakeCommonArgs = [
    '-B', cmakeBuildDir,
    '-DGGML_METAL=ON',
    '-DWHISPER_COREML=ON',
    '-DWHISPER_COREML_ALLOW_FALLBACK=ON',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DCMAKE_BUILD_TYPE=Release'
  ]

  let configured = false
  try {
    execFileSync(
      'cmake',
      [
        ...cmakeCommonArgs,
        '-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64',
        buildSrcDir
      ],
      { stdio: 'inherit' }
    )
    configured = true
  } catch {
    console.log('Universal configure failed; configuring for host architecture...')
    execFileSync(
      'cmake',
      [
        ...cmakeCommonArgs,
        buildSrcDir
      ],
      { stdio: 'inherit' }
    )
    configured = true
  }

  const numCpus = String(os.cpus().length || 4)
  console.log(`Building whisper-cli and whisper-server with ${numCpus} parallel jobs...`)
  execFileSync(
    'cmake',
    ['--build', cmakeBuildDir, '--config', 'Release', '--target', 'whisper-cli', '-j', numCpus],
    { stdio: 'inherit' }
  )
  execFileSync(
    'cmake',
    ['--build', cmakeBuildDir, '--config', 'Release', '--target', 'whisper-server', '-j', numCpus],
    { stdio: 'inherit' }
  )

  const builtCli = join(cmakeBuildDir, 'bin', 'whisper-cli')
  if (!existsSync(builtCli)) {
    throw new Error(`Build finished but expected binary not found at ${builtCli}`)
  }
  const builtServer = join(cmakeBuildDir, 'bin', 'whisper-server')
  if (!existsSync(builtServer)) {
    throw new Error(`Build finished but expected binary not found at ${builtServer}`)
  }

  console.log(`Copying compiled binaries to ${TARGET_DIR}...`)
  copyFileSync(builtCli, TARGET_CLI)
  chmodSync(TARGET_CLI, 0o755)

  copyFileSync(builtServer, TARGET_SERVER)
  chmodSync(TARGET_SERVER, 0o755)
}

// 4. Final verification of build/native/whisper-cli and build/native/whisper-server
chmodSync(TARGET_CLI, 0o755)
chmodSync(TARGET_SERVER, 0o755)

if (!verifyWhisperCli(TARGET_CLI)) {
  throw new Error(`Verification failed: whisper-cli is not runnable or does not show --prompt option`)
}

if (!verifyWhisperServer(TARGET_SERVER)) {
  throw new Error(`Verification failed: whisper-server is not runnable or missing server options`)
}

const cliCoreML = isCoreMLCompiled(TARGET_CLI)
const serverCoreML = isCoreMLCompiled(TARGET_SERVER)

console.log('✓ Verified build/native/whisper-cli:')
console.log('  - Executable permissions: 0755')
console.log('  - Exit code: 0')
console.log('  - Supports --prompt: true')
console.log(`  - CoreML linked: ${cliCoreML}`)

console.log('✓ Verified build/native/whisper-server:')
console.log('  - Executable permissions: 0755')
console.log('  - Exit code: 0')
console.log('  - Supports --port / --inference-path: true')
console.log(`  - CoreML linked: ${serverCoreML}`)
