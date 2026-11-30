import { defineConfig } from 'vite'

// Builds the page of the call into dist/, which the Worker serves as assets
export default defineConfig({
  build: { outDir: 'dist', emptyOutDir: true },
})
