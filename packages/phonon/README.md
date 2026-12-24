<div align="center">

# 🖐️🎤 @micdrop/phonon

**Gradium Phonon text to speech in your Node process, in 15 languages**

[![npm version](https://img.shields.io/npm/v/@micdrop/phonon?color=blue)](https://www.npmjs.com/package/@micdrop/phonon)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/phonon)](https://www.npmjs.com/package/@micdrop/phonon)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/phonon) · [Local models](https://micdrop.dev/docs/local-models) · [Models](https://huggingface.co/collections/gradium/phonon) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/phonon) · [Website](https://micdrop.dev)

</div>

[Phonon](https://huggingface.co/collections/gradium/phonon) is Gradium's on-device model, built on Kyutai's Pocket TTS. `PhononTTS` runs its WebAssembly build ([`phonon-tts`](https://www.npmjs.com/package/phonon-tts)) on a worker thread of your Node process.

- **Nothing to run next to your server**, with no API key, no native addon and no text leaving the machine.
- **Faster than real time on a single core**, with audio handed over by frames of 80 ms, so the first words come in a fraction of a second.
- **165 voices in 15 languages.**

## Installation

```bash
npm install @micdrop/server @micdrop/phonon
```

The model and the voices are downloaded from Hugging Face on first use, into
the cache the Hugging Face libraries share (`~/.cache/huggingface/hub`, or
`HF_HUB_CACHE`). Once there, they load offline.

## Quick start

```typescript
import { PhononTTS } from '@micdrop/phonon'
import { MicdropServer } from '@micdrop/server'

const tts = new PhononTTS({ voice: 'Easton' })

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Models

Phonon 31M in English is the default, under Apache 2.0. Every other model is
under CC BY-NC 4.0, for non commercial use only: a commercial deployment needs
a license from [Gradium](https://gradium.ai/phonon). Their weights are gated:
accept the terms on the model page, then set `HF_TOKEN` (or the `hfToken`
option) to a token of that account.

| Model                                                                                            | Languages                                    | License      |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------- | ------------ |
| [`hf://gradium/phonon-31m-en`](https://huggingface.co/gradium/phonon-31m-en)                     | English                                      | Apache 2.0   |
| [`hf://gradium/phonon-13.3m-en`](https://huggingface.co/gradium/phonon-13.3m-en)                 | English                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-6.8m-en`](https://huggingface.co/gradium/phonon-6.8m-en)                   | English                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-4.5m-en-9voices`](https://huggingface.co/gradium/phonon-4.5m-en-9voices)   | English, nine built-in voices                | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-en`](https://huggingface.co/gradium/phonon-40m-en)                     | English                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-fr`](https://huggingface.co/gradium/phonon-40m-fr)                     | French                                       | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-de`](https://huggingface.co/gradium/phonon-40m-de)                     | German                                       | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-es`](https://huggingface.co/gradium/phonon-40m-es)                     | Spanish                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-pt`](https://huggingface.co/gradium/phonon-40m-pt)                     | Portuguese                                   | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-it`](https://huggingface.co/gradium/phonon-40m-it)                     | Italian                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-nl`](https://huggingface.co/gradium/phonon-40m-nl)                     | Dutch                                        | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-pl`](https://huggingface.co/gradium/phonon-40m-pl)                     | Polish                                       | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-sv`](https://huggingface.co/gradium/phonon-40m-sv)                     | Swedish                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-no`](https://huggingface.co/gradium/phonon-40m-no)                     | Norwegian                                    | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-fi`](https://huggingface.co/gradium/phonon-40m-fi)                     | Finnish                                      | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-ar`](https://huggingface.co/gradium/phonon-40m-ar)                     | Arabic                                       | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-hi`](https://huggingface.co/gradium/phonon-40m-hi)                     | Hindi                                        | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-ja`](https://huggingface.co/gradium/phonon-40m-ja)                     | Japanese                                     | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-ko`](https://huggingface.co/gradium/phonon-40m-ko)                     | Korean                                       | CC BY-NC 4.0 |
| [`hf://gradium/phonon-40m-multilingual`](https://huggingface.co/gradium/phonon-40m-multilingual) | English, French, German, Spanish, Portuguese | CC BY-NC 4.0 |

`phononModelForLanguage` returns the model of one language, Phonon 31M for
English and the 40M model of that language otherwise:

```typescript
import { phononModelForLanguage, PhononTTS } from '@micdrop/phonon'

const tts = new PhononTTS({
  model: phononModelForLanguage('fr').model,
  voice: 'Noémie',
})
```

`model` also takes `hf://owner/name@revision`, to pin a commit, or the path
to a folder laid out as these repos are.

## Voices

The 165 voices of [gradium/phonon-voices](https://huggingface.co/gradium/phonon-voices)
work with every model but Phonon 4.5M, in each of the 15 languages: English
(US and UK, plus character voices), French, German, Spanish (Spain and
Mexico), Portuguese (Brazil), Italian, Dutch, Polish, Swedish, Norwegian,
Finnish, Arabic, Hindi, Japanese and Korean. Pick one by name or id, and
listen to them on that page. `PHONON_VOICES` lists them with their language,
locale and gender.

A voice also reads the text in its own language when `language` is left out,
so `voice: 'Noémie'` normalizes numbers the French way. Pair it with a model
that speaks that language.

Left out, the voice is the model's own (`default-voice.safetensors`). A path to
a `.safetensors` voice file works too, such as one made with the `create_voice`
tool of the [runtime](https://github.com/gradium-ai/xn-ptts).

Phonon 4.5M takes no voice file. Leave `voice` out and it speaks Tilly, or
pick another of its nine voices with the `voice_name` its
[model page](https://huggingface.co/gradium/phonon-4.5m-en-9voices) lists:
`conditions: { voice_name: '4SZHfMpw-p46Ywgs.ba7a5a45@300' }` for Harper.

## Options

| Option        | Default                | Description                                                                                   |
| ------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| `model`       | Phonon 31M, in English | A Hugging Face repo, `hf://owner/name[@revision]`, or the path to a model folder.             |
| `voice`       | the model's own        | A catalog voice by name or id, a voice of the model folder, or the path to a `.safetensors`.  |
| `language`    | the voice's, else `en` | How numbers and symbols are read: one of the 15 language codes, `none` or a locale (`fr-FR`). |
| `rewrites`    | `default`              | Word rewrites on the text: `default` (numbers, currency, emails, urls), `all` or `none`.      |
| `conditions`  |                        | Values for the conditioners of the model's `config.json`, such as `{ padding_bonus: 0.5 }`.   |
| `temperature` | `0.3`                  | Sampling temperature.                                                                         |
| `seed`        | random                 | Sampling seed, so the same sentence comes out the same way.                                   |
| `quant`       | `q8`                   | Weight precision of the flow transformer, `q8` or `f32`.                                      |
| `hfToken`     | `HF_TOKEN`             | Hugging Face token, for the gated models.                                                     |
| `cacheDir`    | `HF_HUB_CACHE`         | Hugging Face cache folder, `~/.cache/huggingface/hub` when unset.                             |
| `warmup`      | `true`                 | Synthesizes one word at startup, so the first sentence of the call starts sooner.             |

The language codes are `en`, `fr`, `de`, `es`, `pt`, `it`, `nl`, `pl`, `sv`,
`no`, `fi`, `ar`, `hi`, `ja` and `ko`. The word rewrites read the first five
only. The language picks the normalization rules only. The model decides which
languages sound right, and a warning says so when the two disagree.

Every call with the same model, language and precision shares one worker,
which generates the sentences one after the other.

<details>
<summary><b>Use <code>PhononTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { PhononTTS } from '@micdrop/phonon'
import { Readable } from 'stream'

const tts = new PhononTTS({ voice: 'Easton' })

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                   |
| -------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the rate of the model, 24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis failed, with the text that stayed unspoken.                                                         |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/phonon` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT. The Phonon runtime is dual licensed MIT and Apache 2.0. Phonon 31M and
the voices are under Apache 2.0. Every other model is under CC BY-NC 4.0, for
non commercial use only, and Gradium licenses them for a commercial
deployment on request.

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
