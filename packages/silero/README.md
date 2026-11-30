# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/client/vad)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/silero

The [Silero](https://github.com/snakers4/silero-vad) voice activity detector on the ONNX runtime of each platform. It hears the difference between a voice and a noise, where the volume VAD only hears how loud the room is.

The detector itself lives in `@micdrop/core` and runs the same everywhere. Each entry of this package loads the model on one runtime and hands it to every `vad: 'silero'` of the app, so the runtime only enters an app that imports it.

| Platform | Entry | Runtime to install |
| --- | --- | --- |
| Browser | `@micdrop/silero/web` | `onnxruntime-web` |
| Node server | `@micdrop/silero/node` | `onnxruntime-node` |
| React Native | `@micdrop/silero/react-native` | `onnxruntime-react-native` |

In an app, `@micdrop/web/silero` and `@micdrop/react-native/silero` load the same entries and come with their runtime, so you rarely install this package there.

## On a server

```bash
npm install @micdrop/silero onnxruntime-node
```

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

## License

MIT
