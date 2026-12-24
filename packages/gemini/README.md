<div align="center">

# 🖐️🎤 @micdrop/gemini

**Google Gemini for your voice agent, from transcription to Gemini Live**

[![npm version](https://img.shields.io/npm/v/@micdrop/gemini?color=blue)](https://www.npmjs.com/package/@micdrop/gemini)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/gemini)](https://www.npmjs.com/package/@micdrop/gemini)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Agent](https://micdrop.dev/docs/agents/gemini) · [Speech to text](https://micdrop.dev/docs/speech-to-text/gemini) · [Text to speech](https://micdrop.dev/docs/text-to-speech/gemini) · [Gemini Live](https://micdrop.dev/docs/realtime/gemini-live) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/gemini) · [Website](https://micdrop.dev)

</div>

One package for every part of a call. Take the three stages, only the one you need, or Gemini Live alone.

| Class                             | Role                                          | Default model                |
| --------------------------------- | --------------------------------------------- | ---------------------------- |
| [`GeminiAgent`](#agent)           | Writes the answers and calls your tools       | `gemini-3.8-flash`           |
| [`GeminiSTT`](#speech-to-text)    | Transcribes the user                          | `gemini-3.5-transcribe-live` |
| [`GeminiTTS`](#text-to-speech)    | Speaks the answers                            | `gemini-3.8-flash-tts`       |
| [`GeminiLive`](#speech-to-speech) | Hears the user and answers with its own voice | `gemini-3.8-live`            |
| [`GeminiClassifier`](#classifier) | Answers typed questions about each turn       | `gemini-decision-1`          |

## Installation

```bash
npm install @micdrop/server @micdrop/gemini
```

## Quick start

```typescript
import { GeminiAgent, GeminiSTT, GeminiTTS } from '@micdrop/gemini'
import { MicdropServer } from '@micdrop/server'

const apiKey = process.env.GEMINI_API_KEY || ''

new MicdropServer(socket, {
  agent: new GeminiAgent({
    apiKey,
    model: 'gemini-3.8-flash', // Default model
    thinkingLevel: 'low', // Optional, the lower the sooner the first word
    systemPrompt: 'You are a helpful assistant',
  }),
  stt: new GeminiSTT({
    apiKey,
    model: 'gemini-3.5-transcribe-live', // Default model
    language: 'en-US', // Optional, detected when left out
  }),
  tts: new GeminiTTS({
    apiKey,
    model: 'gemini-3.8-flash-tts', // Default model
    voice: 'Kore', // Default voice
  }),
})
```

Each one can be combined with the providers of other packages.

## Agent

| Option          | Type                      | Default              | Description                                                    |
| --------------- | ------------------------- | -------------------- | -------------------------------------------------------------- |
| `apiKey`        | `string`                  | Required\*           | Your Gemini API key (required if `genai` not provided)         |
| `genai`         | `GoogleGenAI`             | Optional             | Client of `@google/genai` (alternative to `apiKey`)            |
| `model`         | `string`                  | `'gemini-3.8-flash'` | Model to use (`gemini-3.8-flash`, `gemini-3.5-flash-lite`...)  |
| `thinkingLevel` | `string`                  | Model default        | How long the model thinks (`minimal`, `low`, `medium`, `high`) |
| `settings`      | `Record<string, unknown>` | `undefined`          | Other generation settings, such as `temperature`               |
| `maxRetry`      | `number`                  | `3`                  | Attempts after a failed request                                |
| `retryDelay`    | `number`                  | `1000`               | Delay between two attempts, in milliseconds                    |
| `maxSteps`      | `number`                  | `5`                  | Requests in a row when the model keeps calling tools           |

`systemPrompt`, `tools`, `transforms` and `onBeforeAnswer` work as with [every agent](https://micdrop.dev/docs/agents/custom).

## Speech to text

| Option                 | Type                    | Default                        | Description                                         |
| ---------------------- | ----------------------- | ------------------------------ | --------------------------------------------------- |
| `apiKey`               | `string`                | Required                       | Your Gemini API key                                 |
| `model`                | `string`                | `'gemini-3.5-transcribe-live'` | Transcription model                                 |
| `language`             | `string`                | `undefined`                    | Language of the user, as a BCP-47 code like `fr-FR` |
| `vocabulary`           | `string[]`              | `undefined`                    | Words to recognize, up to 1,000                     |
| `mode`                 | `'SMART' \| 'VERBATIM'` | Model default                  | Cleans up hesitations, or keeps every word as said  |
| `transcriptionTimeout` | `number`                | `4000`                         | How long to wait for a transcript, in milliseconds  |
| `connectionTimeout`    | `number`                | `5000`                         | Time to open the connection, in milliseconds        |
| `retryDelay`           | `number`                | `1000`                         | Delay before reconnecting, in milliseconds          |
| `maxRetry`             | `number`                | `3`                            | Reconnection attempts before giving up              |

## Text to speech

| Option         | Type          | Default                  | Description                                              |
| -------------- | ------------- | ------------------------ | -------------------------------------------------------- |
| `apiKey`       | `string`      | Required\*               | Your Gemini API key (required if `genai` not provided)   |
| `genai`        | `GoogleGenAI` | Optional                 | Client of `@google/genai` (alternative to `apiKey`)      |
| `model`        | `string`      | `'gemini-3.8-flash-tts'` | Speech model to use                                      |
| `voice`        | `string`      | `'Kore'`                 | One of the 30 prebuilt voices, such as `Puck` or `Aoede` |
| `instructions` | `string`      | `undefined`              | How to say the text, such as `Say cheerfully`            |
| `maxRetry`     | `number`      | `2`                      | Attempts after Gemini blocked a sentence by mistake      |

The [30 prebuilt voices](https://micdrop.dev/docs/text-to-speech/gemini) are listed with their tone in the documentation.

## Speech to speech

```typescript
import { GeminiLive } from '@micdrop/gemini'
import { endCallTool, MicdropServer } from '@micdrop/server'

const realtime = new GeminiLive({
  apiKey: process.env.GEMINI_API_KEY || '',
  model: 'gemini-3.8-live', // Default model
  systemPrompt: 'You are a helpful assistant',
  voice: 'Kore', // Optional, a prebuilt voice

  // Built-in tools (optional)
  tools: [endCallTool()], // Ends the call when the user asks for it
})

new MicdropServer(socket, {
  realtime,
  firstMessage: { generate: true },
})
```

The Micdrop client detects when the user speaks, so the automatic activity detection of Gemini is turned off. Tools are added with `addTool()` right after creating the model, since Gemini reads them when the session opens. When the user interrupts the answer while a tool runs, its result goes in the conversation and reaches the model silently, so it keeps quiet about it.

| Option              | Type     | Default             | Description                                                                                                                                                                                                                                                                                                          |
| ------------------- | -------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`            | `string` | Required            | Your Gemini API key                                                                                                                                                                                                                                                                                                  |
| `systemPrompt`      | `string` | Required            | Instructions of the model                                                                                                                                                                                                                                                                                            |
| `model`             | `string` | `'gemini-3.8-live'` | Live model to use                                                                                                                                                                                                                                                                                                    |
| `voice`             | `string` | `undefined`         | Name of a prebuilt voice, such as `Kore` or `Puck`                                                                                                                                                                                                                                                                   |
| `thinkingLevel`     | `string` | `undefined`         | Reasoning level, required by `gemini-3.8-live-extended-thinking`                                                                                                                                                                                                                                                     |
| `tools`             | `Tool[]` | `[]`                | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call), [`semanticTurnTool()`](https://micdrop.dev/docs/server/semantic-turn-detection) and [`ignoreNoiseTool()`](https://micdrop.dev/docs/server/noise-filtering) |
| `connectionTimeout` | `number` | `5000`              | Time to open the connection, in milliseconds                                                                                                                                                                                                                                                                         |
| `retryDelay`        | `number` | `1000`              | Delay before reconnecting, in milliseconds                                                                                                                                                                                                                                                                           |
| `maxRetry`          | `number` | `3`                 | Reconnection attempts before giving up                                                                                                                                                                                                                                                                               |

`gemini-3.8-live-extended-thinking` reasons before answering and needs a `thinkingLevel`, such as `'low'`.

<details>
<summary><b>Events of <code>GeminiLive</code></b></summary>

<br />

| Event                   | Payload                   | Description                                                            |
| ----------------------- | ------------------------- | ---------------------------------------------------------------------- |
| `Audio`                 | `Buffer`                  | A chunk of the voice of the model, PCM 16 bits, 24 kHz, mono.          |
| `PartialMessage`        | `string`                  | The transcript of the answer so far.                                   |
| `Message`               | `MicdropConversationItem` | A message, a tool call or a tool result was added to the conversation. |
| `ToolCall`              | `MicdropToolCall`         | A tool declared with `emitOutput` ran, with its parameters and output. |
| `CancelLastUserMessage` | none                      | The last user message was dropped because it carried no intent.        |
| `SkipAnswer`            | none                      | The model gave no spoken answer.                                       |
| `EndCall`               | none                      | The model decided that the call is over.                               |
| `Failed`                | none                      | The connection could not be restored after its retries.                |

</details>

## Classifier

Classifies each turn of the user with the [Decisions API](https://aistudio.google.com/docs/decisions-api): yes or no questions, choices and scores answered with calibrated probabilities by `gemini-decision-1`, on text, images, audio, video or PDF.

```typescript
import { choice, GeminiClassifier, noul } from '@micdrop/gemini'
import { MicdropServer } from '@micdrop/server'

const classifier = new GeminiClassifier({
  apiKey: process.env.GEMINI_API_KEY || '',
  questions: {
    intent: choice('What does the user in `turn` want?', {
      billing: 'A charge, an invoice, a refund',
      outage: 'The service is down or slow',
      other: 'Anything else',
    }),
    wantsHuman: noul('Does the user in `turn` ask for a human?'),
  },
})

new MicdropServer(socket, {
  stt,
  agent,
  tts,
  classification: { classifier, waitBeforeAnswer: true },
})
```

See [Gemini Decisions](https://micdrop.dev/docs/classifiers/gemini-decisions) to read the answers and route the call.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/gemini` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
