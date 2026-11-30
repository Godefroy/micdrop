import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { VolumeVAD } from '@micdrop/core'
import { MicdropPipelineConfig, MicdropServer, MockAgent } from '../src/index'
import { FakeTurnDetector } from '../../core/tests/fakes'
import { CountingSTT, FakeTransport, ToneTTS, waitFor } from './helpers'

function startCall(
  config: Partial<MicdropPipelineConfig> = {},
  transport = new FakeTransport(false)
) {
  const stt = new CountingSTT()
  const server = new MicdropServer(transport, {
    agent: new MockAgent(),
    stt,
    tts: new ToneTTS(),
    turns: { vad: new VolumeVAD() },
    ...config,
  })
  return { server, stt, transport }
}

describe('MicdropServer detecting the turns', () => {
  it('refuses a transport without turns when it has no VAD', () => {
    assert.throws(
      () =>
        new MicdropServer(new FakeTransport(false), {
          stt: new CountingSTT(),
        }),
      /set `turns.vad`/
    )
  })

  it('tells the far end it detects the turns, first of all', async () => {
    const { transport } = startCall({ firstMessage: 'Hello' })
    assert.equal(transport.types[0], 'ServerTurns')
  })

  it('finds a turn in a continuous stream and answers it', async () => {
    const { transport, stt } = startCall()

    await transport.play(0.5, false)
    await transport.play(1, true)
    await transport.play(1.5, false)

    await waitFor(() => transport.conversation.length === 2, 'the answer')
    assert.deepEqual(transport.conversation, [
      `user: ${stt.bytes[0]} bytes of speech`,
      'assistant: Assistant Message 0',
    ])
    assert.deepEqual(
      transport.types.filter((type) => type.startsWith('User')),
      ['UserStartSpeaking', 'UserStopSpeaking']
    )
    // The second of speech, with the reserve that holds its first syllable
    // and the silence it takes to hear the end, and not the silence before
    assert.ok(
      stt.bytes[0] >= 32000 && stt.bytes[0] < 72000,
      `${stt.bytes[0]} bytes`
    )
    assert.ok(transport.audio.length > 0, 'the answer was spoken')
  })

  it('stops the assistant when the user speaks over it', async () => {
    const { transport } = startCall({
      firstMessage: 'A long greeting that takes its time to be spoken',
    })
    await waitFor(() => transport.audio.length > 0, 'the greeting')
    const clearsBefore = transport.clears

    await transport.play(1, true)

    assert.ok(transport.clears > clearsBefore, 'the far end dropped its audio')
    assert.ok(transport.types.includes('UserStartSpeaking'))
  })

  it('leaves the end of the turn to its turn detector', async () => {
    const detector = new FakeTurnDetector([false, true])
    const { transport, stt } = startCall({
      turns: { vad: new VolumeVAD(), detector, maxWait: 5000 },
    })

    // A pause in the middle of a sentence, which the detector hears
    await transport.play(0.6, true)
    await transport.play(1, false)
    assert.equal(transport.count('UserStopSpeaking'), 0, 'the turn is held')

    // The sentence goes on, and ends for good
    await transport.play(0.6, true)
    await transport.play(1, false)

    await waitFor(() => transport.conversation.length === 2, 'the answer')
    assert.equal(stt.bytes.length, 1, 'one turn, one transcript')
    assert.equal(detector.questions, 2)
  })

  it('drops the turn under way when the client mutes, and listens anew', async () => {
    const { transport } = startCall()
    await transport.play(0.6, true)
    assert.equal(transport.count('UserStartSpeaking'), 1)

    transport.command('Mute')
    assert.equal(transport.count('UserStopSpeaking'), 0, 'the turn is dropped')

    // Unmuted, the client streams again and the next turn is heard
    await transport.play(1, false)
    await transport.play(1, true)
    await transport.play(1, false)
    assert.equal(transport.count('UserStartSpeaking'), 2)
    assert.equal(transport.count('UserStopSpeaking'), 1)
  })

  it('ignores the turn commands of a client older than ServerTurns', async () => {
    const { transport, stt } = startCall({}, new FakeTransport(true))
    transport.command('StartSpeaking')
    transport.command('StopSpeaking')
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(stt.bytes.length, 0)
  })
})

describe('MicdropServer on a transport that hangs up', () => {
  it('closes the call once the goodbye has been spoken and played', async () => {
    const transport = new FakeTransport(false, true)
    const { server } = startCall({ firstMessage: 'Goodbye then' }, transport)
    await waitFor(() => transport.audio.length > 0, 'the goodbye')

    // What an agent does when it calls its end call tool
    server.config!.agent!.emit('EndCall')
    assert.equal(transport.count('EndCall'), 1)
    // Read through a function, which the compiler does not narrow
    const closed = () => transport.closed
    assert.equal(closed(), undefined, 'not before the goodbye ends')

    await waitFor(() => !!closed(), 'the hang up', 5000)
    assert.equal(transport.playbackWaits, 1)
    assert.equal(closed()?.code, 1000)
  })

  it('leaves the hang up to the client on other transports', async () => {
    const transport = new FakeTransport(true, false)
    const { server } = startCall({ turns: {} }, transport)
    server.config!.agent!.emit('EndCall')
    await new Promise((resolve) => setTimeout(resolve, 1500))
    assert.equal(transport.closed, undefined)
    assert.equal(transport.count('EndCall'), 1)
  })
})
