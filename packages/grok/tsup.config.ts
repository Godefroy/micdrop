import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['./src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  // Shares the Realtime protocol code of the installed @micdrop/openai
  external: ['@micdrop/openai', '@micdrop/server'],
})
