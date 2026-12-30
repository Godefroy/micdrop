import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: ['./src/index.ts'],
    format: ['cjs', 'esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    // dist/index.mjs finds the worker next to itself
    shims: true,
    // The WebAssembly builds of tinyasr, copied to dist/wasm
    publicDir: './assets',
  },
  // The worker runs on its own thread, so it is a file of its own, loaded by
  // path
  {
    entry: ['./src/worker.ts'],
    format: ['esm'],
    splitting: false,
    sourcemap: true,
  },
])
