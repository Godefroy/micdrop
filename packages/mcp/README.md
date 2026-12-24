<div align="center">

# 🖐️🎤 @micdrop/mcp

**The tools of any MCP server, in your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/mcp?color=blue)](https://www.npmjs.com/package/@micdrop/mcp)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/mcp)](https://www.npmjs.com/package/@micdrop/mcp)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/agents/mcp) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/mcp) · [Website](https://micdrop.dev)

</div>

`mcpTools()` lists the tools of an [MCP](https://modelcontextprotocol.io) server and hands them to any Micdrop agent or speech to speech model. You choose which ones it gets, and which ones wait for the user to agree.

## Installation

```bash
npm install @micdrop/server @micdrop/mcp @modelcontextprotocol/sdk
```

## Quick start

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

| Option    | Type                                    | Description                                                  |
| --------- | --------------------------------------- | ------------------------------------------------------------ |
| `include` | `string[] \| (tool) => boolean`         | Keeps only these tools                                       |
| `exclude` | `string[] \| (tool) => boolean`         | Leaves these tools out                                       |
| `confirm` | `string[] \| (tool) => boolean \| true` | Tools that run only once the user agreed on the call         |
| `approve` | `({ tool, input }) => boolean`          | Called before every call, which runs only if it returns true |
| `prefix`  | `string`                                | Put before every tool name, to tell several servers apart    |
| `timeout` | `number`                                | How long a call can take, in ms                              |

`confirm: true` picks every tool the server does not mark as read only or harmless, and relies on [`confirmTool()`](https://micdrop.dev/docs/agents/mcp#confirmation-before-an-action) of `@micdrop/server`.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/mcp` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
