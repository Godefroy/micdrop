<div align="center">

# 🖐️🎤 @micdrop/gladia

**Gladia real-time speech to text for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/gladia?color=blue)](https://www.npmjs.com/package/@micdrop/gladia)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/gladia)](https://www.npmjs.com/package/@micdrop/gladia)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/speech-to-text/gladia) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/gladia) · [Website](https://micdrop.dev)

</div>

`GladiaSTT` streams the voice of the user to a Gladia live session while they speak, and hands the transcript to your agent as soon as the turn ends. When the connection drops, it opens again within its retries.

## Installation

```bash
npm install @micdrop/server @micdrop/gladia
```

## Quick start

```typescript
import { GladiaSTT } from '@micdrop/gladia'
import { MicdropServer } from '@micdrop/server'

const stt = new GladiaSTT({
  apiKey: process.env.GLADIA_API_KEY || '',
})

// Use with MicdropServer
new MicdropServer(socket, {
  stt,
  // ... other options
})
```

## Options

| Option                 | Type                                    | Default  | Description                                                                        |
| ---------------------- | --------------------------------------- | -------- | ---------------------------------------------------------------------------------- |
| `apiKey`               | `string`                                | Required | Your Gladia API key                                                                |
| `settings`             | `DeepPartial<GladiaLiveSessionPayload>` | Optional | Advanced configuration for Gladia live session                                     |
| `connectionTimeout`    | `number`                                | `5000`   | Timeout in milliseconds for the session request, then for the WebSocket connection |
| `transcriptionTimeout` | `number`                                | `4000`   | Timeout in milliseconds to wait for transcription                                  |
| `retryDelay`           | `number`                                | `1000`   | Delay in milliseconds between reconnection attempts                                |
| `maxRetry`             | `number`                                | `3`      | Maximum number of failed attempts in a row before `Failed`                         |

`settings` takes any field of a Gladia live session, languages and custom vocabulary included. The [documentation](https://micdrop.dev/docs/speech-to-text/gladia) shows the common ones.

<details>
<summary><b>Use <code>GladiaSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { GladiaSTT } from '@micdrop/gladia'
import { createReadStream } from 'fs'

const stt = new GladiaSTT({
  apiKey: process.env.GLADIA_API_KEY || '',
})

stt.on('Transcript', (text) => console.log('Transcript:', text))
stt.on('Failed', (chunks) => console.error('Failed:', chunks.length, 'chunks'))

// Audio is raw PCM, 16 bits, 16 kHz, mono
stt.transcribe(createReadStream('speech.pcm'))
```

| Event        | Payload    | Description                                                                    |
| ------------ | ---------- | ------------------------------------------------------------------------------ |
| `Transcript` | `string`   | Transcription of one utterance. The text is empty when nothing was recognized. |
| `Failed`     | `Buffer[]` | Transcription gave up after its retries, with the audio chunks left pending.   |

See the [STT interface](https://micdrop.dev/docs/speech-to-text/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/gladia` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
