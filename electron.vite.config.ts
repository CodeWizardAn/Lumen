import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

const require = createRequire(import.meta.url)
const mathjaxVersion = (require('mathjax-full/package.json') as { version: string }).version

// electron-vite 5 externalizes runtime dependencies (uiohook-napi) by default,
// so native modules are loaded from node_modules instead of being bundled.
export default defineConfig({
  main: {},
  // A single preload entry: sandboxed preloads can't require sibling chunk
  // files, and two entries sharing src/shared would be split into one.
  preload: {},
  renderer: {
    define: {
      PACKAGE_VERSION: JSON.stringify(mathjaxVersion)
    },
    resolve: {
      alias: [
        {
          find: /^@rose-lang\/wasm$/,
          replacement: resolve(__dirname, 'node_modules/@rose-lang/wasm/dist/index.js')
        }
      ]
    },
    optimizeDeps: {
      include: [
        '@penrose/core',
        '@pmndrs/vanilla',
        'three',
        'three-stdlib',
        'three-bvh-csg',
        'three-mesh-bvh'
      ],
      esbuildOptions: {
        define: {
          PACKAGE_VERSION: JSON.stringify(mathjaxVersion)
        }
      }
    },
    build: {
      rollupOptions: {
        input: {
          overlay: resolve(__dirname, 'src/renderer/overlay.html'),
          onboarding: resolve(__dirname, 'src/renderer/onboarding.html'),
          tour: resolve(__dirname, 'src/renderer/tour.html'),
          ask: resolve(__dirname, 'src/renderer/ask.html'),
          voice: resolve(__dirname, 'src/renderer/voice.html'),
          encoder: resolve(__dirname, 'src/renderer/encoder.html'),
          dashboard: resolve(__dirname, 'src/renderer/dashboard.html')
        }
      }
    }
  }
})
