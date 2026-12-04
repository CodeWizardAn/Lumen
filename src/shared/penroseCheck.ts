/**
 * Checks a Penrose Substance program against its pack's domain (penroseDomains.ts) the way Penrose's own compiler
 * would reject it: a type, constructor, function or predicate the pack doesn't have, the wrong number of arguments,
 * an argument of the wrong type, or a name used before it is declared. Everything it knows comes from the domain
 * text, so a pack that grows a predicate is checked for it with no change here.
 *
 * It reads only the forms the drawing guide allows (declarations, `Type x := Make(...)`, predicate lines and labels);
 * any other line is reported too, since the guide never asks for it. Pure: the server runs it on a finished drawing.
 */

interface Signature {
  params: string[]
  /** What a constructor or function makes; absent for a predicate. */
  returns?: string
}

interface Domain {
  /** Each type and the type it is a kind of, if any. */
  types: Map<string, string | null>
  makers: Map<string, Signature>
  predicates: Map<string, Signature>
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/
/** Never more than this many mistakes are listed: the first few are enough to fix the rest. */
const MAX_MISTAKES = 8

export function readDomain(domain: string): Domain {
  const types = new Map<string, string | null>([['Number', null]])
  const makers = new Map<string, Signature>()
  const predicates = new Map<string, Signature>()
  for (const raw of domain.split('\n')) {
    const line = raw.replace(/--.*$/, '').trim()
    const type = /^type\s+(\w+)(?:\s*<:\s*(\w+))?$/.exec(line)
    if (type) {
      types.set(type[1]!, type[2] ?? null)
      continue
    }
    const call = /^(constructor|function|predicate)\s+(\w+)\s*\(([^)]*)\)\s*(?:->\s*(\w+))?$/.exec(line)
    if (!call) continue
    const params = call[3]!
      .split(',')
      .map((param) => param.trim().split(/\s+/)[0]!)
      .filter(Boolean)
    if (call[1] === 'predicate') predicates.set(call[2]!, { params })
    else makers.set(call[2]!, { params, returns: call[4] })
  }
  return { types, makers, predicates }
}

/** Whether a thing of type `actual` can stand where `expected` is asked for (a Segment is a Line). */
function isKindOf(domain: Domain, actual: string, expected: string): boolean {
  for (let type: string | null | undefined = actual, hops = 0; type && hops < 16; type = domain.types.get(type), hops++) {
    if (type === expected) return true
  }
  return false
}

/** `Name(a, b)` split into its name and arguments, or null if the line isn't a call. `nested`: a call inside it. */
function readCall(text: string): { name: string; args: string[]; nested: boolean } | null {
  const match = /^(\w+)\s*\((.*)\)$/.exec(text.trim())
  if (!match) return null
  const inside = match[2]!.trim()
  return { name: match[1]!, args: inside ? inside.split(',').map((arg) => arg.trim()) : [], nested: /[()]/.test(inside) }
}

/** The mistakes Penrose would stop at, in plain words, first ones first; empty when it should compile. */
export function penroseMistakes(domainText: string, substance: string): string[] {
  const domain = readDomain(domainText)
  const declared = new Map<string, string>()
  const mistakes: string[] = []
  const say = (lineNumber: number, problem: string): void => {
    if (mistakes.length < MAX_MISTAKES) mistakes.push(`line ${lineNumber}: ${problem}`)
  }

  /** Checks a call's arguments against what it takes. */
  const checkArgs = (lineNumber: number, name: string, signature: Signature, args: string[], nested: boolean): void => {
    if (nested) {
      say(lineNumber, `${name} has a call inside it: bind that on an earlier line (Type x := ...) and pass x`)
      return
    }
    if (args.length !== signature.params.length) {
      say(lineNumber, `${name} takes ${signature.params.length} (${signature.params.join(', ')}), not ${args.length}`)
      return
    }
    args.forEach((arg, index) => {
      const expected = signature.params[index]!
      if (/^-?\d+(\.\d+)?$/.test(arg)) {
        if (expected !== 'Number') say(lineNumber, `${name} needs a ${expected} as argument ${index + 1}, not the number ${arg}`)
        return
      }
      if (!IDENTIFIER.test(arg)) {
        say(lineNumber, `${name}'s argument ${index + 1} must be a declared name: ${arg}`)
        return
      }
      const actual = declared.get(arg)
      if (!actual) say(lineNumber, `${arg} is used before it is declared`)
      else if (!isKindOf(domain, actual, expected)) say(lineNumber, `${name} needs a ${expected} as argument ${index + 1}, but ${arg} is a ${actual}`)
    })
  }

  substance.split('\n').forEach((raw, index) => {
    const lineNumber = index + 1
    const line = raw.replace(/--.*$/, '').trim()
    if (!line) return

    // Labels: `AutoLabel All` or `AutoLabel x, y`, `Label x "text"` or `Label x $tex$`, `NoLabel x, y`.
    if (/^AutoLabel\s+All$/.test(line)) return
    const autoLabel = /^AutoLabel\s+(.+)$/.exec(line)
    if (autoLabel) {
      for (const name of autoLabel[1]!.split(',').map((each) => each.trim())) if (!declared.has(name)) say(lineNumber, `${name} is labelled but never declared`)
      return
    }
    const label = /^Label\s+(\w+)\s+(.+)$/.exec(line)
    if (label) {
      if (!declared.has(label[1]!)) say(lineNumber, `${label[1]} is labelled but never declared`)
      return
    }
    const noLabel = /^NoLabel\s+(.+)$/.exec(line)
    if (noLabel) {
      for (const name of noLabel[1]!.split(',').map((each) => each.trim())) if (!declared.has(name)) say(lineNumber, `${name} is unlabelled but never declared`)
      return
    }

    // `Type x := Make(args)`
    const made = /^(\w+)\s+(\w+)\s*:=\s*(.+)$/.exec(line)
    if (made) {
      const [, type, name, rest] = made as unknown as [string, string, string, string]
      const call = readCall(rest)
      if (!domain.types.has(type)) say(lineNumber, `this pack has no type ${type} (it has ${[...domain.types.keys()].filter((each) => each !== 'Number').join(', ')})`)
      if (!call) say(lineNumber, `after := comes one call like Make(a, b): ${rest}`)
      else {
        const signature = domain.makers.get(call.name)
        if (!signature) say(lineNumber, `this pack has no constructor or function ${call.name}`)
        else {
          checkArgs(lineNumber, call.name, signature, call.args, call.nested)
          if (signature.returns && domain.types.has(type) && !isKindOf(domain, signature.returns, type)) say(lineNumber, `${call.name} makes a ${signature.returns}, not a ${type}`)
        }
      }
      declared.set(name, type)
      return
    }

    // `Type a, b, c`
    const declaration = /^(\w+)\s+(\w+(?:\s*,\s*\w+)*)$/.exec(line)
    if (declaration && !line.includes('(')) {
      const [, type, names] = declaration as unknown as [string, string, string]
      if (!domain.types.has(type) || type === 'Number') say(lineNumber, `this pack has no type ${type} (it has ${[...domain.types.keys()].filter((each) => each !== 'Number').join(', ')})`)
      for (const name of names.split(',').map((each) => each.trim())) declared.set(name, type)
      return
    }

    // `Predicate(args)`
    const call = readCall(line)
    if (call) {
      const signature = domain.predicates.get(call.name)
      if (!signature) say(lineNumber, domain.makers.has(call.name) ? `${call.name} makes something: bind it with Type x := ${call.name}(...)` : `this pack has no predicate ${call.name}`)
      else checkArgs(lineNumber, call.name, signature, call.args, call.nested)
      return
    }

    say(lineNumber, `not a line Penrose reads here: ${line}`)
  })
  return mistakes
}
