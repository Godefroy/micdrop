import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  endCallTool,
  getDefaultLogger,
  handoffTool,
  ignoreNoiseTool,
  type LogEntry,
  Logger,
  resetDeprecations,
  setDefaultLogger,
  STT,
} from '@micdrop/server'
import { z } from 'zod'
import {
  expectAnswer,
  expectEndCall,
  expectHandoff,
  expectLatency,
  expectNoAnswer,
  expectNoEndCall,
  expectNoHandoff,
  expectNoToolCall,
  expectSkipped,
  expectToolCall,
  expectToolCallOrder,
  ScriptedAgent,
  scriptedTool,
  TestCall,
  TextTTS,
} from '../src'

describe('TestCall', () => {
  it('opens with the first message, then answers what the user says', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent(['Our shop opens at nine.']),
      firstMessage: 'Hello, how can I help?',
    })
    assert.deepEqual(call.opening.assistantMessages, ['Hello, how can I help?'])

    const turn = await call.say('When do you open?')
    assert.equal(turn.index, 1)
    assert.equal(turn.user, 'When do you open?')
    assert.deepEqual(turn.userMessages, ['When do you open?'])
    assert.equal(turn.answer, 'Our shop opens at nine.')
    expectAnswer(turn, 'opens at NINE')
    expectAnswer(turn, /nine/)
    expectNoToolCall(turn)
    expectNoEndCall(call)
    expectNoHandoff(call)
    await call.end()
    assert.ok(call.isEnded)
  })

  it('hands the first turn to the user without a first message', async () => {
    const call = await TestCall.start({ agent: new ScriptedAgent(['Hi']) })
    assert.equal(call.opening.messages.length, 0)
    await call.say('Hello')
    assert.equal(call.assistantMessages.length, 1)
    await call.end()
  })

  it('builds the config from a factory, and replaces its stt and tts', async () => {
    let destroyed = false
    class ProviderSTT extends STT {
      transcribe() {
        throw new Error('The real speech to text never runs')
      }
      destroy() {
        destroyed = true
        super.destroy()
      }
    }
    const call = await TestCall.start(async () => ({
      stt: new ProviderSTT(),
      agent: new ScriptedAgent(['Sure']),
    }))
    expectAnswer(await call.say('Can you hear me?'), 'sure')
    assert.ok(destroyed, 'the replaced stt is released')
    await call.end()
  })

  it('records tool calls with their parameters and output', async () => {
    const lookup = scriptedTool(
      'lookup_order',
      ({ id }) => ({
        id,
        status: 'shipped',
      }),
      { inputSchema: z.object({ id: z.string() }) }
    )
    const call = await TestCall.start({
      agent: new ScriptedAgent(
        [
          [
            { tool: 'lookup_order', args: { id: '42', urgent: true } },
            { say: 'Your order 42 has shipped.' },
          ],
        ],
        { tools: [lookup] }
      ),
    })
    const turn = await call.say('Where is my order 42?')
    const toolCall = expectToolCall(turn, 'lookup_order', { id: '42' })
    assert.deepEqual(toolCall.output, { id: '42', status: 'shipped' })
    expectToolCall(turn, 'lookup_order', {
      id: /^\d+$/,
      urgent: (value: unknown) => value === true,
    })
    assert.deepEqual(lookup.calls, [{ id: '42', urgent: true }])
    assert.throws(
      () => expectToolCall(turn, 'lookup_order', { id: '43' }),
      (error: Error) =>
        error.name === 'AssertionError' &&
        error.message.includes('{"id":"43"}') &&
        error.message.includes('Tool call: lookup_order'),
      'the error shows the parameters it got, and the conversation'
    )
    assert.throws(
      () => expectToolCall(turn, 'cancel_order'),
      /got calls of lookup_order/
    )
    assert.throws(
      () => expectNoToolCall(turn, 'lookup_order'),
      /AssertionError|Expected no call/
    )
    await call.end()
  })

  it('checks the order of the tool calls', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent(
        [[{ tool: 'a' }, { tool: 'b' }, { tool: 'c' }, { say: 'Done.' }]],
        { tools: [scriptedTool('a'), scriptedTool('b'), scriptedTool('c')] }
      ),
    })
    await call.say('Go')
    expectToolCallOrder(call, ['a', 'c'])
    assert.throws(() => expectToolCallOrder(call, ['c', 'a']), /a, b, c/)
    await call.end()
  })

  it('follows a handoff to another agent, which answers', async () => {
    const billing = new ScriptedAgent(['Billing here, what is the issue?'])
    const reception = new ScriptedAgent(
      [[{ say: 'Let me transfer you.' }, { tool: 'transfer_to_billing' }]],
      { tools: [handoffTool({ name: 'billing', to: billing })] }
    )
    const call = await TestCall.start({ agent: reception })
    const turn = await call.say('I was charged twice')

    expectHandoff(turn, 'billing')
    expectHandoff(turn, billing)
    assert.equal(turn.handoffs[0].from, reception)
    assert.equal(call.agent, billing)
    // The handoff tool skips the answer of the agent handing over
    assert.deepEqual(turn.assistantMessages, [
      'Billing here, what is the issue?',
    ])
    assert.throws(() => expectHandoff(turn, 'sales'), /transfer_to_billing/)
    await call.end()
  })

  it('records that the agent ended the call, and ends it', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent([[{ tool: 'end_call' }, { say: 'Goodbye!' }]], {
        tools: [endCallTool()],
      }),
    })
    const turn = await call.say('Bye')
    expectEndCall(turn)
    expectEndCall(call)
    expectAnswer(turn, 'goodbye')
    assert.ok(call.isEnded, 'the call is over, as a client stops it')
    await assert.rejects(call.say('Hello?'), /the agent ended it/)
  })

  it('keeps the call open on end call when told to', async () => {
    const call = await TestCall.start(
      {
        agent: new ScriptedAgent([[{ tool: 'end_call' }]], {
          tools: [endCallTool()],
        }),
      },
      { endOnEndCall: false }
    )
    expectEndCall(await call.say('Bye'))
    assert.equal(call.isEnded, false)
    await call.end()
  })

  it('records a turn the agent leaves unanswered', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent([[{ tool: 'ignore_user_noise' }], 'Yes?'], {
        tools: [ignoreNoiseTool()],
      }),
    })
    const noise = await call.say('Hmm')
    expectSkipped(noise)
    assert.ok(noise.cancelled, 'the noise is dropped from the conversation')
    assert.ok(
      !call.conversation.some((m) => m.role === 'user' && m.content === 'Hmm')
    )
    const next = await call.say('Are you there?')
    assert.throws(() => expectSkipped(next), /Yes\?/)
    await call.end()
  })

  it('measures the latency of the agent', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent([
        [
          { wait: 60 },
          { usage: { model: 'test-model', inputTokens: 100, outputTokens: 5 } },
          { say: 'Here you go.' },
        ],
      ]),
    })
    const turn = await call.say('Hi')
    const metrics = await call.waitForMetrics(turn)
    assert.equal(metrics.trigger, 'user')
    assert.equal(metrics.model, 'test-model')
    assert.equal(metrics.usage.inputTokens, 100)
    assert.ok(metrics.latency.llm! >= 50, `llm took ${metrics.latency.llm} ms`)
    expectLatency(metrics, { llm: 2000, total: 2000 })
    assert.throws(() => expectLatency(metrics, { llm: 10 }), /llm took/)
    const summary = await call.end()
    expectLatency(summary.metrics, { llm: { p95: 2000, median: 2000 } })
    assert.throws(
      () =>
        expectLatency(summary.metrics, { stt: { max: 0 }, llm: { max: 1 } }),
      /llm max/
    )
  })

  it('fails a latency limit on a step that was not measured', async () => {
    const call = await TestCall.start(
      { agent: new ScriptedAgent(['Hi']) },
      { tts: false }
    )
    const turn = await call.say('Hello')
    const metrics = await call.waitForMetrics(turn)
    assert.equal(metrics.latency.tts, undefined)
    assert.throws(
      () => expectLatency(metrics, { tts: 1000 }),
      /tts was not measured/
    )
    await call.end()
  })

  it('lets the user speak over an answer', async () => {
    const agent = new ScriptedAgent([
      'Once upon a time, there was a very long story about the sea, the wind and the boats.',
      'Sure, I stop.',
    ])
    // Each word takes 200 ms to play, so the story is still heard
    const call = await TestCall.start(
      { agent },
      { tts: new TextTTS({ wordDuration: 200 }) }
    )
    const story = call.say('Tell me a story', { wait: false })
    await call.waitForAssistantSpeech()
    const stop = await call.say('Stop')
    const first = await story

    assert.ok(first.interrupted, 'the story was cut short')
    assert.ok(call.transport.clears > 0, 'the far end dropped the voice')
    assert.equal(stop.answer, 'Sure, I stop.')
    const metrics = await call.waitForMetrics(first)
    assert.equal(metrics.interrupted, true)
    await call.end()
  })

  it('runs textual, without a voice', async () => {
    const call = await TestCall.start(
      { agent: new ScriptedAgent(['Plain text']), firstMessage: 'Hi' },
      { tts: false }
    )
    expectAnswer(await call.say('Hello'), 'plain text')
    assert.equal(call.transport.audio.length, 0)
    await call.end()
  })

  it('speaks the answers through the fake voice', async () => {
    const tts = new TextTTS()
    const call = await TestCall.start(
      { agent: new ScriptedAgent(['One. Two.']) },
      { tts }
    )
    await call.say('Count')
    assert.deepEqual(tts.sentences, ['One.', 'Two.'])
    assert.ok(call.transport.audio.length > 0)
    await call.end()
  })

  it('refuses a realtime config', async () => {
    await assert.rejects(
      TestCall.start({ realtime: {} as any }),
      /AudioTestCall/
    )
  })

  it('shows the conversation when an answer does not match', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent(['It is sunny.']),
    })
    const turn = await call.say('How is the weather?')
    assert.throws(
      () => expectAnswer(turn, 'rain'),
      (error: Error) =>
        error.message.includes('"rain"') &&
        error.message.includes('User: How is the weather?') &&
        error.message.includes('Assistant: It is sunny.')
    )
    expectNoAnswer(turn, 'rain')
    assert.throws(() => expectNoAnswer(turn), /It is sunny/)
    await call.end()
  })

  it('reads the agent answers as written, its transforms applied', async () => {
    const call = await TestCall.start({
      agent: new ScriptedAgent(['First.', 'Second.']),
    })
    await call.say('One')
    await call.say('Two')
    assert.deepEqual(call.assistantMessages, ['First.', 'Second.'])
    assert.equal(
      call.transcript,
      'User: One\nAssistant: First.\nUser: Two\nAssistant: Second.'
    )
    await call.end()
  })
})

describe('Logs of a test call', () => {
  it('logs the whole call through the logger given, without deprecations', async () => {
    const entries: LogEntry[] = []
    const warnings: LogEntry[] = []
    const previous = getDefaultLogger()
    setDefaultLogger(new Logger({ output: (entry) => warnings.push(entry) }))
    resetDeprecations()
    try {
      const call = await TestCall.start(
        {
          agent: new ScriptedAgent(['Nine.']),
          firstMessage: 'Hello',
        },
        {
          logger: new Logger({
            level: 'debug',
            output: (entry) => entries.push(entry),
          }),
        }
      )
      await call.say('When do you open?')
      await call.end()
    } finally {
      setDefaultLogger(previous)
    }
    assert.ok(entries.some((entry) => entry.message === 'Call started'))
    assert.deepEqual(
      warnings.filter((entry) => entry.fields?.deprecation),
      []
    )
  })
})
