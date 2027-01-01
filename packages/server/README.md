<div align="center">

# 🖐️🎤 @micdrop/server

**Real-time voice conversations with AI, inside your own Node server**

[![npm version](https://img.shields.io/npm/v/@micdrop/server?color=blue)](https://www.npmjs.com/package/@micdrop/server)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/server)](https://www.npmjs.com/package/@micdrop/server)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/server) · [Getting started](https://micdrop.dev/docs/getting-started) · [Examples](https://micdrop.dev/docs/examples) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/server) · [Website](https://micdrop.dev)

</div>

Micdrop turns the AI agent you already have into one your users can talk to. `@micdrop/server` runs the whole conversation from your backend: it transcribes the user, gets the answer from your agent, and speaks it back while the model is still writing. You choose the models, and your prompts, tools and data stay in your code.

```text
 user speaks ──▶ speech to text ──▶ agent ──▶ text to speech ──▶ user hears
                                      │
                            your tools, your data
```

- **Every provider behind the same interface.** OpenAI, Gemini, Mistral, ElevenLabs, Deepgram, Gladia and [more](#providers), or models running on your own machine. Swapping one means changing one line.
- **Interruptions handled for you.** When the user speaks over the assistant, the model and the voice are cancelled, and the conversation stays consistent.
- **Speech to speech too.** Replace the three stages with [OpenAI Realtime, Gemini Live, Grok Voice or Eleven Realtime](https://micdrop.dev/docs/realtime).
- **Browser, phone app and phone line.** The same agent answers over a WebSocket, [WebRTC](https://micdrop.dev/docs/transports/webrtc), or [Twilio, Vonage, Telnyx and Plivo](https://micdrop.dev/docs/transports/telephony).
- **Ready for production.** [Latency and usage of each turn](https://micdrop.dev/docs/server/metrics), [timeouts and fallbacks](https://micdrop.dev/docs/server/reliability), [OpenTelemetry](https://micdrop.dev/docs/server/opentelemetry), [simulated calls](https://micdrop.dev/docs/server/testing) in your tests.

## Installation

Install the server with the providers you picked, here Gladia, OpenAI and ElevenLabs:

```bash
npm install @micdrop/server @micdrop/gladia @micdrop/openai @micdrop/elevenlabs ws
```

Starting from scratch? `npm create micdrop@latest` writes the client and the server for you.

## Quick start

```typescript
import { ElevenLabsTTS } from '@micdrop/elevenlabs'
import { GladiaSTT } from '@micdrop/gladia'
import { OpenaiAgent } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'
import { WebSocketServer } from 'ws'

const wss = new WebSocketServer({ port: 8081 })

wss.on('connection', (socket) => {
  new MicdropServer(socket, {
    firstMessage: 'How can I help you today?',

    stt: new GladiaSTT({
      apiKey: process.env.GLADIA_API_KEY || '',
    }),

    agent: new OpenaiAgent({
      apiKey: process.env.OPENAI_API_KEY || '',
      systemPrompt: 'You are a helpful assistant',
    }),

    tts: new ElevenLabsTTS({
      apiKey: process.env.ELEVENLABS_API_KEY || '',
      voiceId: process.env.ELEVENLABS_VOICE_ID || '',
    }),
  })
})
```

Then call it from a page with [`@micdrop/web`](https://github.com/Godefroy/micdrop/tree/main/packages/web):

```typescript
import { Micdrop } from '@micdrop/web'

button.onclick = () => Micdrop.start({ url: 'ws://localhost:8081' })
```

## Providers

| Package                                                                                              | Speech to text | Agent | Text to speech | Speech to speech |
| ---------------------------------------------------------------------------------------------------- | :------------: | :---: | :------------: | :--------------: |
| [`@micdrop/openai`](https://github.com/Godefroy/micdrop/tree/main/packages/openai)                   |       ✅       |  ✅   |       ✅       |        ✅        |
| [`@micdrop/gemini`](https://github.com/Godefroy/micdrop/tree/main/packages/gemini)                   |       ✅       |  ✅   |       ✅       |        ✅        |
| [`@micdrop/mistral`](https://github.com/Godefroy/micdrop/tree/main/packages/mistral)                 |       ✅       |  ✅   |       ✅       |                  |
| [`@micdrop/ai-sdk`](https://github.com/Godefroy/micdrop/tree/main/packages/ai-sdk), any AI SDK model |                |  ✅   |                |                  |
| [`@micdrop/mastra`](https://github.com/Godefroy/micdrop/tree/main/packages/mastra)                   |                |  ✅   |                |                  |
| [`@micdrop/openai-agents`](https://github.com/Godefroy/micdrop/tree/main/packages/openai-agents)     |                |  ✅   |                |                  |
| [`@micdrop/elevenlabs`](https://github.com/Godefroy/micdrop/tree/main/packages/elevenlabs)           |       ✅       |       |       ✅       |        ✅        |
| [`@micdrop/grok`](https://github.com/Godefroy/micdrop/tree/main/packages/grok)                       |       ✅       |       |       ✅       |        ✅        |
| [`@micdrop/deepgram`](https://github.com/Godefroy/micdrop/tree/main/packages/deepgram)               |       ✅       |       |       ✅       |                  |
| [`@micdrop/gradium`](https://github.com/Godefroy/micdrop/tree/main/packages/gradium)                 |       ✅       |       |       ✅       |                  |
| [`@micdrop/gladia`](https://github.com/Godefroy/micdrop/tree/main/packages/gladia)                   |       ✅       |       |                |                  |
| [`@micdrop/assemblyai`](https://github.com/Godefroy/micdrop/tree/main/packages/assemblyai)           |       ✅       |       |                |                  |
| [`@micdrop/speechmatics`](https://github.com/Godefroy/micdrop/tree/main/packages/speechmatics)       |       ✅       |       |                |                  |
| [`@micdrop/cartesia`](https://github.com/Godefroy/micdrop/tree/main/packages/cartesia)               |                |       |       ✅       |                  |
| [`@micdrop/inworld`](https://github.com/Godefroy/micdrop/tree/main/packages/inworld)                 |                |       |       ✅       |                  |

These run on your machine, with no API key: [`@micdrop/whisper`](https://github.com/Godefroy/micdrop/tree/main/packages/whisper) and [`@micdrop/tinyasr`](https://github.com/Godefroy/micdrop/tree/main/packages/tinyasr) for speech to text, and [`@micdrop/kokoro`](https://github.com/Godefroy/micdrop/tree/main/packages/kokoro), [`@micdrop/piper`](https://github.com/Godefroy/micdrop/tree/main/packages/piper), [`@micdrop/neutts`](https://github.com/Godefroy/micdrop/tree/main/packages/neutts), [`@micdrop/phonon`](https://github.com/Godefroy/micdrop/tree/main/packages/phonon), [`@micdrop/pocket-tts`](https://github.com/Godefroy/micdrop/tree/main/packages/pocket-tts) and [`@micdrop/qwen-tts`](https://github.com/Godefroy/micdrop/tree/main/packages/qwen-tts) for the voice.

For anything else, extend [`Agent`](https://micdrop.dev/docs/agents/custom), [`STT`](https://micdrop.dev/docs/speech-to-text/custom), [`TTS`](https://micdrop.dev/docs/text-to-speech/custom) or [`Realtime`](https://micdrop.dev/docs/realtime#writing-your-own).

## Recipes

### Let the agent run your code

A tool has a name, a description and a [Zod](https://zod.dev) schema. It runs on your server when the model decides to call it.

```typescript
import { endCallTool } from '@micdrop/server'
import { z } from 'zod'

const agent = new OpenaiAgent({
  apiKey: process.env.OPENAI_API_KEY || '',
  systemPrompt: 'You help customers with their orders',
  tools: [
    endCallTool(), // Hangs up when the user says goodbye
    {
      name: 'get_order',
      description: 'Get the status of an order',
      inputSchema: z.object({ orderId: z.string() }),
      execute: ({ orderId }) => db.orders.find(orderId),
    },
  ],
})
```

`semanticTurnTool()`, `ignoreNoiseTool()`, `handoffTool()` and `confirmTool()` cover other common needs, and [`@micdrop/mcp`](https://github.com/Godefroy/micdrop/tree/main/packages/mcp) brings the tools of any MCP server. See [tools](https://micdrop.dev/docs/server/tools).

### Authenticate the call

The client sends its `params` before anything else. Validate them, and refuse the call before any provider is contacted.

```typescript
import {
  handleError,
  MicdropError,
  MicdropErrorCode,
  MicdropServer,
  waitForParams,
} from '@micdrop/server'
import { z } from 'zod'

const paramsSchema = z.object({ token: z.string() })

wss.on('connection', async (socket) => {
  try {
    const { token } = await waitForParams(socket, paramsSchema.parse)
    if (!isValidToken(token)) {
      throw new MicdropError(MicdropErrorCode.Unauthorized, 'Invalid token')
    }
    new MicdropServer(socket, { stt, agent, tts })
  } catch (error) {
    handleError(socket, error)
  }
})
```

See [auth and parameters](https://micdrop.dev/docs/server/auth-and-parameters).

### Save the conversation and measure the latency

```typescript
const server = new MicdropServer(socket, { stt, agent, tts })

server.on('Message', (message) => db.messages.insert(message))

server.on('Metrics', (turn) => {
  console.log(`Answered in ${turn.latency.total} ms`)
})

server.on('End', ({ conversation, duration, metrics }) => {
  console.log(`${conversation.length} messages in ${duration} s`)
  console.log(`Median latency of ${metrics.latency.total?.median} ms`)
})
```

A saved conversation goes back in the `conversation` option of the agent to [resume the call](https://micdrop.dev/docs/server/resume-conversation).

### Switch provider when one fails

```typescript
import { FallbackAgent } from '@micdrop/server'

const agent = new FallbackAgent({
  factories: [
    () => new OpenaiAgent({ apiKey, systemPrompt, answerTimeout: 5000 }),
    () => new MistralAgent({ apiKey: mistralKey, systemPrompt }),
  ],
})
```

The next agent answers the same turn from the same conversation. `FallbackSTT` and `FallbackTTS` do the same for [speech to text](https://micdrop.dev/docs/speech-to-text/fallback) and [text to speech](https://micdrop.dev/docs/text-to-speech/fallback).

### Use one speech to speech model

```typescript
import { OpenaiRealtime } from '@micdrop/openai'

new MicdropServer(socket, {
  firstMessage: { generate: true },
  realtime: new OpenaiRealtime({
    apiKey: process.env.OPENAI_API_KEY || '',
    systemPrompt: 'You are a helpful assistant',
  }),
})
```

### Answer a phone call

```typescript
import { TwilioTransport } from '@micdrop/telephony'
import '@micdrop/silero/node'

new MicdropServer(new TwilioTransport(socket), {
  turns: { vad: 'silero' }, // A phone line needs the server to find the turns
  stt,
  agent,
  tts,
})
```

### Transcribe only, or answer in writing

`agent` and `tts` are optional. A speech to text alone makes a [dictation](https://micdrop.dev/docs/server/dictation) tool, and an agent with no voice answers in writing.

```typescript
new MicdropServer(socket, { stt })
```

## API

### Options

| Option            | Type                               | Description                                                                                                                                                          |
| ----------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stt`             | `STT`                              | Speech to text of the user, required unless you pass `realtime`                                                                                                      |
| `agent`           | `Agent`                            | Writes the answers                                                                                                                                                   |
| `tts`             | `TTS`                              | Gives the answers a voice                                                                                                                                            |
| `realtime`        | `Realtime`                         | [Speech to speech model](https://micdrop.dev/docs/realtime), in place of the three above                                                                             |
| `firstMessage`    | `string \| { generate: true }`     | [Opening line](https://micdrop.dev/docs/server/first-message), fixed or written by the agent. Without it, the user speaks first                                      |
| `partialMessages` | `boolean`                          | Sends the [answer as it is written](https://micdrop.dev/docs/server/partial-messages) to the client                                                                  |
| `turns`           | `{ vad?, detector?, maxWait? }`    | Finds the turns [on the server](https://micdrop.dev/docs/server/vad), and [waits for the end of a sentence](https://micdrop.dev/docs/server/semantic-turn-detection) |
| `classification`  | `{ classifier, sendToClient?, … }` | Runs a [classifier](https://micdrop.dev/docs/classifiers) on each turn of the user                                                                                   |
| `audioFilters`    | `AudioFilter[]`                    | [Filters the audio](https://micdrop.dev/docs/server/audio-filters) of the user, noise suppression for instance                                                       |
| `logger`          | `MicdropLoggerInput`               | A level such as `'debug'`, or your own pino, winston or Fastify [logger](https://micdrop.dev/docs/server/logging)                                                    |
| `callId`          | `string`                           | Id of the call in its log lines, random by default                                                                                                                   |

### Methods

| Method                                              | Description                                                    |
| --------------------------------------------------- | -------------------------------------------------------------- |
| `say(text)`                                         | Speaks a text and adds it to the conversation                  |
| `speak(textOrStream)`                               | Speaks a text or a text stream                                 |
| `answer()`                                          | Asks the agent for an answer to the conversation               |
| `cancel()`                                          | Stops the answer under way, and drops the ones waiting         |
| `addUserMessage(text)`, `addAssistantMessage(text)` | Adds a message to the conversation, and sends it to the client |
| `addSystemMessage(text)`                            | Adds an instruction the agent reads with its next answer       |
| `endCall()`                                         | Ends the call once the answer under way has been spoken        |
| `close(reason?)`                                    | Ends the call now                                              |

`conversation`, `agent`, `callId`, `isBusy` and `isEnded` tell where the call stands.

### Events

| Event                                   | Payload                                   | Emitted when                                                   |
| --------------------------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| `Message`                               | `MicdropConversationItem`                 | A message, a tool call or a tool result joins the conversation |
| `Metrics`                               | `MicdropTurnMetrics`, content of the turn | A turn is over, with its latency and usage                     |
| `UserStartSpeaking`, `UserStopSpeaking` | none                                      | A turn of the user starts or ends                              |
| `UserAudio`                             | `Buffer`                                  | Audio of the user arrives, PCM 16 bits, 16 kHz, mono           |
| `AssistantAudio`                        | `Buffer`, sample rate                     | A chunk of the voice goes out, PCM 16 bits, mono               |
| `End`                                   | `MicdropCallSummary`                      | The call is over, with its conversation, duration and metrics  |

## Going further

| Build                                                                               | Run                                                                                         |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Hand over to another agent](https://micdrop.dev/docs/agents/handoff)               | [With Fastify](https://micdrop.dev/docs/server/with-fastify)                                |
| [Extract data from the answers](https://micdrop.dev/docs/server/extract)            | [With NestJS](https://micdrop.dev/docs/server/with-nestjs)                                  |
| [Record the call](https://micdrop.dev/docs/server/recording-audio)                  | [On Cloudflare Workers](https://micdrop.dev/docs/server/cloudflare-workers)                 |
| [Check in when the user stays silent](https://micdrop.dev/docs/server/idle-timeout) | [Load test, 1,000 calls on a laptop](https://micdrop.dev/docs/server/reliability#load-test) |
| [Drop meaningless sounds](https://micdrop.dev/docs/server/noise-filtering)          | [The protocol, frame by frame](https://micdrop.dev/docs/server/protocol)                    |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
