import { describe, expect, it, vi } from 'vitest'
import { createMachine } from './fsm'

type TestState =
  | { status: 'idle'; count: number }
  | { status: 'active'; count: number; tag?: string }
  | { status: 'error'; message: string }

type TestEvent =
  | { type: 'START'; tag?: string }
  | { type: 'INCREMENT'; amount?: number }
  | { type: 'FAIL'; message: string }
  | { type: 'RECOVER' }
  | { type: 'UNHANDLED' }

describe('createMachine - Core FSM Engine', () => {
  it('initializes with the initial state frozen', () => {
    const machine = createMachine<TestState, TestEvent>({
      id: 'test-fsm',
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {},
        active: {},
        error: {}
      }
    })

    expect(machine.id).toBe('test-fsm')
    expect(machine.getState()).toEqual({ status: 'idle', count: 0 })
    expect(machine.matches('idle')).toBe(true)
    expect(machine.matches('active')).toBe(false)
    expect(Object.isFrozen(machine.getState())).toBe(true)
  })

  it('performs declarative transitions with target resolver functions and objects', () => {
    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          on: {
            START: (state, event) => ({
              status: 'active',
              count: state.count + 1,
              tag: event.tag
            })
          }
        },
        active: {
          on: {
            INCREMENT: (state, event) => ({
              status: 'active',
              count: state.count + (event.amount ?? 1),
              tag: state.tag
            }),
            FAIL: (_state, event) => ({
              status: 'error',
              message: event.message
            })
          }
        },
        error: {
          on: {
            RECOVER: {
              target: { status: 'idle', count: 0 }
            }
          }
        }
      }
    })

    expect(machine.send({ type: 'START', tag: 'session-1' })).toBe(true)
    expect(machine.getState()).toEqual({ status: 'active', count: 1, tag: 'session-1' })

    expect(machine.send({ type: 'INCREMENT', amount: 5 })).toBe(true)
    expect(machine.getState()).toEqual({ status: 'active', count: 6, tag: 'session-1' })

    expect(machine.send({ type: 'FAIL', message: 'connection dropped' })).toBe(true)
    expect(machine.getState()).toEqual({ status: 'error', message: 'connection dropped' })

    expect(machine.send({ type: 'RECOVER' })).toBe(true)
    expect(machine.getState()).toEqual({ status: 'idle', count: 0 })
  })

  it('respects guard conditions on transitions', () => {
    type GuardState = { status: 'locked' } | { status: 'unlocked' }
    type GuardEvent = { type: 'UNLOCK'; pin: string }

    const machine = createMachine<GuardState, GuardEvent>({
      initial: { status: 'locked' },
      states: {
        locked: {
          on: {
            UNLOCK: {
              target: { status: 'unlocked' },
              guard: (_state, event) => event.pin === '1234'
            }
          }
        },
        unlocked: {}
      }
    })

    // Wrong pin -> transition denied
    expect(machine.can({ type: 'UNLOCK', pin: '0000' })).toBe(false)
    expect(machine.send({ type: 'UNLOCK', pin: '0000' })).toBe(false)
    expect(machine.getState().status).toBe('locked')

    // Right pin -> transition permitted
    expect(machine.can({ type: 'UNLOCK', pin: '1234' })).toBe(true)
    expect(machine.send({ type: 'UNLOCK', pin: '1234' })).toBe(true)
    expect(machine.getState().status).toBe('unlocked')
  })

  it('evaluates multiple transition descriptors in order and selects the first matching guard', () => {
    type MultiState = { status: 'evaluating'; tier: string }
    type MultiEvent = { type: 'EVAL'; score: number }

    const machine = createMachine<MultiState, MultiEvent>({
      initial: { status: 'evaluating', tier: 'none' },
      states: {
        evaluating: {
          on: {
            EVAL: [
              {
                target: { status: 'evaluating', tier: 'platinum' },
                guard: (_state, event) => event.score >= 90
              },
              {
                target: { status: 'evaluating', tier: 'gold' },
                guard: (_state, event) => event.score >= 70
              },
              {
                target: { status: 'evaluating', tier: 'standard' }
              }
            ]
          }
        }
      }
    })

    machine.send({ type: 'EVAL', score: 85 })
    expect(machine.getState().tier).toBe('gold')

    machine.send({ type: 'EVAL', score: 95 })
    expect(machine.getState().tier).toBe('platinum')

    machine.send({ type: 'EVAL', score: 40 })
    expect(machine.getState().tier).toBe('standard')
  })

  it('executes exit, transition action, and entry hooks in strict order', () => {
    const callOrder: string[] = []

    type FlowState = { status: 'source' } | { status: 'target' }
    type FlowEvent = { type: 'GO' }

    const machine = createMachine<FlowState, FlowEvent>({
      initial: { status: 'source' },
      states: {
        source: {
          exit: () => callOrder.push('exit-source'),
          on: {
            GO: {
              target: { status: 'target' },
              action: () => callOrder.push('action-go')
            }
          }
        },
        target: {
          entry: () => callOrder.push('entry-target')
        }
      }
    })

    machine.send({ type: 'GO' })
    expect(callOrder).toEqual(['exit-source', 'action-go', 'entry-target'])
  })

  it('falls back to global transitions when not defined on state', () => {
    type GlobalState = { status: 'first' } | { status: 'second' } | { status: 'halted' }
    type GlobalEvent = { type: 'NEXT' } | { type: 'EMERGENCY_HALT' }

    const machine = createMachine<GlobalState, GlobalEvent>({
      initial: { status: 'first' },
      states: {
        first: {
          on: {
            NEXT: { target: { status: 'second' } }
          }
        },
        second: {}
      },
      on: {
        EMERGENCY_HALT: {
          target: { status: 'halted' }
        }
      }
    })

    // Global event works from 'first'
    expect(machine.can({ type: 'EMERGENCY_HALT' })).toBe(true)
    machine.send({ type: 'NEXT' })
    expect(machine.getState().status).toBe('second')

    // Global event also works from 'second'
    expect(machine.send({ type: 'EMERGENCY_HALT' })).toBe(true)
    expect(machine.getState().status).toBe('halted')
  })

  it('records audit history up to maxHistory and supports step() and clearHistory()', () => {
    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      maxHistory: 3,
      states: {
        idle: {
          on: {
            INCREMENT: (state) => ({ status: 'idle', count: state.count + 1 })
          }
        }
      }
    })

    const step1 = machine.step({ type: 'INCREMENT' })
    expect(step1).not.toBeNull()
    expect(step1?.from).toEqual({ status: 'idle', count: 0 })
    expect(step1?.to).toEqual({ status: 'idle', count: 1 })
    expect(step1?.event).toEqual({ type: 'INCREMENT' })
    expect(typeof step1?.timestamp).toBe('number')

    machine.send({ type: 'INCREMENT' })
    machine.send({ type: 'INCREMENT' })
    machine.send({ type: 'INCREMENT' })

    const history = machine.getHistory()
    expect(history.length).toBe(3)
    const firstFrom = history[0]?.from
    const lastTo = history[2]?.to
    if (firstFrom?.status === 'idle') expect(firstFrom.count).toBe(1)
    if (lastTo?.status === 'idle') expect(lastTo.count).toBe(4)

    machine.clearHistory()
    expect(machine.getHistory().length).toBe(0)
  })

  it('supports subscription notifications and clean unsubscription', () => {
    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          on: {
            INCREMENT: (s) => ({ status: 'idle', count: s.count + 1 })
          }
        }
      }
    })

    const listener = vi.fn()
    const unsubscribe = machine.subscribe(listener)

    machine.send({ type: 'INCREMENT' })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { status: 'idle', count: 0 },
        to: { status: 'idle', count: 1 }
      })
    )

    unsubscribe()
    machine.send({ type: 'INCREMENT' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('gracefully handles subscriber errors without disrupting execution', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          on: {
            INCREMENT: (s) => ({ status: 'idle', count: s.count + 1 })
          }
        }
      }
    })

    machine.subscribe(() => {
      throw new Error('Subscriber threw unexpectedly')
    })
    const secondListener = vi.fn()
    machine.subscribe(secondListener)

    expect(machine.send({ type: 'INCREMENT' })).toBe(true)
    const currentState = machine.getState()
    if (currentState.status === 'idle') {
      expect(currentState.count).toBe(1)
    }
    expect(secondListener).toHaveBeenCalledTimes(1)

    consoleSpy.mockRestore()
  })

  it('supports reset() restoring initial state and running entry hooks', () => {
    const entrySpy = vi.fn()

    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          entry: entrySpy,
          on: {
            START: { target: { status: 'active', count: 5 } }
          }
        },
        active: {}
      }
    })

    machine.send({ type: 'START' })
    expect(machine.getState().status).toBe('active')

    machine.reset()
    expect(machine.getState()).toEqual({ status: 'idle', count: 0 })
    expect(entrySpy).toHaveBeenCalled()
  })

  it('provides canTransition() for hypothetical state simulation without mutating state', () => {
    const machine = createMachine<TestState, TestEvent>({
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          on: {
            START: { target: { status: 'active', count: 1 } }
          }
        },
        active: {
          on: {
            INCREMENT: (s) => ({ status: 'active', count: s.count + 1 })
          }
        }
      }
    })

    // Currently in 'idle'
    expect(machine.can({ type: 'INCREMENT' })).toBe(false)
    // Hypothetical test: if in 'active', would INCREMENT be valid?
    expect(machine.canTransition({ status: 'active', count: 1 }, { type: 'INCREMENT' })).toBe(true)
    // Machine state remains untouched
    expect(machine.getState().status).toBe('idle')
  })

  it('inspect() returns detailed AX snapshot with allowed events and history metadata', () => {
    const machine = createMachine<TestState, TestEvent>({
      id: 'agent-inspector-fsm',
      initial: { status: 'idle', count: 0 },
      states: {
        idle: {
          on: {
            START: { target: { status: 'active', count: 1 } },
            INCREMENT: {
              target: { status: 'idle', count: 2 },
              guard: (_s, e) => (e.amount ?? 0) > 0
            }
          }
        },
        active: {
          on: {
            FAIL: { target: { status: 'error', message: 'err' } }
          }
        }
      },
      on: {
        RECOVER: { target: { status: 'idle', count: 0 } }
      }
    })

    const snapshot = machine.inspect()
    expect(snapshot.id).toBe('agent-inspector-fsm')
    expect(snapshot.state).toEqual({ status: 'idle', count: 0 })
    expect(snapshot.historyLength).toBe(0)
    // Allowed events should include START and RECOVER
    expect(snapshot.allowedEvents).toContain('START')
    expect(snapshot.allowedEvents).toContain('RECOVER')
    // FAIL is not allowed from 'idle'
    expect(snapshot.allowedEvents).not.toContain('FAIL')
    // Allowed events array is frozen
    expect(Object.isFrozen(snapshot.allowedEvents)).toBe(true)
  })

  it('preserves causal order in history and delivers in FIFO order when entry hook calls send()', () => {
    type ChainState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; data: string }
    type ChainEvent = { type: 'LOAD' } | { type: 'SUCCESS'; data: string }

    let machine: ReturnType<typeof createMachine<ChainState, ChainEvent>>

    const subscriberEvents: string[] = []

    machine = createMachine<ChainState, ChainEvent>({
      initial: { status: 'idle' },
      states: {
        idle: {
          on: {
            LOAD: { target: { status: 'loading' } }
          }
        },
        loading: {
          entry: () => {
            // Re-entrant send inside entry hook
            machine.send({ type: 'SUCCESS', data: 'payload-123' })
          },
          on: {
            SUCCESS: (_s, event) => ({
              status: 'ready',
              data: event.data
            })
          }
        },
        ready: {}
      }
    })

    machine.subscribe((record) => {
      subscriberEvents.push(`${record.from.status}->${record.to.status}`)
    })

    const result = machine.send({ type: 'LOAD' })
    expect(result).toBe(true)
    expect(machine.getState()).toEqual({ status: 'ready', data: 'payload-123' })

    const history = machine.getHistory()
    expect(history).toHaveLength(2)

    // Strictly causal order: A -> B, then B -> C
    expect(history[0]?.from.status).toBe('idle')
    expect(history[0]?.to.status).toBe('loading')
    expect(history[0]?.event).toEqual({ type: 'LOAD' })

    expect(history[1]?.from.status).toBe('loading')
    expect(history[1]?.to.status).toBe('ready')
    expect(history[1]?.event).toEqual({ type: 'SUCCESS', data: 'payload-123' })

    // Causal linking check
    expect(history[0]?.to.status).toBe(history[1]?.from.status)

    // Subscriber received them in exact chronological causal order
    expect(subscriberEvents).toEqual(['idle->loading', 'loading->ready'])
  })

  it('prevents infinite recursion and state clobbering when exit hook invokes send()', () => {
    type DivertState = { status: 'first' } | { status: 'second' } | { status: 'diverted' }
    type DivertEvent = { type: 'GO_SECOND' } | { type: 'DIVERT' }

    let machine: ReturnType<typeof createMachine<DivertState, DivertEvent>>
    let exitCallCount = 0

    machine = createMachine<DivertState, DivertEvent>({
      initial: { status: 'first' },
      states: {
        first: {
          exit: () => {
            exitCallCount++
            // Exit hook calls send re-entrantly
            machine.send({ type: 'DIVERT' })
          },
          on: {
            GO_SECOND: { target: { status: 'second' } },
            DIVERT: { target: { status: 'diverted' } }
          }
        },
        second: {},
        diverted: {}
      }
    })

    expect(() => machine.send({ type: 'GO_SECOND' })).not.toThrow()
    // Exit hook should have run cleanly without uncontrolled recursion
    expect(exitCallCount).toBe(1)
    // The target transition to 'second' completes; DIVERT was queued and evaluated from 'second' (which does not handle DIVERT)
    expect(machine.getState().status).toBe('second')
    expect(machine.getHistory()).toHaveLength(1)
    expect(machine.getHistory()[0]?.to.status).toBe('second')
  })

  it('safely evaluates guards in can(), canTransition(), and inspect() when payload properties are accessed', () => {
    type AuthState = { status: 'locked' } | { status: 'unlocked' }
    type AuthEvent = { type: 'UNLOCK'; pin: { code: string; length: number } } | { type: 'EMERGENCY' }

    const machine = createMachine<AuthState, AuthEvent>({
      initial: { status: 'locked' },
      states: {
        locked: {
          on: {
            UNLOCK: {
              target: { status: 'unlocked' },
              // Guard accesses nested property that will be undefined on partial/candidate events
              guard: (_state, event) => event.pin.code === '1234' && event.pin.length === 4
            },
            EMERGENCY: {
              target: { status: 'unlocked' }
            }
          }
        },
        unlocked: {}
      }
    })

    // 1. can() with incomplete event payload does not throw TypeError, returns false
    expect(() => machine.can({ type: 'UNLOCK' } as unknown as AuthEvent)).not.toThrow()
    expect(machine.can({ type: 'UNLOCK' } as unknown as AuthEvent)).toBe(false)

    // 2. canTransition() does not throw
    expect(() =>
      machine.canTransition({ status: 'locked' }, { type: 'UNLOCK' } as unknown as AuthEvent)
    ).not.toThrow()
    expect(
      machine.canTransition({ status: 'locked' }, { type: 'UNLOCK' } as unknown as AuthEvent)
    ).toBe(false)

    // 3. inspect() does not crash when candidate events with minimal payload are evaluated
    let snapshot: ReturnType<typeof machine.inspect> | undefined
    expect(() => {
      snapshot = machine.inspect()
    }).not.toThrow()
    expect(snapshot?.allowedEvents).toContain('EMERGENCY')
    expect(snapshot?.allowedEvents).not.toContain('UNLOCK')
    expect(Object.isFrozen(snapshot?.allowedEvents)).toBe(true)

    // 4. can() with full matching payload returns true
    expect(
      machine.can({ type: 'UNLOCK', pin: { code: '1234', length: 4 } })
    ).toBe(true)
  })

  it('commits history and notifies subscribers even if target entry hook throws', () => {
    type ErrState = { status: 'a' } | { status: 'b' }
    type ErrEvent = { type: 'GO' }

    const listener = vi.fn()
    const machine = createMachine<ErrState, ErrEvent>({
      initial: { status: 'a' },
      states: {
        a: {
          on: {
            GO: { target: { status: 'b' } }
          }
        },
        b: {
          entry: () => {
            throw new Error('Entry hook crashed')
          }
        }
      }
    })

    machine.subscribe(listener)

    expect(() => machine.send({ type: 'GO' })).toThrow('Entry hook crashed')

    // State is committed to 'b'
    expect(machine.getState().status).toBe('b')
    // Telemetry is consistent: history records the transition and listener was called
    expect(machine.getHistory()).toHaveLength(1)
    expect(machine.getHistory()[0]?.from.status).toBe('a')
    expect(machine.getHistory()[0]?.to.status).toBe('b')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('guarantees in-order subscriber delivery when a subscriber calls send() synchronously', () => {
    type StepState = { status: 'step1' } | { status: 'step2' } | { status: 'step3' }
    type StepEvent = { type: 'TO_STEP2' } | { type: 'TO_STEP3' }

    let machine: ReturnType<typeof createMachine<StepState, StepEvent>>

    const deliveryA: string[] = []
    const deliveryB: string[] = []

    machine = createMachine<StepState, StepEvent>({
      initial: { status: 'step1' },
      states: {
        step1: { on: { TO_STEP2: { target: { status: 'step2' } } } },
        step2: { on: { TO_STEP3: { target: { status: 'step3' } } } },
        step3: {}
      }
    })

    // Subscriber A calls send() upon receiving TO_STEP2
    machine.subscribe((record) => {
      deliveryA.push(`${record.from.status}->${record.to.status}`)
      if (record.to.status === 'step2') {
        machine.send({ type: 'TO_STEP3' })
      }
    })

    // Subscriber B records delivery sequence
    machine.subscribe((record) => {
      deliveryB.push(`${record.from.status}->${record.to.status}`)
    })

    machine.send({ type: 'TO_STEP2' })

    // Both subscribers must observe transitions in identical, in-order sequence
    expect(deliveryA).toEqual(['step1->step2', 'step2->step3'])
    expect(deliveryB).toEqual(['step1->step2', 'step2->step3'])
  })

  it('handles maxHistory <= 0 without retaining any history records', () => {
    type ZeroHistState = { status: 'idle'; count: number }
    type ZeroHistEvent = { type: 'TICK' }

    const machine = createMachine<ZeroHistState, ZeroHistEvent>({
      initial: { status: 'idle', count: 0 },
      maxHistory: 0,
      states: {
        idle: {
          on: {
            TICK: (s) => ({ status: 'idle', count: s.count + 1 })
          }
        }
      }
    })

    machine.send({ type: 'TICK' })
    machine.send({ type: 'TICK' })

    expect(machine.getState().count).toBe(2)
    expect(machine.getHistory().length).toBe(0)
  })
})
