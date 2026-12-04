import { isMotionReduced } from './motion'

export interface Tilt3DOptions {
  maxAngle?: number
  perspective?: number
  scale?: number
}

/**
 * Attaches physical 3D tilt and specular lighting highlights to an element.
 * Follows the mouse with responsive damping, elevating and tilting the character
 * in true 3D space, and settles gracefully back to rest when the pointer leaves.
 */
export function enableSticker3D(element: HTMLElement, options: Tilt3DOptions = {}): () => void {
  const maxAngle = options.maxAngle ?? 14
  const targetScale = options.scale ?? 1.05

  let currentRotX = 0
  let currentRotY = 0
  let currentZ = 0
  let currentScale = 1
  let targetRotX = 0
  let targetRotY = 0
  let targetZ = 0
  let targetScaleVal = 1
  let isHovered = false
  let isPressed = false
  let animationFrameId: number | null = null

  const update = (): void => {
    if (isMotionReduced()) {
      element.style.removeProperty('--tilt-rot-x')
      element.style.removeProperty('--tilt-rot-y')
      element.style.removeProperty('--tilt-z')
      element.style.removeProperty('--tilt-scale')
      return
    }

    const damping = 0.14
    currentRotX += (targetRotX - currentRotX) * damping
    currentRotY += (targetRotY - currentRotY) * damping
    currentZ += (targetZ - currentZ) * damping
    currentScale += (targetScaleVal - currentScale) * damping

    element.style.setProperty('--tilt-rot-x', `${currentRotX.toFixed(2)}deg`)
    element.style.setProperty('--tilt-rot-y', `${currentRotY.toFixed(2)}deg`)
    element.style.setProperty('--tilt-z', `${currentZ.toFixed(2)}px`)
    element.style.setProperty('--tilt-scale', `${currentScale.toFixed(3)}`)

    const isSettled =
      Math.abs(targetRotX - currentRotX) < 0.05 &&
      Math.abs(targetRotY - currentRotY) < 0.05 &&
      Math.abs(targetZ - currentZ) < 0.1 &&
      Math.abs(targetScaleVal - currentScale) < 0.005

    if (!isSettled || isHovered || isPressed) {
      animationFrameId = requestAnimationFrame(update)
    } else {
      animationFrameId = null
    }
  }

  const startLoop = (): void => {
    if (animationFrameId === null) {
      animationFrameId = requestAnimationFrame(update)
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (isMotionReduced()) return
    isHovered = true
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return

    const normX = Math.min(Math.max((event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2), -1), 1)
    const normY = Math.min(Math.max((event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2), -1), 1)

    targetRotX = -normY * maxAngle
    targetRotY = normX * maxAngle
    targetZ = isPressed ? -6 : 14
    targetScaleVal = isPressed ? 0.95 : targetScale

    startLoop()
  }

  const onPointerEnter = (event: PointerEvent): void => {
    onPointerMove(event)
  }

  const onPointerLeave = (): void => {
    isHovered = false
    isPressed = false
    targetRotX = 0
    targetRotY = 0
    targetZ = 0
    targetScaleVal = 1
    startLoop()
  }

  const onPointerDown = (): void => {
    if (isMotionReduced()) return
    isPressed = true
    targetZ = -8
    targetScaleVal = 0.94
    startLoop()
  }

  const onPointerUp = (): void => {
    isPressed = false
    targetZ = isHovered ? 14 : 0
    targetScaleVal = isHovered ? targetScale : 1
    startLoop()
  }

  element.addEventListener('pointerenter', onPointerEnter)
  element.addEventListener('pointermove', onPointerMove)
  element.addEventListener('pointerleave', onPointerLeave)
  element.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)

  return () => {
    if (animationFrameId !== null) cancelAnimationFrame(animationFrameId)
    element.removeEventListener('pointerenter', onPointerEnter)
    element.removeEventListener('pointermove', onPointerMove)
    element.removeEventListener('pointerleave', onPointerLeave)
    element.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointerup', onPointerUp)
  }
}
