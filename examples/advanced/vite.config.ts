import { micdrop } from '@micdrop/web/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  appType: 'mpa',
  root: 'client',
  plugins: [react(), micdrop()],
  server: {
    // host: '0.0.0.0',
    port: 8080,
    // Another port would be 8081, which belongs to the server of the demo
    strictPort: true,
  },
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
  },
})
