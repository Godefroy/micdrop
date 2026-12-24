<div align="center">

# 🖐️🎤 @micdrop/core

**Turn taking, voice detection and the protocol of a voice call, on any JavaScript runtime**

[![npm version](https://img.shields.io/npm/v/@micdrop/core?color=blue)](https://www.npmjs.com/package/@micdrop/core)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/core)](https://www.npmjs.com/package/@micdrop/core)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Protocol](https://micdrop.dev/docs/server/protocol) · [Voice detection](https://micdrop.dev/docs/client/vad) · [Logging](https://micdrop.dev/docs/server/logging) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/core) · [Website](https://micdrop.dev)

</div>

`@micdrop/core` works out when someone starts and stops speaking, from any audio source. It holds everything [`@micdrop/client`](https://github.com/Godefroy/micdrop/tree/main/packages/client) and [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) share: turn taking, voice activity detection, audio filters, the logger and the protocol between the two. A turn starts and ends at the same place whether the browser finds it on its microphone or the server finds it on a phone line.

It runs in the browser, in React Native, in Node and on Cloudflare Workers. It imports nothing from Node, has a single small dependency and stays under 50 kB minified.

## Installation

Both sides of Micdrop already include it, and `@micdrop/web` re-exports all of it. Install it on its own to detect speech or handle audio outside a call:

```bash
npm install @micdrop/core
```

## Find the turns in any audio

Feed samples from a file, a socket or a phone line, and get the speech back in 16 kHz chunks, first syllable included.

```typescript
import { AudioInput, MicRecorder } from '@micdrop/core'

const input = new AudioInput()
const recorder = new MicRecorder('volume')

recorder.on('StartSpeaking', () => console.log('Speaking'))
recorder.on('Chunk', (pcm) => send(pcm)) // PCM16 at 16 kHz, speech only
recorder.on('StopSpeaking', () => console.log('Done'))

await recorder.start(input)

input.pushPcm16(samples, 8000) // Whatever the rate
```

`new MicRecorder('silero')` runs the [Silero](https://github.com/Godefroy/micdrop/tree/main/packages/silero) model instead, once you import the entry of your platform, such as `@micdrop/silero/node`. A `TurnDetector` as second argument, [`SmartTurn`](https://github.com/Godefroy/micdrop/tree/main/packages/smart-turn) for instance, keeps the turn open through a hesitation.

## Tune the voice detection

```typescript
import { SileroVAD, VolumeVAD } from '@micdrop/core'

await Micdrop.start({
  url: 'wss://example.com/call',
  vad: [
    new VolumeVAD({ threshold: -45 }),
    new SileroVAD({ redemptionFrames: 12 }),
  ],
})
```

| Detector    | Option                    | Default | Description                                           |
| ----------- | ------------------------- | ------- | ----------------------------------------------------- |
| `VolumeVAD` | `threshold`               | `-55`   | Level above which audio counts as speech, in decibels |
| `VolumeVAD` | `history`                 | `5`     | Recent samples kept to decide                         |
| `SileroVAD` | `positiveSpeechThreshold` | `0.18`  | Probability above which a window counts as speech     |
| `SileroVAD` | `negativeSpeechThreshold` | `0.11`  | Probability below which it counts as silence          |
| `SileroVAD` | `minSpeechFrames`         | `4`     | Windows of speech, 32 ms each, that confirm a turn    |
| `SileroVAD` | `redemptionFrames`        | `8`     | Windows of silence tolerated inside a turn            |

`MultipleVAD` combines several detectors, which is what an array does. Extend `VAD` to write your own.

## Filter the audio

An `AudioFilter` receives mono samples and returns them transformed. [`RnnoiseFilter`](https://github.com/Godefroy/micdrop/tree/main/packages/rnnoise) is one, and so is any object with this shape:

```typescript
import type { AudioFilter } from '@micdrop/core'

const gain: AudioFilter = {
  process: (frames) => frames.map((sample) => sample * 2),
}
```

Pass filters to `audioFilters` on the server, or run them on any audio with `AudioFilterChain`.

## Speak the protocol

Write a client in another environment, or a test, with the encoders of the real one:

```typescript
import { decodeServerMessage, encodeClientMessage } from '@micdrop/core'

socket.send(encodeClientMessage({ type: 'StartSpeaking' }))

const message = decodeServerMessage(text)
if (message?.type === 'Message') console.log(message.message)
```

[The protocol page](https://micdrop.dev/docs/server/protocol) describes every frame.

## Exports

| Export                                                                                                        | What it is for                                                                                        |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `encodeServerMessage`, `decodeServerMessage`, `encodeClientMessage`, `decodeClientMessage`                    | The text format of the protocol                                                                       |
| `MicdropConversation`, `MicdropToolCall`, `MicdropClassification`, `MicdropTurnMetrics`, `MicdropCallSummary` | The types of a call                                                                                   |
| `MicRecorder`, `AudioInput`                                                                                   | Turn taking, on any source of audio                                                                   |
| `VAD`, `VolumeVAD`, `SileroVAD`, `MultipleVAD`                                                                | Voice activity detection                                                                              |
| `TurnDetector`                                                                                                | The interface of a semantic turn detector                                                             |
| `AudioFilter`, `AudioFilterChain`                                                                             | Filters on the audio                                                                                  |
| `Resampler`, `resample`, `floatToPcm16`, `pcm16ToFloat`                                                       | Audio conversion                                                                                      |
| `VolumeMeter`, `getVolume`                                                                                    | Levels, in decibels                                                                                   |
| `Logger`, `toLogger`, `setDefaultLogger`                                                                      | [Leveled logs](https://micdrop.dev/docs/server/logging), with adapters for pino, winston or `console` |
| `setMicdropStorage`                                                                                           | Where the settings that outlive a call are kept                                                       |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
