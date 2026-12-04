// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

describe('drawCircle and CircleToAskMachine integration', () => {
  let onDrawStateCallback: ((state: { active: boolean; once: boolean }) => void) | null = null
  const reportCircleMock = vi.fn()
  const notePenMock = vi.fn()
  let drawCanvas: HTMLCanvasElement

  beforeAll(async () => {
    document.body.innerHTML = `
      <canvas id="draw-layer"></canvas>
      <div id="screen-marks"></div>
    `
    drawCanvas = document.getElementById('draw-layer') as HTMLCanvasElement

    const mockContext = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      arc: vi.fn(),
      createRadialGradient: vi.fn(() => ({
        addColorStop: vi.fn()
      }))
    }

    HTMLCanvasElement.prototype.getContext = vi.fn((type: string) => {
      if (type === '2d') return mockContext as unknown as CanvasRenderingContext2D
      return null
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext

    HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
    HTMLCanvasElement.prototype.releasePointerCapture = vi.fn()

    window.wiser = {
      notePen: notePenMock,
      onDrawState: vi.fn((cb) => {
        onDrawStateCallback = cb
        return () => {}
      }),
      reportCircle: reportCircleMock,
      setPointerMode: vi.fn()
    } as unknown as typeof window.wiser

    await import('./drawCircle')
  })

  beforeEach(async () => {
    const { circleMachine } = await import('./drawCircle')
    if (circleMachine.getState().status !== 'disarmed') {
      circleMachine.send({ type: 'RESET' })
    }
    vi.clearAllMocks()
  })

  it('wires CircleToAskMachine with draw state and pointer events', async () => {
    const { circleMachine } = await import('./drawCircle')
    expect(circleMachine).toBeDefined()
    expect(circleMachine.getState().status).toBe('disarmed')

    // Simulate arming from main
    expect(onDrawStateCallback).toBeDefined()
    onDrawStateCallback!({ active: true, once: false })

    expect(circleMachine.getState().status).toBe('armed_hover')
    expect(drawCanvas.classList.contains('is-armed')).toBe(true)

    // Simulate pointerdown
    drawCanvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }))
    expect(circleMachine.getState().status).toBe('drawing_stroke')

    // Simulate pointermove
    drawCanvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 150, clientY: 150, button: 0, buttons: 1 }))
    expect(circleMachine.getState().status).toBe('drawing_stroke')

    // Simulate loop detected during stroke
    const loopBox = { left: 80, top: 80, right: 200, bottom: 200 }
    expect(circleMachine.can({ type: 'LOOP_DETECTED', area: loopBox, strokeLength: 300 })).toBe(true)
    circleMachine.send({ type: 'LOOP_DETECTED', area: loopBox, strokeLength: 300 })
    expect(circleMachine.getState().status).toBe('settling_ring')
    expect(reportCircleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'done',
        stroke: expect.objectContaining({ left: 80, top: 80, right: 200, bottom: 200, length: 300 })
      })
    )

    // Settling complete transitions back to disarmed
    circleMachine.send({ type: 'SETTLING_COMPLETE' })
    expect(circleMachine.getState().status).toBe('disarmed')
  })

  it('prevents duplicate ring generation when settling_ring is active', async () => {
    const { circleMachine } = await import('./drawCircle')

    // Arm and start stroke
    onDrawStateCallback!({ active: true, once: false })
    drawCanvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 50, clientY: 50, button: 0 }))

    // First loop
    const firstLoop = { left: 50, top: 50, right: 150, bottom: 150 }
    circleMachine.send({ type: 'LOOP_DETECTED', area: firstLoop, strokeLength: 250 })
    expect(circleMachine.getState().status).toBe('settling_ring')
    const callCount = reportCircleMock.mock.calls.length

    // Second loop attempted while settling: must be rejected
    expect(circleMachine.can({ type: 'LOOP_DETECTED', area: { left: 0, top: 0, right: 10, bottom: 10 }, strokeLength: 20 })).toBe(false)
    // No new reports
    expect(reportCircleMock.mock.calls.length).toBe(callCount)

    circleMachine.send({ type: 'SETTLING_COMPLETE' })
    expect(circleMachine.getState().status).toBe('disarmed')
  })

  it('handles disarm correctly during active state', async () => {
    const { circleMachine } = await import('./drawCircle')

    onDrawStateCallback!({ active: true, once: false })
    expect(circleMachine.getState().status).toBe('armed_hover')

    onDrawStateCallback!({ active: false, once: false })
    expect(circleMachine.getState().status).toBe('disarmed')
    expect(drawCanvas.classList.contains('is-armed')).toBe(false)
  })

  it('handles one-stroke mode correctly', async () => {
    const { circleMachine } = await import('./drawCircle')

    onDrawStateCallback!({ active: true, once: true })
    expect(circleMachine.getState()).toMatchObject({ status: 'armed_hover', mode: 'once' })

    drawCanvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 30, clientY: 30, button: 0 }))
    expect(circleMachine.getState()).toMatchObject({ status: 'drawing_stroke', mode: 'once' })

    // Non-circle lift returns to armed_hover
    drawCanvas.dispatchEvent(new PointerEvent('pointerup', { clientX: 30, clientY: 30, button: 0 }))
    expect(circleMachine.getState()).toMatchObject({ status: 'armed_hover', mode: 'once' })

    // Disarm
    onDrawStateCallback!({ active: false, once: false })
    expect(circleMachine.getState().status).toBe('disarmed')
  })

  it('resolves the dead condition bug on disarm without generating unwanted rings', async () => {
    const { circleMachine } = await import('./drawCircle')

    // Arm
    onDrawStateCallback!({ active: true, once: false })
    expect(circleMachine.getState().status).toBe('armed_hover')

    // Disarm with no stroke: should not generate circle done with null stroke if not announced
    onDrawStateCallback!({ active: false, once: false })
    expect(circleMachine.getState().status).toBe('disarmed')
    expect(reportCircleMock).not.toHaveBeenCalledWith(expect.objectContaining({ phase: 'done', stroke: null }))
  })
})
