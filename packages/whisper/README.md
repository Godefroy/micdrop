<div align="center">

# 🖐️🎤 @micdrop/whisper

**Whisper speech to text in your Node process, with no API key**

[![npm version](https://img.shields.io/npm/v/@micdrop/whisper?color=blue)](https://www.npmjs.com/package/@micdrop/whisper)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/whisper)](https://www.npmjs.com/package/@micdrop/whisper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/speech-to-text/whisper) · [Local models](https://micdrop.dev/docs/local-models) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/whisper) · [Website](https://micdrop.dev)

</div>

`WhisperSTT` transcribes the user through Transformers.js and ONNX Runtime, so there is no server to start next to your own and no audio leaving the machine. The weights are downloaded on first use and shared by every call.

## Installation

```bash
npm install @micdrop/server @micdrop/whisper
```

## Quick start

```typescript
import { WhisperSTT } from '@micdrop/whisper'
import { MicdropServer } from '@micdrop/server'

const stt = new WhisperSTT({
  model: 'base', // tiny, base, small, turbo, french, or any ONNX repository
  language: 'en',
})

// Use with MicdropServer
new MicdropServer(socket, {
  stt,
  // ... other options
})
```

## Options

| Option                 | Type                              | Default  | Description                                                 |
| ---------------------- | --------------------------------- | -------- | ----------------------------------------------------------- |
| `model`                | `string`                          | `'base'` | Shorthand or Hugging Face repository holding an ONNX export |
| `language`             | `string`                          | Auto     | Two letter code of the spoken language                      |
| `dtype`                | `string \| Record<string,string>` | `'q8'`   | Weight precision                                            |
| `device`               | `string`                          | `'cpu'`  | Execution provider passed to Transformers.js                |
| `cacheDir`             | `string`                          | Optional | Where the weights are downloaded                            |
| `minDurationMs`        | `number`                          | `250`    | Utterances shorter than this come back as an empty string   |
| `chunkDurationMs`      | `number`                          | `30000`  | Longer utterances are transcribed in overlapping windows    |
| `filterHallucinations` | `boolean`                         | `true`   | Drops sound tags and subtitle credits                       |
| `warmup`               | `boolean`                         | `true`   | Runs one inference on silence at startup                    |

## Picking a model

| Shorthand | Repository                                 | Download in `q8` | Latency on a 3 second sentence |
| --------- | ------------------------------------------ | ---------------- | ------------------------------ |
| `tiny`    | `onnx-community/whisper-tiny`              | ~45 MB           | ~320 ms                        |
| `base`    | `onnx-community/whisper-base`              | ~85 MB           | ~440 ms                        |
| `small`   | `onnx-community/whisper-small`             | ~250 MB          | ~1000 ms                       |
| `turbo`   | `onnx-community/whisper-large-v3-turbo`    | ~850 MB          | ~3800 ms                       |
| `french`  | `onnx-community/whisper-small-cv11-french` | ~390 MB          | ~1100 ms                       |

A checkpoint fine-tuned on one language beats a much heavier generic one. On
French sentences carrying proper nouns, numbers and homophones, the `french`
shorthand makes around 2% word errors where `turbo` makes 17%, at a third of
the latency and a fraction of the download.

```typescript
const stt = new WhisperSTT({ model: 'french', language: 'fr' })
```

<details>
<summary><b>Use <code>WhisperSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { WhisperSTT } from '@micdrop/whisper'
import { createReadStream } from 'fs'

const stt = new WhisperSTT({
  model: 'base',
  language: 'en',
})

stt.on('Transcript', (text) => console.log('Transcript:', text))
stt.on('Failed', (chunks) => console.error('Failed:', chunks.length, 'chunks'))

// Audio is raw PCM, 16 bits, 16 kHz, mono
stt.transcribe(createReadStream('speech.pcm'))
```

| Event        | Payload    | Description                                                                                                             |
| ------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one utterance, in the order the utterances were spoken. The text is empty when nothing was recognized. |
| `Failed`     | `Buffer[]` | Transcription gave up after its retries, with the audio chunks left pending.                                            |

See the [STT interface](https://micdrop.dev/docs/speech-to-text/custom) for the full contract.

</details>

The [local models guide](https://micdrop.dev/docs/local-models) runs a whole call on your machine.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/whisper` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
