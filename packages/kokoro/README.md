<div align="center">

# 🖐️🎤 @micdrop/kokoro

**Kokoro text to speech in your Node process, with no API key**

[![npm version](https://img.shields.io/npm/v/@micdrop/kokoro?color=blue)](https://www.npmjs.com/package/@micdrop/kokoro)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/kokoro)](https://www.npmjs.com/package/@micdrop/kokoro)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/kokoro) · [Local models](https://micdrop.dev/docs/local-models) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/kokoro) · [Website](https://micdrop.dev)

</div>

Kokoro is an 82 million parameter model with a quality well above what its size suggests. `KokoroTTS` runs it through Transformers.js and ONNX Runtime, so there is no server to start next to your own and no text leaving the machine.

It speaks English, since `kokoro-js` phonemizes every input with the English rules. [`@micdrop/piper`](https://github.com/Godefroy/micdrop/tree/main/packages/piper) covers the other languages.

## Installation

```bash
npm install @micdrop/server @micdrop/kokoro
```

## Quick start

```typescript
import { KokoroTTS } from '@micdrop/kokoro'
import { MicdropServer } from '@micdrop/server'

const tts = new KokoroTTS({
  voice: 'britishFemale', // or any Kokoro voice id, such as af_heart
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Options

| Option   | Type      | Default                                 | Description                                  |
| -------- | --------- | --------------------------------------- | -------------------------------------------- |
| `model`  | `string`  | `'onnx-community/Kokoro-82M-v1.0-ONNX'` | Repository holding the ONNX export           |
| `voice`  | `string`  | `'americanFemale'`                      | Shorthand or Kokoro voice id                 |
| `speed`  | `number`  | `1`                                     | Speech rate, above 1 to speak faster         |
| `dtype`  | `string`  | `'q8'`                                  | Weight precision                             |
| `device` | `string`  | `'cpu'`                                 | Execution provider passed to Transformers.js |
| `warmup` | `boolean` | `true`                                  | Synthesizes one word at startup              |

The shorthands are `americanFemale`, `americanMale`, `britishFemale` and `britishMale`, and the [documentation](https://micdrop.dev/docs/text-to-speech/kokoro) lists every voice with its grade.

<details>
<summary><b>Use <code>KokoroTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { KokoroTTS } from '@micdrop/kokoro'
import { Readable } from 'stream'

const tts = new KokoroTTS({
  voice: 'britishFemale',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                            |
| -------- | ---------- | -------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis gave up after its retries, with the text that stayed unspoken.               |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

The [local models guide](https://micdrop.dev/docs/local-models) runs a whole call on your machine.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/kokoro` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
