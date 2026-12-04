import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every native helper that gets built has to be packaged too.
 *
 * A helper left out of the installer is not an error anywhere. It is simply not in Resources, so
 * `nativeHelperPath` finds nothing, `existsSync` says no, the feature goes quiet, and the whole thing
 * keeps working perfectly in `npm run dev` — where the helpers are read straight out of `build/native`.
 * ax-press and ax-ocr were both built and both missing from the installer, which would have shipped
 * pressing-by-name and reading-the-screen stone dead with every test still green.
 *
 * So the two lists are compared here rather than trusted: the one the build script compiles, and the
 * one the installer copies. Neither is written down twice — both are read from the files that own them.
 */

const root = join(import.meta.dirname, '..')

/** The helpers scripts/build-native.mjs compiles, read from the script itself. */
function builtHelpers(): string[] {
  const source = readFileSync(join(root, 'scripts', 'build-native.mjs'), 'utf8')
  const list = /const HELPERS = \[([^\]]*)\]/.exec(source)?.[1]
  expect(list, 'could not find the HELPERS list in scripts/build-native.mjs').toBeTruthy()
  return [...list!.matchAll(/'([^']+)'/g)].map((match) => match[1]!)
}

/** The helpers the macOS installer copies into Resources, read from electron-builder.yml. */
function packagedHelpers(): string[] {
  const config = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
  return [...config.matchAll(/from:\s*build\/native\/(\S+)/g)].map((match) => match[1]!)
}

describe('the native helpers that ship', () => {
  it('packages every helper it builds', () => {
    const built = builtHelpers()
    expect(built.length).toBeGreaterThan(0)
    const packaged = packagedHelpers()
    expect([...built].sort()).toEqual([...packaged].sort())
  })

  it('copies each one to its own plain name, which is what nativeHelperPath looks for', () => {
    const config = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
    for (const helper of builtHelpers()) {
      expect(config, `${helper} is not copied to Resources as "${helper}"`).toContain(`to: ${helper}`)
    }
  })
})
