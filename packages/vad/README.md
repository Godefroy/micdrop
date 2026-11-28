# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/server/vad)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/vad

Voice activity detection and turn taking, shared by the Micdrop client and server. The browser runs it on its microphone, the server on the audio of a phone line or of a client that streams its whole microphone, and a turn starts and ends at the same place on both sides.

You rarely install it yourself: `@micdrop/client` re-exports all of it, and `@micdrop/server` depends on it. Install it on a server to run Silero there.

```bash
npm install @micdrop/vad onnxruntime-node
```

## What lives here

- `VolumeVAD`, `SileroVAD`, `MultipleVAD`: voice activity detection, the same on every platform
- `MicRecorder`: the reserve of audio that keeps the first syllable, the chunking at 16 kHz, the wiring to the VAD and to a turn detector, and a streaming mode for when someone else finds the turns
- `AudioInput`: a source of samples fed by hand, to run all of the above on audio that comes from anywhere
- `VolumeMeter`, `LevelTracker`: the level the volume VAD and the level meters read
- PCM helpers, and the storage of the settings that outlive a call

## Silero on a server

```typescript
import { MicdropServer } from '@micdrop/server'
import '@micdrop/vad/node'

new MicdropServer(transport, { vad: 'silero', agent, stt, tts })
```

`@micdrop/vad/node` loads the Silero model on onnxruntime-node, one copy for every call of the process. `setSileroOptions({ model: './silero_vad_v5.onnx' })` serves it from your disk, and `preloadSilero()` loads it before the first call.

## Turns on any audio

```typescript
import { AudioInput, MicRecorder } from '@micdrop/vad'
import '@micdrop/vad/node'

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
