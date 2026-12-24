<div align="center">

# 🖐️🎤 @micdrop/speechmatics

**Speechmatics real-time speech to text for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/speechmatics?color=blue)](https://www.npmjs.com/package/@micdrop/speechmatics)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/speechmatics)](https://www.npmjs.com/package/@micdrop/speechmatics)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/speech-to-text/speechmatics) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/speechmatics) · [Website](https://micdrop.dev)

</div>

`SpeechmaticsSTT` transcribes the user on the EU, US or Australian endpoints of Speechmatics, or on a container you host.

## Installation

```bash
npm install @micdrop/server @micdrop/speechmatics
```

## Quick start

```typescript
import { SpeechmaticsSTT } from '@micdrop/speechmatics'
import { MicdropServer } from '@micdrop/server'

const stt = new SpeechmaticsSTT({
  apiKey: process.env.SPEECHMATICS_API_KEY || '',
  language: 'fr', // Default: 'en'
  region: 'eu', // Default: 'eu', or 'us', 'au', 'global'
  model: 'enhanced', // Default: 'enhanced', or 'standard', 'melia-1', 'oak-1'
})

new MicdropServer(socket, {
  stt,
  // ... other options
})
```

Each utterance ends with `ForceEndOfUtterance`, so its transcript comes as soon
as the Micdrop turn closes, without waiting for a silence on the Speechmatics
side.

## Options

| Option                 | Type                                           | Default      | Description                                                 |
| ---------------------- | ---------------------------------------------- | ------------ | ----------------------------------------------------------- |
| `apiKey`               | `string`                                       | Required     | Your Speechmatics API key                                   |
| `region`               | `'eu' \| 'us' \| 'au' \| 'global'`             | `'eu'`       | Region of the endpoint                                      |
| `url`                  | `string`                                       | Optional     | Address of a container hosted on your own servers           |
| `language`             | `string`                                       | `'en'`       | Language of the speech, `multi` for Melia and Oak           |
| `model`                | `string`                                       | `'enhanced'` | `standard`, `enhanced`, `melia-1` or `oak-1`                |
| `maxDelay`             | `number`                                       | `0.7`        | Longest delay before a word is final, in seconds            |
| `settings`             | `DeepPartial<SpeechmaticsTranscriptionConfig>` | Optional     | Any other field of `transcription_config`, such as `domain` |
| `connectionTimeout`    | `number`                                       | `5000`       | Time to open the session, in milliseconds                   |
| `transcriptionTimeout` | `number`                                       | `4000`       | Time an utterance waits for its transcript once it ended    |
| `retryDelay`           | `number`                                       | `1000`       | Delay between two connection attempts, in milliseconds      |
| `maxRetry`             | `number`                                       | `3`          | Failed attempts in a row before `Failed`                    |

## Events

| Event        | Payload    | Description                                                                  |
| ------------ | ---------- | ---------------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one turn. The text is empty when nothing was recognized.    |
| `Failed`     | `Buffer[]` | Transcription gave up after its retries, with the audio chunks left pending. |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/speechmatics` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
