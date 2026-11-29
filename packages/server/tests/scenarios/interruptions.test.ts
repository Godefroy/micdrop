import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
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
 * The user speaks over the assistant. Whatever the assistant was doing, it
 * stops, the call keeps a conversation every model accepts, and the next turn
 * is answered.
 */
describe('Scenario: the user interrupts the assistant', () => {
  it('stops speaking mid-sentence when the user talks over it', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([
        [
          {
            say: 'Let me tell you a very long story about the sea and the wind.',
          },
        ],
      ]),
      tts: new ScriptedTTS(),
    })
    call.tts.wordDelay = 30
    call.say('Tell me a story')
    await call.waitForVoice()

    call.startSpeaking()
    const audioAtInterruption = call.audioBytes
    const clears = call.transport.clears
    assert.ok(clears >= 1, 'the far end was told to drop the voice it holds')
    await sleep(150)
    assert.equal(
      call.audioBytes,
      audioAtInterruption,
      'no voice of the interrupted answer went out after the interruption'
    )
    assert.ok(call.tts.cancels >= 1)

    call.sendAudio()
    call.stopSpeaking()
    await call.waitForVoice(audioAtInterruption, 'the answer to the new turn')
    await call.waitUntilSettled()
    // The model wrote its answer whole before the voice caught up, so it
    // stays in the conversation, followed by the answer to the new turn
    assert.equal(call.assistantMessages.length, 2)
    assert.equal(call.assistantMessages[1], 'Answer 1')
  })

  it('keeps the result of a tool cut short in its place, and answers the next turn', async () => {
    const lookup = scriptedTool('lookup', () =>
      sleep(300).then(() => ({ weather: 'sunny' }))
    )
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(
        [[{ tool: 'lookup' }, { say: 'It is sunny.' }]],
        { tools: [lookup] }
      ),
      tts: new ScriptedTTS(),
    })
    call.say('What is the weather?')
    await waitFor(() => lookup.calls === 1, 'the tool to be called')

    // The user speaks while the tool runs
    call.say('Actually, never mind')
    await call.waitForVoice(0, 'the answer to the new turn')
    await call.waitUntilSettled()

    // Every tool call has a result right after it, which most models require
    assert.deepEqual(call.conversation, [
      'user: What is the weather?',
      'tool_call: lookup',
      'tool_result: {"error":"The answer was interrupted before the tool returned, its result is not known yet"}',
      'user: Actually, never mind',
      'assistant: Answer 1',
    ])

    // The tool returns after the interruption: its result takes the place of
    // the error, for the next turn
    await sleep(350)
    assert.equal(call.conversation[2], 'tool_result: {"weather":"sunny"}')
    assertEveryToolCallAnswered(call)
    await call.expectAnswersNextTurn()
  })

  it('frees the call from a tool that never returns when the user speaks again', async () => {
    const stuck = scriptedTool('stuck', () => never())
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ tool: 'stuck' }, { say: 'Done.' }]], {
        tools: [stuck],
      }),
      tts: new ScriptedTTS(),
    })
    call.say('Book a table')
    await waitFor(() => stuck.calls === 1, 'the tool to be called')
    await sleep(50)
    assert.ok(call.isBusy, 'the answer waits on the tool')

    await call.expectAnswersNextTurn('Hello?', { settleFirst: false })
    assertEveryToolCallAnswered(call)
  })

  it('cancels an answer the model is still thinking about', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ wait: 300 }, { say: 'Too late.' }]]),
      tts: new ScriptedTTS(),
    })
    call.say('First question')
    await waitFor(() => call.agent.started === 1, 'the model to start')

    call.say('Second question')
    await call.waitForVoice(0, 'the answer to the second question')
    await call.waitUntilSettled()
    await sleep(350)
    assert.deepEqual(call.assistantMessages, ['Answer 1'])
    assert.equal(call.agent.completed, 1, 'the first answer never completed')
  })

  it('answers only the last of several quick turns', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([
        [{ wait: 50 }, { say: 'One.' }],
        [{ wait: 50 }, { say: 'Two.' }],
        [{ wait: 50 }, { say: 'Three.' }],
      ]),
      tts: new ScriptedTTS(),
    })
    for (const text of ['Wait', 'Hold on', 'Okay go']) {
      call.say(text)
      await sleep(30)
    }
    await call.waitForVoice(0)
    await call.waitUntilSettled()
    await sleep(100)

    assert.equal(call.agent.completed, 1, 'one answer reached its end')
    assert.equal(call.assistantMessages.length, 1)
    assert.equal(
      call.conversation[call.conversation.length - 1].startsWith('assistant: '),
      true,
      'the answer comes after the last turn'
    )
  })

  it('waits for the transcript of the last turn when an earlier one lands late', async () => {
    const stt = new ScriptedSTT()
    stt.manual = true
    const call = await Call.start({
      stt,
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    // "OK", and right away "and one more thing", as two turns
    call.say()
    call.say()
    // The transcript of the first turn arrives once both are over
    stt.hear('OK')
    await sleep(50)
    assert.equal(call.agent.started, 0, 'no answer to half of what was said')

    stt.hear('and one more thing')
    await call.waitForVoice()
    await call.waitUntilSettled()
    assert.equal(call.agent.started, 1, 'a single answer')
    assert.deepEqual(call.conversation, [
      'user: OK',
      'user: and one more thing',
      'assistant: Answer 0',
    ])
  })

  it('stops the answer and forgets the turn when the user mutes', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([
        [{ say: 'A long answer that keeps going and going and going.' }],
      ]),
      tts: new ScriptedTTS(),
    })
    call.tts.wordDelay = 30
    call.say('Talk to me')
    await call.waitForVoice()

    call.transport.command('Mute')
    const audioAtMute = call.audioBytes
    await sleep(150)
    assert.equal(call.audioBytes, audioAtMute, 'the voice stopped at the mute')
    assert.ok(!call.isBusy, 'nothing is being answered')

    await call.expectAnswersNextTurn()
  })
})
