<div align="center">

# 🖐️🎤 @micdrop/neutts

**NeuTTS Mini 1 text to speech in your Node process, in nine languages, with voice cloning**

[![npm version](https://img.shields.io/npm/v/@micdrop/neutts?color=blue)](https://www.npmjs.com/package/@micdrop/neutts)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/neutts)](https://www.npmjs.com/package/@micdrop/neutts)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/neutts) · [Local models](https://micdrop.dev/docs/local-models) · [Model](https://huggingface.co/neuphonic/neutts-mini-1) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/neutts) · [Website](https://micdrop.dev)

</div>

[NeuTTS Mini 1](https://github.com/neuphonic/neutts) is a 37 million parameter model from Neuphonic, built for the CPU. `NeuTTS` runs its native library on a worker thread of your Node process.

- **Nothing to run next to your server**, with no API key, no Python and no text leaving the machine.
- **First audio in 30 to 65 ms** on a MacBook Pro M2, streamed while the rest is generated.
- **Nine languages**: English, French, German, Spanish, Portuguese, Italian, Korean, Chinese and Japanese, with numbers, dates and prices read in full.
- **Voice cloning** from a few seconds of audio, on your machine.

> The model is free for commercial use under 1 million US dollars of annual revenue. See [License](#license).

## Installation

```bash
npm install @micdrop/server @micdrop/neutts
```

The model is gated on Hugging Face. Accept its terms on the [model page](https://huggingface.co/neuphonic/neutts-mini-1), then set `HF_TOKEN` (or the `hfToken` option) to a token of that account with read access.

On first use, the package downloads the model (80 MB) from Hugging Face and the NeuTTS runtime of your platform (12 MB) from PyPI, at pinned versions. Once in the cache, they load offline.

| Platform | Needs                                                                      |
| -------- | -------------------------------------------------------------------------- |
| macOS    | Apple silicon, macOS 13 or later                                           |
| Linux    | x64 with AVX2, or arm64 from Armv8.2 (Graviton2), with glibc 2.28 or later |
| Windows  | x64 with AVX2                                                              |

Alpine Linux has no glibc: use a Debian based image such as `node:24-slim`.

## Quick start

```typescript
import { NeuTTS } from '@micdrop/neutts'
import { MicdropServer } from '@micdrop/server'

const tts = new NeuTTS({ voice: 'camille' })

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Voices

A voice speaks the language it was recorded in, which is also the language the text is read as. Left out, `voice` is the first voice of `language`. `NEUTTS_VOICES` lists them, and so does `NeuTTS.listVoices()`.

| Language   | Female             | Male               |
| ---------- | ------------------ | ------------------ |
| English    | `nora`             | `arthur` (British) |
| French     | `camille`, `elise` | `louis`            |
| German     | `lena`             | `jonas`            |
| Spanish    | `valeria`          | `javier`           |
| Portuguese | `sofia`            | `rafael`           |
| Italian    | `giulia`           | `luca`             |
| Korean     | `minji`            | `junho`            |
| Chinese    | `lin`              | `wei`, `jun`       |
| Japanese   | `haruka`           | `ren`              |

### Cloning a voice

Pass a wav file of one person speaking and every word it says. Five to eight seconds without noise work best, twenty are the most.

```typescript
const tts = new NeuTTS({
  language: 'fr',
  voice: {
    path: './voices/claire.wav',
    transcript: 'Every word said in the recording, in its language.',
  },
})
```

The voice encoder (50 MB) is downloaded the first time. The voice is then kept in `~/.cache/micdrop/neutts/voices`, so the same recording is encoded once. A warning in the logs says when the recording could make a better voice. Get the speaker's consent before cloning their voice.

## Options

| Option       | Default                | Description                                                                      |
| ------------ | ---------------------- | -------------------------------------------------------------------------------- |
| `voice`      | The language's first   | A stock voice by name, or a recording to clone, `{ path, transcript, language }` |
| `language`   | The voice's, else `en` | One of the nine language codes, `en-GB`, or a locale such as `fr-FR`             |
| `seed`       | Random                 | Sampling seed, so the same sentence comes out the same way                       |
| `threads`    | Chosen by the runtime  | CPU threads                                                                      |
| `hfToken`    | `HF_TOKEN`             | Hugging Face token of an account that accepted the terms                         |
| `cacheDir`   | `HF_HUB_CACHE`         | Hugging Face cache folder, `~/.cache/huggingface/hub` when unset                 |
| `modelDir`   | Optional               | Folder holding the model files, instead of downloading them                      |
| `runtimeDir` | Optional               | Folder holding the NeuTTS runtime, instead of downloading it                     |
| `warmup`     | `true`                 | Speaks one word at startup, so the first sentence of the call starts sooner      |

Japanese downloads a dictionary of 107 MB on top of the model. Every call shares one worker, which generates the sentences one after the other.

<details>
<summary><b>Use <code>NeuTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { NeuTTS } from '@micdrop/neutts'
import { Readable } from 'stream'

const tts = new NeuTTS({ voice: 'arthur' })

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                            |
| -------- | ---------- | -------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis failed, with the text that stayed unspoken.                                  |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/neutts` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

This package is MIT. The NeuTTS model and runtime it downloads are under the [NeuTTS Open License 1.1](https://github.com/neuphonic/neutts/blob/main/LICENSE): commercial use is free under 1 million US dollars of annual revenue, counting the companies under common control, and needs a license from [Neuphonic](https://www.neuphonic.com) from there on. The stock voices come from recordings under CC BY 4.0, [to be credited](https://github.com/neuphonic/neutts/blob/main/neutts/voices/VOICES.md).

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
