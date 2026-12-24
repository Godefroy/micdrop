<div align="center">

# 🖐️🎤 @micdrop/piper

**Piper text to speech on your machine, in around forty languages**

[![npm version](https://img.shields.io/npm/v/@micdrop/piper?color=blue)](https://www.npmjs.com/package/@micdrop/piper)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/piper)](https://www.npmjs.com/package/@micdrop/piper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/piper) · [Local models](https://micdrop.dev/docs/local-models) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/piper) · [Website](https://micdrop.dev)

</div>

Piper voices are small VITS models covering around forty languages, French included, which makes this the option to reach for outside English. `PiperTTS` drives the Piper binary as a subprocess, so no text leaves the machine.

## Installation

Install the package:

```bash
npm install @micdrop/server @micdrop/piper
```

Install the binary:

```bash
pip install piper-tts
```

Download a voice, which comes as a pair of files that have to sit next to each
other:

```bash
mkdir -p voices && cd voices
BASE=https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/siwis/medium
curl -LO $BASE/fr_FR-siwis-medium.onnx
curl -LO $BASE/fr_FR-siwis-medium.onnx.json
```

Piper ships a `download_voices` module, but calling it means finding the exact
interpreter `pip` installed it under, which is rarely the `python3` in your
path. Downloading the two files is shorter and works the same.

## Quick start

```typescript
import { PiperTTS } from '@micdrop/piper'
import { MicdropServer } from '@micdrop/server'

const tts = new PiperTTS({
  modelPath: './voices/fr_FR-siwis-medium.onnx',
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Options

| Option            | Type     | Default             | Description                                         |
| ----------------- | -------- | ------------------- | --------------------------------------------------- |
| `modelPath`       | `string` | Required            | Path to the `.onnx` voice file                      |
| `configPath`      | `string` | `<modelPath>.json`  | Voice configuration                                 |
| `binaryPath`      | `string` | `'piper'` in `PATH` | Piper executable                                    |
| `speaker`         | `number` | Optional            | Speaker index, for voices with several speakers     |
| `lengthScale`     | `number` | Optional            | Duration multiplier, above 1 to slow the voice down |
| `noiseScale`      | `number` | Optional            | Variability of the generated speech                 |
| `noiseWidth`      | `number` | Optional            | Variability of the phoneme durations                |
| `sentenceSilence` | `number` | Optional            | Silence added after each sentence, in seconds       |
| `volume`          | `number` | Optional            | Volume multiplier, 1 keeps the voice's own level    |

<details>
<summary><b>Use <code>PiperTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { PiperTTS } from '@micdrop/piper'
import { Readable } from 'stream'

const tts = new PiperTTS({
  modelPath: './voices/fr_FR-siwis-medium.onnx',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                            |
| -------- | ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the rate of the voice, 16 or 22.05 kHz), ready to be played. |
| `Failed` | `string[]` | The Piper process exited with an error, or the binary cannot be run (reported once). The payload stays empty.          |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

The [local models guide](https://micdrop.dev/docs/local-models) runs a whole call on your machine.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/piper` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
