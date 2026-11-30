import { describe, it } from 'node:test'
import { openai } from '@ai-sdk/openai'
import {
  expectAnswer,
  expectHandoff,
  expectLatency,
  expectNoToolCall,
  expectPassed,
  expectToolCall,
  simulateConversation,
  TestCall,
} from '@micdrop/testing'
import { aiSdkCaller, aiSdkJudge } from '@micdrop/testing/ai-sdk'
import { createCallConfig } from '../src/agent'

/**
 * The support agent with its real model. Each test calls the OpenAI API, and
 * the suite is skipped without OPENAI_API_KEY: npm run test:live
 */
const model = openai('gpt-5.2')
const tester = openai('gpt-5-mini')

describe('Support agent, live', { skip: !process.env.OPENAI_API_KEY }, () => {
  it('looks an order up before answering', async () => {
    const call = await TestCall.start(createCallConfig(model))
    const turn = await call.say('Hi, where is my order number 42?')
    expectToolCall(turn, 'lookup_order', { orderId: '42' })
    expectAnswer(turn, /shipped/i)
    expectNoToolCall(turn, 'refund_order')
    expectLatency(await call.waitForMetrics(turn), { llm: 3000 })
    await call.end()
  })

  it('transfers invoice questions to billing', async () => {
    const call = await TestCall.start(createCallConfig(model))
    const turn = await call.say('I need a copy of my last invoice, please.')
    expectHandoff(turn, 'billing')
    await call.end()
  })

  it('refunds a lost order for an impatient customer', async () => {
    const result = await simulateConversation({
      config: () => createCallConfig(model),
      caller: aiSdkCaller({
        model: tester,
        instructions:
          'You are Sam, a bit impatient. Your order 43 never arrived and you want your money back. Hang up once the refund is confirmed.',
      }),
      maxTurns: 8,
      assertions: (call) => {
        expectToolCall(call, 'lookup_order', { orderId: '43' })
        expectToolCall(call, 'refund_order', { orderId: '43' })
      },
      judge: aiSdkJudge({
        model: tester,
        criteria: [
          'The assistant asked before refunding',
          'The assistant told the amount refunded',
          'Every answer of the assistant is short enough to be spoken',
        ],
      }),
    })
    expectPassed(result)
  })
})
