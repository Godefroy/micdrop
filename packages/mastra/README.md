<div align="center">

# 🖐️🎤 @micdrop/mastra

**Give a voice to your Mastra agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/mastra?color=blue)](https://www.npmjs.com/package/@micdrop/mastra)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/mastra)](https://www.npmjs.com/package/@micdrop/mastra)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/agents/mastra) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/mastra) · [Website](https://micdrop.dev)

</div>

`MastraAgent` puts an agent you already built with [Mastra](https://mastra.ai) on a call, with its instructions, model, tools, workflows and memory.

## Installation

```bash
npm install @micdrop/server @micdrop/mastra @mastra/core
```

## Quick start

```typescript
import { Agent } from '@mastra/core/agent'
import { MastraAgent } from '@micdrop/mastra'
import { endCallTool, MicdropServer } from '@micdrop/server'

const supportAgent = new Agent({
  id: 'support',
  name: 'Support',
  instructions:
    'You help customers with their orders. Answer in short spoken sentences.',
  model: 'openai/gpt-5-mini',
  tools: { getOrder },
})

new MicdropServer(socket, {
  stt,
  tts,
  agent: new MastraAgent({
    agent: supportAgent,
    tools: [endCallTool()],
  }),
})
```

The answer is streamed to the voice as the agent writes it. The tools the Mastra agent runs are recorded in the conversation of the call, and the tools of the call (`endCallTool()`, `handoffTool()`, MCP tools from `@micdrop/mcp`...) are added to its own.

## Options

| Option          | Type                   | Description                                                                |
| --------------- | ---------------------- | -------------------------------------------------------------------------- |
| `agent`         | `Agent` of Mastra      | The agent answering                                                        |
| `systemPrompt`  | `string`               | Added to its instructions for this call                                    |
| `memory`        | `{ thread, resource }` | Keeps the call in a thread of the agent's memory                           |
| `streamOptions` | options of `stream()`  | Any other option, such as `maxSteps` or `modelSettings`                    |
| `tools`         | `Tool[]`               | Tools of the call, added to the agent's own                                |
| `transforms`    | `AnswerTransform[]`    | Rework the answers, see [extract](https://micdrop.dev/docs/server/extract) |

With `memory`, Mastra holds the history of the thread, and only what was said since its last answer is sent to it.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/mastra` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
