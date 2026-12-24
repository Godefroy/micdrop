<div align="center">

# 🖐️🎤 @micdrop/assemblyai

**AssemblyAI real-time speech to text for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/assemblyai?color=blue)](https://www.npmjs.com/package/@micdrop/assemblyai)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/assemblyai)](https://www.npmjs.com/package/@micdrop/assemblyai)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/speech-to-text/assemblyai) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/assemblyai) · [Website](https://micdrop.dev)

</div>

`AssemblyAISTT` transcribes a call with Universal-Streaming, on the v3 streaming API, with key terms, language detection and US or EU processing.

## Installation

```bash
npm install @micdrop/server @micdrop/assemblyai
```

## Quick start

```typescript
import { AssemblyAISTT } from '@micdrop/assemblyai'
import { MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  stt: new AssemblyAISTT({
    apiKey: process.env.ASSEMBLYAI_API_KEY || '',
    keyterms: ['Micdrop'],
  }),
  agent,
  tts,
})
```

A temporary token opens sessions without the API key:

```typescript
const stt = new AssemblyAISTT({
  token: () =>
    AssemblyAISTT.createToken({ apiKey: process.env.ASSEMBLYAI_API_KEY || '' }),
})
```

## Options

| Option                 | Type                                | Default                               | Description                                                                      |
| ---------------------- | ----------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| `apiKey`               | `string`                            | `apiKey` or `token`                   | Your AssemblyAI API key, sent in a header                                        |
| `token`                | `string \| () => string \| Promise` | `apiKey` or `token`                   | A temporary token, or a function giving a fresh one for each connection          |
| `speechModel`          | `string`                            | `'assemblyai-stt-3-7-realtime-agent'` | Model to transcribe with                                                         |
| `mode`                 | `string`                            | `'manual'` with an `-agent` model     | How AssemblyAI ends turns: `manual`, `min_latency`, `balanced` or `max_accuracy` |
| `minTurnSilence`       | `number`                            | Set by the mode                       | Silence in ms before AssemblyAI checks whether the turn ended                    |
| `maxTurnSilence`       | `number`                            | Set by the mode                       | Silence in ms after which AssemblyAI ends the turn whatever it heard             |
| `vadThreshold`         | `number`                            | `0.2`                                 | Confidence needed to count a frame as speech, from 0 to 1                        |
| `keyterms`             | `string[]`                          | Optional                              | Words and names to recognize better, up to 100 of 50 characters each             |
| `prompt`               | `string`                            | Optional                              | What the conversation is about, up to 1750 characters                            |
| `languageCodes`        | `string[]`                          | Detected                              | Languages to expect, such as `['en', 'fr']`                                      |
| `region`               | `'us' \| 'eu'`                      | Nearest                               | Region that processes and keeps the audio                                        |
| `params`               | `Record<string, ...>`               | Optional                              | Any other query parameter of the endpoint, sent as is                            |
| `onPartial`            | `(transcript: string) => void`      | Optional                              | Receives the transcript of the turn under way as it grows                        |
| `transcriptionTimeout` | `number`                            | `4000`                                | Milliseconds a turn waits for its transcript once it ended                       |
| `connectionTimeout`    | `number`                            | `5000`                                | Milliseconds a connection attempt may take                                       |
| `retryDelay`           | `number`                            | `1000`                                | Milliseconds between two connection attempts                                     |
| `maxRetry`             | `number`                            | `3`                                   | Failed attempts in a row before `Failed`                                         |

## Events

| Event        | Payload    | Description                                                                  |
| ------------ | ---------- | ---------------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one turn. The text is empty when nothing was recognized.    |
| `Failed`     | `Buffer[]` | Transcription gave up after its retries, with the audio chunks left pending. |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/assemblyai` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
