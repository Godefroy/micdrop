import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Agent, FallbackAgent } from '../../src/index'
import { serverLimits } from '../../src/limits'
import {
  assertEveryToolCallAnswered,
  Call,
  never,
  ScriptedAgent,
  ScriptedSTT,
  ScriptedTTS,
  scriptedTool,
  sleep,
  waitFor,
} from './fakes'

/**
 * A model, a tool or a provider fails or hangs. The user is never left
 * waiting for good: the client gets the turn back, and the next turn is
 * answered.
 */
describe('Scenario: a tool fails', () => {
  it('hands the error of a tool that throws to the model, which answers', async () => {
    const book = scriptedTool('book', () => {
      throw new Error('No table left')
    })
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(
        [[{ tool: 'book' }, { say: 'Sorry, the restaurant is full.' }]],
        { tools: [book] }
      ),
      tts: new ScriptedTTS(),
    })
    call.say('Book a table for two')
    await call.waitForVoice()
    await call.waitUntilSettled()

    assert.deepEqual(call.conversation, [
      'user: Book a table for two',
      'tool_call: book',
      'tool_result: {"error":"No table left"}',
      'assistant: Sorry, the restaurant is full.',
    ])
    await call.expectAnswersNextTurn()
  })

  it('gives up on a tool past its timeout, and the model answers', async () => {
    const search = scriptedTool('search', () => never(), { timeout: 100 })
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(
        [[{ tool: 'search' }, { say: 'The search is taking too long.' }]],
        { tools: [search] }
      ),
      tts: new ScriptedTTS(),
    })
    call.say('Search the news')
    await call.waitForVoice()
    await call.waitUntilSettled()

    assert.deepEqual(call.conversation, [
      'user: Search the news',
      'tool_call: search',
      'tool_result: {"error":"The tool took longer than 100 ms, its result is not known yet"}',
      'assistant: The search is taking too long.',
    ])
    assertEveryToolCallAnswered(call)
  })

  it('records the result of a tool that returns after its timeout, for the next turn', async () => {
    const search = scriptedTool(
      'search',
      () => sleep(250).then(() => ({ headlines: 3 })),
      { timeout: 100 }
    )
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(
        [[{ tool: 'search' }, { say: 'Still searching.' }]],
        { tools: [search] }
      ),
      tts: new ScriptedTTS(),
    })
    call.say('Search the news')
    await call.waitUntilSettled()
    await sleep(250)
    assert.equal(call.conversation[2], 'tool_result: {"headlines":3}')
  })

  it('reports invalid parameters as the result of the call', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new BrokenJsonAgent({
        systemPrompt: '',
        tools: [scriptedTool('lookup', () => 1)],
      }),
      tts: new ScriptedTTS(),
    })
    call.say('Look it up')
    await call.waitUntilSettled()
    assertEveryToolCallAnswered(call)
    assert.match(call.conversation[2], /^tool_result: {"error":"Invalid/)
  })
})

describe('Scenario: the model fails', () => {
  it('hands the turn back when the model throws', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ throw: '503 Service Unavailable' }]]),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.transport.count('SkipAnswer') >= 1, true)
    assert.equal(call.audioBytes, 0)

    await call.expectAnswersNextTurn()
  })

  it('frees the call from a model that never answers when the user speaks again', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ hang: true }]]),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await waitFor(() => call.agent.started === 1, 'the model to start')
    await sleep(50)
    assert.ok(call.isBusy, 'the answer waits on the model')

    await call.expectAnswersNextTurn('Hello?', { settleFirst: false })
  })

  it('gives up on a model past answerTimeout, and hands the turn back', async () => {
    const agent = new ScriptedAgent([[{ hang: true }]], { answerTimeout: 100 })
    let failures = 0
    agent.on('Failed', () => failures++)
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent,
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(failures, 1)

    await call.expectAnswersNextTurn()
  })

  it('moves on to the next model when the first one hangs', async () => {
    const agent = new FallbackAgent({
      factories: [
        () => new ScriptedAgent([[{ hang: true }]], { answerTimeout: 100 }),
        () => new ScriptedAgent([[{ say: 'Backup model here.' }]]),
      ],
    })
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent,
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await call.waitForVoice()
    await call.waitUntilSettled()
    assert.deepEqual(call.assistantMessages, ['Backup model here.'])
  })

  it('keeps the voice of the answer when the model fails halfway', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([
        [{ say: 'Here is the start ' }, { throw: 'Connection reset' }],
      ]),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await call.waitForVoice()
    await call.waitUntilSettled()
    await call.expectAnswersNextTurn()
  })
})

describe('Scenario: the speech to text fails', () => {
  let transcriptMaxWait: number
  before(() => {
    transcriptMaxWait = serverLimits.transcriptMaxWait
    serverLimits.transcriptMaxWait = 200
  })
  after(() => {
    serverLimits.transcriptMaxWait = transcriptMaxWait
  })

  it('hands the turn back when the speech to text fails', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.stt.failNext = true
    call.say('Lost words')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.agent.started, 0)

    await call.expectAnswersNextTurn()
  })

  it('hands the turn back when the transcript never comes', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.stt.hangNext = true
    call.say('Lost words')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.agent.started, 0)

    // The next turn does not wait for the transcript that never came
    await call.expectAnswersNextTurn()
  })

  it('still answers a transcript that lands after the wait', async () => {
    const stt = new ScriptedSTT()
    stt.manual = true
    const call = await Call.start({
      stt,
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.say()
    await call.waitUntilSettled('the client to get the turn back')

    stt.hear('Sorry, slow line')
    await call.waitForVoice()
    await call.waitUntilSettled()
    assert.deepEqual(call.assistantMessages, ['Answer 0'])
  })
})

describe('Scenario: the text to speech fails', () => {
  it('sends the answer as text and hands the turn back when the voice fails', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ say: 'You will not hear this.' }]]),
      tts: new ScriptedTTS(),
    })
    call.tts.failNext = true
    call.say('Hello')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.audioBytes, 0)
    assert.deepEqual(call.assistantMessages, ['You will not hear this.'])
    assert.ok(
      call.transport.conversation.includes(
        'assistant: You will not hear this.'
      ),
      'the client got the answer as text'
    )

    await call.expectAnswersNextTurn()
  })

  it('frees the voice from a synthesis that never returns when the user speaks again', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.tts.hangNext = true
    call.say('Hello')
    await waitFor(
      () => call.tts.sentences.length === 1,
      'the synthesis to start'
    )
    await sleep(50)
    assert.equal(call.audioBytes, 0)

    await call.expectAnswersNextTurn('Hello?', { settleFirst: false })
  })
})

/** Calls a tool with parameters that are not JSON, as a model can */
class BrokenJsonAgent extends Agent {
  protected async generateAnswer() {
    await this.executeTool({
      role: 'tool_call',
      toolCallId: 'call_0',
      toolName: 'lookup',
      parameters: '{"query": ',
    })
  }
}
