<div align="center">

# 🖐️🎤 @micdrop/deepgram

**Deepgram Nova-3, Flux and Aura-2 for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/deepgram?color=blue)](https://www.npmjs.com/package/@micdrop/deepgram)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/deepgram)](https://www.npmjs.com/package/@micdrop/deepgram)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Speech to text](https://micdrop.dev/docs/speech-to-text/deepgram) · [Text to speech](https://micdrop.dev/docs/text-to-speech/deepgram) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/deepgram) · [Website](https://micdrop.dev)

</div>

| Class                                          | Role                                                                  | Default model      |
| ---------------------------------------------- | --------------------------------------------------------------------- | ------------------ |
| [`DeepgramSTT`](#speech-to-text-with-nova-3)   | Transcribes the user with Nova-3 and the other models of `/v1/listen` | `nova-3`           |
| [`DeepgramFluxSTT`](#speech-to-text-with-flux) | Transcribes the user with Flux, the conversational model              | `flux-general-en`  |
| [`DeepgramTTS`](#text-to-speech)               | Speaks the answers with the Aura-2 voices                             | `aura-2-thalia-en` |

## Installation

```bash
npm install @micdrop/server @micdrop/deepgram
```

## Quick start

```typescript
import { DeepgramSTT, DeepgramTTS } from '@micdrop/deepgram'
import { MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  stt: new DeepgramSTT({
    apiKey: process.env.DEEPGRAM_API_KEY || '',
    model: 'nova-3',
    language: 'en',
    keyterms: ['Micdrop'],
  }),
  agent,
  tts: new DeepgramTTS({
    apiKey: process.env.DEEPGRAM_API_KEY || '',
    voice: 'aura-2-thalia-en',
  }),
})
```

## Speech to text with Nova-3

| Option                 | Type                           | Default    | Description                                                                                       |
| ---------------------- | ------------------------------ | ---------- | ------------------------------------------------------------------------------------------------- |
| `apiKey`               | `string`                       | Required   | Your Deepgram API key                                                                             |
| `model`                | `string`                       | `'nova-3'` | Model of the `/v1/listen` endpoint, such as `nova-3`, `nova-3-medical` or `nova-2-phonecall`      |
| `language`             | `string`                       | `'en'`     | Language spoken, such as `fr` or `en-US`, or `multi` for Nova-3 multilingual                      |
| `keyterms`             | `string[]`                     | Optional   | Words and names to recognize better. Nova-3 reads them as key terms, the older models as keywords |
| `smartFormat`          | `boolean`                      | `true`     | Formats dates, numbers, amounts, emails and the like                                              |
| `punctuate`            | `boolean`                      | `true`     | Adds punctuation and capitals                                                                     |
| `numerals`             | `boolean`                      | Optional   | Writes numbers as digits                                                                          |
| `fillerWords`          | `boolean`                      | Optional   | Keeps the hesitations, such as "uh" and "um"                                                      |
| `profanityFilter`      | `boolean`                      | Optional   | Masks profanity                                                                                   |
| `redact`               | `string \| string[]`           | Optional   | Hides sensitive data, such as `pci`, `ssn` or `numbers`                                           |
| `mipOptOut`            | `boolean`                      | Optional   | Opts out of the Deepgram Model Improvement Program                                                |
| `tag`                  | `string \| string[]`           | Optional   | Labels the requests in the Deepgram console                                                       |
| `params`               | `Record<string, ...>`          | Optional   | Any other query parameter of the endpoint, sent as is                                             |
| `onPartial`            | `(transcript: string) => void` | Optional   | Receives the transcript of the turn under way as it grows, from the interim results               |
| `apiUrl`               | `string`                       | Deepgram   | Address of a dedicated or self-hosted deployment, `wss://api.deepgram.com` by default             |
| `transcriptionTimeout` | `number`                       | `4000`     | Milliseconds a turn waits for its last words once it ended                                        |
| `connectionTimeout`    | `number`                       | `5000`     | Milliseconds a connection attempt may take                                                        |
| `retryDelay`           | `number`                       | `1000`     | Milliseconds between two connection attempts                                                      |
| `maxRetry`             | `number`                       | `3`        | Failed attempts in a row before `Failed`                                                          |

## Speech to text with Flux

```typescript
import { DeepgramFluxSTT } from '@micdrop/deepgram'

const stt = new DeepgramFluxSTT({
  apiKey: process.env.DEEPGRAM_API_KEY || '',
  model: 'flux-general-en',
})
```

| Option                 | Type                           | Default             | Description                                                                          |
| ---------------------- | ------------------------------ | ------------------- | ------------------------------------------------------------------------------------ |
| `apiKey`               | `string`                       | Required            | Your Deepgram API key                                                                |
| `model`                | `string`                       | `'flux-general-en'` | `flux-general-en` or `flux-general-multi`                                            |
| `languageHints`        | `string[]`                     | Optional            | Languages to expect, for `flux-general-multi` only                                   |
| `keyterms`             | `string[]`                     | Optional            | Words and names to recognize better, up to 100                                       |
| `eotThreshold`         | `number`                       | `1`                 | Confidence Flux needs to end a turn on its own, from 0.5 to 1. At 1, Micdrop decides |
| `eotTimeoutMs`         | `number`                       | `5000`              | Silence after which Flux ends a turn whatever its confidence, from 500 to 60000 ms   |
| `numerals`             | `boolean`                      | Optional            | Writes numbers as digits                                                             |
| `profanityFilter`      | `boolean`                      | Optional            | Masks profanity                                                                      |
| `redact`               | `string`                       | Optional            | `numbers` or `aggressive_numbers`                                                    |
| `mipOptOut`            | `boolean`                      | Optional            | Opts out of the Deepgram Model Improvement Program                                   |
| `tag`                  | `string \| string[]`           | Optional            | Labels the requests in the Deepgram console                                          |
| `params`               | `Record<string, ...>`          | Optional            | Any other query parameter of the endpoint, sent as is                                |
| `onPartial`            | `(transcript: string) => void` | Optional            | Receives the transcript of the turn under way, from the updates of Flux              |
| `apiUrl`               | `string`                       | Deepgram            | Address of a dedicated or self-hosted deployment                                     |
| `transcriptionTimeout` | `number`                       | `4000`              | Milliseconds a turn waits for its last words once it ended                           |
| `connectionTimeout`    | `number`                       | `5000`              | Milliseconds a connection attempt may take                                           |
| `retryDelay`           | `number`                       | `1000`              | Milliseconds between two connection attempts                                         |
| `maxRetry`             | `number`                       | `3`                 | Failed attempts in a row before `Failed`                                             |

## Text to speech

| Option              | Type                  | Default              | Description                                                                           |
| ------------------- | --------------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `apiKey`            | `string`              | Required             | Your Deepgram API key                                                                 |
| `voice`             | `string`              | `'aura-2-thalia-en'` | Aura model of the voice                                                               |
| `sampleRate`        | `number`              | `24000`              | Rate of the audio in Hz: 8000, 16000, 24000, 32000 or 48000                           |
| `speed`             | `number`              | `1`                  | Speed of the voice, from 0.7 to 1.5                                                   |
| `flushChars`        | `number`              | `200`                | Characters gathered before they are spoken, once the first sentence was               |
| `mipOptOut`         | `boolean`             | Optional             | Opts out of the Deepgram Model Improvement Program                                    |
| `params`            | `Record<string, ...>` | Optional             | Any other query parameter of the endpoint, sent as is                                 |
| `apiUrl`            | `string`              | Deepgram             | Address of a dedicated or self-hosted deployment, `wss://api.deepgram.com` by default |
| `connectionTimeout` | `number`              | `5000`               | Milliseconds a connection attempt may take                                            |
| `retryDelay`        | `number`              | `1000`               | Milliseconds between two connection attempts                                          |
| `maxRetry`          | `number`              | `3`                  | Failed attempts in a row before `Failed`                                              |

## Events

| Event        | Class          | Payload                  | Description                                                                 |
| ------------ | -------------- | ------------------------ | --------------------------------------------------------------------------- |
| `Transcript` | Speech to text | `string`                 | Transcription of one turn, empty when nothing was recognized                |
| `Audio`      | Text to speech | `Buffer`                 | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate`                    |
| `Failed`     | Both           | `Buffer[]` or `string[]` | Every attempt failed, with the audio left pending or the text left unspoken |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/deepgram` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
