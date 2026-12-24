<div align="center">

# 🖐️🎤 @micdrop/grok

**Grok Voice, speech to text and text to speech by xAI for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/grok?color=blue)](https://www.npmjs.com/package/@micdrop/grok)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/grok)](https://www.npmjs.com/package/@micdrop/grok)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Grok Voice](https://micdrop.dev/docs/realtime/grok-voice) · [Speech to text](https://micdrop.dev/docs/speech-to-text/grok) · [Text to speech](https://micdrop.dev/docs/text-to-speech/grok) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/grok) · [Website](https://micdrop.dev)

</div>

| Class                                           | Role                                          | Default model               |
| ----------------------------------------------- | --------------------------------------------- | --------------------------- |
| [`GrokVoice`](#speech-to-speech)                | Hears the user and answers with its own voice | `grok-voice-latest`         |
| [`GrokSTT`](#speech-to-text-and-text-to-speech) | Transcribes the user                          | `grok-voice-transcribe-2.0` |
| [`GrokTTS`](#speech-to-text-and-text-to-speech) | Speaks the answers                            |                             |

## Installation

```bash
npm install @micdrop/server @micdrop/grok @micdrop/openai
```

`GrokVoice` speaks the protocol of the OpenAI Realtime API and shares its code with `OpenaiRealtime`, hence `@micdrop/openai`.

## Speech to speech

```typescript
import { GrokVoice } from '@micdrop/grok'
import { endCallTool, MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  firstMessage: { generate: true },
  realtime: new GrokVoice({
    apiKey: process.env.XAI_API_KEY || '',
    systemPrompt: 'You are a helpful assistant',
    voice: 'eve', // Default voice
    reasoningEffort: 'none', // The first word comes sooner
    serverTools: [{ type: 'web_search' }], // Run by the API itself
    tools: [endCallTool()],
  }),
})
```

| Option              | Type                     | Default               | Description                                                                                                                                              |
| ------------------- | ------------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`            | `string`                 | Required              | Your xAI API key                                                                                                                                         |
| `systemPrompt`      | `string`                 | Required              | Instructions of the model                                                                                                                                |
| `model`             | `string`                 | `'grok-voice-latest'` | `grok-voice-latest`, which follows the newest model, or `grok-voice-3.0`                                                                                 |
| `voice`             | `string`                 | `'eve'`               | `eve`, `ara`, `leo`, `rex`, `sal` and twenty more, or a custom voice id                                                                                  |
| `language`          | `string`                 | `undefined`           | Language of the user, as a BCP-47 code, for the transcription                                                                                            |
| `keyterms`          | `string[]`               | `undefined`           | Names and terms the transcription should expect, 100 at most                                                                                             |
| `reasoningEffort`   | `'none' \| 'high'`       | `undefined`           | Whether the model reasons before speaking, which it does unless set to `none`                                                                            |
| `serverTools`       | `GrokServerTool[]`       | `[]`                  | Tools the API runs itself, see above                                                                                                                     |
| `replace`           | `Record<string, string>` | `undefined`           | Words to say differently from how they are written, such as `{ nginx: 'engine x' }`                                                                      |
| `speed`             | `number`                 | `undefined`           | Speed of the voice, from 0.7 to 1.5                                                                                                                      |
| `tools`             | `Tool[]`                 | `[]`                  | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call) |
| `connectionTimeout` | `number`                 | `5000`                | Time to open the connection, in milliseconds                                                                                                             |
| `retryDelay`        | `number`                 | `1000`                | Delay before reconnecting, in milliseconds                                                                                                               |
| `maxRetry`          | `number`                 | `3`                   | Reconnection attempts before giving up                                                                                                                   |

The API runs the [server tools](https://micdrop.dev/docs/realtime/grok-voice#server-tools) itself, `web_search`, `x_search`, `file_search` and `mcp`. Your own `tools` run on your server.

## Speech to text and text to speech

```typescript
import { GrokSTT, GrokTTS } from '@micdrop/grok'

new MicdropServer(socket, {
  stt: new GrokSTT({
    apiKey: process.env.XAI_API_KEY || '',
    language: 'en',
  }),
  agent, // Any agent
  tts: new GrokTTS({
    apiKey: process.env.XAI_API_KEY || '',
    voice: 'eve',
    language: 'en',
  }),
})
```

### Options of `GrokSTT`

| Option                 | Type       | Default                       | Description                                                               |
| ---------------------- | ---------- | ----------------------------- | ------------------------------------------------------------------------- |
| `apiKey`               | `string`   | Required                      | Your xAI API key                                                          |
| `model`                | `string`   | `'grok-voice-transcribe-2.0'` | Model transcribing the speech                                             |
| `language`             | `string`   | `undefined`                   | Language of the speech, such as `en` or `fr`, detected when unset         |
| `keyterms`             | `string[]` | `undefined`                   | Names and terms to expect, 100 at most                                    |
| `format`               | `boolean`  | `false`                       | Writes numbers, amounts and units in their written form, needs `language` |
| `endpointing`          | `number`   | `5000`                        | Silence after which the API ends an utterance on its own, in milliseconds |
| `connectionTimeout`    | `number`   | `5000`                        | Time to open the connection, in milliseconds                              |
| `transcriptionTimeout` | `number`   | `4000`                        | Time an utterance waits for its transcript once it ended, in milliseconds |
| `retryDelay`           | `number`   | `1000`                        | Delay between two connection attempts, in milliseconds                    |
| `maxRetry`             | `number`   | `3`                           | Failed attempts in a row before `Failed`                                  |

### Options of `GrokTTS`

| Option                     | Type      | Default  | Description                                                                  |
| -------------------------- | --------- | -------- | ---------------------------------------------------------------------------- |
| `apiKey`                   | `string`  | Required | Your xAI API key                                                             |
| `voice`                    | `string`  | `'eve'`  | `eve`, `ara`, `leo`, `rex`, `sal` and twenty more, or a custom voice id      |
| `language`                 | `string`  | `'auto'` | Language of the text, as a BCP-47 code such as `en`, `fr` or `pt-BR`         |
| `sampleRate`               | `number`  | `24000`  | Rate of the audio: 8000, 16000, 22050, 24000, 44100 or 48000 Hz              |
| `speed`                    | `number`  | `1`      | Speed of the voice, from 0.7 to 1.5                                          |
| `textNormalization`        | `boolean` | `false`  | Reads numbers, abbreviations and symbols as they are spoken                  |
| `optimizeStreamingLatency` | `boolean` | `true`   | Sends a shorter first chunk so the voice starts sooner, false favors quality |
| `connectionTimeout`        | `number`  | `5000`   | Time to open the connection, in milliseconds                                 |
| `retryDelay`               | `number`  | `1000`   | Delay between two connection attempts, in milliseconds                       |
| `maxRetry`                 | `number`  | `3`      | Failed attempts in a row before `Failed`                                     |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/grok` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
