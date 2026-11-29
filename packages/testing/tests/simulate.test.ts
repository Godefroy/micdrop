import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { endCallTool } from '@micdrop/server'
import { MockLanguageModelV4 } from 'ai/test'
import {
  expectPassed,
  expectToolCall,
  ScriptedAgent,
  scriptedCaller,
  scriptedTool,
  simulateConversation,
} from '../src'
import { aiSdkCaller, aiSdkJudge } from '../src/ai-sdk'

/** A model of the AI SDK that answers the given texts in turn, offline */
function mockModel(texts: string[]) {
  let index = 0
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: texts[index++] ?? '' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: {
          total: 10,
          noCache: 10,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    }),
  })
  return model
}

function supportAgent() {
  return new ScriptedAgent(
    [
      'Sure, what is your order number?',
      [
        { tool: 'refund_order', args: { orderId: '42' } },
        { say: 'Your order 42 is refunded.' },
      ],
      [{ say: 'Goodbye!' }, { tool: 'end_call' }],
    ],
    {
      tools: [
        scriptedTool('refund_order', () => ({ ok: true })),
        endCallTool(),
      ],
    }
  )
}

describe('simulateConversation', () => {
  it('runs a scripted caller until the agent ends the call', async () => {
    const result = await simulateConversation({
      config: () => ({
        agent: supportAgent(),
        firstMessage: 'Hi, support here.',
      }),
      caller: scriptedCaller([
        'I want a refund',
        { say: 'It is 42', after: 'order number' },
        'Thanks, bye',
        'Never said',
      ]),
      assertions: (call) => {
        expectToolCall(call, 'refund_order', { orderId: '42' })
      },
      judge: {
        polite: ({ transcript }) => transcript.includes('Goodbye'),
      },
    })
    expectPassed(result)
    assert.equal(result.endedBy, 'agent')
    assert.equal(result.call.turns.length, 3)
    assert.deepEqual(result.messages[0], {
      role: 'agent',
      content: 'Hi, support here.',
    })
    assert.deepEqual(Object.keys(result.verdicts), ['assertions', 'polite'])
  })

  it('stops when the caller hangs up, or when the turns run out', async () => {
    const hungUp = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent() }),
      caller: ({ turn }) => (turn < 3 ? `Line ${turn}` : null),
    })
    assert.equal(hungUp.endedBy, 'caller')
    assert.equal(hungUp.call.turns.length, 2)
    assert.ok(hungUp.passed, 'nothing to check passes')

    const outOfTurns = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent() }),
      caller: () => 'Again',
      maxTurns: 3,
    })
    assert.equal(outOfTurns.endedBy, 'maxTurns')
    assert.equal(outOfTurns.call.turns.length, 3)

    const stopped = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent(['A', 'B', 'Done']) }),
      caller: () => 'Next',
      stopWhen: (_call, turn) => turn.answer === 'B',
    })
    assert.equal(stopped.endedBy, 'stopWhen')
  })

  it('says a last line before hanging up', async () => {
    const result = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent(['Bye!']) }),
      caller: () => ({ say: 'Goodbye', hangUp: true }),
    })
    assert.equal(result.endedBy, 'caller')
    assert.equal(result.transcript, 'User: Goodbye\nAssistant: Bye!')
  })

  it('fails with the reasons and the conversation', async () => {
    const result = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent(['I cannot help.']) }),
      caller: scriptedCaller(['Refund me']),
      assertions: (call) => {
        expectToolCall(call, 'refund_order')
      },
      judge: () => ({ pass: false, reason: 'No refund offered' }),
    })
    assert.equal(result.passed, false)
    assert.equal(result.verdicts.assertions.pass, false)
    assert.throws(
      () => expectPassed(result),
      (error: Error) =>
        error.message.includes('judge: No refund offered') &&
        error.message.includes('assertions: Expected a call of the tool') &&
        error.message.includes('Assistant: I cannot help.')
    )
  })

  it('counts a judge that throws as a failure', async () => {
    const result = await simulateConversation({
      config: () => ({ agent: new ScriptedAgent() }),
      caller: scriptedCaller(['Hi']),
      judge: () => {
        throw new Error('Rate limited')
      },
    })
    assert.equal(result.passed, false)
    assert.match(result.verdicts.judge.reason!, /Rate limited/)
  })

  it('checks that the agent said something before a line', async () => {
    await assert.rejects(
      simulateConversation({
        config: () => ({ agent: new ScriptedAgent(['Hello']) }),
        caller: scriptedCaller(['Hi', { say: 'It is 42', after: /order/ }]),
      }),
      /Expected the agent to say/
    )
  })
})

describe('aiSdkCaller', () => {
  it('plays the user with a model, and hangs up when it writes so', async () => {
    const model = mockModel([
      'Hi, I want a refund for my order.',
      'It is 42.',
      'Great, thank you. Goodbye! [HANG UP]',
    ])
    const result = await simulateConversation({
      config: () => ({ agent: supportAgent() }),
      caller: aiSdkCaller({ model, instructions: 'Your order 42 never came.' }),
    })
    assert.equal(result.call.turns.length, 3)
    assert.equal(result.call.turns[2].user, 'Great, thank you. Goodbye!')
    expectToolCall(result.call, 'refund_order', { orderId: '42' })

    // The caller reads the agent as the user of its own conversation
    const prompt = model.doGenerateCalls[1].prompt
    assert.equal(prompt[0].role, 'system')
    assert.match(JSON.stringify(prompt[0]), /Your order 42 never came/)
    const roles = prompt.slice(1).map((message) => message.role)
    assert.deepEqual(roles, ['user', 'assistant', 'user'])
  })
})

describe('aiSdkJudge', () => {
  const input = {
    transcript: 'User: Hi\nAssistant: Hello',
    messages: [],
    call: {} as any,
  }

  it('passes when the model passes every criterion', async () => {
    const judge = aiSdkJudge({
      model: mockModel([
        '```json\n{"criteria": [{"criterion": "Greets", "pass": true, "reason": "It says hello"}]}\n```',
      ]),
      criteria: 'Greets',
    })
    assert.deepEqual(await judge(input), { pass: true, reason: undefined })
  })

  it('fails with the reasons of the failed criteria', async () => {
    const judge = aiSdkJudge({
      model: mockModel([
        '{"criteria": [{"criterion": "Greets", "pass": true, "reason": "ok"}, {"criterion": "Refunds", "pass": false, "reason": "No refund"}]}',
      ]),
      criteria: ['Greets', 'Refunds'],
    })
    assert.deepEqual(await judge(input), {
      pass: false,
      reason: 'Refunds: No refund',
    })
  })

  it('fails on an answer without a verdict, or missing criteria', async () => {
    const garbled = aiSdkJudge({
      model: mockModel(['Looks good']),
      criteria: 'Greets',
    })
    assert.equal(((await garbled(input)) as any).pass, false)
    const partial = aiSdkJudge({
      model: mockModel([
        '{"criteria": [{"criterion": "A", "pass": true, "reason": "ok"}]}',
      ]),
      criteria: ['A', 'B'],
    })
    assert.deepEqual(await partial(input), {
      pass: false,
      reason: 'The judge left criteria out',
    })
  })
})
