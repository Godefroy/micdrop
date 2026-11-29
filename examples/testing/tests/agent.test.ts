import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  expectAnswer,
  expectEndCall,
  expectHandoff,
  expectLatency,
  expectNoToolCall,
  expectPassed,
  expectToolCall,
  scriptedCaller,
  simulateConversation,
  TestCall,
} from '@micdrop/testing'
import { createCallConfig } from '../src/agent'
import { scriptedModel } from './scriptedModel'

/**
 * The real support agent, its tools and its handoff, with a scripted model:
 * these tests run offline, in a few milliseconds, and check the wiring
 * around the model. `agent.live.test.ts` checks the model itself.
 */
describe('Support agent', () => {
  it('opens the call', async () => {
    const call = await TestCall.start(createCallConfig(scriptedModel([])))
    expectAnswer(call.opening, 'how can I help')
    await call.end()
  })

  it('looks an order up, and says its status', async () => {
    const call = await TestCall.start(
      createCallConfig(
        scriptedModel([
          [{ tool: 'lookup_order', input: { orderId: '42' } }],
          'Your order 42 has shipped.',
        ])
      )
    )
    const turn = await call.say('Where is my order 42?')

    const lookup = expectToolCall(turn, 'lookup_order', { orderId: '42' })
    assert.deepEqual(lookup.output, { status: 'shipped', total: 59 })
    expectAnswer(turn, 'shipped')
    expectNoToolCall(turn, 'refund_order')

    const metrics = await call.waitForMetrics(turn)
    expectLatency(metrics, { llm: 500 })
    assert.equal(metrics.usage.inputTokens, 200, 'two requests to the model')
    await call.end()
  })

  it('refuses to refund an order that was not lost', async () => {
    const call = await TestCall.start(
      createCallConfig(
        scriptedModel([
          [{ tool: 'refund_order', input: { orderId: '42' } }],
          'I am sorry, this order cannot be refunded.',
        ])
      )
    )
    const turn = await call.say('Refund my order 42')
    const refund = expectToolCall(turn, 'refund_order')
    assert.deepEqual(refund.output, {
      error: 'Only a lost order can be refunded',
    })
    await call.end()
  })

  it('transfers invoice questions to billing', async () => {
    const call = await TestCall.start(
      createCallConfig(
        scriptedModel([
          [{ tool: 'transfer_to_billing' }],
          // The AI SDK asks the support model once more after the tool, and
          // the agent drops that answer since the handoff skips it
          'Dropped.',
          'Billing here. Which invoice is it about?',
        ])
      )
    )
    const turn = await call.say('I need a copy of my invoice')
    expectHandoff(turn, 'billing')
    expectAnswer(turn, 'billing here')
    await call.end()
  })

  it('follows a whole conversation to its goodbye', async () => {
    const result = await simulateConversation({
      config: () =>
        createCallConfig(
          scriptedModel([
            [{ tool: 'lookup_order', input: { orderId: '43' } }],
            'Your order 43 was lost. Shall I refund it?',
            [{ tool: 'refund_order', input: { orderId: '43' } }],
            'Done, 120 dollars are refunded.',
            [{ tool: 'end_call' }],
            'Goodbye!',
          ])
        ),
      caller: scriptedCaller([
        'My order 43 never came',
        { say: 'Yes please', after: 'refund' },
        'Thanks, goodbye',
      ]),
      assertions: (call) => {
        expectToolCall(call, 'refund_order', { orderId: '43' })
        expectEndCall(call)
      },
    })
    expectPassed(result)
    assert.equal(result.endedBy, 'agent')
  })
})
