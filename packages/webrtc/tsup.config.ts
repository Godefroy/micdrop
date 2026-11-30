import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['./src/index.ts', './src/react-native.ts', './src/server/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  external: ['react-native-webrtc', 'werift', 'opusscript'],
})
