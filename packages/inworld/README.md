<div align="center">

# 🖐️🎤 @micdrop/inworld

**Inworld streaming voices for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/inworld?color=blue)](https://www.npmjs.com/package/@micdrop/inworld)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/inworld)](https://www.npmjs.com/package/@micdrop/inworld)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/inworld) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/inworld) · [Website](https://micdrop.dev)

</div>

`InworldTTS` speaks the answer as your agent writes it, with the voices of the Inworld catalog or your own.

## Installation

```bash
npm install @micdrop/server @micdrop/inworld
```

## Quick start

```typescript
import { InworldTTS } from '@micdrop/inworld'
import { MicdropServer } from '@micdrop/server'

const tts = new InworldTTS({
  apiKey: process.env.INWORLD_API_KEY || '', // Base64 key of the portal
  voiceId: 'Dennis', // Default voice
  modelId: 'inworld-tts-2', // Default, or 'inworld-tts-2-flash'
  sampleRate: 24000, // Default rate
})

new MicdropServer(socket, {
  tts,
  // ... other options
})
```

Each answer gets a context of its own on a single WebSocket, and an
interruption cancels it, so the text left unspoken is not billed.

## Options

| Option              | Type      | Default           | Description                                                                        |
| ------------------- | --------- | ----------------- | ---------------------------------------------------------------------------------- |
| `apiKey`            | `string`  | Required          | Your Inworld API key, in its Basic form                                            |
| `voiceId`           | `string`  | `'Dennis'`        | Voice, such as `Dennis` or `Ashley`, or the id of a custom voice                   |
| `modelId`           | `string`  | `'inworld-tts-2'` | `inworld-tts-2`, `inworld-tts-2-flash`, or a TTS 1.5 model                         |
| `sampleRate`        | `number`  | `24000`           | Rate of the audio, from 8000 to 48000 Hz                                           |
| `language`          | `string`  | `undefined`       | Language of the text, as a BCP-47 code, detected when unset                        |
| `speakingRate`      | `number`  | `1`               | Speed of the voice, from 0.5 to 1.5                                                |
| `deliveryMode`      | `string`  | `'BALANCED'`      | How freely `inworld-tts-2` interprets the text: `STABLE`, `BALANCED` or `CREATIVE` |
| `temperature`       | `number`  | `1`               | Randomness of the voice, from 0 to 2, read by the TTS 1.5 models                   |
| `textNormalization` | `boolean` | `undefined`       | Reads numbers, dates and symbols as they are spoken, left to Inworld when unset    |
| `connectionTimeout` | `number`  | `5000`            | Time to open the connection, in milliseconds                                       |
| `retryDelay`        | `number`  | `1000`            | Delay between two connection attempts, in milliseconds                             |
| `maxRetry`          | `number`  | `3`               | Failed attempts in a row before `Failed`                                           |

## Events

| Event    | Payload    | Description                                              |
| -------- | ---------- | -------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of the voice, PCM 16 bits mono at `sampleRate`.  |
| `Failed` | `string[]` | The synthesis failed, with the text that was not spoken. |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/inworld` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
