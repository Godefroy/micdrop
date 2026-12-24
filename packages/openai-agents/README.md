<div align="center">

# 🖐️🎤 @micdrop/openai-agents

**Give a voice to your OpenAI Agents SDK agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/openai-agents?color=blue)](https://www.npmjs.com/package/@micdrop/openai-agents)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/openai-agents)](https://www.npmjs.com/package/@micdrop/openai-agents)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/agents/openai-agents) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/openai-agents) · [Website](https://micdrop.dev)

</div>

`OpenaiAgentsAgent` puts an agent you already built with the [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/) on a call, with its instructions, model, tools, guardrails and handoffs.

## Installation

```bash
npm install @micdrop/server @micdrop/openai-agents @openai/agents
```

## Quick start

```typescript
import { Agent } from '@openai/agents'
import { OpenaiAgentsAgent } from '@micdrop/openai-agents'
import { endCallTool, MicdropServer } from '@micdrop/server'

const billing = new Agent({
  name: 'Billing',
  instructions:
    'You answer questions about invoices, in short spoken sentences.',
})

const triage = new Agent({
  name: 'Triage',
  instructions: 'You greet the caller and route them.',
  handoffs: [billing],
})

new MicdropServer(socket, {
  stt,
  tts,
  agent: new OpenaiAgentsAgent({
    agent: triage,
    tools: [endCallTool()],
  }),
})
```

The answer is streamed to the voice as the agent writes it. After a handoff of the SDK, the agent it handed over to answers the next turns (`currentAgent`). The tools and handoffs the SDK runs are recorded in the conversation of the call, and the tools of the call (`endCallTool()`, `handoffTool()`, MCP tools from `@micdrop/mcp`...) are added to whichever agent answers.

## Options

| Option         | Type                | Description                                                                |
| -------------- | ------------------- | -------------------------------------------------------------------------- |
| `agent`        | `Agent` of the SDK  | The agent answering first                                                  |
| `systemPrompt` | `string`            | Goes before its instructions for this call                                 |
| `runOptions`   | options of `run()`  | Any other option, such as `context` or `maxTurns`                          |
| `tools`        | `Tool[]`            | Tools of the call, added to the agent's own                                |
| `transforms`   | `AnswerTransform[]` | Rework the answers, see [extract](https://micdrop.dev/docs/server/extract) |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/openai-agents` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
