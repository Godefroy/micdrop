import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  Call,
  ScriptedAgent,
  ScriptedSTT,
  ScriptedTTS,
  sleep,
  waitFor,
} from './fakes'

/** The turns of the user, short, empty or racing their transcript */
describe('Scenario: the user takes a turn', () => {
  it('answers a one word turn', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    // "OK", in a single chunk of audio
    call.say('OK', 1)
    await call.waitForVoice()
    await call.waitUntilSettled()
    assert.deepEqual(call.conversation, ['user: OK', 'assistant: Answer 0'])
  })

  it('hands back a turn without any audio, and answers the next one', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.startSpeaking()
    call.stopSpeaking()
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.agent.started, 0)

    await call.expectAnswersNextTurn()
  })

  it('hands back a turn the speech to text heard nothing in', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.say('')
    await call.waitUntilSettled('the client to get the turn back')
    assert.equal(call.agent.started, 0)
    assert.deepEqual(call.conversation, [])

    await call.expectAnswersNextTurn()
  })

  it('answers once when the transcript lands before the end of the turn', async () => {
    const stt = new ScriptedSTT()
    stt.manual = true
    const call = await Call.start({
      stt,
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.startSpeaking()
    call.sendAudio()
    stt.hear('Quick provider')
    await sleep(20)
    assert.equal(call.agent.started, 0, 'the user is still speaking')

    call.stopSpeaking()
    await call.waitForVoice()
    await call.waitUntilSettled()
    assert.equal(call.agent.started, 1)
  })

  it('answers once when the end of the turn is sent twice', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    call.stopSpeaking()
    await call.waitForVoice()
    await call.waitUntilSettled()
    await sleep(50)
    assert.equal(call.agent.started, 1)
    assert.deepEqual(call.assistantMessages, ['Answer 0'])
  })

  it('answers once when the application asks again while it answers', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ wait: 50 }, { say: 'Only once.' }]]),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await waitFor(() => call.agent.started === 1, 'the answer to start')
    call.server.answer()
    call.server.answer()
    await call.waitForVoice()
    await call.waitUntilSettled()
    await sleep(50)
    assert.deepEqual(call.assistantMessages, ['Only once.'])
    assert.equal(call.agent.started, 1)
  })

  it('keeps every word of a long call in order', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    for (let i = 0; i < 20; i++) {
      await call.expectAnswersNextTurn(`Question ${i}`)
    }
    const expected = Array.from({ length: 20 }, (_, i) => [
      `user: Question ${i}`,
      `assistant: Answer ${i}`,
    ]).flat()
    assert.deepEqual(call.conversation, expected)
  })
})
