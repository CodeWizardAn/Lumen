/**
 * Concrete Application State Machines for Wiser.
 *
 * Implements explicit, type-safe finite state machines for the 4 critical clusters:
 * 1. InputMachine: Push-To-Talk and Dictation input coordinator.
 * 2. DictationPipelineMachine: Dictation lifecycle manager.
 * 3. CircleToAskMachine: Pen and loop detection manager.
 * 4. CardStackMachine: Answer card lifecycle and stack controller.
 */

import { createMachine, type StateMachine } from './fsm'

// ============================================================================
// 1. Push-To-Talk & Dictation Input Coordinator (InputMachine)
// ============================================================================

export type InputKey = 'ctrl' | 'alt_left' | 'alt_right' | 'other'

export interface KeyHeldModifiers {
  isControlHeld: boolean
  isLeftAltHeld: boolean
  isRightAltHeld: boolean
}

export type InputState =
  | ({ status: 'idle' } & KeyHeldModifiers)
  | ({ status: 'dictation_armed'; startedAt: number } & KeyHeldModifiers)
  | ({ status: 'dictation_held'; startedAt: number } & KeyHeldModifiers)
  | ({ status: 'ask_active'; startedAt: number } & KeyHeldModifiers)
  | { status: 'hands_free_active'; startedAt: number; isControlHeld: boolean; isLeftAltHeld: boolean; isRightAltHeld: boolean }
  | ({ status: 'suppressed'; reason: 'shortcut' | 'stuck_modifier' } & KeyHeldModifiers)

export type InputEvent =
  | { type: 'KEY_DOWN'; key: InputKey; ctrlKey?: boolean; altKey?: boolean }
  | { type: 'KEY_UP'; key: InputKey; ctrlKey?: boolean; altKey?: boolean }
  | { type: 'HOLD_TIMEOUT' }
  | { type: 'DOUBLE_TAP' }
  | { type: 'STOP_HANDS_FREE' }
  | { type: 'RESYNC_MODIFIERS'; ctrlKey: boolean; altKey: boolean }
  | { type: 'CANCEL' }

export interface InputMachineCallbacks {
  onAskPress?: () => void
  onAskRelease?: () => void
  onAskCancel?: () => void
  onDictationArm?: () => void
  onDictationDisarm?: () => void
  onDictationStart?: () => void
  onDictationEnd?: () => void
  onDictationTap?: () => void
  onDictationCancel?: () => void
}

function updateModifiersOnDown(current: KeyHeldModifiers, key: InputKey): KeyHeldModifiers {
  return {
    isControlHeld: key === 'ctrl' ? true : current.isControlHeld,
    isLeftAltHeld: key === 'alt_left' ? true : current.isLeftAltHeld,
    isRightAltHeld: key === 'alt_right' ? true : current.isRightAltHeld
  }
}

function updateModifiersOnUp(current: KeyHeldModifiers, key: InputKey): KeyHeldModifiers {
  return {
    isControlHeld: key === 'ctrl' ? false : current.isControlHeld,
    isLeftAltHeld: key === 'alt_left' ? false : current.isLeftAltHeld,
    isRightAltHeld: key === 'alt_right' ? false : current.isRightAltHeld
  }
}

function isAskCombo(mods: KeyHeldModifiers): boolean {
  return mods.isControlHeld && (mods.isLeftAltHeld || mods.isRightAltHeld)
}

export function createInputMachine(
  callbacks: InputMachineCallbacks = {}
): StateMachine<InputState, InputEvent> {
  return createMachine<InputState, InputEvent>({
    id: 'input-machine',
    initial: {
      status: 'idle',
      isControlHeld: false,
      isLeftAltHeld: false,
      isRightAltHeld: false
    },
    states: {
      idle: {
        on: {
          KEY_DOWN: [
            // Check combo first
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'ask_active',
                  startedAt: Date.now(),
                  ...nextMods
                }
              },
              guard: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return isAskCombo(nextMods)
              },
              action: () => callbacks.onAskPress?.()
            },
            // Right Alt alone arms dictation
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'dictation_armed',
                  startedAt: Date.now(),
                  ...nextMods
                }
              },
              guard: (state, event) =>
                event.key === 'alt_right' && !state.isControlHeld && !state.isLeftAltHeld,
              action: () => callbacks.onDictationArm?.()
            },
            // Other keys simply update modifiers
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              }
            }
          ],
          KEY_UP: (state, event) => {
            const nextMods = updateModifiersOnUp(state, event.key)
            return {
              status: 'idle',
              ...nextMods
            }
          },
          DOUBLE_TAP: {
            target: (state) => ({
              status: 'hands_free_active',
              startedAt: Date.now(),
              isControlHeld: state.isControlHeld,
              isLeftAltHeld: state.isLeftAltHeld,
              isRightAltHeld: state.isRightAltHeld
            }),
            action: () => callbacks.onDictationStart?.()
          }
        }
      },

      dictation_armed: {
        on: {
          HOLD_TIMEOUT: {
            target: (state) => ({
              status: 'dictation_held',
              startedAt: state.startedAt,
              isControlHeld: state.isControlHeld,
              isLeftAltHeld: state.isLeftAltHeld,
              isRightAltHeld: state.isRightAltHeld
            }),
            action: () => callbacks.onDictationStart?.()
          },
          KEY_UP: [
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'alt_right',
              action: () => {
                callbacks.onDictationDisarm?.()
                callbacks.onDictationTap?.()
              }
            },
            {
              target: (state, event) => ({
                status: 'dictation_armed',
                startedAt: state.startedAt,
                ...updateModifiersOnUp(state, event.key)
              })
            }
          ],
          KEY_DOWN: [
            // If Ctrl pressed during armed: race resolution! Switch immediately to Ask without leaking dictation mic
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'ask_active',
                  startedAt: Date.now(),
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'ctrl',
              action: () => {
                callbacks.onDictationDisarm?.()
                callbacks.onAskPress?.()
              }
            },
            // Any other key means Right Alt was part of a shortcut
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'suppressed',
                  reason: 'shortcut',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'other',
              action: () => {
                callbacks.onDictationDisarm?.()
                callbacks.onDictationCancel?.()
              }
            }
          ],
          CANCEL: {
            target: (state) => ({
              status: 'idle',
              isControlHeld: state.isControlHeld,
              isLeftAltHeld: state.isLeftAltHeld,
              isRightAltHeld: false
            }),
            action: () => {
              callbacks.onDictationDisarm?.()
              callbacks.onDictationCancel?.()
            }
          }
        }
      },

      dictation_held: {
        on: {
          KEY_UP: [
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'alt_right',
              action: () => callbacks.onDictationEnd?.()
            },
            {
              target: (state, event) => ({
                status: 'dictation_held',
                startedAt: state.startedAt,
                ...updateModifiersOnUp(state, event.key)
              })
            }
          ],
          KEY_DOWN: [
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'suppressed',
                  reason: 'shortcut',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'other',
              action: () => callbacks.onDictationCancel?.()
            }
          ],
          CANCEL: {
            target: (state) => ({
              status: 'idle',
              isControlHeld: state.isControlHeld,
              isLeftAltHeld: state.isLeftAltHeld,
              isRightAltHeld: false
            }),
            action: () => callbacks.onDictationCancel?.()
          }
        }
      },

      ask_active: {
        on: {
          KEY_UP: [
            // When either Ctrl or Alt is released, combo ends
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              },
              guard: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return !isAskCombo(nextMods)
              },
              action: () => callbacks.onAskRelease?.()
            },
            {
              target: (state, event) => ({
                status: 'ask_active',
                startedAt: state.startedAt,
                ...updateModifiersOnUp(state, event.key)
              })
            }
          ],
          KEY_DOWN: [
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'suppressed',
                  reason: 'shortcut',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'other',
              action: () => callbacks.onAskCancel?.()
            }
          ],
          CANCEL: {
            target: () => ({
              status: 'idle',
              isControlHeld: false,
              isLeftAltHeld: false,
              isRightAltHeld: false
            }),
            action: () => callbacks.onAskCancel?.()
          }
        }
      },

      hands_free_active: {
        on: {
          STOP_HANDS_FREE: {
            target: (state) => ({
              status: 'idle',
              isControlHeld: state.isControlHeld,
              isLeftAltHeld: state.isLeftAltHeld,
              isRightAltHeld: state.isRightAltHeld
            }),
            action: () => callbacks.onDictationEnd?.()
          },
          CANCEL: {
            target: () => ({
              status: 'idle',
              isControlHeld: false,
              isLeftAltHeld: false,
              isRightAltHeld: false
            }),
            action: () => callbacks.onDictationEnd?.()
          },
          KEY_DOWN: [
            // Combo pressed while hands-free -> switch to ask
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'ask_active',
                  startedAt: Date.now(),
                  ...nextMods
                }
              },
              guard: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return isAskCombo(nextMods)
              },
              action: () => {
                callbacks.onDictationEnd?.()
                callbacks.onAskPress?.()
              }
            },
            // AltRight tap stops hands-free
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnDown(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              },
              guard: (_state, event) => event.key === 'alt_right',
              action: () => callbacks.onDictationEnd?.()
            }
          ]
        }
      },

      suppressed: {
        on: {
          KEY_UP: [
            {
              target: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return {
                  status: 'idle',
                  ...nextMods
                }
              },
              guard: (state, event) => {
                const nextMods = updateModifiersOnUp(state, event.key)
                return !nextMods.isControlHeld && !nextMods.isLeftAltHeld && !nextMods.isRightAltHeld
              }
            },
            {
              target: (state, event) => ({
                status: 'suppressed',
                reason: state.reason,
                ...updateModifiersOnUp(state, event.key)
              })
            }
          ],
          KEY_DOWN: (state, event) => ({
            status: 'suppressed',
            reason: state.reason,
            ...updateModifiersOnDown(state, event.key)
          })
        }
      }
    },

    on: {
      RESYNC_MODIFIERS: [
        {
          target: () => ({
            status: 'idle',
            isControlHeld: false,
            isLeftAltHeld: false,
            isRightAltHeld: false
          }),
          guard: (_state, event) => !event.ctrlKey && !event.altKey,
          action: (_next, prev) => {
            if (prev.status === 'ask_active') callbacks.onAskRelease?.()
            if (prev.status === 'dictation_held') callbacks.onDictationEnd?.()
            if (prev.status === 'dictation_armed') callbacks.onDictationDisarm?.()
            if (prev.status === 'hands_free_active') callbacks.onDictationEnd?.()
          }
        },
        {
          target: (state, event) => {
            const isCtrl = event.ctrlKey
            const isAlt = event.altKey
            if (!isCtrl || !isAlt) {
              return {
                status: 'idle',
                isControlHeld: isCtrl,
                isLeftAltHeld: isAlt,
                isRightAltHeld: false
              }
            }
            return {
              status: state.status === 'ask_active' ? 'ask_active' : 'idle',
              startedAt: 'startedAt' in state ? state.startedAt : Date.now(),
              isControlHeld: isCtrl,
              isLeftAltHeld: isAlt,
              isRightAltHeld: false
            }
          },
          guard: (_state, event) => event.ctrlKey || event.altKey,
          action: (next, prev) => {
            if (next.status === 'idle') {
              if (prev.status === 'ask_active') callbacks.onAskRelease?.()
              if (prev.status === 'dictation_held') callbacks.onDictationEnd?.()
              if (prev.status === 'dictation_armed') callbacks.onDictationDisarm?.()
              if (prev.status === 'hands_free_active') callbacks.onDictationEnd?.()
            }
          }
        }
      ]
    }
  })
}

// ============================================================================
// 2. Dictation Lifecycle Manager (DictationPipelineMachine)
// ============================================================================

export type DictationState =
  | { status: 'idle' }
  | { status: 'armed'; startedAt: number }
  | { status: 'starting'; handsFree: boolean; enginePreference: 'realtime' | 'phrases'; startedAt: number }
  | { status: 'streaming_live'; handsFree: boolean; phraseCount: number; cardId?: string }
  | { status: 'streaming_phrases'; handsFree: boolean; phraseCount: number; cardId?: string }
  | { status: 'fallback_recording'; handsFree: boolean; reason: string }
  | { status: 'stopping'; handsFree: boolean; reason: 'user_release' | 'idle_timeout' | 'app_switched' }
  | { status: 'finalizing'; target: 'paste' | 'card' | 'both' }
  | { status: 'failed'; error: string }

export type DictationEvent =
  | { type: 'ARM' }
  | { type: 'DISARM' }
  | { type: 'START_HELD'; engine?: 'realtime' | 'phrases' }
  | { type: 'START_HANDS_FREE'; engine?: 'realtime' | 'phrases' }
  | { type: 'ENGINE_READY'; engine: 'realtime' | 'phrases' }
  | { type: 'LIVE_FAILED'; error: string }
  | { type: 'PHRASE_RECEIVED'; text: string; isFinal: boolean }
  | { type: 'STOP'; reason?: 'user_release' | 'idle_timeout' | 'app_switched' }
  | { type: 'CANCEL' }
  | { type: 'DELIVERY_COMPLETE' }
  | { type: 'TIMEOUT' }
  | { type: 'FORCE_RESET' }

export interface DictationCallbacks {
  onStartRecording?: () => void
  onStopRecording?: () => void
  onCancelRecording?: () => void
  onDeliverText?: (target: 'paste' | 'card' | 'both') => void
}

export function createDictationPipelineMachine(
  callbacks: DictationCallbacks = {}
): StateMachine<DictationState, DictationEvent> {
  return createMachine<DictationState, DictationEvent>({
    id: 'dictation-pipeline-machine',
    initial: { status: 'idle' },
    states: {
      idle: {
        on: {
          ARM: () => ({ status: 'armed', startedAt: Date.now() }),
          START_HELD: (_s, event) => ({
            status: 'starting',
            handsFree: false,
            enginePreference: event.engine ?? 'realtime',
            startedAt: Date.now()
          }),
          START_HANDS_FREE: (_s, event) => ({
            status: 'starting',
            handsFree: true,
            enginePreference: event.engine ?? 'realtime',
            startedAt: Date.now()
          })
        }
      },

      armed: {
        on: {
          DISARM: { target: { status: 'idle' } },
          START_HELD: (_s, event) => ({
            status: 'starting',
            handsFree: false,
            enginePreference: event.engine ?? 'realtime',
            startedAt: Date.now()
          }),
          CANCEL: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          }
        }
      },

      starting: {
        entry: () => callbacks.onStartRecording?.(),
        on: {
          ENGINE_READY: [
            {
              target: (state) => ({
                status: 'streaming_live',
                handsFree: state.handsFree,
                phraseCount: 0
              }),
              guard: (_s, event) => event.engine === 'realtime'
            },
            {
              target: (state) => ({
                status: 'streaming_phrases',
                handsFree: state.handsFree,
                phraseCount: 0
              }),
              guard: (_s, event) => event.engine === 'phrases'
            }
          ],
          LIVE_FAILED: (state, event) => ({
            status: 'fallback_recording',
            handsFree: state.handsFree,
            reason: event.error
          }),
          STOP: (state, event) => ({
            status: 'stopping',
            handsFree: state.handsFree,
            reason: event.reason ?? 'user_release'
          }),
          TIMEOUT: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          },
          CANCEL: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          }
        }
      },

      streaming_live: {
        on: {
          PHRASE_RECEIVED: (state) => ({
            status: 'streaming_live',
            handsFree: state.handsFree,
            phraseCount: state.phraseCount + 1,
            cardId: state.cardId
          }),
          LIVE_FAILED: (state, event) => ({
            status: 'fallback_recording',
            handsFree: state.handsFree,
            reason: event.error
          }),
          STOP: (state, event) => ({
            status: 'stopping',
            handsFree: state.handsFree,
            reason: event.reason ?? 'user_release'
          }),
          TIMEOUT: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          },
          CANCEL: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          }
        }
      },

      streaming_phrases: {
        on: {
          PHRASE_RECEIVED: (state) => ({
            status: 'streaming_phrases',
            handsFree: state.handsFree,
            phraseCount: state.phraseCount + 1,
            cardId: state.cardId
          }),
          STOP: (state, event) => ({
            status: 'stopping',
            handsFree: state.handsFree,
            reason: event.reason ?? 'user_release'
          }),
          TIMEOUT: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          },
          CANCEL: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          }
        }
      },

      fallback_recording: {
        on: {
          STOP: (state, event) => ({
            status: 'stopping',
            handsFree: state.handsFree,
            reason: event.reason ?? 'user_release'
          }),
          TIMEOUT: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          },
          CANCEL: {
            target: { status: 'idle' },
            action: () => callbacks.onCancelRecording?.()
          }
        }
      },

      stopping: {
        entry: () => callbacks.onStopRecording?.(),
        on: {
          DELIVERY_COMPLETE: { target: { status: 'idle' } },
          // Watchdog timer: prevents zombie session allocation if delivery drops
          TIMEOUT: { target: { status: 'idle' } },
          FORCE_RESET: { target: { status: 'idle' } }
        }
      },

      finalizing: {
        on: {
          DELIVERY_COMPLETE: { target: { status: 'idle' } },
          TIMEOUT: { target: { status: 'idle' } },
          FORCE_RESET: { target: { status: 'idle' } }
        }
      },

      failed: {
        on: {
          FORCE_RESET: { target: { status: 'idle' } }
        }
      }
    },

    on: {
      FORCE_RESET: {
        target: { status: 'idle' },
        action: () => callbacks.onCancelRecording?.()
      }
    }
  })
}

// ============================================================================
// 3. Pen & Loop Detection Manager (CircleToAskMachine)
// ============================================================================

export interface CircleArea {
  left: number
  top: number
  right: number
  bottom: number
}

export type CircleToAskState =
  | { status: 'disarmed' }
  | { status: 'armed_hover'; mode: 'active' | 'once'; armedAt: number; hasRingAlreadySettled: boolean }
  | { status: 'drawing_stroke'; mode: 'active' | 'once'; pointCount: number; turnAngle: number; hasRingAlreadySettled: boolean }
  | { status: 'settling_ring'; mode: 'active' | 'once'; area: CircleArea; strokeLength: number; settledAt: number }
  | { status: 'timed_out'; timedOutAt: number }

export type CircleToAskEvent =
  | { type: 'ARM'; mode?: 'active' | 'once' }
  | { type: 'DISARM' }
  | { type: 'POINTER_DOWN'; x: number; y: number }
  | { type: 'POINTER_MOVE'; x: number; y: number; turnDelta?: number }
  | { type: 'POINTER_UP' }
  | { type: 'LOOP_DETECTED'; area: CircleArea; strokeLength: number }
  | { type: 'WATCHDOG_EXPIRED' }
  | { type: 'SETTLING_COMPLETE' }
  | { type: 'RESET' }

export interface CircleToAskCallbacks {
  onEnableOverlayCapture?: () => void
  onDisableOverlayCapture?: () => void
  onRingSettled?: (area: CircleArea, length: number) => void
  onWatchdogTimeout?: () => void
}

export function createCircleToAskMachine(
  callbacks: CircleToAskCallbacks = {}
): StateMachine<CircleToAskState, CircleToAskEvent> {
  return createMachine<CircleToAskState, CircleToAskEvent>({
    id: 'circle-to-ask-machine',
    initial: { status: 'disarmed' },
    states: {
      disarmed: {
        on: {
          ARM: {
            target: (_s, event) => ({
              status: 'armed_hover',
              mode: event.mode ?? 'active',
              armedAt: Date.now(),
              hasRingAlreadySettled: false
            }),
            action: () => callbacks.onEnableOverlayCapture?.()
          }
        }
      },

      armed_hover: {
        on: {
          POINTER_DOWN: (state) => ({
            status: 'drawing_stroke',
            mode: state.mode,
            pointCount: 1,
            turnAngle: 0,
            hasRingAlreadySettled: state.hasRingAlreadySettled
          }),
          // Loop detected from hover path
          LOOP_DETECTED: [
            {
              target: (state, event) => ({
                status: 'settling_ring',
                mode: state.mode,
                area: event.area,
                strokeLength: event.strokeLength,
                settledAt: Date.now()
              }),
              guard: (state) => !state.hasRingAlreadySettled,
              action: (_next, _prev, event) => {
                if (event.type === 'LOOP_DETECTED') {
                  callbacks.onRingSettled?.(event.area, event.strokeLength)
                }
              }
            }
          ],
          WATCHDOG_EXPIRED: {
            target: () => ({
              status: 'timed_out',
              timedOutAt: Date.now()
            }),
            action: () => {
              callbacks.onWatchdogTimeout?.()
              callbacks.onDisableOverlayCapture?.()
            }
          },
          DISARM: {
            target: { status: 'disarmed' },
            action: () => callbacks.onDisableOverlayCapture?.()
          }
        }
      },

      drawing_stroke: {
        on: {
          POINTER_MOVE: (state, event) => ({
            status: 'drawing_stroke',
            mode: state.mode,
            pointCount: state.pointCount + 1,
            turnAngle: state.turnAngle + (event.turnDelta ?? 0),
            hasRingAlreadySettled: state.hasRingAlreadySettled
          }),
          LOOP_DETECTED: [
            {
              target: (state, event) => ({
                status: 'settling_ring',
                mode: state.mode,
                area: event.area,
                strokeLength: event.strokeLength,
                settledAt: Date.now()
              }),
              guard: (state) => !state.hasRingAlreadySettled,
              action: (_next, _prev, event) => {
                if (event.type === 'LOOP_DETECTED') {
                  callbacks.onRingSettled?.(event.area, event.strokeLength)
                }
              }
            }
          ],
          POINTER_UP: (state) => ({
            status: 'armed_hover',
            mode: state.mode,
            armedAt: Date.now(),
            hasRingAlreadySettled: state.hasRingAlreadySettled
          }),
          WATCHDOG_EXPIRED: {
            target: () => ({
              status: 'timed_out',
              timedOutAt: Date.now()
            }),
            action: () => {
              callbacks.onWatchdogTimeout?.()
              callbacks.onDisableOverlayCapture?.()
            }
          },
          DISARM: {
            target: { status: 'disarmed' },
            action: () => callbacks.onDisableOverlayCapture?.()
          }
        }
      },

      settling_ring: {
        on: {
          SETTLING_COMPLETE: {
            target: { status: 'disarmed' },
            action: () => callbacks.onDisableOverlayCapture?.()
          },
          DISARM: {
            target: { status: 'disarmed' },
            action: () => callbacks.onDisableOverlayCapture?.()
          }
        }
      },

      timed_out: {
        on: {
          DISARM: { target: { status: 'disarmed' } },
          RESET: { target: { status: 'disarmed' } }
        }
      }
    },

    on: {
      RESET: {
        target: { status: 'disarmed' },
        action: () => callbacks.onDisableOverlayCapture?.()
      }
    }
  })
}

// ============================================================================
// 4. Answer Card Stack & Lifecycle Controller (CardStackMachine)
// ============================================================================

export const MAX_STACKED_CARDS = 3

export interface StackCardItem {
  id: string
  kind?: string
  fold: 'open' | 'folded' | 'leaving'
  depth: number
}

export type CardStackState =
  | { status: 'empty'; pointerMode: 'pass-through'; cards: StackCardItem[] }
  | { status: 'presenting'; pointerMode: 'watch'; activeCardId: string; totalCards: number; cards: StackCardItem[] }
  | { status: 'interacting'; pointerMode: 'interactive'; activeCardId: string; isDragging: boolean; cards: StackCardItem[] }
  | { status: 'animating_exit'; pointerMode: 'pass-through' | 'watch'; leavingCardId: string; cards: StackCardItem[] }

export type CardStackEvent =
  | { type: 'CARD_ARRIVED'; cardId: string; kind?: string }
  | { type: 'CARD_UPDATED'; cardId: string; kind?: string; delta?: unknown }
  | { type: 'FOLD_TOGGLE'; cardId: string }
  | { type: 'CLOSE_CARD'; cardId: string }
  | { type: 'EXIT_ANIMATION_COMPLETE'; cardId: string }
  | { type: 'HOVER_ENTER'; cardId: string }
  | { type: 'HOVER_LEAVE'; cardId: string }
  | { type: 'DRAG_START'; cardId: string }
  | { type: 'DRAG_END' }
  | { type: 'CLEAR_ALL' }

export interface CardStackCallbacks {
  onPointerModeChange?: (mode: 'pass-through' | 'watch' | 'interactive') => void
  onCardPromoted?: (cardId: string) => void
  onCardDismissed?: (cardId: string) => void
}

function restackCards(cards: StackCardItem[]): StackCardItem[] {
  return cards
    .filter((c) => c.fold !== 'leaving')
    .slice(0, MAX_STACKED_CARDS)
    .map((card, index) => ({
      ...card,
      depth: index,
      fold: index === 0 ? 'open' : 'folded'
    }))
}

function getPointerModeForCards(cards: StackCardItem[]): 'pass-through' | 'watch' {
  const activeCount = cards.filter((c) => c.fold !== 'leaving').length
  return activeCount > 0 ? 'watch' : 'pass-through'
}

export function createCardStackMachine(
  callbacks: CardStackCallbacks = {}
): StateMachine<CardStackState, CardStackEvent> {
  return createMachine<CardStackState, CardStackEvent>({
    id: 'card-stack-machine',
    initial: {
      status: 'empty',
      pointerMode: 'pass-through',
      cards: []
    },
    states: {
      empty: {
        entry: () => callbacks.onPointerModeChange?.('pass-through'),
        on: {
          CARD_ARRIVED: {
            target: (_s, event) => {
              const newCard: StackCardItem = {
                id: event.cardId,
                kind: event.kind,
                fold: 'open',
                depth: 0
              }
              return {
                status: 'presenting',
                pointerMode: 'watch',
                activeCardId: event.cardId,
                totalCards: 1,
                cards: [newCard]
              }
            },
            action: (_next, _prev, event) => {
              callbacks.onPointerModeChange?.('watch')
              if (event.type === 'CARD_ARRIVED') {
                callbacks.onCardPromoted?.(event.cardId)
              }
            }
          }
        }
      },

      presenting: {
        on: {
          CARD_ARRIVED: (state, event) => {
            // DUPLICATION FIX: check if this card already exists in cards (even if leaving!)
            const existingIndex = state.cards.findIndex((c) => c.id === event.cardId)
            let updatedCards: StackCardItem[]

            if (existingIndex >= 0) {
              // Existing card (e.g. was leaving, or updated): restore/promote to front
              const target = state.cards[existingIndex]!
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = {
                ...target,
                kind: event.kind ?? target.kind,
                fold: 'open',
                depth: 0
              }
              updatedCards = restackCards([restored, ...remaining])
            } else {
              // New card prepended to stack
              const newCard: StackCardItem = {
                id: event.cardId,
                kind: event.kind,
                fold: 'open',
                depth: 0
              }
              updatedCards = restackCards([newCard, ...state.cards])
            }

            callbacks.onCardPromoted?.(event.cardId)
            return {
              status: 'presenting',
              pointerMode: 'watch',
              activeCardId: event.cardId,
              totalCards: updatedCards.length,
              cards: updatedCards
            }
          },

          CARD_UPDATED: (state, event) => {
            // If an update arrives for a leaving card, cancel exit and restore to open
            const leavingIndex = state.cards.findIndex((c) => c.id === event.cardId && c.fold === 'leaving')
            if (leavingIndex >= 0) {
              const target = state.cards[leavingIndex]!
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = { ...target, fold: 'open', depth: 0 }
              const updatedCards = restackCards([restored, ...remaining])
              return {
                status: 'presenting',
                pointerMode: 'watch',
                activeCardId: event.cardId,
                totalCards: updatedCards.length,
                cards: updatedCards
              }
            }
            return state
          },

          FOLD_TOGGLE: (state, event) => {
            const nextCards = state.cards.map((c) => {
              if (c.id === event.cardId) {
                return { ...c, fold: c.fold === 'open' ? ('folded' as const) : ('open' as const) }
              }
              return c
            })
            return {
              status: 'presenting',
              pointerMode: 'watch',
              activeCardId: state.activeCardId,
              totalCards: nextCards.length,
              cards: nextCards
            }
          },

          HOVER_ENTER: {
            target: (state) => ({
              status: 'interacting',
              pointerMode: 'interactive',
              activeCardId: state.activeCardId,
              isDragging: false,
              cards: state.cards
            }),
            action: () => callbacks.onPointerModeChange?.('interactive')
          },

          CLOSE_CARD: {
            target: (state, event) => {
              const updated = state.cards.map((c) =>
                c.id === event.cardId ? { ...c, fold: 'leaving' as const } : c
              )
              const nextMode = getPointerModeForCards(updated)
              return {
                status: 'animating_exit',
                pointerMode: nextMode,
                leavingCardId: event.cardId,
                cards: updated
              }
            },
            action: (next, prev) => {
              if (next.pointerMode !== prev.pointerMode) {
                callbacks.onPointerModeChange?.(next.pointerMode)
              }
            }
          },

          CLEAR_ALL: {
            target: {
              status: 'empty',
              pointerMode: 'pass-through',
              cards: []
            },
            action: () => callbacks.onPointerModeChange?.('pass-through')
          }
        }
      },

      interacting: {
        on: {
          CARD_ARRIVED: (state, event) => {
            const existingIndex = state.cards.findIndex((c) => c.id === event.cardId)
            let updatedCards: StackCardItem[]

            if (existingIndex >= 0) {
              const target = state.cards[existingIndex]!
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = {
                ...target,
                kind: event.kind ?? target.kind,
                fold: 'open',
                depth: 0
              }
              updatedCards = restackCards([restored, ...remaining])
            } else {
              const newCard: StackCardItem = {
                id: event.cardId,
                kind: event.kind,
                fold: 'open',
                depth: 0
              }
              updatedCards = restackCards([newCard, ...state.cards])
            }

            callbacks.onCardPromoted?.(event.cardId)
            return {
              status: 'interacting',
              pointerMode: 'interactive',
              activeCardId: event.cardId,
              isDragging: state.isDragging,
              cards: updatedCards
            }
          },
          CARD_UPDATED: (state, event) => {
            const leavingIndex = state.cards.findIndex(
              (c) => c.id === event.cardId && c.fold === 'leaving'
            )
            let updatedCards: StackCardItem[]
            if (leavingIndex >= 0) {
              const target = state.cards[leavingIndex]!
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = {
                ...target,
                kind: event.kind ?? target.kind,
                fold: 'open',
                depth: 0
              }
              updatedCards = restackCards([restored, ...remaining])
            } else {
              updatedCards = state.cards.map((c) => {
                if (c.id === event.cardId && event.kind) {
                  return { ...c, kind: event.kind }
                }
                return c
              })
            }
            return {
              status: 'interacting',
              pointerMode: 'interactive',
              activeCardId: state.activeCardId,
              isDragging: state.isDragging,
              cards: updatedCards
            }
          },
          HOVER_LEAVE: {
            target: (state) => ({
              status: 'presenting',
              pointerMode: 'watch',
              activeCardId: state.activeCardId,
              totalCards: state.cards.length,
              cards: state.cards
            }),
            action: () => callbacks.onPointerModeChange?.('watch')
          },
          DRAG_START: (state) => ({
            status: 'interacting',
            pointerMode: 'interactive',
            activeCardId: state.activeCardId,
            isDragging: true,
            cards: state.cards
          }),
          DRAG_END: (state) => ({
            status: 'interacting',
            pointerMode: 'interactive',
            activeCardId: state.activeCardId,
            isDragging: false,
            cards: state.cards
          }),
          CLOSE_CARD: {
            target: (state, event) => {
              const updated = state.cards.map((c) =>
                c.id === event.cardId ? { ...c, fold: 'leaving' as const } : c
              )
              const nextMode = getPointerModeForCards(updated)
              return {
                status: 'animating_exit',
                pointerMode: nextMode,
                leavingCardId: event.cardId,
                cards: updated
              }
            },
            action: (next, prev) => {
              if (next.pointerMode !== prev.pointerMode) {
                callbacks.onPointerModeChange?.(next.pointerMode)
              }
            }
          }
        }
      },

      animating_exit: {
        on: {
          // DUPLICATION FIX: if card arrives/updates while animating exit, cancel exit immediately!
          CARD_ARRIVED: {
            target: (state, event) => {
              const target = state.cards.find((c) => c.id === event.cardId)
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = target
                ? { ...target, kind: event.kind ?? target.kind, fold: 'open', depth: 0 }
                : { id: event.cardId, kind: event.kind, fold: 'open', depth: 0 }
              const updated = restackCards([restored, ...remaining])

              return {
                status: 'presenting',
                pointerMode: 'watch',
                activeCardId: event.cardId,
                totalCards: updated.length,
                cards: updated
              }
            },
            action: (next, prev, event) => {
              if (next.pointerMode !== prev.pointerMode) {
                callbacks.onPointerModeChange?.(next.pointerMode)
              }
              if (event.type === 'CARD_ARRIVED') {
                callbacks.onCardPromoted?.(event.cardId)
              }
            }
          },

          CARD_UPDATED: {
            target: (state, event) => {
              const target = state.cards.find((c) => c.id === event.cardId)
              const remaining = state.cards.filter((c) => c.id !== event.cardId)
              const restored: StackCardItem = target
                ? { ...target, kind: event.kind ?? target.kind, fold: 'open', depth: 0 }
                : { id: event.cardId, kind: event.kind ?? 'answer', fold: 'open', depth: 0 }
              const updatedCards = restackCards([restored, ...remaining])
              return {
                status: 'presenting',
                pointerMode: 'watch',
                activeCardId: event.cardId,
                totalCards: updatedCards.length,
                cards: updatedCards
              }
            },
            action: (next, prev, event) => {
              if (next.pointerMode !== prev.pointerMode) {
                callbacks.onPointerModeChange?.(next.pointerMode)
              }
              if (event.type === 'CARD_UPDATED') {
                callbacks.onCardPromoted?.(event.cardId)
              }
            }
          },

          CLOSE_CARD: {
            target: (state, event) => {
              const updated = state.cards.map((c) =>
                c.id === event.cardId ? { ...c, fold: 'leaving' as const } : c
              )
              const nextMode = getPointerModeForCards(updated)
              return {
                status: 'animating_exit',
                pointerMode: nextMode,
                leavingCardId: event.cardId,
                cards: updated
              }
            },
            action: (next, prev) => {
              if (next.pointerMode !== prev.pointerMode) {
                callbacks.onPointerModeChange?.(next.pointerMode)
              }
            }
          },

          EXIT_ANIMATION_COMPLETE: [
            // If all cards exited, return to empty
            {
              target: {
                status: 'empty',
                pointerMode: 'pass-through',
                cards: []
              },
              guard: (state, event) => {
                const remaining = state.cards.filter((c) => c.id !== event.cardId)
                return remaining.length === 0
              },
              action: (_next, _prev, event) => {
                callbacks.onPointerModeChange?.('pass-through')
                if (event.type === 'EXIT_ANIMATION_COMPLETE') {
                  callbacks.onCardDismissed?.(event.cardId)
                }
              }
            },
            // If other cards are still leaving, stay in animating_exit
            {
              target: (state, event) => {
                const remaining = state.cards.filter((c) => c.id !== event.cardId)
                const nextMode = getPointerModeForCards(remaining)
                return {
                  status: 'animating_exit',
                  pointerMode: nextMode,
                  leavingCardId: remaining.find((c) => c.fold === 'leaving')?.id ?? '',
                  cards: remaining
                }
              },
              guard: (state, event) => {
                const remaining = state.cards.filter((c) => c.id !== event.cardId)
                return remaining.some((c) => c.fold === 'leaving')
              },
              action: (next, prev, event) => {
                if (next.pointerMode !== prev.pointerMode) {
                  callbacks.onPointerModeChange?.(next.pointerMode)
                }
                if (event.type === 'EXIT_ANIMATION_COMPLETE') {
                  callbacks.onCardDismissed?.(event.cardId)
                }
              }
            },
            // Otherwise, all leaving cards finished, restack remaining open/folded cards and return to presenting
            {
              target: (state, event) => {
                const remaining = state.cards.filter((c) => c.id !== event.cardId)
                const restacked = restackCards(remaining)
                return {
                  status: 'presenting',
                  pointerMode: 'watch',
                  activeCardId: restacked[0]?.id ?? '',
                  totalCards: restacked.length,
                  cards: restacked
                }
              },
              action: (next, prev, event) => {
                if (next.pointerMode !== prev.pointerMode) {
                  callbacks.onPointerModeChange?.('watch')
                }
                if (event.type === 'EXIT_ANIMATION_COMPLETE') {
                  callbacks.onCardDismissed?.(event.cardId)
                }
              }
            }
          ]
        }
      }
    },

    on: {
      CLEAR_ALL: {
        target: {
          status: 'empty',
          pointerMode: 'pass-through',
          cards: []
        },
        action: () => callbacks.onPointerModeChange?.('pass-through')
      }
    }
  })
}
