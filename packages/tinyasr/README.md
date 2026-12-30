<div align="center">

# 🖐️🎤 @micdrop/tinyasr

**TinyASR speech to text in your Node process, in 75 languages**

[![npm version](https://img.shields.io/npm/v/@micdrop/tinyasr?color=blue)](https://www.npmjs.com/package/@micdrop/tinyasr)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/tinyasr)](https://www.npmjs.com/package/@micdrop/tinyasr)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/speech-to-text/tinyasr) · [Local models](https://micdrop.dev/docs/local-models) · [Models](https://huggingface.co/TelegramMessenger/TinyASR) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/tinyasr) · [Website](https://micdrop.dev)

</div>

[TinyASR](https://github.com/dkaraush/tinyasr) is the on-device speech recognition of Telegram. `TinyAsrSTT` runs its WebAssembly build on a worker thread of your Node process.

- **Nothing to run next to your server**, with no API key, no native addon and no audio leaving the machine.
- **Around 150 ms for a three second sentence** on a laptop CPU, and 40 to 80 ms for a short answer.
- **75 languages**, in models of 30 to 38 MB holding a few languages each.

## Installation

```bash
npm install @micdrop/server @micdrop/tinyasr
```

The model of the language is downloaded from Hugging Face on first use, into
the cache the Hugging Face libraries share (`~/.cache/huggingface/hub`, or
`HF_HUB_CACHE`). Once there, it loads offline.

## Quick start

```typescript
import { TinyAsrSTT } from '@micdrop/tinyasr'
import { MicdropServer } from '@micdrop/server'

const stt = new TinyAsrSTT({
  language: 'fr',
  keyterms: ['Micdrop', 'Villeurbanne'],
})

// Use with MicdropServer
new MicdropServer(socket, {
  stt,
  // ... other options
})
```

## Options

| Option     | Type       | Default           | Description                                                          |
| ---------- | ---------- | ----------------- | -------------------------------------------------------------------- |
| `language` | `string`   | `'en'`            | Spoken language, a code of the models or a regional one              |
| `model`    | `string`   | From the language | Model to load, such as `'fr-de'`                                     |
| `beam`     | `number`   | `4`               | Beam width of the decoding, `1` is faster and a little less accurate |
| `keyterms` | `string[]` | Optional          | Names of people, places and products to spell right                  |
| `cacheDir` | `string`   | Optional          | Where the model is downloaded                                        |

TinyASR transcribes one language per call and never guesses it. A regional
code such as `pt-BR` or `fr-CA` falls back to its language, and `zh-TW` picks
the Traditional Chinese of the `zh` model.

## Models

| Model               | Languages                                                    |
| ------------------- | ------------------------------------------------------------ |
| `en-ru-uk`          | English, Russian, Ukrainian                                  |
| `en-es-it-pt`       | Spanish, Italian, Portuguese                                 |
| `fr-de`             | French, German                                               |
| `nl-sv-no-da-is-af` | Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans      |
| `pl-cs-sk`          | Polish, Czech, Slovak                                        |
| `bg-sr-hr-bs-sl-mk` | Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian |
| `hu-fi-et`          | Hungarian, Finnish, Estonian                                 |
| `ro-sq`             | Romanian, Albanian                                           |
| `lt-lv`             | Lithuanian, Latvian                                          |
| `el`, `be`          | Greek, Belarusian                                            |
| `tr-az`             | Turkish, Azerbaijani                                         |
| `ar`, `he`, `fa`    | Arabic with 11 dialects, Hebrew, Persian                     |
| `ku`                | Kurdish, Kurmanji and Sorani                                 |
| `hi-mr-ur`          | Hindi, Marathi, Urdu                                         |
| `bn`                | Bengali                                                      |
| `gu-bn-pa-si-or-as` | Gujarati, Punjabi, Sinhala, Odia, Assamese                   |
| `ta-te-kn-ml`       | Tamil, Telugu, Kannada, Malayalam                            |
| `zh`, `yue`         | Chinese, Simplified and Traditional, Cantonese               |
| `ja`, `ko`, `vi`    | Japanese, Korean, Vietnamese                                 |
| `th-lo`, `my`       | Thai, Lao, Burmese                                           |
| `id-ms`, `en-km`    | Indonesian, Malay, Khmer                                     |
| `uz`, `kk-ky`       | Uzbek, Kazakh, Kyrgyz                                        |
| `tt-ba`, `tg`, `tk` | Tatar, Bashkir, Tajik, Turkmen                               |
| `mn`, `ka-hy`, `am` | Mongolian, Georgian, Armenian, Amharic                       |

`TINYASR_MODELS` lists the codes of each model, and `findModel('fr')` gives
the model of a language.

## Accuracy and latency

Measured on 50 sentences of the FLEURS validation set per language, read by
real speakers and 9 to 10 seconds long, on the CPU of a MacBook Pro M2:

| Language | Model              | Word errors | Time per sentence |
| -------- | ------------------ | ----------- | ----------------- |
| French   | TinyASR `fr-de`    | 6.2%        | ~580 ms           |
| French   | Whisper `french`   | 10.6%       | ~1700 ms          |
| French   | Whisper `base`     | 26.2%       | ~680 ms           |
| English  | TinyASR `en-ru-uk` | 7.8%        | ~300 ms           |
| English  | Whisper `small`    | 6.2%        | ~1260 ms          |
| English  | Whisper `base`     | 8.8%        | ~540 ms           |

The time grows with the length of the sentence, where Whisper pays for thirty
seconds of audio whatever is said.

<details>
<summary><b>Use <code>TinyAsrSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { TinyAsrSTT } from '@micdrop/tinyasr'
import { createReadStream } from 'fs'

const stt = new TinyAsrSTT({ language: 'en' })

stt.on('Transcript', (text) => console.log('Transcript:', text))
stt.on('Failed', (chunks) => console.error('Failed:', chunks.length, 'chunks'))

// Audio is raw PCM, 16 bits, 16 kHz, mono
stt.transcribe(createReadStream('speech.pcm'))
```

| Event        | Payload    | Description                                                                                                         |
| ------------ | ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one utterance, in the order the utterances were spoken. The text is empty when it holds no speech. |
| `Failed`     | `Buffer[]` | The utterance could not be transcribed, with its audio chunks.                                                      |

See the [STT interface](https://micdrop.dev/docs/speech-to-text/custom) for the full contract.

</details>

The [local models guide](https://micdrop.dev/docs/local-models) runs a whole call on your machine.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/tinyasr` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT. The package ships the WebAssembly builds of
[tinyasr](https://github.com/dkaraush/tinyasr), and downloads its
[models](https://huggingface.co/TelegramMessenger/TinyASR), both under the
Apache License 2.0.

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
