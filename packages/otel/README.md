<div align="center">

# 🖐️🎤 @micdrop/otel

**OpenTelemetry traces for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/otel?color=blue)](https://www.npmjs.com/package/@micdrop/otel)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/otel)](https://www.npmjs.com/package/@micdrop/otel)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/server/opentelemetry) · [Metrics](https://micdrop.dev/docs/server/metrics) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/otel) · [Website](https://micdrop.dev)

</div>

Each call becomes a trace in the backend you already use, with a span for every turn and, under it, the transcription, the answer and the voice. You see where the silence came from, and what each turn consumed.

## Installation

```bash
npm install @micdrop/server @micdrop/otel @opentelemetry/api
```

## Quick start

Register an OpenTelemetry SDK once, with the exporter of your backend, then trace each call right after creating its server:

```typescript
import { MicdropServer } from '@micdrop/server'
import { traceCall } from '@micdrop/otel'

wss.on('connection', (socket) => {
  const server = new MicdropServer(socket, { stt, agent, tts })
  traceCall(server, { attributes: { 'user.id': userId } })
})
```

## Spans

| Span               | Covers                                                           |
| ------------------ | ---------------------------------------------------------------- |
| `micdrop.call`     | The whole call, with its totals and latency percentiles          |
| `micdrop.turn`     | A turn, from the user speaking to the end of the answer          |
| `micdrop.stt`      | The user speaking, until the transcript is ready                 |
| `chat <model>`     | The answer of the agent, with its tokens and time to first token |
| `micdrop.tts`      | The voice, from the first text to its last chunk                 |
| `micdrop.realtime` | The answer of a realtime model                                   |

## Messages and answers

`recordContent: true` adds the messages sent to the model and its answer to each `chat` span, under `gen_ai.input.messages` and `gen_ai.output.messages`. It is off by default, since transcripts are personal data.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
