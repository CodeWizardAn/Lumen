import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Loads KEY=value lines from `<projectRoot>/.env` into process.env, without
 * overriding variables that are already set. Development only: in a packaged
 * build every service key lives on the Wiser server, never on the user's machine.
 */
export function loadDevelopmentEnvironmentFile(projectRoot: string): void {
  let environmentFileContents: string
  try {
    environmentFileContents = readFileSync(join(projectRoot, '.env'), 'utf8')
  } catch {
    return
  }

  for (const line of environmentFileContents.split(/\r?\n/)) {
    const trimmedLine = line.trim()
    if (!trimmedLine || trimmedLine.startsWith('#')) continue

    const separatorIndex = trimmedLine.indexOf('=')
    if (separatorIndex < 1) continue

    const variableName = trimmedLine.slice(0, separatorIndex).trim()
    const variableValue = trimmedLine
      .slice(separatorIndex + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2')
    if (process.env[variableName] === undefined) process.env[variableName] = variableValue
  }
}
