# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/server/audio-filters) | [Basic example](../../examples/basic) | [Demo](../../examples/advanced)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/rnnoise

Noise suppression for the audio of a call, with [RNNoise](https://github.com/xiph/rnnoise) 0.2 compiled to WebAssembly. It runs in Node with no native module and no service to call, and removes the street, the car or the open space around a caller before turn detection and speech to text hear them.

It matters most on a phone line, whose audio reaches the server as it was captured, where a browser would have cleaned it.

## Installation

```bash
npm install @micdrop/rnnoise
```

## Usage

Give each call its own filter, in the `audioFilters` of the server:

```typescript
import { MicdropServer } from '@micdrop/server'
import { RnnoiseFilter, loadRnnoise } from '@micdrop/rnnoise'

// Compiles RNNoise once, when the server starts
await loadRnnoise()

new MicdropServer(transport, {
  turns: { vad: 'silero' },
  audioFilters: [new RnnoiseFilter()],
  agent,
  stt,
  tts,
})
```

The server runs the filters on the audio it receives, before everything else, and destroys them when the call ends.

## On its own

`RnnoiseFilter` only relies on `@micdrop/core`, a small library that runs anywhere, and works without the rest of Micdrop. Feed it mono samples in the range from -1 to 1, at any sample rate:

```typescript
import { RnnoiseFilter, loadRnnoise } from '@micdrop/rnnoise'

await loadRnnoise()
const filter = new RnnoiseFilter()

const clean = filter.process(samples, 16000) // Float32Array, about 20 ms behind
// ...
filter.destroy()
```

RNNoise works on 10 ms frames at 48 kHz: the filter brings the audio there and back, and returns the samples of every frame completed so far, so it can return fewer samples than it was given.

## Options

| Option     | Type                                                | Default                 | Description                                                                                      |
| ---------- | --------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| `strength` | `number`                                            | `1`                     | How much of the denoised audio to keep, from `0` (the audio as received) to `1` (fully denoised) |
| `wasm`     | `WebAssembly.Module`, `ArrayBuffer` or `Uint8Array` | the file of the package | The compiled RNNoise, for a runtime that cannot read it from disk                                |

`filter.voiceProbability` holds how likely the last frame held a voice, from 0 to 1.

## Performance

Measured on an Apple M2 with Node 24:

| Rate   | CPU per second of audio | Delay       |
| ------ | ----------------------- | ----------- |
| 8 kHz  | about 15 ms             | about 22 ms |
| 16 kHz | about 18 ms             | about 22 ms |
| 48 kHz | about 13 ms             | 20 ms       |

Each stream holds about 75 KB, and the 1.4 MB model is loaded once for the whole process.

## The WebAssembly

`wasm/rnnoise.wasm` is built from the RNNoise 0.2 release by `pnpm build:wasm`, with Emscripten in Docker (`scripts/build-wasm.sh`). It is a standalone module with WebAssembly SIMD and no JavaScript glue, which Node 18 and later, Bun, Deno and browsers instantiate.

## License

MIT for this package. RNNoise is under the BSD 3 clause license, copyright Jean-Marc Valin, Xiph.Org Foundation, Mozilla and Amazon, reproduced in `wasm/COPYING`.
