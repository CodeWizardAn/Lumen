import { describe, expect, it } from 'vitest'
import { closedSource, stepsOf } from './mermaidDiagram'

describe('stepsOf', () => {
  it('gives a node the first step that mentions it, even one declared up front, and 0 only to the frame', () => {
    const source = [
      'flowchart LR',
      '  client --> gateway',
      '  %% step 1',
      '  gateway --> auth',
      '  %% step 2',
      '  auth --> db',
      '  db --> client'
    ].join('\n')
    const drawn = new Set(['client', 'gateway', 'auth', 'db'])
    const steps = stepsOf(source, drawn).nodes

    expect(steps.get('client')).toBe(2)
    expect(steps.get('gateway')).toBe(1)
    expect(steps.get('auth')).toBe(1)
    expect(steps.get('db')).toBe(2)
  })

  it('ignores names inside "quoted labels", [bracket labels] and |edge labels|', () => {
    const source = [
      'flowchart LR',
      '  %% step 1',
      '  a["db in quotes"] -->| cache in edge | b[queue in brackets]',
      '  %% step 2',
      '  db --> cache',
      '  cache --> queue'
    ].join('\n')
    const drawn = new Set(['a', 'b', 'db', 'cache', 'queue'])
    const steps = stepsOf(source, drawn).nodes

    expect(steps.get('a')).toBe(1)
    expect(steps.get('b')).toBe(1)
    expect(steps.get('db')).toBe(2)
    expect(steps.get('cache')).toBe(2)
    expect(steps.get('queue')).toBe(2)
  })

  it('never returns a word not in drawnNodes such as subgraph or end', () => {
    const source = [
      'flowchart TB',
      '  %% step 1',
      '  subgraph backend',
      '    api --> worker',
      '  end'
    ].join('\n')
    const drawn = new Set(['api', 'worker'])
    const steps = stepsOf(source, drawn).nodes

    expect(steps.has('subgraph')).toBe(false)
    expect(steps.has('end')).toBe(false)
    expect(steps.has('backend')).toBe(false)
    expect(steps.get('api')).toBe(1)
    expect(steps.get('worker')).toBe(1)
  })

  it('fills zones as they are explained: nodes declared inside subgraphs wait for the arrows that connect them', () => {
    const source = [
      'flowchart LR',
      '  subgraph phone["Your phone"]',
      '    app[["UPI app"]]',
      '  end',
      '  subgraph bank["Bank"]',
      '    ledger[("Ledger")]',
      '    lonely["Only in the frame"]',
      '  end',
      '  %% step 1',
      '  app -->|"₹500 + PIN"| ledger'
    ].join('\n')
    const steps = stepsOf(source, new Set(['app', 'ledger', 'lonely']))
    expect(steps.nodes.get('app')).toBe(1)
    expect(steps.nodes.get('ledger')).toBe(1)
    expect(steps.nodes.get('lonely')).toBe(0)
    expect(steps.arrows.get('app>ledger')).toBe(1)
  })

  it('gives each arrow the step it is written in, along a chain', () => {
    const source = ['flowchart LR', '  %% step 1', '  a --> b', '  %% step 2', '  b --> c --> d'].join('\n')
    const steps = stepsOf(source, new Set(['a', 'b', 'c', 'd']))
    expect([...steps.arrows]).toEqual([
      ['a>b', 1],
      ['b>c', 2],
      ['c>d', 2]
    ])
  })
})

describe('closedSource', () => {
  it('closes every zone a diagram still being written has opened, so it can be laid out live', () => {
    const partial = ['flowchart LR', '  subgraph a["A"]', '    x --> y', '  subgraph b["B"]', '    z'].join('\n')
    expect(closedSource(partial).trimEnd().split('\n').slice(-2)).toEqual(['end', 'end'])
  })

  it('leaves a finished diagram as it is', () => {
    const whole = ['flowchart LR', '  subgraph a["A"]', '    x --> y', '  end'].join('\n')
    expect(closedSource(whole)).toBe(whole)
  })
})
