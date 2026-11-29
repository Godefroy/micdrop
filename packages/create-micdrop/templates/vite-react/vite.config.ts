import { micdrop } from '@micdrop/web/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    react(),
    // Ships the Silero model and the ONNX runtime with the app, rather than
    // fetching them from a CDN when a call starts
    // https://micdrop.dev/docs/client/installation#vite-plugin
    micdrop(),
  ],
  server: {
    // The page and the call share one address: Vite hands /call to the
    // Fastify server
    proxy: {
      '/call': { target: 'ws://localhost:3001', ws: true },
    },
  },
  build: {
    outDir: 'dist',
  },
})
