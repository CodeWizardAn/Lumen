import { describe, expect, it, vi } from 'vitest'
import {
  createCardStackMachine,
  createCircleToAskMachine,
  createDictationPipelineMachine,
  createInputMachine
} from './appStateMachines'

describe('createInputMachine - Push-To-Talk & Dictation Input Coordinator', () => {
  it('handles the normal Push-To-Talk Ask combination (Ctrl + Alt)', () => {
    const onAskPress = vi.fn()
    const onAskRelease = vi.fn()
    const machine = createInputMachine({ onAskPress, onAskRelease })

    // Press Ctrl
    expect(machine.send({ type: 'KEY_DOWN', key: 'ctrl' })).toBe(true)
    expect(machine.getState().status).toBe('idle')
    expect(machine.getState().isControlHeld).toBe(true)

    // Press AltLeft while Ctrl is held -> combo activates
    expect(machine.send({ type: 'KEY_DOWN', key: 'alt_left' })).toBe(true)
    expect(machine.getState().status).toBe('ask_active')
    expect(onAskPress).toHaveBeenCalledTimes(1)

    // Release Ctrl -> combo breaks
    expect(machine.send({ type: 'KEY_UP', key: 'ctrl' })).toBe(true)
    expect(machine.getState().status).toBe('idle')
    expect(onAskRelease).toHaveBeenCalledTimes(1)
  })

  it('arms dictation on AltRight, confirms on hold timeout, and ends on key up', () => {
    const onDictationArm = vi.fn()
    const onDictationStart = vi.fn()
    const onDictationEnd = vi.fn()
    const machine = createInputMachine({
      onDictationArm,
      onDictationStart,
      onDictationEnd
    })

    // AltRight down arms speculative dictation recording
    expect(machine.send({ type: 'KEY_DOWN', key: 'alt_right' })).toBe(true)
    expect(machine.getState().status).toBe('dictation_armed')
    expect(onDictationArm).toHaveBeenCalledTimes(1)

    // 250ms hold timeout fires -> hold confirmed
    expect(machine.send({ type: 'HOLD_TIMEOUT' })).toBe(true)
    expect(machine.getState().status).toBe('dictation_held')
    expect(onDictationStart).toHaveBeenCalledTimes(1)

    // Release AltRight -> dictation ends
    expect(machine.send({ type: 'KEY_UP', key: 'alt_right' })).toBe(true)
    expect(machine.getState().status).toBe('idle')
    expect(onDictationEnd).toHaveBeenCalledTimes(1)
  })

  it('handles quick tap: disarms microphone and emits dictation tap', () => {
    const onDictationArm = vi.fn()
    const onDictationDisarm = vi.fn()
    const onDictationTap = vi.fn()
    const machine = createInputMachine({
      onDictationArm,
      onDictationDisarm,
      onDictationTap
    })

    // AltRight down
    machine.send({ type: 'KEY_DOWN', key: 'alt_right' })
    expect(machine.getState().status).toBe('dictation_armed')

    // AltRight up before HOLD_TIMEOUT
    machine.send({ type: 'KEY_UP', key: 'alt_right' })
    expect(machine.getState().status).toBe('idle')
    expect(onDictationDisarm).toHaveBeenCalledTimes(1)
    expect(onDictationTap).toHaveBeenCalledTimes(1)
  })

  it('resolves the AltRight + Ctrl race condition without leaking dictation audio', () => {
    const onDictationArm = vi.fn()
    const onDictationDisarm = vi.fn()
    const onAskPress = vi.fn()
    const machine = createInputMachine({
      onDictationArm,
      onDictationDisarm,
      onAskPress
    })

    // AltRight pressed alone
    machine.send({ type: 'KEY_DOWN', key: 'alt_right' })
    expect(machine.getState().status).toBe('dictation_armed')
    expect(onDictationArm).toHaveBeenCalledTimes(1)

    // Within 40ms, user presses Ctrl to make the Ask combo
    machine.send({ type: 'KEY_DOWN', key: 'ctrl' })
    expect(machine.getState().status).toBe('ask_active')
    // Crucial: dictation is cleanly disarmed while ask activates
    expect(onDictationDisarm).toHaveBeenCalledTimes(1)
    expect(onAskPress).toHaveBeenCalledTimes(1)
  })

  it('suppresses shortcut keystrokes when another key is pressed with AltRight', () => {
    const onDictationCancel = vi.fn()
    const onDictationDisarm = vi.fn()
    const machine = createInputMachine({ onDictationCancel, onDictationDisarm })

    machine.send({ type: 'KEY_DOWN', key: 'alt_right' })
    expect(machine.getState().status).toBe('dictation_armed')

    // Another key pressed (e.g. Alt+E shortcut)
    machine.send({ type: 'KEY_DOWN', key: 'other' })
    expect(machine.getState().status).toBe('suppressed')
    expect(onDictationDisarm).toHaveBeenCalledTimes(1)
    expect(onDictationCancel).toHaveBeenCalledTimes(1)

    // Release AltRight -> returns to idle
    machine.send({ type: 'KEY_UP', key: 'alt_right' })
    expect(machine.getState().status).toBe('idle')
  })

  it('heals stuck modifier desynchronization when OS reports all modifiers released', () => {
    const onAskRelease = vi.fn()
    const machine = createInputMachine({ onAskRelease })

    // Simulate getting stuck in ask_active due to lost key-up (e.g. password field focus)
    machine.send({ type: 'KEY_DOWN', key: 'ctrl' })
    machine.send({ type: 'KEY_DOWN', key: 'alt_left' })
    expect(machine.getState().status).toBe('ask_active')

    // Next OS event reports physical modifiers are actually up
    machine.send({ type: 'RESYNC_MODIFIERS', ctrlKey: false, altKey: false })
    expect(machine.getState().status).toBe('idle')
    expect(machine.getState().isControlHeld).toBe(false)
    expect(machine.getState().isLeftAltHeld).toBe(false)
    expect(onAskRelease).toHaveBeenCalledTimes(1)
  })

  it('terminates hands_free_active and invokes onDictationEnd on RESYNC_MODIFIERS', () => {
    const onDictationEnd = vi.fn()
    const machine = createInputMachine({ onDictationEnd })

    machine.send({ type: 'DOUBLE_TAP' })
    expect(machine.getState().status).toBe('hands_free_active')

    // Window blur or focus switch fires RESYNC_MODIFIERS
    machine.send({ type: 'RESYNC_MODIFIERS', ctrlKey: false, altKey: false })
    expect(machine.getState().status).toBe('idle')
    expect(onDictationEnd).toHaveBeenCalledTimes(1)
  })

  it('handles CANCEL in hands_free_active, returning to idle and ending dictation', () => {
    const onDictationEnd = vi.fn()
    const machine = createInputMachine({ onDictationEnd })

    machine.send({ type: 'DOUBLE_TAP' })
    expect(machine.getState().status).toBe('hands_free_active')

    expect(machine.can({ type: 'CANCEL' })).toBe(true)
    machine.send({ type: 'CANCEL' })
    expect(machine.getState().status).toBe('idle')
    expect(onDictationEnd).toHaveBeenCalledTimes(1)
  })
})

describe('createDictationPipelineMachine - Dictation Lifecycle Manager', () => {
  it('handles normal live streaming dictation lifecycle', () => {
    const onStartRecording = vi.fn()
    const onStopRecording = vi.fn()
    const machine = createDictationPipelineMachine({
      onStartRecording,
      onStopRecording
    })

    machine.send({ type: 'ARM' })
    expect(machine.getState().status).toBe('armed')

    machine.send({ type: 'START_HELD', engine: 'realtime' })
    expect(machine.getState().status).toBe('starting')
    expect(onStartRecording).toHaveBeenCalledTimes(1)

    machine.send({ type: 'ENGINE_READY', engine: 'realtime' })
    expect(machine.getState().status).toBe('streaming_live')

    machine.send({ type: 'PHRASE_RECEIVED', text: 'Hello world', isFinal: false })
    expect(machine.getState()).toMatchObject({
      status: 'streaming_live',
      phraseCount: 1
    })

    machine.send({ type: 'STOP' })
    expect(machine.getState().status).toBe('stopping')
    expect(onStopRecording).toHaveBeenCalledTimes(1)

    machine.send({ type: 'DELIVERY_COMPLETE' })
    expect(machine.getState().status).toBe('idle')
  })

  it('eliminates zombie sessions via watchdog timeout', () => {
    const machine = createDictationPipelineMachine()

    machine.send({ type: 'START_HELD', engine: 'realtime' })
    machine.send({ type: 'ENGINE_READY', engine: 'realtime' })
    machine.send({ type: 'STOP' })
    expect(machine.getState().status).toBe('stopping')

    // If IPC response is delayed or lost, TIMEOUT forces idle
    machine.send({ type: 'TIMEOUT' })
    expect(machine.getState().status).toBe('idle')

    // Next dictation session can start immediately without being blocked
    expect(machine.can({ type: 'START_HELD' })).toBe(true)
  })

  it('falls back to local recording if live WebSocket fails', () => {
    const machine = createDictationPipelineMachine()

    machine.send({ type: 'START_HELD', engine: 'realtime' })
    machine.send({ type: 'ENGINE_READY', engine: 'realtime' })
    expect(machine.getState().status).toBe('streaming_live')

    machine.send({ type: 'LIVE_FAILED', error: 'WebSocket 1006' })
    expect(machine.getState()).toMatchObject({
      status: 'fallback_recording',
      reason: 'WebSocket 1006'
    })

    machine.send({ type: 'STOP' })
    expect(machine.getState().status).toBe('stopping')
  })

  it('cleanly cancels speculative mic on DISARM', () => {
    const onCancelRecording = vi.fn()
    const machine = createDictationPipelineMachine({ onCancelRecording })

    machine.send({ type: 'ARM' })
    expect(machine.getState().status).toBe('armed')

    machine.send({ type: 'DISARM' })
    expect(machine.getState().status).toBe('idle')
  })

  it('handles TIMEOUT in starting state to recover to idle and cancel recording', () => {
    const onCancelRecording = vi.fn()
    const machine = createDictationPipelineMachine({ onCancelRecording })

    machine.send({ type: 'START_HELD', engine: 'realtime' })
    expect(machine.getState().status).toBe('starting')

    // Engine initialization hangs -> watchdog timeout fires
    expect(machine.can({ type: 'TIMEOUT' })).toBe(true)
    expect(machine.send({ type: 'TIMEOUT' })).toBe(true)
    expect(machine.getState().status).toBe('idle')
    expect(onCancelRecording).toHaveBeenCalledTimes(1)
  })
})

describe('createCircleToAskMachine - Pen & Loop Detection Manager', () => {
  it('handles complete circle gesture and settling ring', () => {
    const onEnableOverlayCapture = vi.fn()
    const onDisableOverlayCapture = vi.fn()
    const onRingSettled = vi.fn()
    const machine = createCircleToAskMachine({
      onEnableOverlayCapture,
      onDisableOverlayCapture,
      onRingSettled
    })

    machine.send({ type: 'ARM' })
    expect(machine.getState().status).toBe('armed_hover')
    expect(onEnableOverlayCapture).toHaveBeenCalledTimes(1)

    machine.send({ type: 'POINTER_DOWN', x: 100, y: 100 })
    expect(machine.getState().status).toBe('drawing_stroke')

    machine.send({ type: 'POINTER_MOVE', x: 200, y: 200, turnDelta: 3.14 })
    expect(machine.getState().status).toBe('drawing_stroke')

    // Loop detection fires
    const area = { left: 100, top: 100, right: 300, bottom: 300 }
    machine.send({ type: 'LOOP_DETECTED', area, strokeLength: 620 })
    expect(machine.getState().status).toBe('settling_ring')
    expect(onRingSettled).toHaveBeenCalledWith(area, 620)

    // Settling animation finishes -> disarmed
    machine.send({ type: 'SETTLING_COMPLETE' })
    expect(machine.getState().status).toBe('disarmed')
    expect(onDisableOverlayCapture).toHaveBeenCalledTimes(1)
  })

  it('resolves the dead condition: prevents duplicate ring generation after settling', () => {
    const onRingSettled = vi.fn()
    const machine = createCircleToAskMachine({ onRingSettled })

    machine.send({ type: 'ARM' })
    machine.send({ type: 'POINTER_DOWN', x: 50, y: 50 })
    machine.send({
      type: 'LOOP_DETECTED',
      area: { left: 50, top: 50, right: 150, bottom: 150 },
      strokeLength: 400
    })
    expect(machine.getState().status).toBe('settling_ring')
    expect(onRingSettled).toHaveBeenCalledTimes(1)

    // Additional loop detected event or moves while settling are ignored
    machine.send({
      type: 'LOOP_DETECTED',
      area: { left: 0, top: 0, right: 10, bottom: 10 },
      strokeLength: 50
    })
    expect(onRingSettled).toHaveBeenCalledTimes(1)
  })

  it('protects against desktop freeze with a strict 5-second watchdog', () => {
    const onWatchdogTimeout = vi.fn()
    const onDisableOverlayCapture = vi.fn()
    const machine = createCircleToAskMachine({
      onWatchdogTimeout,
      onDisableOverlayCapture
    })

    machine.send({ type: 'ARM' })
    expect(machine.getState().status).toBe('armed_hover')

    // Watchdog expires -> immediately disables overlay mouse capture
    machine.send({ type: 'WATCHDOG_EXPIRED' })
    expect(machine.getState().status).toBe('timed_out')
    expect(onWatchdogTimeout).toHaveBeenCalledTimes(1)
    expect(onDisableOverlayCapture).toHaveBeenCalledTimes(1)

    machine.send({ type: 'RESET' })
    expect(machine.getState().status).toBe('disarmed')
  })

  it('preserves mode across stroke lifecycle', () => {
    const machine = createCircleToAskMachine()

    machine.send({ type: 'ARM', mode: 'once' })
    expect(machine.getState()).toMatchObject({ status: 'armed_hover', mode: 'once' })

    machine.send({ type: 'POINTER_DOWN', x: 10, y: 10 })
    expect(machine.getState()).toMatchObject({ status: 'drawing_stroke', mode: 'once' })

    machine.send({ type: 'POINTER_UP' })
    expect(machine.getState()).toMatchObject({ status: 'armed_hover', mode: 'once' })
  })
})

describe('createCardStackMachine - Answer Card Lifecycle & Stack Controller', () => {
  it('manages card presentation, folding, and pointer modes', () => {
    const onPointerModeChange = vi.fn()
    const machine = createCardStackMachine({ onPointerModeChange })

    expect(machine.getState().status).toBe('empty')
    expect(machine.getState().pointerMode).toBe('pass-through')

    // First card arrives
    machine.send({ type: 'CARD_ARRIVED', cardId: 'card-1', kind: 'text' })
    expect(machine.getState().status).toBe('presenting')
    expect(machine.getState().pointerMode).toBe('watch')
    expect(onPointerModeChange).toHaveBeenCalledWith('watch')
    expect(machine.getState().cards).toHaveLength(1)
    expect(machine.getState().cards[0]).toMatchObject({ id: 'card-1', fold: 'open' })

    // Second card arrives -> first card folds, new card is open on top
    machine.send({ type: 'CARD_ARRIVED', cardId: 'card-2', kind: 'plan' })
    expect(machine.getState().status).toBe('presenting')
    expect(machine.getState().cards).toHaveLength(2)
    expect(machine.getState().cards[0]).toMatchObject({ id: 'card-2', fold: 'open' })
    expect(machine.getState().cards[1]).toMatchObject({ id: 'card-1', fold: 'folded' })

    // Hover enters -> interactive pointer mode
    machine.send({ type: 'HOVER_ENTER', cardId: 'card-2' })
    expect(machine.getState().status).toBe('interacting')
    expect(machine.getState().pointerMode).toBe('interactive')
    expect(onPointerModeChange).toHaveBeenCalledWith('interactive')

    // Hover leaves -> returns to watch mode
    machine.send({ type: 'HOVER_LEAVE', cardId: 'card-2' })
    expect(machine.getState().status).toBe('presenting')
    expect(machine.getState().pointerMode).toBe('watch')
  })

  it('eliminates the card duplication bug when card arrives/updates during exit animation', () => {
    const machine = createCardStackMachine()

    machine.send({ type: 'CARD_ARRIVED', cardId: 'card-dup', kind: 'diff' })
    expect(machine.getState().status).toBe('presenting')

    // Close card -> starts exit animation (marked as 'leaving')
    machine.send({ type: 'CLOSE_CARD', cardId: 'card-dup' })
    expect(machine.getState().status).toBe('animating_exit')

    // While in exit animation, a new update or re-send arrives for card-dup
    machine.send({ type: 'CARD_ARRIVED', cardId: 'card-dup', kind: 'diff' })

    // Bug prevented! The leaving card was resurrected to open instead of duplicated!
    expect(machine.getState().status).toBe('presenting')
    expect(machine.getState().cards).toHaveLength(1)
    expect(machine.getState().cards[0]).toMatchObject({ id: 'card-dup', fold: 'open' })
  })

  it('transitions pointer mode back to pass-through when all cards close', () => {
    const onPointerModeChange = vi.fn()
    const machine = createCardStackMachine({ onPointerModeChange })

    machine.send({ type: 'CARD_ARRIVED', cardId: 'card-alone' })
    machine.send({ type: 'CLOSE_CARD', cardId: 'card-alone' })
    expect(machine.getState().status).toBe('animating_exit')
    expect(machine.getState().pointerMode).toBe('pass-through')
    expect(onPointerModeChange).toHaveBeenLastCalledWith('pass-through')

    machine.send({ type: 'EXIT_ANIMATION_COMPLETE', cardId: 'card-alone' })
    expect(machine.getState().status).toBe('empty')
    expect(machine.getState().pointerMode).toBe('pass-through')
    expect(onPointerModeChange).toHaveBeenLastCalledWith('pass-through')
  })

  it('notifies pointer mode changes when closing from interactive mode', () => {
    const onPointerModeChange = vi.fn()
    const machine = createCardStackMachine({ onPointerModeChange })

    // Two cards
    machine.send({ type: 'CARD_ARRIVED', cardId: 'c1' })
    machine.send({ type: 'CARD_ARRIVED', cardId: 'c2' })
    machine.send({ type: 'HOVER_ENTER', cardId: 'c2' })
    expect(machine.getState().pointerMode).toBe('interactive')
    expect(onPointerModeChange).toHaveBeenLastCalledWith('interactive')

    // Close top card: still has c1, so pointerMode transitions back to 'watch'
    machine.send({ type: 'CLOSE_CARD', cardId: 'c2' })
    expect(machine.getState().status).toBe('animating_exit')
    expect(machine.getState().pointerMode).toBe('watch')
    expect(onPointerModeChange).toHaveBeenLastCalledWith('watch')
  })

  it('handles multiple cards closing in rapid succession without dropping dismissal callbacks', () => {
    const onCardDismissed = vi.fn()
    const onPointerModeChange = vi.fn()
    const machine = createCardStackMachine({ onCardDismissed, onPointerModeChange })

    machine.send({ type: 'CARD_ARRIVED', cardId: 'c1' })
    machine.send({ type: 'CARD_ARRIVED', cardId: 'c2' })

    // User rapidly closes both cards
    machine.send({ type: 'CLOSE_CARD', cardId: 'c2' })
    expect(machine.getState().status).toBe('animating_exit')
    expect(machine.getState().pointerMode).toBe('watch') // c1 is still active

    machine.send({ type: 'CLOSE_CARD', cardId: 'c1' })
    expect(machine.getState().status).toBe('animating_exit')
    expect(machine.getState().pointerMode).toBe('pass-through') // all active cards are now leaving
    expect(onPointerModeChange).toHaveBeenLastCalledWith('pass-through')

    // Exit animations complete in sequence
    machine.send({ type: 'EXIT_ANIMATION_COMPLETE', cardId: 'c2' })
    expect(onCardDismissed).toHaveBeenCalledWith('c2')
    // Machine is still in animating_exit because c1 is still exiting!
    expect(machine.getState().status).toBe('animating_exit')

    machine.send({ type: 'EXIT_ANIMATION_COMPLETE', cardId: 'c1' })
    expect(onCardDismissed).toHaveBeenCalledWith('c1')
    expect(machine.getState().status).toBe('empty')
    expect(machine.getState().pointerMode).toBe('pass-through')
    expect(onCardDismissed).toHaveBeenCalledTimes(2)
  })

  it('restores a leaving card if CARD_UPDATED arrives during exit animation', () => {
    const onCardPromoted = vi.fn()
    const machine = createCardStackMachine({ onCardPromoted })

    machine.send({ type: 'CARD_ARRIVED', cardId: 'c-update' })
    machine.send({ type: 'CLOSE_CARD', cardId: 'c-update' })
    expect(machine.getState().status).toBe('animating_exit')

    // Live update arrives before animation finishes
    expect(machine.can({ type: 'CARD_UPDATED', cardId: 'c-update' })).toBe(true)
    expect(machine.send({ type: 'CARD_UPDATED', cardId: 'c-update', delta: { text: 'New token' } })).toBe(true)
    expect(machine.getState().status).toBe('presenting')
    expect(machine.getState().cards).toHaveLength(1)
    expect(machine.getState().cards[0]).toMatchObject({ id: 'c-update', fold: 'open', depth: 0 })
    expect(onCardPromoted).toHaveBeenCalledWith('c-update')
  })

  it('handles CARD_ARRIVED and CARD_UPDATED while in interacting state', () => {
    const onCardPromoted = vi.fn()
    const machine = createCardStackMachine({ onCardPromoted })

    machine.send({ type: 'CARD_ARRIVED', cardId: 'c1', kind: 'text' })
    machine.send({ type: 'HOVER_ENTER', cardId: 'c1' })
    expect(machine.getState().status).toBe('interacting')
    expect(machine.getState().pointerMode).toBe('interactive')

    // Incoming new card while hovering
    expect(machine.can({ type: 'CARD_ARRIVED', cardId: 'c2', kind: 'plan' })).toBe(true)
    expect(machine.send({ type: 'CARD_ARRIVED', cardId: 'c2', kind: 'plan' })).toBe(true)
    expect(machine.getState().status).toBe('interacting')
    expect(machine.getState().pointerMode).toBe('interactive')
    if (machine.getState().status === 'interacting') {
      expect(machine.getState().cards).toHaveLength(2)
      expect(machine.getState().cards[0]?.id).toBe('c2')
      expect(machine.getState().cards[0]?.kind).toBe('plan')
    }

    // Streaming card update while hovering
    expect(machine.can({ type: 'CARD_UPDATED', cardId: 'c2', kind: 'diff' })).toBe(true)
    expect(machine.send({ type: 'CARD_UPDATED', cardId: 'c2', kind: 'diff' })).toBe(true)
    expect(machine.getState().status).toBe('interacting')
    if (machine.getState().status === 'interacting') {
      expect(machine.getState().cards[0]?.kind).toBe('diff')
    }
  })
})
