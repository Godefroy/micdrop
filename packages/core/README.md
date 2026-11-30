# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/core

What the Micdrop client and server share: the protocol between them, the conversation and the metrics of a call, turn taking, voice activity detection, audio filters and the logger. The browser runs turn taking on its microphone, the server on the audio of a phone line or of a client that streams its whole microphone, and a turn starts and ends at the same place on both sides.

It runs in the browser, in React Native, in Node and on Cloudflare Workers. It imports nothing from Node and stays small, so it costs nothing to a web bundle. The ONNX runtimes that run Silero live in [`@micdrop/silero`](../silero), one entry per platform.

You rarely install it yourself: `@micdrop/client` re-exports all of it, and `@micdrop/server` depends on it.

```bash
npm install @micdrop/core
```

## What lives here

- The protocol: the commands and messages of a call, and their text encoding (`encodeServerMessage`, `decodeClientMessage`…)
- The conversation of a call, its tool calls and classifications, and the latency and usage metrics of each turn
- `VolumeVAD`, `SileroVAD`, `MultipleVAD`: voice activity detection, the same on every platform
- `MicRecorder`: the reserve of audio that keeps the first syllable, the chunking at 16 kHz, the wiring to the VAD and to a turn detector, and a streaming mode for when someone else finds the turns
- `AudioInput`: a source of samples fed by hand, to run all of the above on audio that comes from anywhere
- `AudioFilterChain`: the filters the audio goes through before turn taking, noise suppression for instance
- `VolumeMeter`, `LevelTracker`: the level the volume VAD and the level meters read
- `Logger`: levels, call context, and adapters for pino or winston
- PCM helpers, a streaming resampler, and the storage of the settings that outlive a call
- The lazy loading and the single run queue the ONNX models of Micdrop share

## Turns on any audio

```typescript
import { AudioInput, MicRecorder } from '@micdrop/core'
import '@micdrop/silero/node'

const input = new AudioInput()
const recorder = new MicRecorder('silero')
recorder.on('StartSpeaking', () => console.log('Speaking'))
recorder.on('Chunk', (pcm) => send(pcm)) // PCM16 at 16 kHz, speech only
recorder.on('StopSpeaking', () => console.log('Done'))
await recorder.start(input)

input.pushPcm16(samples, 8000) // whatever the rate
```

## License

MIT
