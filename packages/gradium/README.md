<div align="center">

# 🖐️🎤 @micdrop/gradium

**Gradium speech to text and text to speech for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/gradium?color=blue)](https://www.npmjs.com/package/@micdrop/gradium)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/gradium)](https://www.npmjs.com/package/@micdrop/gradium)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Speech to text](https://micdrop.dev/docs/speech-to-text/gradium) · [Text to speech](https://micdrop.dev/docs/text-to-speech/gradium) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/gradium) · [Website](https://micdrop.dev)

</div>

Real-time transcription and expressive voices from the French lab Gradium, on EU or US endpoints.

## Installation

```bash
npm install @micdrop/server @micdrop/gradium
```

## Quick start

```typescript
import { GradiumSTT, GradiumTTS } from '@micdrop/gradium'
import { MicdropServer } from '@micdrop/server'

const apiKey = process.env.GRADIUM_API_KEY || ''

new MicdropServer(socket, {
  stt: new GradiumSTT({ apiKey, language: 'en' }),
  agent, // Any agent
  tts: new GradiumTTS({ apiKey, voiceId: 'Bla6SbVMczYnOhfK' }),
})
```

## Text to speech

```typescript
import { GradiumTTS } from '@micdrop/gradium'
import { MicdropServer } from '@micdrop/server'

const tts = new GradiumTTS({
  apiKey: process.env.GRADIUM_API_KEY || '',
  voiceId: 'Bla6SbVMczYnOhfK', // Gradium voice ID
  modelName: 'default', // Optional: model name
  sampleRate: 24000, // Optional: 8000, 16000, 24000 or 48000 (default)
  region: 'eu', // Optional: 'eu' or 'us'
  jsonConfig: {
    // Optional: advanced voice settings
    temp: 0.7, // Temperature (0-1.4)
    cfg_coef: 2.0, // Voice similarity (1.0-4.0)
    padding_bonus: 0, // Speed control (-4.0 to 4.0)
  },
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

| Option              | Type                  | Default     | Description                                                            |
| ------------------- | --------------------- | ----------- | ---------------------------------------------------------------------- |
| `apiKey`            | `string`              | Required    | Your Gradium API key                                                   |
| `voiceId`           | `string`              | Required    | Gradium voice ID                                                       |
| `modelName`         | `string`              | `'default'` | Model name to use for speech synthesis                                 |
| `sampleRate`        | `GradiumSampleRate`   | `48000`     | Rate of the audio in Hz: 8000, 16000, 24000 or 48000                   |
| `outputFormat`      | `GradiumOutputFormat` | Optional    | Deprecated, use `sampleRate`                                           |
| `region`            | `'eu' \| 'us'`        | `'eu'`      | API region (EU or US endpoint)                                         |
| `jsonConfig`        | `GradiumJsonConfig`   | Optional    | Advanced voice configuration                                           |
| `connectionTimeout` | `number`              | `5000`      | Timeout in milliseconds for WebSocket connection                       |
| `retryDelay`        | `number`              | `1000`      | Delay in milliseconds between reconnection attempts                    |
| `maxRetry`          | `number`              | `3`         | Number of failed connection attempts in a row before emitting `Failed` |

<details>
<summary><b>Use <code>GradiumTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { GradiumTTS } from '@micdrop/gradium'
import { Readable } from 'stream'

const tts = new GradiumTTS({
  apiKey: process.env.GRADIUM_API_KEY || '',
  voiceId: 'Bla6SbVMczYnOhfK',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                                               |
| -------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the `sampleRate` option, 48 kHz by default), ready to be played.                |
| `Failed` | `string[]` | Gradium refused the request, or every reconnection attempt failed, with the text that stayed unspoken. The next utterance connects again. |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## Speech to text

```typescript
import { GradiumSTT } from '@micdrop/gradium'
import { MicdropServer } from '@micdrop/server'

const stt = new GradiumSTT({
  apiKey: process.env.GRADIUM_API_KEY || '',
  modelName: 'default', // Optional: model name
  inputFormat: 'pcm_16000', // Optional: audio format
  language: 'en', // Optional: language hint
  region: 'eu', // Optional: 'eu' or 'us'
})

// Use with MicdropServer
new MicdropServer(socket, {
  stt,
  // ... other options
})
```

| Option                 | Type                   | Default       | Description                                                                                                               |
| ---------------------- | ---------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`               | `string`               | Required      | Your Gradium API key                                                                                                      |
| `modelName`            | `string`               | `'default'`   | Model name to use for transcription                                                                                       |
| `inputFormat`          | `GradiumInputFormat`   | `'pcm_16000'` | Audio input format of the incoming stream                                                                                 |
| `language`             | `string`               | `'any'`       | Language of the speech, among `en`, `fr`, `de`, `es` and `pt`, or `any` to detect it (shortcut for `jsonConfig.language`) |
| `region`               | `'eu' \| 'us'`         | `'eu'`        | API region (EU or US endpoint)                                                                                            |
| `jsonConfig`           | `GradiumASRJsonConfig` | Optional      | Advanced transcription configuration                                                                                      |
| `connectionTimeout`    | `number`               | `5000`        | Timeout in milliseconds for WebSocket connection                                                                          |
| `transcriptionTimeout` | `number`               | `4000`        | Timeout in milliseconds to wait for the transcript of each utterance                                                      |
| `retryDelay`           | `number`               | `1000`        | Delay in milliseconds between reconnection attempts                                                                       |
| `maxRetry`             | `number`               | `3`           | Number of failed connection attempts in a row before emitting `Failed`                                                    |

<details>
<summary><b>Use <code>GradiumSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { GradiumSTT } from '@micdrop/gradium'
import { createReadStream } from 'fs'

const stt = new GradiumSTT({
  apiKey: process.env.GRADIUM_API_KEY || '',
  language: 'en',
})

stt.on('Transcript', (text) => console.log('Transcript:', text))
stt.on('Failed', (chunks) => console.error('Failed:', chunks.length, 'chunks'))

// Audio is raw PCM, 16 bits, 16 kHz, mono
stt.transcribe(createReadStream('speech.pcm'))
```

| Event        | Payload    | Description                                                                                                                                                |
| ------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one utterance, emitted once per utterance even when the next one starts before it returns. The text is empty when nothing was recognized. |
| `Failed`     | `Buffer[]` | Every reconnection attempt failed, with the audio of the utterances still waiting for their transcript. The next utterance connects again.                 |

See the [STT interface](https://micdrop.dev/docs/speech-to-text/custom) for the full contract.

</details>

To run a Gradium voice on your own machine, see [`@micdrop/phonon`](https://github.com/Godefroy/micdrop/tree/main/packages/phonon).

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/gradium` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
