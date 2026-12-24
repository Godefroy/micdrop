<div align="center">

# 🖐️🎤 @micdrop/ai-sdk

**Give a voice to any AI SDK model**

[![npm version](https://img.shields.io/npm/v/@micdrop/ai-sdk?color=blue)](https://www.npmjs.com/package/@micdrop/ai-sdk)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/ai-sdk)](https://www.npmjs.com/package/@micdrop/ai-sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/agents/ai-sdk) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/ai-sdk) · [Website](https://micdrop.dev)

</div>

`AiSdkAgent` turns any [AI SDK](https://ai-sdk.dev) model into the agent of a voice call: Anthropic, OpenAI, Google, Mistral, Groq, a local model on Ollama, and every other provider of the AI SDK.

## Installation

```bash
npm install @micdrop/server @micdrop/ai-sdk @ai-sdk/openai
```

Replace `@ai-sdk/openai` with the provider you want. This package relies on AI SDK 7, which needs Node.js 22 or later and providers from the same major version, such as `@ai-sdk/openai` 4.

## Quick start

```typescript
import { AiSdkAgent } from '@micdrop/ai-sdk'
import {
  endCallTool,
  ignoreNoiseTool,
  MicdropServer,
  semanticTurnTool,
} from '@micdrop/server'
import { openai } from '@ai-sdk/openai' // or any other provider

const agent = new AiSdkAgent({
  model: openai('gpt-4o'), // Use any AI SDK compatible model
  systemPrompt: 'You are a helpful assistant',

  // Built-in tools (optional)
  tools: [
    endCallTool(), // Ends the call when the user asks for it
    semanticTurnTool(), // Waits for the end of an unfinished sentence
    ignoreNoiseTool(), // Drops meaningless sounds
  ],

  // Custom AI SDK settings (optional)
  settings: {
    temperature: 0.7,
    maxOutputTokens: 150,
  },

  // Provider specific parameters (optional)
  providerOptions: {
    openai: { reasoningEffort: 'none' },
  },
})

// Use with MicdropServer
new MicdropServer(socket, {
  agent,
  // ... other options
})
```

## Options

| Option            | Type                | Default     | Description                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`           | `LanguageModel`     | Required    | Any AI SDK compatible language model                                                                                                                                                                                                                                                                                 |
| `systemPrompt`    | `string`            | Required    | System prompt for the agent                                                                                                                                                                                                                                                                                          |
| `maxRetry`        | `number`            | `3`         | Maximum number of retries on API failures                                                                                                                                                                                                                                                                            |
| `tools`           | `Tool[]`            | `[]`        | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call), [`semanticTurnTool()`](https://micdrop.dev/docs/server/semantic-turn-detection) and [`ignoreNoiseTool()`](https://micdrop.dev/docs/server/noise-filtering) |
| `transforms`      | `AnswerTransform[]` | `[]`        | [Rework the answers](https://micdrop.dev/docs/server/extract), with `extractJson()` to read a JSON object                                                                                                                                                                                                            |
| `onBeforeAnswer`  | `function`          | `undefined` | Hook called before answer generation, returns `true` to skip it or a text to answer instead                                                                                                                                                                                                                          |
| `settings`        | `CallSettings`      | `{}`        | Additional AI SDK parameters                                                                                                                                                                                                                                                                                         |
| `providerOptions` | `ProviderOptions`   | `{}`        | Provider specific parameters, keyed by provider name                                                                                                                                                                                                                                                                 |

## Change the model

Install its provider and pass another model, the rest of the call stays the same:

```typescript
import { anthropic } from '@ai-sdk/anthropic'
import { google } from '@ai-sdk/google'

new AiSdkAgent({ model: anthropic('claude-haiku-5-5'), systemPrompt })
new AiSdkAgent({ model: google('gemini-3.8-flash'), systemPrompt })
```

A model that reasons thinks before its first word, so set its lowest level in `providerOptions`. The AI SDK lists [its providers](https://ai-sdk.dev/providers/ai-sdk-providers), and the [local models guide](https://micdrop.dev/docs/local-models/agent) runs one on your machine.

<details>
<summary><b>Use <code>AiSdkAgent</code> on its own, and its events</b></summary>

<br />

```typescript
import { AiSdkAgent } from '@micdrop/ai-sdk'
import { openai } from '@ai-sdk/openai'

const agent = new AiSdkAgent({
  model: openai('gpt-4o'),
  systemPrompt: 'You are a helpful assistant',
})

agent.on('Message', (message) => console.log('Message:', message))

agent.addUserMessage('Hello, what can you do?')

// The answer is a text stream, written as the model generates it
agent.answer().on('data', (chunk) => process.stdout.write(chunk))
```

| Event                   | Payload                   | Description                                                             |
| ----------------------- | ------------------------- | ----------------------------------------------------------------------- |
| `Message`               | `MicdropConversationItem` | A message, a tool call or a tool result was added to the conversation.  |
| `ToolCall`              | `MicdropToolCall`         | A tool declared with `emitOutput` ran, with its parameters and output.  |
| `CancelLastUserMessage` | none                      | The last user message was dropped because it carried no intent.         |
| `SkipAnswer`            | none                      | The agent stays silent and waits for the user to finish their sentence. |
| `EndCall`               | none                      | The agent decided that the call is over.                                |
| `Failed`                | none                      | The agent gave up generating an answer after its retries.               |

See the [Agent interface](https://micdrop.dev/docs/agents/custom) for the full contract.

</details>

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/ai-sdk` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
