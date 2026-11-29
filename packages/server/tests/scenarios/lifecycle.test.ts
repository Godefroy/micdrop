import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { endCallTool } from '../../src/index'
import {
  Call,
  never,
  ScriptedAgent,
  ScriptedSTT,
  ScriptedTTS,
  scriptedTool,
  sleep,
  waitFor,
} from './fakes'

/** Everything the call held is released, and nothing reaches the far end */
async function assertReleased(call: Call) {
  assert.ok(call.summary, 'the call reported its end')
  assert.ok(call.stt.destroyed, 'the speech to text was released')
  assert.ok(call.agent.destroyed, 'the agent was released')
  assert.ok(call.tts.destroyed, 'the voice was released')
  assert.equal(call.server.transport, null)
  assert.equal(call.transport.listenerCount('Audio'), 0)
  assert.equal(call.transport.listenerCount('Command'), 0)
  assert.equal(call.transport.listenerCount('Close'), 0)

  // Whatever was under way when the line dropped goes no further
  const messages = call.transport.messages.length
  const audio = call.transport.audio.length
  await sleep(400)
  assert.equal(
    call.transport.messages.length,
    messages,
    'no message after the end'
  )
  assert.equal(call.transport.audio.length, audio, 'no voice after the end')
}

describe('Scenario: the user hangs up', () => {
  it('releases everything when the user hangs up while the assistant speaks', async () => {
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

    call.hangUp()
    await assertReleased(call)
    assert.deepEqual(
      call.summary?.conversation.filter((m) => m.role === 'user'),
      [{ role: 'user', content: 'Talk to me', metadata: undefined }]
    )
  })

  it('releases everything when the user hangs up during a tool call', async () => {
    const order = scriptedTool('order', () => sleep(200).then(() => 'ordered'))
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ tool: 'order' }, { say: 'Done.' }]], {
        tools: [order],
      }),
      tts: new ScriptedTTS(),
    })
    call.say('Order a pizza')
    await waitFor(() => order.calls === 1, 'the tool to be called')

    call.hangUp()
    await assertReleased(call)
  })

  it('releases everything when the user hangs up while speaking', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    call.startSpeaking()
    call.sendAudio()
    const stream = call.stt.streams[0]

    call.hangUp()
    assert.ok(
      stream.readableEnded || stream.destroyed || (stream as any).writableEnded
    )
    // A transcript that still comes from the provider changes nothing
    call.stt.hear('Too late')
    await assertReleased(call)
    assert.equal(call.agent.started, 0)
  })

  it('releases everything when the user hangs up on a model that hangs', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ hang: true }]]),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await waitFor(() => call.agent.started === 1, 'the model to start')

    call.hangUp()
    await assertReleased(call)
  })

  it('releases everything when the user hangs up on a tool that never returns', async () => {
    const stuck = scriptedTool('stuck', () => never())
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent([[{ tool: 'stuck' }]], { tools: [stuck] }),
      tts: new ScriptedTTS(),
    })
    call.say('Hello')
    await waitFor(() => stuck.calls === 1, 'the tool to be called')

    call.hangUp()
    await assertReleased(call)
  })

  it('reports the end once, however many times the line closes', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(),
      tts: new ScriptedTTS(),
    })
    let ends = 0
    call.server.on('End', () => ends++)
    call.hangUp()
    call.transport.emit('Close', 1000, 'again')
    call.server.close()
    await sleep(20)
    assert.equal(ends, 1)
  })
})

describe('Scenario: the assistant ends the call', () => {
  it('tells the client while it answers, and lets it finish', async () => {
    const call = await Call.start({
      stt: new ScriptedSTT(),
      agent: new ScriptedAgent(
        [[{ tool: 'end_call' }, { say: 'Goodbye, have a nice day.' }]],
        { tools: [endCallTool()] }
      ),
      tts: new ScriptedTTS(),
    })
    call.say('Bye')
    await call.waitForVoice()
    await call.waitUntilSettled()

    assert.equal(call.transport.count('EndCall'), 1)
    assert.equal(
      call.transport.closed,
      undefined,
      'the client decides when to stop'
    )
    assert.deepEqual(call.assistantMessages, ['Goodbye, have a nice day.'])
  })

  it('hangs a phone line up once the goodbye has been spoken', async () => {
    const call = await Call.start(
      {
        stt: new ScriptedSTT(),
        agent: new ScriptedAgent(
          [[{ tool: 'end_call' }, { say: 'Goodbye, have a nice day.' }]],
          { tools: [endCallTool()] }
        ),
        tts: new ScriptedTTS(),
      },
      { hangsUp: true }
    )
    call.say('Bye')
    await waitFor(() => !!call.transport.closed, 'the line to hang up', 5000)

    assert.equal(call.transport.closed?.reason, 'The assistant ended the call')
    assert.equal(call.transport.playbackWaits, 1, 'it waited for the playback')
    // Every word of the goodbye went out before the line closed
    assert.equal(call.audioBytes, 5 * 640)
    await assertReleased(call)
  })

  it('lets the user hang up before the goodbye ends', async () => {
    const call = await Call.start(
      {
        stt: new ScriptedSTT(),
        agent: new ScriptedAgent(
          [[{ tool: 'end_call' }, { say: 'Goodbye, have a nice day.' }]],
          { tools: [endCallTool()] }
        ),
        tts: new ScriptedTTS(),
      },
      { hangsUp: true }
    )
    call.say('Bye')
    await waitFor(
      () => call.transport.count('EndCall') === 1,
      'the end of the call'
    )
    call.hangUp()
    await assertReleased(call)
    assert.equal(
      call.transport.playbackWaits,
      0,
      'nothing waits on a closed line'
    )
  })
})
