import { appendFileSync, existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Mirrors every log line to `<userData>/wiser.log` (fresh each launch), so a
 * run can be diagnosed after the fact without copying terminal output. The
 * run before is kept as wiser.previous.log: starting again after a failure
 * mustn't wipe the record of it.
 */
const logFilePath = join(app.getPath('userData'), 'wiser.log')
let isLogFileWritable = true

try {
  if (existsSync(logFilePath)) renameSync(logFilePath, join(app.getPath('userData'), 'wiser.previous.log'))
  writeFileSync(logFilePath, `Wiser started ${new Date().toISOString()}\n`)
} catch {
  isLogFileWritable = false
}

export function writeLogLine(line: string): void {
  console.log(line)
  if (!isLogFileWritable) return
  try {
    appendFileSync(logFilePath, `${new Date().toISOString().slice(11, 23)} ${line}\n`)
  } catch {
    isLogFileWritable = false
  }
}
