# @micdrop/openai-agents

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/agents/openai-agents)

Agents of the [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/) for [@micdrop/server](https://micdrop.dev/docs/server): give a voice to an agent you already built, with its instructions, model, tools, guardrails and handoffs.

## Installation

```bash
npm install @micdrop/openai-agents @openai/agents
```

## Usage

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

- `agent` is the agent answering first.
- `systemPrompt` goes before its instructions for this call.
- `runOptions` takes any other option of `run()`, such as `context` or `maxTurns`.
- `tools` and `transforms` work as with every Micdrop agent.

## License

MIT
