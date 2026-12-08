import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { MicdropConversationItem } from '@micdrop/server'
import {
  ElevenLabsRealtime,
  ElevenLabsRealtimeOptions,
} from '../src/ElevenLabsRealtime'
import {
  FakeConnection,
  FakeServer,
  onCleanup,
  startServer,
  tick,
  waitFor,
} from './helpers'

/** ElevenLabsRealtime pointed at the fake server */
class TestElevenLabsRealtime extends ElevenLabsRealtime {
  static url = ''
  protected endpoint() {
    return `${TestElevenLabsRealtime.url}/v1/convai/realtime`
  }
}

/**
 * A server speaking the Eleven Realtime protocol: it opens the session, and
 * answers each `response.create` as it is told.
 */
async function startEleven(
  answer: (connection: FakeConnection, message: any) => void = speak()
): Promise<FakeServer> {
  const server = await startServer()
  server.onConnection = (connection) =>
    connection.send({
      type: 'session.created',
      session: { id: 'conv_1', model: 'eleven_realtime_v1_mini' },
    })
  server.onMessage = (connection, message) => {
    if (message.type === 'response.create') answer(connection, message)
  }
  return server
}

let responseCount = 0

/** Answers with one chunk of audio and its transcript, in pieces */
function speak(...pieces: string[]) {
  if (pieces.length === 0) pieces = ['Hello!']
  return (connection: FakeConnection, message: any) => {
    const id = `resp_${++responseCount}`
    connection.send({
      type: 'response.created',
      response: { id, output: [], metadata: message.response?.metadata },
    })
    connection.send({
      type: 'response.output_audio.delta',
      response_id: id,
      item_id: `item_${id}`,
      delta: Buffer.alloc(480, 7).toString('base64'),
    })
    for (const delta of pieces) {
      connection.send({
        type: 'response.output_audio_transcript.delta',
        response_id: id,
        delta,
      })
    }
    connection.send({
      type: 'response.done',
      response: {
        id,
        status: 'completed',
        output: [],
        usage: { input_tokens: 588, output_tokens: 8 },
      },
    })
  }
}

function createRealtime(
  server: FakeServer,
  options: Partial<ElevenLabsRealtimeOptions> = {}
) {
  TestElevenLabsRealtime.url = server.url
  const realtime = new TestElevenLabsRealtime({
    apiKey: 'eleven-key',
    systemPrompt: 'You are a test',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  onCleanup(() => realtime.destroy())
  return realtime
}

function recordMessages(realtime: ElevenLabsRealtime) {
  const messages: MicdropConversationItem[] = []
  realtime.on('Message', (message) => messages.push(message))
  return messages
}

function sent(connection: FakeConnection, type: string) {
  return connection.messages.filter((message) => message.type === type)
}

describe('ElevenLabsRealtime', () => {
  it('opens a session with its key, its model and the turns left to the client', async () => {
    const server = await startEleven()
    createRealtime(server, {
      model: 'eleven_realtime_v1_max',
      voice: 'brian',
      language: 'fr',
      temperature: 0.5,
    })
    await waitFor(() => server.connections[0]?.messages.length > 0)
    const [connection] = server.connections
    assert.equal(connection.headers['xi-api-key'], 'eleven-key')
    assert.equal(connection.headers.authorization, undefined)
    assert.equal(connection.url, '/v1/convai/realtime')
    const [update] = connection.messages
    assert.equal(update.type, 'session.update')
    assert.deepEqual(update.session, {
      type: 'realtime',
      model: 'eleven_realtime_v1_max',
      instructions: 'You are a test',
      output_modalities: ['audio'],
      max_duration_seconds: 7200,
      temperature: 0.5,
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          turn_detection: null,
          transcription: { language: 'fr' },
        },
        output: {
          format: { type: 'audio/pcm', rate: 24000 },
          voice: 'brian',
        },
      },
      tools: [],
    })
  })

  it('uses the default model and voice', async () => {
    const server = await startEleven()
    createRealtime(server)
    await waitFor(() => server.connections[0]?.messages.length > 0)
    const { session } = server.connections[0].messages[0]
    assert.equal(session.model, 'eleven_realtime_v1_mini')
    assert.equal(session.audio.output.voice, 'default')
    assert.equal(session.temperature, undefined)
  })

  it('sends a turn at 24 kHz, and records the question before the answer', async () => {
    const server = await startEleven((connection, message) => {
      connection.send({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'msg_000001',
        transcript: 'Hi there',
      })
      speak('Hello!')(connection, message)
    })
    const realtime = createRealtime(server)
    const messages = recordMessages(realtime)
    const audio: Buffer[] = []
    realtime.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    const stream = new PassThrough()
    realtime.startTurn(stream)
    // 100 ms at 16 kHz
    stream.write(Buffer.alloc(3200, 3))
    await waitFor(
      () => sent(server.connections[0], 'input_audio_buffer.append').length > 0
    )
    realtime.endTurn()
    await waitFor(() => messages.length === 2)

    const appended = sent(
      server.connections[0],
      'input_audio_buffer.append'
    ).reduce(
      (length, append) => length + Buffer.from(append.audio, 'base64').length,
      0
    )
    // 100 ms at 24 kHz, give or take what the resampler holds back
    assert.ok(appended > 4600 && appended <= 4800, `${appended} bytes`)
    assert.equal(audio.length, 1)
    assert.equal(realtime.sampleRate, 24000)
    assert.deepEqual(
      messages.map((m) => [m.role, 'content' in m ? m.content : '']),
      [
        ['user', 'Hi there'],
        ['assistant', 'Hello!'],
      ]
    )
  })

  it('leaves the audio tags out of the transcript, even split in pieces', async () => {
    const server = await startEleven(
      speak('[exci', 'ted] Why did', ' the cat [la', 'ughs]', ' sit? [a]')
    )
    const realtime = createRealtime(server)
    const messages = recordMessages(realtime)
    const partials: string[] = []
    realtime.on('PartialMessage', (text) => partials.push(text))
    realtime.respond()
    await waitFor(() => messages.length === 1)

    assert.equal(
      'content' in messages[0] && messages[0].content,
      'Why did the cat sit?'
    )
    assert.ok(partials.every((text) => !text.includes('[')))
  })

  it('passes on a bracket that opens no tag once the answer ends', async () => {
    const server = await startEleven(speak('Option [B'))
    const realtime = createRealtime(server)
    const messages = recordMessages(realtime)
    realtime.respond()
    await waitFor(() => messages.length === 1)
    assert.equal('content' in messages[0] && messages[0].content, 'Option [B')
  })

  it('asks for a text to say in a message of the user', async () => {
    const server = await startEleven()
    const realtime = createRealtime(server)
    const messages = recordMessages(realtime)
    const audio: Buffer[] = []
    realtime.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    realtime.say('Welcome to the test.')
    await waitFor(() => audio.length === 1)
    await tick()

    const [item] = sent(server.connections[0], 'conversation.item.create')
    assert.equal(item.item.role, 'user')
    assert.match(
      item.item.content[0].text,
      /word for word.*Welcome to the test\./
    )
    const [create] = sent(server.connections[0], 'response.create')
    assert.equal(create.response.instructions, undefined)
    // The caller records what is said
    assert.equal(messages.length, 0)
  })

  it('sends a system message as a message of the user', async () => {
    const server = await startEleven()
    const realtime = createRealtime(server)
    await waitFor(() => server.connections[0]?.messages.length > 0)

    realtime.addMessage('system', 'The user is called Ada.')
    await waitFor(
      () => sent(server.connections[0], 'conversation.item.create').length > 0
    )
    const [item] = sent(server.connections[0], 'conversation.item.create')
    assert.equal(item.item.role, 'user')
    assert.equal(
      item.item.content[0].text,
      '(System message, not said by the user) The user is called Ada.'
    )
  })

  it('ends the answer when its request is refused without being named', async () => {
    const server = await startEleven((connection) =>
      connection.send({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          code: 'conversation_already_has_active_response',
          event_id: null,
        },
      })
    )
    const realtime = createRealtime(server, { stallTimeout: 5000 })
    let skipped = false
    realtime.on('SkipAnswer', () => (skipped = true))
    realtime.respond()
    await waitFor(() => skipped, 1000)
  })

  it('reports the usage of each response under its model', async () => {
    const server = await startEleven()
    const realtime = createRealtime(server)
    const usages: any[] = []
    realtime.on('Usage' as any, (usage: any) => usages.push(usage))
    realtime.respond()
    await waitFor(() => usages.length === 1)
    assert.equal(usages[0].model, 'eleven_realtime_v1_mini')
    assert.equal(usages[0].inputTokens, 588)
  })

  it('lists its models without calling the API', async () => {
    const models = await ElevenLabsRealtime.listModels()
    assert.deepEqual(
      models.map((model) => model.id),
      ['eleven_realtime_v1_mini', 'eleven_realtime_v1_max']
    )
  })
})
