# @micdrop/mastra

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/agents/mastra)

[Mastra](https://mastra.ai) agents for [@micdrop/server](https://micdrop.dev/docs/server): give a voice to an agent you already built, with its instructions, model, tools, workflows and memory.

## Installation

```bash
npm install @micdrop/mastra @mastra/core
```

## Usage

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

- `agent` is the Mastra agent answering.
- `systemPrompt` is added to its instructions for this call.
- `memory` (`{ thread, resource }`) keeps the call in a thread of the agent's memory. Mastra then holds the history, and only what was said since its last answer is sent to it.
- `streamOptions` takes any other option of `agent.stream()`, such as `maxSteps` or `modelSettings`.
- `tools` and `transforms` work as with every Micdrop agent.

## License

MIT
