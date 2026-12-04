import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { allowEditsTo, replaceInFile, writeWholeFile } from './fileEdits'

const folder = mkdtempSync(join(tmpdir(), 'wiser-edits-'))
const file = join(folder, 'add.ts')
const original = 'function add(a, b) {\n    return a - b\n}\nconst x = add(1, 2)\n'
const read = (): string => readFileSync(file, 'utf8')

beforeEach(() => {
  writeFileSync(file, original)
  allowEditsTo(file)
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('replaceInFile', () => {
  it('refuses a file Wiser did not read for a question', async () => {
    const other = join(folder, 'other.ts')
    writeFileSync(other, 'a - b')
    expect(await replaceInFile(other, 'a - b', 'a + b', false)).toBe(0)
    expect(readFileSync(other, 'utf8')).toBe('a - b')
  })

  it('changes exact text', async () => {
    expect(await replaceInFile(file, 'return a - b', 'return a + b', false)).toBe(1)
    expect(read()).toBe(original.replace('a - b', 'a + b'))
  })

  it('matches text copied with the line numbers it was shown', async () => {
    expect(await replaceInFile(file, '2:     return a - b', '    return a + b', false)).toBe(1)
    expect(read()).toBe(original.replace('a - b', 'a + b'))
  })

  it('matches text whose spacing is off, without doubling the indentation', async () => {
    expect(await replaceInFile(file, '  return   a - b', '    return a + b', false)).toBe(1)
    expect(read()).toBe(original.replace('a - b', 'a + b'))
  })

  it('changes nothing when the text is not there', async () => {
    expect(await replaceInFile(file, 'return a * b', 'return a + b', false)).toBe(0)
    expect(read()).toBe(original)
  })

  it('keeps $ in the new text as written', async () => {
    expect(await replaceInFile(file, 'add(1, 2)', 'add($1, $&)', false)).toBe(1)
    expect(read()).toContain('const x = add($1, $&)')
  })

  it('treats regex characters in the old text literally', async () => {
    expect(await replaceInFile(file, 'add(a, b)', 'add(a, b, c)', false)).toBe(1)
    expect(read()).toContain('function add(a, b, c) {')
  })

  it('changes every occurrence with all, up to 20', async () => {
    writeFileSync(file, 'x\n'.repeat(25))
    expect(await replaceInFile(file, 'x', 'y', true)).toBe(20)
    expect(read()).toBe('y\n'.repeat(20) + 'x\n'.repeat(5))
  })

  it('changes only the first occurrence without all', async () => {
    writeFileSync(file, 'x x x')
    expect(await replaceInFile(file, 'x', 'y', false)).toBe(1)
    expect(read()).toBe('y x x')
  })

  it('undoes a change by running it in reverse', async () => {
    await replaceInFile(file, 'return a - b', 'return a + b', false)
    expect(await replaceInFile(file, 'return a + b', 'return a - b', false)).toBe(1)
    expect(read()).toBe(original)
  })
})

describe('a masked secret', () => {
  it('is never written into a file in place of the real one', async () => {
    expect(await replaceInFile(file, 'return a - b', 'return "[REDACTED: secret value]"', false)).toBe(0)
    expect(await writeWholeFile(file, 'const key = "[REDACTED: GitHub token]"\n')).toBeNull()
    expect(read()).toBe(original)
  })
})

describe('writeWholeFile', () => {
  it('replaces the file and gives back what it held, so Undo can put it back', async () => {
    const rewritten = original.replace('a - b', 'a + b')
    expect(await writeWholeFile(file, rewritten)).toBe(original)
    expect(read()).toBe(rewritten)
    expect(await replaceInFile(file, rewritten, original, false)).toBe(1)
    expect(read()).toBe(original)
  })

  it('keeps the final newline the file had', async () => {
    await writeWholeFile(file, 'const x = 1')
    expect(read()).toBe('const x = 1\n')
  })

  it('refuses a file Wiser did not read for a question', async () => {
    const other = join(folder, 'untouched.ts')
    writeFileSync(other, 'keep me')
    expect(await writeWholeFile(other, 'gone')).toBeNull()
    expect(readFileSync(other, 'utf8')).toBe('keep me')
  })
})
