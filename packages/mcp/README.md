# @micdrop/mcp

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/agents/mcp)

Tools of [MCP](https://modelcontextprotocol.io) servers for the agents of [@micdrop/server](https://micdrop.dev/docs/server).

## Installation

```bash
npm install @micdrop/mcp @modelcontextprotocol/sdk
```

## Usage

```typescript
import { mcpTools } from '@micdrop/mcp'
import { OpenaiAgent } from '@micdrop/openai'
import { endCallTool } from '@micdrop/server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const client = new Client({ name: 'voice-agent', version: '1.0.0' })
await client.connect(
  new StreamableHTTPClientTransport(new URL('https://shop.example.com/mcp'))
)

const agent = new OpenaiAgent({
  apiKey: process.env.OPENAI_API_KEY || '',
  systemPrompt: 'You help customers with their orders',
  tools: [
    ...(await mcpTools(client, {
      exclude: ['delete_account'],
      confirm: ['cancel_order'],
    })),
    endCallTool(),
  ],
})
```

`mcpTools()` lists the tools once. Call it again to pick up tools the server added since.

## Options

- `include` keeps only some tools, by name or with a function.
- `exclude` leaves some tools out, by name or with a function.
- `confirm` makes some tools wait for the user to agree on the call, see `confirmTool()` in `@micdrop/server`. `true` picks every tool the server does not mark as read only or harmless.
- `approve` is called before every call, which runs only if it returns true.
- `prefix` goes before the name of every tool, to tell several servers apart.
- `timeout` limits how long a call takes, in ms.

## License

MIT
