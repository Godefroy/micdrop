import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { MicdropConversationItem } from '@micdrop/server'
import { z } from 'zod'
import { GrokVoice, GrokVoiceOptions } from '../src/index'
import {
  FakeConnection,
  FakeServer,
  onCleanup,
  startServer,
  tick,
  waitFor,
} from './helpers'

/** GrokVoice pointed at the fake server */
class TestGrokVoice extends GrokVoice {
  static url = ''
  protected endpoint(model: string) {
    return `${TestGrokVoice.url}/v1/realtime?model=${model}`
  }
}

/**
 * A server speaking the Grok Voice protocol: it opens the session, and
 * answers each `response.create` with the audio and transcript it is given.
 */
async function startGrok(
  answer: (connection: FakeConnection, message: any) => void = speak()
): Promise<FakeServer> {
  const server = await startServer()
  server.onConnection = (connection) =>
    connection.send({
      type: 'session.created',
      session: { id: 'sess_1', model: 'grok-voice-latest' },
    })
  server.onMessage = (connection, message) => {
    if (message.type === 'response.create') answer(connection, message)
    if (message.type === 'conversation.item.create') {
      if (message.item.type === 'force_message') answer(connection, message)
    }
  }
  return server
}

let responseCount = 0

/** Answers with one chunk of audio and its transcript */
function speak(text = 'Hello!', audioType = 'response.output_audio.delta') {
  return (connection: FakeConnection, message: any) => {
    const id = `resp_${++responseCount}`
    connection.send({
      type: 'response.created',
      response: {
        id,
        status: 'in_progress',
        output: [],
        metadata: message.response?.metadata ?? null,
      },
    })
    connection.send({
      type: audioType,
      response_id: id,
      item_id: `item_${id}`,
      delta: Buffer.alloc(480, 7).toString('base64'),
    })
    connection.send({
      type: 'response.output_audio_transcript.delta',
      response_id: id,
      delta: text,
    })
    connection.send({
      type: 'response.done',
      response: { id, status: 'completed', output: [] },
    })
  }
}

function createVoice(
  server: FakeServer,
  options: Partial<GrokVoiceOptions> = {}
) {
  TestGrokVoice.url = server.url
  const voice = new TestGrokVoice({
    apiKey: 'xai-key',
    systemPrompt: 'You are a test',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  onCleanup(() => voice.destroy())
  return voice
}

function recordMessages(voice: GrokVoice) {
  const messages: MicdropConversationItem[] = []
  voice.on('Message', (message) => messages.push(message))
  return messages
}

function sent(connection: FakeConnection, type: string) {
  return connection.messages.filter((message) => message.type === type)
}

describe('GrokVoice', () => {
  it('opens a session with the turns left to the client', async () => {
    const server = await startGrok()
    createVoice(server, {
      voice: 'ara',
      language: 'fr',
      keyterms: ['Micdrop'],
      reasoningEffort: 'none',
      serverTools: [{ type: 'web_search' }],
      tools: [
        {
          name: 'get_weather',
          description: 'Weather of a city',
          inputSchema: z.object({ city: z.string() }),
        },
      ],
    })
    await waitFor(() => server.connections[0]?.messages.length > 0)
    const [connection] = server.connections
    assert.equal(connection.headers.authorization, 'Bearer xai-key')
    assert.equal(connection.url, '/v1/realtime?model=grok-voice-latest')
    const [update] = connection.messages
    assert.equal(update.type, 'session.update')
    assert.deepEqual(update.session, {
      model: 'grok-voice-latest',
      instructions: 'You are a test',
      voice: 'ara',
      turn_detection: { type: null },
      reasoning: { effort: 'none' },
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 16000 },
          transcription: { language_hint: 'fr', keyterms: ['Micdrop'] },
        },
        output: { format: { type: 'audio/pcm', rate: 24000 } },
      },
      tools: [
        {
          type: 'function',
          name: 'get_weather',
          description: 'Weather of a city',
          parameters: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city'],
            additionalProperties: false,
          },
        },
        { type: 'web_search' },
      ],
    })
  })

  it('sends a turn as is, and records the question before the answer', async () => {
    const server = await startGrok((connection, message) => {
      connection.send({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'user_1',
        transcript: 'Hi there',
      })
      // Sent twice, recorded once
      connection.send({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'user_1',
        transcript: 'Hi there',
      })
      speak('Hello!')(connection, message)
    })
    const voice = createVoice(server)
    const messages = recordMessages(voice)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    const stream = new PassThrough()
    voice.startTurn(stream)
    stream.write(Buffer.alloc(320, 3))
    await waitFor(
      () => sent(server.connections[0], 'input_audio_buffer.append').length > 0
    )
    voice.endTurn()
    await waitFor(() => messages.length === 2)

    const [append] = sent(server.connections[0], 'input_audio_buffer.append')
    // The client audio goes out at its own rate, never resampled
    assert.equal(Buffer.from(append.audio, 'base64').length, 320)
    assert.equal(
      sent(server.connections[0], 'input_audio_buffer.commit').length,
      1
    )
    assert.equal(audio.length, 1)
    assert.equal(voice.sampleRate, 24000)
    assert.deepEqual(
      messages.map((m) => [m.role, 'content' in m ? m.content : '']),
      [
        ['user', 'Hi there'],
        ['assistant', 'Hello!'],
      ]
    )
  })

  it('reads the audio under its beta name too', async () => {
    const server = await startGrok(speak('Hey', 'response.audio.delta'))
    const voice = createVoice(server)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    voice.respond()
    await waitFor(() => audio.length === 1)
  })

  it('says a text with a forced message, without adding it twice', async () => {
    const server = await startGrok()
    const voice = createVoice(server)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    // What the server does with a first message
    voice.addAssistantMessage('Welcome to the test.')
    voice.say('Welcome to the test.')
    await waitFor(() => audio.length === 1)
    await tick()

    const items = sent(server.connections[0], 'conversation.item.create')
    assert.deepEqual(items, [
      {
        type: 'conversation.item.create',
        item: {
          type: 'force_message',
          role: 'assistant',
          interruptible: true,
          content: [{ type: 'output_text', text: 'Welcome to the test.' }],
        },
      },
    ])
    assert.equal(sent(server.connections[0], 'response.create').length, 0)
  })

  it('sends a held assistant message before the next answer', async () => {
    const server = await startGrok()
    const voice = createVoice(server)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    voice.addAssistantMessage('Said elsewhere.')
    await tick()
    assert.equal(
      sent(server.connections[0], 'conversation.item.create').length,
      0
    )

    voice.respond()
    await waitFor(() => audio.length === 1)
    const types = server.connections[0].messages.map((m) => m.type)
    assert.deepEqual(types.slice(1), [
      'conversation.item.create',
      'response.create',
    ])
    assert.equal(
      server.connections[0].messages[1].item.content[0].text,
      'Said elsewhere.'
    )
  })

  it('sends a held message once when a reconnection replays the conversation', async () => {
    const server = await startGrok()
    const voice = createVoice(server)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    await waitFor(() => server.connections[0]?.messages.length > 0)

    voice.addAssistantMessage('Said before the drop.')
    server.connections[0].socket.close(1011)
    await waitFor(() => server.connections[1]?.messages.length >= 2)
    voice.respond()
    await waitFor(() => audio.length === 1)

    const texts = sent(server.connections[1], 'conversation.item.create').map(
      (m) => m.item.content[0].text
    )
    assert.deepEqual(texts, ['Said before the drop.'])
  })

  it('runs a tool the model calls, then has it speak about the result', async () => {
    let calls = 0
    const server = await startGrok((connection, message) => {
      if (calls++ > 0) return speak('It is sunny.')(connection, message)
      const id = 'resp_tool'
      connection.send({
        type: 'response.created',
        response: { id, output: [], metadata: message.response?.metadata },
      })
      connection.send({
        type: 'response.done',
        response: {
          id,
          status: 'completed',
          output: [
            {
              type: 'function_call',
              call_id: 'call_1',
              name: 'get_weather',
              arguments: '{"city":"Paris"}',
            },
          ],
        },
      })
    })
    const inputs: any[] = []
    const voice = createVoice(server, {
      tools: [
        {
          name: 'get_weather',
          description: 'Weather of a city',
          inputSchema: z.object({ city: z.string() }),
          execute: (input) => {
            inputs.push(input)
            return { sky: 'sunny' }
          },
        },
      ],
    })
    const messages = recordMessages(voice)
    voice.respond()
    await waitFor(() =>
      messages.some(
        (m) => m.role === 'assistant' && m.content === 'It is sunny.'
      )
    )

    assert.deepEqual(inputs, [{ city: 'Paris' }])
    const output = sent(server.connections[0], 'conversation.item.create').find(
      (m) => m.item.type === 'function_call_output'
    )
    assert.deepEqual(output.item, {
      type: 'function_call_output',
      call_id: 'call_1',
      output: '{"sky":"sunny"}',
    })
  })

  it('cancels the answer and cuts what the user did not hear', async () => {
    const server = await startGrok((connection, message) => {
      connection.send({
        type: 'response.created',
        response: {
          id: 'resp_long',
          output: [],
          metadata: message.response?.metadata,
        },
      })
      connection.send({
        type: 'response.output_audio.delta',
        response_id: 'resp_long',
        item_id: 'item_long',
        delta: Buffer.alloc(4800).toString('base64'),
      })
    })
    const voice = createVoice(server)
    const audio: Buffer[] = []
    voice.on('Audio', (chunk) => audio.push(chunk))
    voice.respond()
    await waitFor(() => audio.length === 1)

    voice.cancel()
    await waitFor(
      () => sent(server.connections[0], 'response.cancel').length === 1
    )
    await waitFor(
      () =>
        sent(server.connections[0], 'conversation.item.truncate').length === 1
    )
    const [truncate] = sent(server.connections[0], 'conversation.item.truncate')
    assert.equal(truncate.item_id, 'item_long')
  })

  it('lists its models without calling the API', async () => {
    const models = await GrokVoice.listModels()
    assert.equal(models[0].id, 'grok-voice-latest')
  })
})
