import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  FallbackAgent,
  type MicdropConversation,
  type ToolContext,
} from '../../src/index'
import {
  assertEveryToolCallAnswered,
  Call,
  ScriptedAgent,
  ScriptedSTT,
  ScriptedTTS,
  scriptedTool,
  sleep,
  waitFor,
} from './fakes'

/** A call cut short while the assistant asked a question */
const saved: MicdropConversation = [
  { role: 'system', content: 'The prompt of the previous call' },
  { role: 'assistant', content: 'Hello, what can I do for you?' },
  { role: 'user', content: 'Refund my last order' },
  {
    role: 'tool_call',
    toolCallId: 'call_refund',
    toolName: 'refund',
    parameters: '{"order":"42"}',
  },
]

describe('Scenario: a saved conversation is resumed', () => {
  it('restores the messages without emitting them again', async () => {
    const agent = new ScriptedAgent([], {
      conversation: [
        ...saved.slice(0, 3),
        { role: 'assistant', content: 'Which order?' },
      ],
    })
    const emitted: unknown[] = []
    agent.on('Message', (message) => emitted.push(message))
    await sleep(0)
    assert.equal(agent.isResumed, true)
    assert.deepEqual(agent.conversation[0], {
      role: 'system',
      content: 'You are a test',
    })
    assert.equal(agent.conversation.length, 4)
    assert.deepEqual(emitted, [])
  })

  it('repeats the last question in place of the first message', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([], {
        conversation: [
          ...saved.slice(0, 3),
          { role: 'assistant', content: 'Which order?' },
        ],
      }),
      tts: new ScriptedTTS(),
      firstMessage: 'Hello, what can I do for you?',
    })
    await call.waitForVoice()
    assert.deepEqual(call.tts.sentences, ['Which order?'])
    assert.deepEqual(call.assistantMessages, [
      'Hello, what can I do for you?',
      'Which order?',
    ])
    await call.expectAnswersNextTurn('The last one')
    call.hangUp()
  })

  it('resumes through a FallbackAgent', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new FallbackAgent({
        factories: [
          () =>
            new ScriptedAgent([], {
              conversation: [
                ...saved.slice(0, 3),
                { role: 'assistant', content: 'Which order?' },
              ],
            }),
        ],
      }),
      tts: new ScriptedTTS(),
      firstMessage: 'Hello, what can I do for you?',
    })
    await call.waitForVoice()
    assert.deepEqual(call.tts.sentences, ['Which order?'])
    call.hangUp()
  })

  it('hands the turn to the user when the user spoke last', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([], { conversation: saved.slice(0, 3) }),
      tts: new ScriptedTTS(),
      firstMessage: 'Hello, what can I do for you?',
    })
    assert.ok(
      call.transport.messages.some((message) => message.type === 'SkipAnswer')
    )
    assert.deepEqual(call.tts.sentences, [])
    await call.expectAnswersNextTurn('Are you there?')
    call.hangUp()
  })

  it('tells the model the outcome of an interrupted tool is unknown', async () => {
    const refund = scriptedTool('refund', () => ({ refunded: true }))
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([], { conversation: saved, tools: [refund] }),
      tts: new ScriptedTTS(),
    })
    await sleep(20)
    assert.equal(refund.calls, 0, 'a tool that is not idempotent stays put')
    assertEveryToolCallAnswered(call)
    assert.match(call.conversation.at(-1)!, /outcome is unknown/)
    await call.expectAnswersNextTurn()
    assertEveryToolCallAnswered(call)
    call.hangUp()
  })

  it('runs an interrupted idempotent tool again, with the same id', async () => {
    const contexts: ToolContext[] = []
    const refund = scriptedTool(
      'refund',
      (_input, _agent, context) => {
        contexts.push(context)
        return { refunded: true }
      },
      { idempotent: true }
    )
    const agent = new ScriptedAgent([], {
      conversation: saved,
      tools: [refund],
    })
    const emitted: unknown[] = []
    agent.on('Message', (message) => emitted.push(message))
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent,
      tts: new ScriptedTTS(),
    })
    await waitFor(() => refund.calls === 1, 'the tool to run again')
    await sleep(0)
    assert.equal(contexts[0].toolCallId, 'call_refund')
    assert.deepEqual(call.conversation.slice(-2), [
      'tool_call: refund',
      'tool_result: {"refunded":true}',
    ])
    assert.deepEqual(emitted, [
      {
        role: 'tool_result',
        toolCallId: 'call_refund',
        toolName: 'refund',
        output: '{"refunded":true}',
      },
    ])
    call.hangUp()
  })

  it('puts a result saved late right after its call', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([], {
        conversation: [
          ...saved,
          { role: 'user', content: 'Hello?' },
          {
            role: 'tool_result',
            toolCallId: 'call_refund',
            toolName: 'refund',
            output: '{"refunded":true}',
          },
        ],
      }),
      tts: new ScriptedTTS(),
    })
    assertEveryToolCallAnswered(call)
    assert.deepEqual(call.conversation.slice(-3), [
      'tool_call: refund',
      'tool_result: {"refunded":true}',
      'user: Hello?',
    ])
    call.hangUp()
  })
})

describe('Scenario: a tool reads the context of its call', () => {
  it('gets the id of the call, and a signal aborted when the call ends', async () => {
    const contexts: ToolContext[] = []
    const lookup = scriptedTool('lookup', (_input, _agent, context) => {
      contexts.push(context)
      return { found: true }
    })
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ tool: 'lookup' }, { say: 'Found it.' }]], {
        tools: [lookup],
      }),
      tts: new ScriptedTTS(),
    })
    await call.expectAnswersNextTurn('Look it up')
    assert.equal(contexts[0].toolCallId, 'call_0')
    assert.equal(contexts[0].signal.aborted, false)
    call.hangUp()
    await waitFor(() => !!call.summary, 'the call to end')
    assert.equal(contexts[0].signal.aborted, true)
  })
})
