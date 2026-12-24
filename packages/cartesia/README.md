<div align="center">

# 🖐️🎤 @micdrop/cartesia

**Cartesia Sonic voices for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/cartesia?color=blue)](https://www.npmjs.com/package/@micdrop/cartesia)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/cartesia)](https://www.npmjs.com/package/@micdrop/cartesia)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/text-to-speech/cartesia) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/cartesia) · [Website](https://micdrop.dev)

</div>

`CartesiaTTS` sends the answer to Cartesia over a WebSocket as your agent writes it, and streams the voice back.

## Installation

```bash
npm install @micdrop/server @micdrop/cartesia
```

## Quick start

```typescript
import { CartesiaTTS } from '@micdrop/cartesia'
import { MicdropServer } from '@micdrop/server'

const tts = new CartesiaTTS({
  apiKey: process.env.CARTESIA_API_KEY || '',
  modelId: 'sonic-3.6', // Cartesia model ID
  voiceId: 'a0e99841-438c-4a64-b679-ae501e7d6091', // Voice ID
  language: 'en', // Optional: specify language
  sampleRate: 24000, // Optional: 48000 by default
  generationConfig: { speed: 1.1 }, // Optional: speed, volume and emotion
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

## Options

| Option              | Type                           | Default  | Description                                                            |
| ------------------- | ------------------------------ | -------- | ---------------------------------------------------------------------- |
| `apiKey`            | `string`                       | Required | Your Cartesia API key                                                  |
| `modelId`           | `string`                       | Required | Cartesia model ID to use, such as `sonic-3.6`                          |
| `voiceId`           | `string`                       | Required | Voice ID for speech synthesis                                          |
| `language`          | `CartesiaLanguage`             | Optional | Language code for speech                                               |
| `generationConfig`  | `CartesiaGenerationConfig`     | Optional | Speed, volume and emotion of the voice, see below                      |
| `speed`             | `'fast' \| 'normal' \| 'slow'` | Optional | Deprecated, Sonic 3 models read `generationConfig.speed`               |
| `sampleRate`        | `CartesiaSampleRate`           | `48000`  | Rate of the audio in Hz: 8000, 16000, 22050, 24000, 44100 or 48000     |
| `connectionTimeout` | `number`                       | `5000`   | Timeout in milliseconds for WebSocket connection                       |
| `retryDelay`        | `number`                       | `1000`   | Delay in milliseconds between reconnection attempts                    |
| `maxRetry`          | `number`                       | `3`      | Number of failed connection attempts in a row before emitting `Failed` |

### Generation config

| Field     | Type              | Range      | Description                                                               |
| --------- | ----------------- | ---------- | ------------------------------------------------------------------------- |
| `speed`   | `number`          | 0.6 to 1.5 | Speech speed, `1` by default                                              |
| `volume`  | `number`          | 0.5 to 2.0 | Volume, `1` by default                                                    |
| `emotion` | `CartesiaEmotion` |            | Emotion the voice leans toward, such as `calm` or `content`, English only |

<details>
<summary><b>Use <code>CartesiaTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { CartesiaTTS } from '@micdrop/cartesia'
import { Readable } from 'stream'

const tts = new CartesiaTTS({
  apiKey: process.env.CARTESIA_API_KEY || '',
  modelId: 'sonic-3.6',
  voiceId: 'a0e99841-438c-4a64-b679-ae501e7d6091',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                                |
| -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the `sampleRate` option, 48 kHz by default), ready to be played. |
| `Failed` | `string[]` | Every reconnection attempt failed, with the text that stayed unspoken. The next utterance connects again.                  |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/cartesia` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
