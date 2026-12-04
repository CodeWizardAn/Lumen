// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { SceneCutout, SceneObject } from '../shared/ipc'
import { parsePartialJson, toVisualCard } from '../../server/src/visuals'
import {
  applyCsgCutouts,
  buildGeometryForSpec,
  buildScenePart,
  createSceneView,
  disposeObject,
  normalizeGeometryForCsg
} from './visualScene'
import { EDGE_MATERIAL } from './sceneGeometry'

function baseSpec(overrides: Partial<SceneObject> = {}): SceneObject {
  return {
    shape: 'box',
    position: [0, 0, 0],
    size: [2, 2, 2],
    rotation: [0, 0, 0],
    color: '#0A84FF',
    opacity: 1,
    label: null,
    step: 0,
    spin: null,
    points: null,
    outline: null,
    blades: null,
    ...overrides
  }
}

function assertValidGeometry(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position')
  expect(pos).toBeDefined()
  expect(pos.count).toBeGreaterThan(0)
  geometry.computeBoundingBox()
  const bb = geometry.boundingBox
  expect(bb).not.toBeNull()
  expect(bb!.isEmpty()).toBe(false)
  expect(Number.isFinite(bb!.min.x)).toBe(true)
  expect(Number.isFinite(bb!.min.y)).toBe(true)
  expect(Number.isFinite(bb!.min.z)).toBe(true)
  expect(Number.isFinite(bb!.max.x)).toBe(true)
  expect(Number.isFinite(bb!.max.y)).toBe(true)
  expect(Number.isFinite(bb!.max.z)).toBe(true)
}

describe('3D scene geometry & primitives', () => {
  it('builds valid BufferGeometry for all 11 legacy SceneShape primitives plus rounded-box', () => {
    const specs: SceneObject[] = [
      baseSpec({ shape: 'box' }),
      baseSpec({ shape: 'sphere' }),
      baseSpec({ shape: 'cylinder' }),
      baseSpec({ shape: 'cone' }),
      baseSpec({ shape: 'torus' }),
      baseSpec({ shape: 'capsule', size: [1, 3, 1] }),
      baseSpec({ shape: 'tube', size: [0.2, 0, 0], points: [[0, 0, 0], [1, 1, 0], [2, 0, 1]] }),
      baseSpec({ shape: 'arrow', size: [0.2, 0, 0], points: [[0, 0, 0], [0, 3, 0]] }),
      baseSpec({ shape: 'lathe', outline: [[0, 0], [0.8, 0.2], [0.5, 1.5], [0, 2]] }),
      baseSpec({ shape: 'extrude', size: [0, 0, 0.3], outline: [[-1, -1], [1, -1], [1, 1], [-1, 1]] }),
      baseSpec({ shape: 'fan', size: [3, 0.2, 3], blades: 6, spin: 'y' }),
      baseSpec({ shape: 'rounded-box', size: [4, 2.4, 3], radius: 0.35 })
    ]

    expect(specs).toHaveLength(12)
    for (const spec of specs) {
      const geom = buildGeometryForSpec(spec)
      assertValidGeometry(geom)
      const part = buildScenePart(spec, `key-${spec.shape}`)
      expect(part.holder).toBeInstanceOf(THREE.Group)
      expect(part.bounds.isEmpty()).toBe(false)
      expect(Number.isFinite(part.anchor.y)).toBe(true)
      disposeObject(part.holder)
    }
  })

  it('clamps extreme or zero radius cleanly for rounded-box', () => {
    const zeroRadius = buildGeometryForSpec(baseSpec({ shape: 'rounded-box', size: [2, 2, 2], radius: 0 }))
    assertValidGeometry(zeroRadius)
    zeroRadius.dispose()

    const hugeRadius = buildGeometryForSpec(baseSpec({ shape: 'rounded-box', size: [2, 1, 2], radius: 50 }))
    assertValidGeometry(hugeRadius)
    hugeRadius.dispose()
  })
})

describe('streaming parsePartialJson + toVisualCard compatibility', () => {
  it('streams CSG / rounded-box / finish objects safely while dropping incomplete trailing object', () => {
    const partialJson =
      '{"objects":[{"shape":"rounded-box","position":[0,0,0],"size":[4,2.4,3],"radius":0.35,"color":"#8E8E93","finish":"metal","label":"Housing","cutouts":[{"op":"subtract","shape":"box","position":[1,0.4,0.6],"size":[2,1.4,1.6],"color":"#FF9F0A"}]},{"shape":"sphere","position":[0,0,'
    const parsed = parsePartialJson(partialJson)
    expect(parsed).not.toBeNull()

    const partialCard = toVisualCard(
      { kind: 'scene', title: 'Cutaway', steps: ['Body', 'Core'], objects: parsed!['objects'] },
      true
    )
    expect(partialCard).not.toBeNull()
    expect(partialCard!.kind).toBe('scene')
    if (partialCard!.kind !== 'scene') throw new Error('Expected scene')
    expect(partialCard!.objects).toHaveLength(1)
    expect(partialCard!.objects[0]!.shape).toBe('rounded-box')
    expect(partialCard!.objects[0]!.finish).toBe('metal')
    expect(partialCard!.objects[0]!.cutouts).toHaveLength(1)

    const part = buildScenePart(partialCard!.objects[0]!, 'stream-0')
    expect(part.materials.length).toBeGreaterThanOrEqual(2)
    disposeObject(part.holder)
  })
})

describe('three-bvh-csg boolean cutouts & normalization', () => {
  it('supports subtract, union, and intersect operations with valid position/normal/uv attributes', () => {
    const ops: Array<SceneCutout['op']> = ['subtract', 'union', 'intersect']

    for (const op of ops) {
      const baseGeom = new THREE.BoxGeometry(2, 2, 2)
      const baseMat = new THREE.MeshStandardMaterial({ color: '#8E8E93' })
      const { geometry, materials } = applyCsgCutouts(baseGeom, baseMat, [
        {
          op,
          shape: 'cylinder',
          position: [0.4, 0.4, 0.4],
          size: [1.2, 2.4, 1.2],
          rotation: [0, 0, 90],
          color: '#FF9F0A'
        }
      ])

      assertValidGeometry(geometry)
      expect(geometry.getAttribute('normal')).toBeDefined()
      expect(geometry.getAttribute('uv')).toBeDefined()
      expect(geometry.getAttribute('position').count).toBeGreaterThan(24)
      expect(materials.length).toBeGreaterThanOrEqual(1)

      const mesh = new THREE.Mesh(geometry, materials.length === 1 ? materials[0] : materials)
      disposeObject(mesh)
      baseGeom.dispose()
      baseMat.dispose()
    }
  })

  it('bakes spec.size into base geometry before CSG so mesh.scale stays (1, 1, 1)', () => {
    const spec = baseSpec({
      shape: 'box',
      size: [4, 2, 3],
      label: 'Slotted Block',
      step: 1,
      cutouts: [
        {
          op: 'subtract',
          shape: 'cylinder',
          position: [0, 0, 0],
          size: [1.2, 3, 1.2],
          color: '#30D158'
        }
      ]
    })

    const part = buildScenePart(spec, 'baked-csg')
    const mesh = part.spinner as THREE.Mesh
    expect(mesh.scale.x).toBe(1)
    expect(mesh.scale.y).toBe(1)
    expect(mesh.scale.z).toBe(1)
    expect(part.materials.length).toBe(2)
    expect(part.label?.textContent).toBe('Slotted Block')
    assertValidGeometry(mesh.geometry)
    disposeObject(part.holder)
  })

  it('normalizes custom BufferGeometry missing uv and normal before CSG', () => {
    const raw = new THREE.BoxGeometry(2, 2, 2)
    raw.deleteAttribute('uv')
    raw.deleteAttribute('normal')

    const normalized = normalizeGeometryForCsg(raw)
    expect(normalized.getAttribute('position')).toBeDefined()
    expect(normalized.getAttribute('normal')).toBeDefined()
    expect(normalized.getAttribute('uv')).toBeDefined()

    const baseMat = new THREE.MeshStandardMaterial({ color: '#0A84FF' })
    const result = applyCsgCutouts(raw, baseMat, [
      { op: 'subtract', shape: 'sphere', position: [0.8, 0.8, 0.8], size: [1.2, 1.2, 1.2] }
    ])
    assertValidGeometry(result.geometry)

    raw.dispose()
    normalized.dispose()
    result.geometry.dispose()
    baseMat.dispose()
  })

  it('handles degenerate and malformed CSG inputs gracefully without throwing', () => {
    const baseGeom = new THREE.BoxGeometry(2, 2, 2)
    const baseMat = new THREE.MeshStandardMaterial({ color: '#0A84FF' })

    const degenerateCutouts: SceneCutout[] = [
      { op: 'subtract', shape: 'box', position: [0, 0, 0], size: [0, 1, 1] },
      { op: 'subtract', shape: 'box', position: [Number.NaN, 0, 0], size: [1, 1, 1] },
      { op: 'xor' as SceneCutout['op'], shape: 'box', position: [0, 0, 0], size: [1, 1, 1] },
      { op: 'subtract', shape: 'sphere', position: [50, 50, 50], size: [1, 1, 1] },
      { op: 'subtract', shape: 'box', position: [0, 0, 0], size: [20, 20, 20] }
    ]

    expect(() => {
      const res = applyCsgCutouts(baseGeom, baseMat, degenerateCutouts)
      assertValidGeometry(res.geometry)
      expect(res.materials).toEqual([baseMat])
      res.geometry.dispose()
    }).not.toThrow()

    baseGeom.dispose()
    baseMat.dispose()
  })
})

describe('finishes and disposeObject', () => {
  it('applies default, matte, metal, and glass finishes cleanly', () => {
    const finishes: Array<SceneObject['finish']> = ['default', 'matte', 'metal', 'glass']
    const built = finishes.map((finish) => buildScenePart(baseSpec({ finish, opacity: finish === 'glass' ? 0.8 : 1 }), `fin-${finish}`))

    // Every finish is flat cartoon shading; each one keeps its name, metal gets the shinier tone ramp, and glass is see-through.
    const [plain, matte, metal, glass] = built.map((part) => part.materials[0]!)
    for (const [index, material] of [plain, matte, metal, glass].entries()) {
      expect(material).toBeInstanceOf(THREE.MeshToonMaterial)
      expect(material!.userData['finish']).toBe(finishes[index])
    }
    expect(metal!.gradientMap).not.toBe(plain!.gradientMap)
    expect(glass!.transparent).toBe(true)
    expect(glass!.opacity).toBeLessThanOrEqual(0.35)
    expect(plain!.transparent).toBe(false)

    for (const part of built) {
      disposeObject(part.holder)
    }
  })

  it('disposes single Material, Material[] CSG meshes, bounds trees, and leaves EDGE_MATERIAL intact', () => {
    const edgeDisposeSpy = vi.spyOn(EDGE_MATERIAL, 'dispose')

    const singlePart = buildScenePart(baseSpec({ shape: 'box' }), 'single')
    const singleMesh = singlePart.spinner as THREE.Mesh
    const singleMatSpy = vi.spyOn(singlePart.materials[0]!, 'dispose')
    const singleGeomSpy = vi.spyOn(singleMesh.geometry, 'dispose')
    ;(singleMesh.geometry as THREE.BufferGeometry & { disposeBoundsTree?: () => void }).disposeBoundsTree = vi.fn()
    const boundsSpy = (singleMesh.geometry as THREE.BufferGeometry & { disposeBoundsTree?: () => void }).disposeBoundsTree!

    disposeObject(singlePart.holder)
    expect(singleMatSpy).toHaveBeenCalledTimes(1)
    expect(singleGeomSpy).toHaveBeenCalledTimes(1)
    expect(boundsSpy).toHaveBeenCalledTimes(1)
    expect(edgeDisposeSpy).not.toHaveBeenCalled()

    const csgPart = buildScenePart(
      baseSpec({
        shape: 'rounded-box',
        size: [3, 3, 3],
        cutouts: [{ op: 'subtract', shape: 'box', position: [1, 1, 1], size: [1.5, 1.5, 1.5], color: '#FF375F' }]
      }),
      'multi'
    )
    expect(csgPart.materials.length).toBe(2)
    const matSpies = csgPart.materials.map((m) => vi.spyOn(m, 'dispose'))
    disposeObject(csgPart.holder)
    for (const spy of matSpies) {
      expect(spy).toHaveBeenCalledTimes(1)
    }
    expect(edgeDisposeSpy).not.toHaveBeenCalled()
    edgeDisposeSpy.mockRestore()
  })
})

describe('createSceneView headless & studio lighting / Grid / dispose integration', () => {
  beforeEach(() => {
    if (typeof (global as any).ResizeObserver === 'undefined') {
      ;(global as any).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  it('returns null safely in jsdom when WebGL is unavailable', () => {
    const stage = document.createElement('div')
    expect(() => {
      const view = createSceneView(stage)
      expect(view).toBeNull()
    }).not.toThrow()
  })

  it('configures true-colour tone mapping, soft shadows, RoomEnvironment, @pmndrs/vanilla Grid, and disposes resources cleanly', async () => {
    const rendererDispose = vi.fn()
    const forceContextLoss = vi.fn()
    const envTargetDispose = vi.fn()
    const pmremDispose = vi.fn()
    let capturedRenderer: any = null
    let capturedScene: any = null

    vi.resetModules()
    vi.doMock('three', async (importOriginal) => {
      const actual = await importOriginal<typeof import('three')>()
      class MockWebGLRenderer {
        domElement = document.createElement('canvas')
        toneMapping = actual.NoToneMapping
        toneMappingExposure = 1
        shadowMap = { enabled: false, type: actual.PCFShadowMap }
        setPixelRatio = vi.fn()
        setClearColor = vi.fn()
        setSize = vi.fn()
        render = vi.fn((scene: unknown) => {
          capturedScene = scene
        })
        dispose = rendererDispose
        forceContextLoss = forceContextLoss
        constructor() {
          capturedRenderer = this
        }
      }
      class MockPMREMGenerator {
        fromScene = vi.fn(() => ({
          texture: new actual.Texture(),
          dispose: envTargetDispose
        }))
        dispose = pmremDispose
      }
      return {
        ...actual,
        WebGLRenderer: MockWebGLRenderer,
        PMREMGenerator: MockPMREMGenerator
      }
    })

    const { createSceneView: createMockedSceneView } = await import('./visualScene')
    const stage = document.createElement('div')
    Object.defineProperty(stage, 'clientWidth', { value: 640 })
    Object.defineProperty(stage, 'clientHeight', { value: 400 })
    document.body.append(stage)

    const view = createMockedSceneView(stage)
    expect(view).not.toBeNull()
    expect(capturedRenderer.toneMapping).toBe(THREE.NeutralToneMapping)
    expect(capturedRenderer.toneMappingExposure).toBe(1)
    expect(capturedRenderer.shadowMap).toEqual({ enabled: true, type: THREE.PCFSoftShadowMap })
    // Toon shading lights parts with plain lights: no studio environment map is made, so there is none to dispose.
    expect(pmremDispose).not.toHaveBeenCalled()

    view!.render([
      baseSpec({
        shape: 'rounded-box',
        size: [4, 2, 3],
        finish: 'metal',
        step: 1,
        label: 'Case',
        cutouts: [{ op: 'subtract', shape: 'box', position: [1, 0.5, 0.5], size: [2, 1, 1], color: '#FF9F0A' }]
      })
    ])
    expect(view!.highestStep()).toBe(1)

    view!.showStep(1, false)
    const canvas2dCtx = {
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      arc: vi.fn(),
      fillText: vi.fn()
    }
    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = (() => canvas2dCtx) as any
    try {
      view!.snapshot()
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext
    }

    expect(capturedScene).not.toBeNull()
    // Toon-shaded parts are lit by the lamps alone: no reflection environment is built.
    expect(capturedScene.environment).toBeNull()
    const gridMesh = capturedScene.children.find(
      (child: any) => child?.isMesh && child.material?.uniforms?.cellColor && child.material?.uniforms?.sectionColor
    )
    expect(gridMesh).toBeDefined()
    const gridGeomDispose = vi.spyOn(gridMesh.geometry, 'dispose')
    const gridMatDispose = vi.spyOn(gridMesh.material, 'dispose')

    view!.dispose()
    expect(capturedScene.environment).toBeNull()
    expect(envTargetDispose).not.toHaveBeenCalled()
    expect(gridGeomDispose).toHaveBeenCalledTimes(1)
    expect(gridMatDispose).toHaveBeenCalledTimes(1)
    expect(rendererDispose).toHaveBeenCalledTimes(1)
    expect(forceContextLoss).toHaveBeenCalledTimes(1)

    view!.dispose()
    expect(rendererDispose).toHaveBeenCalledTimes(1)

    stage.remove()
    vi.doUnmock('three')
    vi.resetModules()
  })

  it('lets them click a part to ask about it, but not when they drag to turn the model, and only while clicking is on', async () => {
    vi.resetModules()
    let canvas: HTMLCanvasElement | null = null
    vi.doMock('three', async (importOriginal) => {
      const actual = await importOriginal<typeof import('three')>()
      class MockWebGLRenderer {
        domElement = document.createElement('canvas')
        toneMapping = actual.NoToneMapping
        toneMappingExposure = 1
        shadowMap = { enabled: false, type: actual.PCFShadowMap }
        setPixelRatio = vi.fn()
        setClearColor = vi.fn()
        setSize = vi.fn()
        render = vi.fn()
        dispose = vi.fn()
        forceContextLoss = vi.fn()
        constructor() {
          canvas = this.domElement
        }
      }
      return { ...actual, WebGLRenderer: MockWebGLRenderer }
    })
    const { createSceneView: createMockedSceneView } = await import('./visualScene')
    const stage = document.createElement('div')
    Object.defineProperty(stage, 'clientWidth', { value: 640 })
    Object.defineProperty(stage, 'clientHeight', { value: 400 })
    document.body.append(stage)
    const view = createMockedSceneView(stage)!
    // One block in the middle of the picture, and a second one off to the side, labelled.
    view.render([baseSpec({ size: [2, 2, 2] }), baseSpec({ position: [6, 0, 0], size: [1, 1, 1], label: 'Side' })])
    canvas!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400, x: 0, y: 0, toJSON: () => ({}) })
    canvas!.setPointerCapture = () => {}
    canvas!.releasePointerCapture = () => {}
    canvas!.hasPointerCapture = () => false
    const press = (fromX: number, fromY: number, toX = fromX, toY = fromY): void => {
      canvas!.dispatchEvent(new MouseEvent('pointerdown', { clientX: fromX, clientY: fromY, bubbles: true }))
      canvas!.dispatchEvent(new MouseEvent('pointerup', { clientX: toX, clientY: toY, bubbles: true }))
    }
    const picked: Array<number | null> = []
    press(320, 200)
    expect(picked).toEqual([])

    view.onPick((index) => picked.push(index))
    expect(stage.classList.contains('is-pickable')).toBe(true)
    // A corner of the picture, where there is nothing: a click on nothing.
    press(2, 2)
    expect(picked).toEqual([null])
    // Across the middle of the picture, the model's parts are hit.
    picked.length = 0
    for (let x = 8; x < 640; x += 8) press(x, 200)
    expect(picked).toContain(0)
    expect(picked).toContain(1)
    // Dragged across it: turning the model, not a click.
    picked.length = 0
    press(100, 200, 400, 200)
    expect(picked).toEqual([])

    // Its name can be clicked too.
    const label = stage.querySelector('.scene-label') as HTMLElement
    expect(label.textContent).toBe('Side')
    label.click()
    expect(picked).toEqual([1])

    view.pickPart(1)
    view.pickPart(99)
    view.onPick(null)
    expect(stage.classList.contains('is-pickable')).toBe(false)
    label.click()
    press(2, 2)
    expect(picked).toEqual([1])

    view.dispose()
    stage.remove()
    vi.doUnmock('three')
    vi.resetModules()
  })
})
