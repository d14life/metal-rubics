import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
const here = dirname(fileURLToPath(import.meta.url))
const three = resolve(here, '..', 'node_modules', 'three')
export default defineConfig({
  root: here,
  resolve: {
    alias: [
      { find: /^three\/examples\/(.*)$/, replacement: resolve(three, 'examples') + '/$1' },
      { find: /^three$/, replacement: resolve(three, 'build', 'three.module.js') }
    ]
  },
  build: {
    lib: { entry: resolve(here, 'entry.js'), name: 'T3D', formats: ['iife'], fileName: () => 'three-bundle.js' },
    outDir: resolve(here, 'out'), emptyOutDir: true, minify: 'oxc', target: 'es2020'
  }
})
