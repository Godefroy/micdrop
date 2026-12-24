<div align="center">

# 🖐️🎤 @micdrop/pocket-tts

**Kyutai Pocket TTS in your Node process, with voice cloning**

[![npm version](https://img.shields.io/npm/v/@micdrop/pocket-tts?color=blue)](https://www.npmjs.com/package/@micdrop/pocket-tts)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/pocket-tts)](https://www.npmjs.com/package/@micdrop/pocket-tts)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/pocket-tts) · [Local models](https://micdrop.dev/docs/local-models) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/pocket-tts) · [Website](https://micdrop.dev)

</div>

[Pocket TTS](https://github.com/kyutai-labs/pocket-tts) is a 100 million parameter model from Kyutai, built for the CPU. It clones the voice of a few seconds of reference audio and hands its audio over while it is still generating the rest. `PocketTTS` runs it through the sherpa-onnx addon, with no API key, no Python and no text leaving the machine.

It speaks English. [`@micdrop/piper`](https://github.com/Godefroy/micdrop/tree/main/packages/piper) covers the other languages.

## Installation

Install the package:

```bash
npm install @micdrop/server @micdrop/pocket-tts
```

Download the weights, converted to ONNX by the sherpa-onnx project:

```bash
curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
tar xf sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
rm sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
```

The archive weighs 98 MB and takes 190 MB on disk. A full precision archive,
`sherpa-onnx-pocket-tts-2026-01-26.tar.bz2`, exists next to it and is read the
same way.

## Quick start

```typescript
import { PocketTTS } from '@micdrop/pocket-tts'
import { MicdropServer } from '@micdrop/server'

const tts = new PocketTTS({
  modelDir: './sherpa-onnx-pocket-tts-int8-2026-01-26',
  voice: 'bria', // or the path to a wav of the voice to clone
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Options

| Option            | Type      | Default  | Description                                    |
| ----------------- | --------- | -------- | ---------------------------------------------- |
| `modelDir`        | `string`  | Required | Folder you extracted the archive into          |
| `voice`           | `string`  | `'bria'` | Bundled voice name, or path to a wav to clone  |
| `speed`           | `number`  | `1`      | Speech rate, above 1 to speak faster           |
| `numSteps`        | `number`  | `2`      | Sampling steps per frame                       |
| `referenceLength` | `number`  | `12`     | Seconds of the reference the model builds from |
| `seed`            | `number`  | Optional | Sampling seed, to make a sentence reproducible |
| `numThreads`      | `number`  | `2`      | Threads given to ONNX Runtime                  |
| `provider`        | `string`  | `'cpu'`  | Execution provider passed to ONNX Runtime      |
| `warmup`          | `boolean` | `true`   | Speaks one word at startup                     |

## Voices

The voice comes from a reference recording rather than from a catalog: a few
seconds of someone speaking is enough for the model to answer in that voice.
The archive ships three samples in its `test_wavs` folder, reachable by name
through `BUNDLED_VOICES`, and any wav file works in their place.

```typescript
const tts = new PocketTTS({
  modelDir: './sherpa-onnx-pocket-tts-int8-2026-01-26',
  voice: './voices/my-voice.wav',
})
```

Clone a voice only with the consent of the person it belongs to, which the
[Kyutai license](https://github.com/kyutai-labs/pocket-tts#prohibited-use)
requires.

<details>
<summary><b>Use <code>PocketTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { PocketTTS } from '@micdrop/pocket-tts'
import { Readable } from 'stream'

const tts = new PocketTTS({
  modelDir: './sherpa-onnx-pocket-tts-int8-2026-01-26',
  voice: 'bria',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                   |
| -------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the rate of the model, 24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis gave up after its retries, with the text that stayed unspoken.                                      |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

The [local models guide](https://micdrop.dev/docs/local-models) runs a whole call on your machine.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/pocket-tts` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
