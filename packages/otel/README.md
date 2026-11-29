# @micdrop/otel

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/server/opentelemetry)

OpenTelemetry tracing for [@micdrop/server](https://micdrop.dev/docs/server). Each call becomes a trace: a span for the call, one for each turn, and under each turn one for the transcription, the answer and the voice, with their latency, the tokens of the model and what the providers were sent.

## Installation

```bash
npm install @micdrop/otel @opentelemetry/api
```

## Usage

Register an OpenTelemetry SDK once, with the exporter of your backend, then trace each call right after creating its server:

```typescript
import { MicdropServer } from '@micdrop/server'
import { traceCall } from '@micdrop/otel'

wss.on('connection', (socket) => {
  const server = new MicdropServer(socket, { stt, agent, tts })
  traceCall(server, { attributes: { 'user.id': userId } })
})
```

| Span | Covers |
| --- | --- |
| `micdrop.call` | The whole call, with its totals and latency percentiles |
| `micdrop.turn` | A turn, from the user speaking to the end of the answer |
| `micdrop.stt` | The user speaking, until the transcript is ready |
| `chat <model>` | The answer of the agent, with its tokens and time to first token |
| `micdrop.tts` | The voice, from the first text to its last chunk |
| `micdrop.realtime` | The answer of a realtime model |

`recordContent: true` adds the messages sent to the model and its answer to each `chat` span, under `gen_ai.input.messages` and `gen_ai.output.messages`. It is off by default, since transcripts are personal data.

## License

MIT
