<div align="center">

# 🖐️🎤 @micdrop/silero

**The Silero voice activity detector, in the browser, on a phone and in Node**

[![npm version](https://img.shields.io/npm/v/@micdrop/silero?color=blue)](https://www.npmjs.com/package/@micdrop/silero)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/silero)](https://www.npmjs.com/package/@micdrop/silero)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/client/vad) · [On a server](https://micdrop.dev/docs/server/vad) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/silero) · [Website](https://micdrop.dev)

</div>

[Silero](https://github.com/snakers4/silero-vad) hears the difference between a voice and a noise, where a volume detector only hears how loud the room is.

The detector itself lives in [`@micdrop/core`](https://github.com/Godefroy/micdrop/tree/main/packages/core) and runs the same everywhere. Each entry of this package loads the model on one runtime and hands it to every `vad: 'silero'` of the app, so the runtime only enters an app that imports it.

## Installation

| Platform     | Import                         | Install                                                      |
| ------------ | ------------------------------ | ------------------------------------------------------------ |
| Browser      | `@micdrop/web/silero`          | `npm install @micdrop/web onnxruntime-web`                   |
| React Native | `@micdrop/react-native/silero` | `npm install @micdrop/react-native onnxruntime-react-native` |
| Node server  | `@micdrop/silero/node`         | `npm install @micdrop/silero onnxruntime-node`               |

Outside `@micdrop/web` and `@micdrop/react-native`, the entries are `@micdrop/silero/web` and `@micdrop/silero/react-native`. On a phone, the runtime takes a [small patch](https://github.com/Godefroy/micdrop/tree/main/packages/react-native#silero).

## On a server

```typescript
import { MicdropServer } from '@micdrop/server'
import { preloadSilero, setSileroOptions } from '@micdrop/silero/node'

setSileroOptions({ model: './silero_vad_v5.onnx' }) // optional, fetched otherwise
await preloadSilero() // optional, so the first call does not wait for it

new MicdropServer(transport, { turns: { vad: 'silero' }, agent, stt, tts })
```

Every call of the process shares one session of the model, and each keeps its own memory of the audio it heard.

## In a browser

```typescript
import { setSileroOptions } from '@micdrop/silero/web'

setSileroOptions({ model: '/silero_vad_v5.onnx', wasmPath: '/ort/' }) // optional
```

The `@micdrop/web/vite` plugin bundles the model and the runtime files with the app instead of fetching them from a CDN.

## Tuning

`SileroVAD` takes its thresholds as options, in place of the `'silero'` shorthand. [`@micdrop/core`](https://github.com/Godefroy/micdrop/tree/main/packages/core#tune-the-voice-detection) lists them with their defaults.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
