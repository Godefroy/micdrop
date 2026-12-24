<div align="center">

# 🖐️🎤 @micdrop/testing

**Test your voice agent like the rest of your code**

[![npm version](https://img.shields.io/npm/v/@micdrop/testing?color=blue)](https://www.npmjs.com/package/@micdrop/testing)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/testing)](https://www.npmjs.com/package/@micdrop/testing)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/server/testing) · [Example](https://github.com/Godefroy/micdrop/tree/main/examples/testing) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/testing) · [Website](https://micdrop.dev)

</div>

Simulated calls for a [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) agent, in `node:test`, vitest, jest or any other test runner.

| Tool                                         | What it checks                                 | What runs for real                                     |
| -------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| [`TestCall`](#drive-a-call-with-text)        | What the agent answers and which tools it runs | Your agent, its tools and its handoffs                 |
| [`simulateConversation`](#simulate-a-caller) | Whether a whole conversation reaches its goal  | Your agent, facing a caller played by a model          |
| [`AudioTestCall`](#play-audio-in-real-time)  | Turn taking, silences and interruptions        | Your speech to text, voice detection and turn detector |

## Installation

```bash
npm install --save-dev @micdrop/testing
```

## Drive a call with text

```typescript
import { endCallTool } from '@micdrop/server'
import { expectToolCall, expectAnswer, TestCall } from '@micdrop/testing'
import { it } from 'node:test'
import { createSupportAgent } from '../src/agent'

it('looks the order up', async () => {
  const call = await TestCall.start({
    agent: createSupportAgent(),
    firstMessage: 'Hello, how can I help?',
  })
  const turn = await call.say('Where is my order 42?')
  expectToolCall(turn, 'lookup_order', { orderId: '42' })
  expectAnswer(turn, /shipped/i)
  await call.end()
})
```

`TestCall` runs your agent, its tools, its handoffs and its first message for real, with a fake speech to text that hears what `say()` gives and a fake voice. Nothing goes over the network but what your agent sends to its model.

## Simulate a caller

A simulated caller talks to your agent until one of them hangs up, then assertions and judges check the conversation:

```typescript
import { expectPassed, simulateConversation } from '@micdrop/testing'
import { aiSdkCaller, aiSdkJudge } from '@micdrop/testing/ai-sdk'

const result = await simulateConversation({
  config: () => ({ agent: createSupportAgent() }),
  caller: aiSdkCaller({
    model,
    instructions: 'Your order 42 never came, you want a refund.',
  }),
  judge: aiSdkJudge({ model, criteria: 'The refund was confirmed' }),
})
expectPassed(result)
```

## Play audio in real time

`AudioTestCall` plays WAV files in real time through your real STT, VAD and turn detector, with control over silences and barge-ins. The [documentation](https://micdrop.dev/docs/server/testing) shows a full scenario.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
