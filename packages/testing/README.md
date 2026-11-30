# @micdrop/testing

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/server/testing)

Test your [@micdrop/server](https://micdrop.dev/docs/server) voice agent in any test runner (`node:test`, vitest, jest): simulated calls driven with text, simulated callers played by a model, and audio scenarios that go through your real speech to text and turn detection.

## Installation

```bash
npm install --save-dev @micdrop/testing
```

## Usage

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

`AudioTestCall` plays WAV files in real time through your real STT, VAD and turn detector, with control over silences and barge-ins.

See the [documentation](https://micdrop.dev/docs/server/testing) for every option.
