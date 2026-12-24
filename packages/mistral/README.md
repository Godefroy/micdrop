<div align="center">

# 🖐️🎤 @micdrop/mistral

**Mistral AI for your voice agent, with Voxtral to hear and to speak**

[![npm version](https://img.shields.io/npm/v/@micdrop/mistral?color=blue)](https://www.npmjs.com/package/@micdrop/mistral)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/mistral)](https://www.npmjs.com/package/@micdrop/mistral)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Agent](https://micdrop.dev/docs/agents/mistral) · [Speech to text](https://micdrop.dev/docs/speech-to-text/mistral) · [Text to speech](https://micdrop.dev/docs/text-to-speech/mistral) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/mistral) · [Website](https://micdrop.dev)

</div>

A whole call on a French provider, with one API key.

| Class                           | Role                                    | Default model                          |
| ------------------------------- | --------------------------------------- | -------------------------------------- |
| [`MistralAgent`](#agent)        | Writes the answers and calls your tools | `mistral-medium-latest`                |
| [`MistralSTT`](#speech-to-text) | Transcribes the user                    | `voxtral-mini-transcribe-realtime-3-0` |
| [`MistralTTS`](#text-to-speech) | Speaks the answers                      | `voxtral-mini-tts-3-0`                 |

## Installation

```bash
npm install @micdrop/server @micdrop/mistral
```

## Quick start

```typescript
import { MistralAgent, MistralSTT, MistralTTS } from '@micdrop/mistral'
import { MicdropServer } from '@micdrop/server'

const apiKey = process.env.MISTRAL_API_KEY || ''

new MicdropServer(socket, {
  firstMessage: 'Bonjour, comment puis-je vous aider ?',
  stt: new MistralSTT({ apiKey }),
  agent: new MistralAgent({
    apiKey,
    systemPrompt: 'Tu es un assistant vocal, réponds en français',
    settings: { reasoningEffort: 'none' }, // The lowest answers soonest
  }),
  tts: new MistralTTS({ apiKey, voiceId: 'voice_592' }), // Marie, French
})
```

## Agent

| Option           | Type                | Default                   | Description                                                                                                                                                                                                                                                                                                          |
| ---------------- | ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`         | `string`            | Required                  | Your Mistral AI API key                                                                                                                                                                                                                                                                                              |
| `model`          | `string`            | `'mistral-medium-latest'` | Mistral AI model to use                                                                                                                                                                                                                                                                                              |
| `systemPrompt`   | `string`            | Required                  | System prompt for the agent                                                                                                                                                                                                                                                                                          |
| `maxRetry`       | `number`            | `3`                       | Maximum number of retries on API failures                                                                                                                                                                                                                                                                            |
| `retryDelay`     | `number`            | `500`                     | Delay in milliseconds between retries                                                                                                                                                                                                                                                                                |
| `maxSteps`       | `number`            | `5`                       | Maximum number of steps (for tool calls)                                                                                                                                                                                                                                                                             |
| `tools`          | `Tool[]`            | `[]`                      | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call), [`semanticTurnTool()`](https://micdrop.dev/docs/server/semantic-turn-detection) and [`ignoreNoiseTool()`](https://micdrop.dev/docs/server/noise-filtering) |
| `transforms`     | `AnswerTransform[]` | `[]`                      | [Rework the answers](https://micdrop.dev/docs/server/extract), with `extractJson()` to read a JSON object                                                                                                                                                                                                            |
| `onBeforeAnswer` | `function`          | `undefined`               | Hook called before answer generation, returns `true` to skip it or a text to answer instead                                                                                                                                                                                                                          |
| `settings`       | `object`            | `{}`                      | Additional Mistral AI API parameters                                                                                                                                                                                                                                                                                 |

<details>
<summary><b>Use <code>MistralAgent</code> on its own, and its events</b></summary>

<br />

```typescript
import { MistralAgent } from '@micdrop/mistral'

const agent = new MistralAgent({
  apiKey: process.env.MISTRAL_API_KEY || '',
  systemPrompt: 'You are a helpful assistant',
})

agent.on('Message', (message) => console.log('Message:', message))

agent.addUserMessage('Hello, what can you do?')

// The answer is a text stream, written as the model generates it
agent.answer().on('data', (chunk) => process.stdout.write(chunk))
```

| Event                   | Payload                   | Description                                                             |
| ----------------------- | ------------------------- | ----------------------------------------------------------------------- |
| `Message`               | `MicdropConversationItem` | A message, a tool call or a tool result was added to the conversation.  |
| `ToolCall`              | `MicdropToolCall`         | A tool declared with `emitOutput` ran, with its parameters and output.  |
| `CancelLastUserMessage` | none                      | The last user message was dropped because it carried no intent.         |
| `SkipAnswer`            | none                      | The agent stays silent and waits for the user to finish their sentence. |
| `EndCall`               | none                      | The agent decided that the call is over.                                |
| `Failed`                | none                      | The agent gave up generating an answer after its retries.               |

See the [Agent interface](https://micdrop.dev/docs/agents/custom) for the full contract.

</details>

## Speech to text

Real-time transcription with Voxtral Mini Transcribe Realtime 3.

| Option                   | Type                   | Default                                  | Description                                            |
| ------------------------ | ---------------------- | ---------------------------------------- | ------------------------------------------------------ |
| `apiKey`                 | `string`               | Required                                 | Your Mistral AI API key                                |
| `model`                  | `string`               | `'voxtral-mini-transcribe-realtime-3-0'` | Realtime transcription model to use                    |
| `encoding`               | `MistralAudioEncoding` | `'pcm_s16le'`                            | Audio encoding of the incoming stream                  |
| `targetStreamingDelayMs` | `number`               | Optional                                 | Target streaming delay in milliseconds                 |
| `connectionTimeout`      | `number`               | `5000`                                   | Timeout in milliseconds for WebSocket connection       |
| `transcriptionTimeout`   | `number`               | `4000`                                   | Timeout in milliseconds to wait for transcription      |
| `retryDelay`             | `number`               | `1000`                                   | Delay in milliseconds between reconnection attempts    |
| `maxRetry`               | `number`               | `3`                                      | Maximum number of reconnection attempts before failing |

<details>
<summary><b>Use <code>MistralSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { MistralSTT } from '@micdrop/mistral'
import { createReadStream } from 'fs'

const stt = new MistralSTT({
  apiKey: process.env.MISTRAL_API_KEY || '',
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

## Text to speech

Text to speech with Voxtral Speech 3. The answer is cut into sentences, and the audio of each one is sent as Mistral streams it.

| Option     | Type                      | Default                    | Description                                                         |
| ---------- | ------------------------- | -------------------------- | ------------------------------------------------------------------- |
| `apiKey`   | `string`                  | Required                   | Your Mistral AI API key                                             |
| `model`    | `string`                  | `'voxtral-mini-tts-3-0'`   | Speech model to use                                                 |
| `voiceId`  | `string`                  | `'voice_3150'`             | Preset voice, or the id of a voice saved in your Mistral account    |
| `refAudio` | `string`                  | `undefined`                | A few seconds of speech to clone, base64 encoded, used over voiceId |
| `settings` | `Record<string, unknown>` | `undefined`                | Extra fields of the request body, such as `phoneme_hints`           |
| `baseUrl`  | `string`                  | `'https://api.mistral.ai'` | API address, such as `https://api.eu.mistral.ai` to stay in Europe  |

The [preset voices](https://micdrop.dev/docs/text-to-speech/mistral) speak English, French, German, Spanish, Italian and Portuguese, and `refAudio` clones another one.

<details>
<summary><b>Use <code>MistralTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { MistralTTS } from '@micdrop/mistral'
import { Readable } from 'stream'

const tts = new MistralTTS({ apiKey: process.env.MISTRAL_API_KEY || '' })

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                            |
| -------- | ---------- | -------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis gave up after an error, with the text that stayed unspoken.                  |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/mistral` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
