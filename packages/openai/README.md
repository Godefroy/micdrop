<div align="center">

# 🖐️🎤 @micdrop/openai

**OpenAI models for your voice agent, from transcription to speech to speech**

[![npm version](https://img.shields.io/npm/v/@micdrop/openai?color=blue)](https://www.npmjs.com/package/@micdrop/openai)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/openai)](https://www.npmjs.com/package/@micdrop/openai)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Agent](https://micdrop.dev/docs/agents/openai) · [Speech to text](https://micdrop.dev/docs/speech-to-text/openai) · [Text to speech](https://micdrop.dev/docs/text-to-speech/openai) · [Realtime](https://micdrop.dev/docs/realtime/openai-realtime) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/openai) · [Website](https://micdrop.dev)

</div>

One package for every part of a call. Take the three stages, only the one you need, or a single model that hears and speaks.

| Class                                 | Role                                          | Default model           |
| ------------------------------------- | --------------------------------------------- | ----------------------- |
| [`OpenaiAgent`](#agent)               | Writes the answers and calls your tools       | `gpt-4o`                |
| [`OpenaiSTT`](#speech-to-text)        | Transcribes the user                          | `gpt-4o-transcribe`     |
| [`OpenaiTTS`](#text-to-speech)        | Speaks the answers                            | `gpt-realtime-2.1-mini` |
| [`OpenaiRealtime`](#speech-to-speech) | Hears the user and answers with its own voice | `gpt-realtime-2.1`      |
| [`OpenaiClassifier`](#classifier)     | Answers typed questions about each turn       | `gpt-6-luna`            |

## Installation

```bash
npm install @micdrop/server @micdrop/openai
```

## Quick start

A whole call on a single API key:

```typescript
import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'

const apiKey = process.env.OPENAI_API_KEY || ''

new MicdropServer(socket, {
  firstMessage: 'How can I help you today?',
  stt: new OpenaiSTT({ apiKey, model: 'gpt-live-transcribe' }),
  agent: new OpenaiAgent({
    apiKey,
    systemPrompt: 'You are a helpful assistant',
  }),
  tts: new OpenaiTTS({ apiKey }),
})
```

## Agent

```typescript
import { OpenaiAgent } from '@micdrop/openai'
import {
  endCallTool,
  ignoreNoiseTool,
  MicdropServer,
  semanticTurnTool,
} from '@micdrop/server'

const agent = new OpenaiAgent({
  apiKey: process.env.OPENAI_API_KEY || '',
  model: 'gpt-4o', // Default model
  systemPrompt: 'You are a helpful assistant',

  // Built-in tools (optional)
  tools: [
    endCallTool(), // Ends the call when the user asks for it
    semanticTurnTool(), // Waits for the end of an unfinished sentence
    ignoreNoiseTool(), // Drops meaningless sounds
  ],

  // Custom OpenAI settings (optional)
  settings: {
    temperature: 0.7,
    max_output_tokens: 150,
  },
})

// Use with MicdropServer
new MicdropServer(socket, {
  agent,
  // ... other options
})
```

| Option           | Type                | Default     | Description                                                                                                                                                                                                                                                                                                          |
| ---------------- | ------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`         | `string`            | Required\*  | Your OpenAI API key (required if `openai` not provided)                                                                                                                                                                                                                                                              |
| `openai`         | `OpenAI`            | Optional    | OpenAI instance (alternative to `apiKey`)                                                                                                                                                                                                                                                                            |
| `model`          | `string`            | `'gpt-4o'`  | OpenAI model to use                                                                                                                                                                                                                                                                                                  |
| `systemPrompt`   | `string`            | Required    | System prompt for the agent                                                                                                                                                                                                                                                                                          |
| `retryDelay`     | `number`            | `1000`      | Delay in milliseconds between retry attempts                                                                                                                                                                                                                                                                         |
| `maxRetry`       | `number`            | `3`         | Maximum number of retries on API failures                                                                                                                                                                                                                                                                            |
| `maxSteps`       | `number`            | `5`         | Maximum number of steps (for tool calls)                                                                                                                                                                                                                                                                             |
| `tools`          | `Tool[]`            | `[]`        | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call), [`semanticTurnTool()`](https://micdrop.dev/docs/server/semantic-turn-detection) and [`ignoreNoiseTool()`](https://micdrop.dev/docs/server/noise-filtering) |
| `transforms`     | `AnswerTransform[]` | `[]`        | [Rework the answers](https://micdrop.dev/docs/server/extract), with `extractJson()` to read a JSON object                                                                                                                                                                                                            |
| `onBeforeAnswer` | `function`          | `undefined` | Hook called before answer generation, returns `true` to skip it or a text to answer instead                                                                                                                                                                                                                          |
| `settings`       | `object`            | `{}`        | Additional OpenAI Responses API parameters                                                                                                                                                                                                                                                                           |

A model that reasons thinks before its first word, which the user hears as silence. Pass the lowest level it accepts, such as `settings: { reasoning: { effort: 'none' } }`, see [reasoning](https://micdrop.dev/docs/agents/openai#reasoning).

<details>
<summary><b>Use <code>OpenaiAgent</code> on its own, and its events</b></summary>

<br />

```typescript
import { OpenaiAgent } from '@micdrop/openai'

const agent = new OpenaiAgent({
  apiKey: process.env.OPENAI_API_KEY || '',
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

OpenAI [deprecated](https://developers.openai.com/api/docs/deprecations) `gpt-4o-transcribe` (the default), `gpt-4o-mini-transcribe` and `whisper-1`, which shut down on **February 26, 2027**. Their replacements, `gpt-live-transcribe` and `gpt-transcribe`, work with the same options: `language` is sent as the list of expected languages these models take. `gpt-live-transcribe` is recommended for new integrations.

```typescript
import { OpenaiSTT } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'

const stt = new OpenaiSTT({
  apiKey: process.env.OPENAI_API_KEY || '',
  model: 'gpt-live-transcribe', // Default 'gpt-4o-transcribe', shut down on February 26, 2027
  language: 'en',
})

// Use with MicdropServer
new MicdropServer(socket, {
  stt,
  // ... other options
})
```

| Option                 | Type     | Default                                         | Description                                                                                                                                            |
| ---------------------- | -------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apiKey`               | `string` | Required                                        | Your OpenAI API key                                                                                                                                    |
| `model`                | `string` | `'gpt-4o-transcribe'`                           | Real-time transcription model: `gpt-live-transcribe` and `gpt-transcribe`, or until February 26, 2027 `gpt-4o-transcribe` and `gpt-4o-mini-transcribe` |
| `language`             | `string` | `'en'`                                          | Language code for transcription                                                                                                                        |
| `prompt`               | `string` | `'Transcribe the incoming audio in real time.'` | Custom prompt to guide transcription behavior                                                                                                          |
| `connectionTimeout`    | `number` | `5000`                                          | Timeout in milliseconds for WebSocket connection                                                                                                       |
| `transcriptionTimeout` | `number` | `4000`                                          | Timeout in milliseconds to wait for transcription result                                                                                               |
| `retryDelay`           | `number` | `1000`                                          | Delay in milliseconds between reconnection attempts                                                                                                    |
| `maxRetry`             | `number` | `3`                                             | Maximum number of reconnection attempts before failing                                                                                                 |

<details>
<summary><b>Use <code>OpenaiSTT</code> on its own, and its events</b></summary>

<br />

```typescript
import { OpenaiSTT } from '@micdrop/openai'
import { createReadStream } from 'fs'

const stt = new OpenaiSTT({
  apiKey: process.env.OPENAI_API_KEY || '',
  language: 'en',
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

The `model` decides how the voice is synthesized:

- **Realtime API** (default): `gpt-realtime-2.1-mini`, the replacement OpenAI names for the speech endpoint. Each sentence is sent as an out-of-band response with instructions to read it word for word. The model is a voice model rather than a reader, so it can reword a sentence now and then (a contraction such as "I'm" for "I am"), and `OpenaiTTS` logs the transcript of any sentence it reads differently.
- **Speech endpoint**: `gpt-4o-mini-tts`, its dated snapshots, `tts-1` and `tts-1-hd`. OpenAI [deprecated](https://developers.openai.com/api/docs/deprecations) all of them, and the endpoint shuts down on **January 6, 2027**. Until then, they work when passed as `model`.

Since 1.11.0, `gpt-realtime-2.1-mini` is the default, in place of `gpt-4o-mini-tts`. Without a `model`, the voice defaults to `marin`, `fable`, `nova` and `onyx` are unavailable, and `speed` is clamped between `0.25` and `1.5`. To stay on the speech endpoint until it shuts down, pass `model: 'gpt-4o-mini-tts'`.

Either way, the incoming text is buffered into sentences and each sentence is synthesized as soon as it is complete, so playback can start without waiting for the whole answer.

```typescript
import { OpenaiTTS } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'

const tts = new OpenaiTTS({
  apiKey: process.env.OPENAI_API_KEY || '',
  // Default. The speech endpoint models (gpt-4o-mini-tts, tts-1, tts-1-hd)
  // shut down on January 6, 2027
  model: 'gpt-realtime-2.1-mini',
  voice: 'marin', // Default with gpt-realtime-*, 'alloy' otherwise

  // Delivery control, not for tts-1 / tts-1-hd (optional)
  instructions: 'Speak in a calm and friendly tone',

  // Speech speed: 0.25 to 1.5 with gpt-realtime-*, 0.25 to 4.0 with
  // tts-1 / tts-1-hd (optional)
  // speed: 1,
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

| Option              | Type     | Default                   | Description                                                                                                         |
| ------------------- | -------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `apiKey`            | `string` | Required\*                | Your OpenAI API key (required if `openai` not provided)                                                             |
| `openai`            | `OpenAI` | Optional                  | OpenAI instance (alternative to `apiKey`)                                                                           |
| `model`             | `string` | `'gpt-realtime-2.1-mini'` | `gpt-realtime-2.1-mini`, or until January 6, 2027 the speech endpoint models `gpt-4o-mini-tts`, `tts-1`, `tts-1-hd` |
| `voice`             | `string` | `'marin'` / `'alloy'`     | `marin` with `gpt-realtime-*`, `alloy` otherwise. `fable`, `nova` and `onyx` only exist on the speech endpoint      |
| `instructions`      | `string` | `undefined`               | Delivery control (accent, emotion, tone). Works with `gpt-realtime-*` and `gpt-4o-mini-tts`                         |
| `speed`             | `number` | `undefined`               | Speech speed, from `0.25` to `1.5` with `gpt-realtime-*` (clamped), from `0.25` to `4.0` with `tts-1`/`tts-1-hd`    |
| `reasoningEffort`   | `string` | `'minimal'`               | Reasoning before speaking, `gpt-realtime-*` only: `minimal`, `low`, `medium`, `high`, `xhigh`                       |
| `connectionTimeout` | `number` | `5000`                    | Timeout in milliseconds to open the Realtime connection, `gpt-realtime-*` only                                      |

<details>
<summary><b>Use <code>OpenaiTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { OpenaiTTS } from '@micdrop/openai'
import { Readable } from 'stream'

const tts = new OpenaiTTS({
  apiKey: process.env.OPENAI_API_KEY || '',
  voice: 'alloy',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                            |
| -------- | ---------- | -------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (24 kHz), ready to be played. |
| `Failed` | `string[]` | Synthesis gave up after its retries, with the text that stayed unspoken.               |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

> **Voices**: the Realtime API offers `alloy`, `ash`, `ballad`, `coral`, `echo`, `sage`, `shimmer`, `verse`, `marin` and `cedar`. `fable`, `nova` and `onyx` only exist on the speech endpoint.

> **Language**: neither the speech endpoint nor the Realtime API has a language parameter, the voice follows the language of the input text. To influence the accent, use `instructions` (e.g. `'Speak with a Parisian accent'`) with `gpt-realtime-*` or `gpt-4o-mini-tts`.

</details>

## Speech to speech

`OpenaiRealtime` is a [realtime model](https://micdrop.dev/docs/realtime) running on the OpenAI Realtime API. It hears the user and answers with its own voice, in place of a speech to text, an agent and a text to speech.

```typescript
import { OpenaiRealtime } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'

const realtime = new OpenaiRealtime({
  apiKey: process.env.OPENAI_API_KEY || '',
  model: 'gpt-realtime-2.1', // Default model
  voice: 'marin', // Default voice
  systemPrompt: 'You are a helpful assistant',
  language: 'en', // Optional, helps the transcription of the user
  reasoningEffort: 'minimal', // Optional, the lowest answers soonest
})

new MicdropServer(socket, {
  realtime,
  firstMessage: { generate: true },
})
```

It emits the events of an agent, plus `Audio` (the voice of the model, PCM 16 bits, 24 kHz, mono) and `PartialMessage` (the transcript of the answer so far).

| Option               | Type     | Default               | Description                                                                                                                                                                                                                                                                                                          |
| -------------------- | -------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`             | `string` | Required              | Your OpenAI API key                                                                                                                                                                                                                                                                                                  |
| `systemPrompt`       | `string` | Required              | Instructions of the model                                                                                                                                                                                                                                                                                            |
| `model`              | `string` | `'gpt-realtime-2.1'`  | Realtime model to use (`gpt-realtime-2.1`, `gpt-realtime-mini`, ...)                                                                                                                                                                                                                                                 |
| `voice`              | `string` | `'marin'`             | Voice of the model                                                                                                                                                                                                                                                                                                   |
| `language`           | `string` | `undefined`           | Language of the user, as an ISO 639-1 code, for the transcription                                                                                                                                                                                                                                                    |
| `transcriptionModel` | `string` | `'gpt-4o-transcribe'` | Model transcribing the user: `gpt-live-transcribe` or `gpt-transcribe` recommended, `gpt-4o-transcribe` shuts down on February 26, 2027                                                                                                                                                                              |
| `reasoningEffort`    | `string` | `undefined`           | How long a model that reasons thinks before speaking, `minimal` for the soonest answer                                                                                                                                                                                                                               |
| `tools`              | `Tool[]` | `[]`                  | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call), [`semanticTurnTool()`](https://micdrop.dev/docs/server/semantic-turn-detection) and [`ignoreNoiseTool()`](https://micdrop.dev/docs/server/noise-filtering) |
| `connectionTimeout`  | `number` | `5000`                | Time to open the connection, in milliseconds                                                                                                                                                                                                                                                                         |
| `retryDelay`         | `number` | `1000`                | Delay before reconnecting, in milliseconds                                                                                                                                                                                                                                                                           |
| `maxRetry`           | `number` | `3`                   | Reconnection attempts before giving up                                                                                                                                                                                                                                                                               |

## Classifier

Classifies each turn of the user with the [Decisions API](https://developers.openai.com/api/docs/guides/decisions): predicates, choices and scores answered with probabilities by `gpt-6-luna`.

```typescript
import { choice, OpenaiClassifier, predicate } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'

const classifier = new OpenaiClassifier({
  apiKey: process.env.OPENAI_API_KEY || '',
  questions: {
    intent: choice('What does the user in `turn` want?', {
      billing: 'A charge, an invoice, a refund',
      outage: 'The service is down or slow',
      other: 'Anything else',
    }),
    wantsHuman: predicate('Does the user in `turn` ask for a human?'),
  },
})

new MicdropServer(socket, {
  stt,
  agent,
  tts,
  classification: { classifier, waitBeforeAnswer: true },
})
```

Read the answers in `onBeforeAnswer` to route the call before the agent writes a word, see [OpenAI Decisions](https://micdrop.dev/docs/classifiers/openai-decisions).

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/openai` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
