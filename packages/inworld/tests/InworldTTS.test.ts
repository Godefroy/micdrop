import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import { InworldTTS, InworldTTSOptions } from '../src/index'

class TestInworldTTS extends InworldTTS {
  static base = ''
  protected url() {
    return TestInworldTTS.base
  }
}

interface FakeConnection {
  socket: WebSocket
  headers: Record<string, string | string[] | undefined>
  messages: any[]
}

/**
 * A server speaking the Inworld bidirectional protocol: it creates the
 * contexts, answers each text with audio made of that text, and closes a
 * context on `closeContext` or `cancelContext`.
 */
interface FakeServer {
  url: string
  connections: FakeConnection[]
  /** Called on each message, before the default answer. True skips it */
  onMessage?: (connection: FakeConnection, message: any) => boolean | void
}

const servers: WebSocketServer[] = []
const ttss: InworldTTS[] = []

afterEach(async () => {
  ttss.splice(0).forEach((tts) => tts.destroy())
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.clients.forEach((client) => client.terminate())
          server.close(() => resolve())
        })
    )
  )
})

function result(contextId: string, fields: object) {
  return JSON.stringify({
    result: { contextId, ...fields, status: { code: 0, message: '' } },
  })
}

async function startServer(): Promise<FakeServer> {
  const server = new WebSocketServer({ port: 0 })
  servers.push(server)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const fake: FakeServer = { url: `ws://127.0.0.1:${port}`, connections: [] }
  server.on('connection', (socket, request) => {
    const connection: FakeConnection = {
      socket,
      headers: request.headers,
      messages: [],
    }
    fake.connections.push(connection)
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      connection.messages.push(message)
      if (fake.onMessage?.(connection, message)) return
      const { contextId } = message
      if (message.create) {
        socket.send(result(contextId, { contextCreated: message.create }))
      }
      if (message.sendText) {
        socket.send(
          result(contextId, {
            audioChunk: {
              audioContent: Buffer.from(message.sendText.text).toString(
                'base64'
              ),
            },
          })
        )
      }
      if (message.closeContext || message.cancelContext) {
        socket.send(result(contextId, { contextClosed: {} }))
      }
    })
  })
  return fake
}

function createTTS(
  server: FakeServer,
  options: Partial<InworldTTSOptions> = {}
) {
  TestInworldTTS.base = server.url
  const tts = new TestInworldTTS({
    apiKey: 'a2V5OnNlY3JldA==',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  ttss.push(tts)
  return tts
}

function recordAudio(tts: InworldTTS) {
  const audio: string[] = []
  tts.on('Audio', (chunk) => audio.push(chunk.toString()))
  return audio
}

async function waitFor(condition: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

async function connected(server: FakeServer) {
  await waitFor(() => server.connections.length === 1)
  await tick()
}

describe('InworldTTS', () => {
  it('creates a context per answer, finding sentences on the server', async () => {
    const server = await startServer()
    const tts = createTTS(server, { voiceId: 'Ashley', language: 'fr' })
    const audio = recordAudio(tts)
    await connected(server)

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Bonjour ')
    stream.end('le monde.')
    await waitFor(() => audio.length === 2)

    const [connection] = server.connections
    assert.equal(connection.headers.authorization, 'Basic a2V5OnNlY3JldA==')
    assert.deepEqual(connection.messages, [
      {
        contextId: 'micdrop-1',
        create: {
          voiceId: 'Ashley',
          modelId: 'inworld-tts-2',
          audioConfig: { audioEncoding: 'PCM', sampleRateHertz: 24000 },
          autoMode: true,
          autoModeStrategy: 'SENTENCE_BOUNDARY',
          language: 'fr',
        },
      },
      { contextId: 'micdrop-1', sendText: { text: 'Bonjour ' } },
      { contextId: 'micdrop-1', sendText: { text: 'le monde.' } },
      { contextId: 'micdrop-1', closeContext: {} },
    ])
    assert.deepEqual(audio, ['Bonjour ', 'le monde.'])
    assert.equal(tts.sampleRate, 24000)
  })

  it('flushes each sentence itself for the older models', async () => {
    const server = await startServer()
    const tts = createTTS(server, { modelId: 'inworld-tts-1.5-max' })
    await connected(server)

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('First sentence. ')
    stream.write('Second ')
    stream.end('one')
    await waitFor(() =>
      server.connections[0].messages.some((m) => m.closeContext)
    )

    const messages = server.connections[0].messages
    assert.equal(messages[0].create.autoMode, false)
    assert.equal(messages[0].create.autoModeStrategy, undefined)
    assert.deepEqual(
      messages.slice(1).map((m) => Object.keys(m)[1]),
      ['sendText', 'flushContext', 'sendText', 'sendText', 'closeContext']
    )
  })

  it('cancels the context and drops its late audio', async () => {
    const server = await startServer()
    // Audio is held until the cancel
    server.onMessage = (_, message) => !!message.sendText
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await connected(server)

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Long answer')
    await waitFor(() => server.connections[0].messages.length === 2)
    tts.cancel()
    await waitFor(() =>
      server.connections[0].messages.some((m) => m.cancelContext)
    )
    server.connections[0].socket.send(
      result('micdrop-1', {
        audioChunk: { audioContent: Buffer.from('late').toString('base64') },
      })
    )
    await tick()
    assert.deepEqual(audio, [])
  })

  it('gives the next answers the text of the previous ones', async () => {
    const server = await startServer()
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await connected(server)

    for (const text of ['One.', 'Two.']) {
      const stream = new PassThrough()
      tts.speak(stream)
      stream.end(text)
      await waitFor(() => audio.includes(text))
    }
    const creates = server.connections[0].messages.filter((m) => m.create)
    assert.equal(creates[0].create.synthesisContext, undefined)
    assert.deepEqual(creates[1].create.synthesisContext, {
      previousRequests: [{ text: 'One.' }],
    })
    assert.equal(creates[1].contextId, 'micdrop-2')
  })

  it('creates the context again when the connection drops', async () => {
    const server = await startServer()
    let dropped = false
    server.onMessage = (connection, message) => {
      if (!message.closeContext || dropped) return
      dropped = true
      connection.socket.close(1011)
      return true
    }
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await connected(server)

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Hello ')
    stream.end('again.')
    await waitFor(() => audio.includes('Hello again.'))

    const second = server.connections[1].messages
    assert.deepEqual(
      second.map((m) => Object.keys(m)[1]),
      ['create', 'sendText', 'closeContext']
    )
  })

  it('hands the text over when the context fails', async () => {
    const server = await startServer()
    server.onMessage = (connection, message) => {
      if (!message.closeContext) return
      connection.socket.send(
        JSON.stringify({
          result: {
            contextId: message.contextId,
            status: { code: 5, message: 'Voice not found' },
          },
        })
      )
      return true
    }
    const tts = createTTS(server)
    await connected(server)
    const failed = new Promise<string[]>((resolve) =>
      tts.once('Failed', resolve)
    )
    const stream = new PassThrough()
    tts.speak(stream)
    stream.end('Lost words.')
    assert.deepEqual(await failed, ['Lost words.'])
  })

  it('creates nothing for a stream without text', async () => {
    const server = await startServer()
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await connected(server)

    const first = new PassThrough()
    tts.speak(first)
    first.write('Still playing')
    await waitFor(() => audio.length === 1)
    const empty = new PassThrough()
    tts.speak(empty)
    empty.end()
    await tick()

    assert.equal(
      server.connections[0].messages.filter((m) => m.cancelContext).length,
      0
    )
  })

  it('lists the voices of every page', async () => {
    const pages: string[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      pages.push(url.searchParams.get('pageToken') ?? '')
      const first = !url.searchParams.get('pageToken')
      return Response.json(
        first
          ? {
              voices: [
                {
                  voiceId: 'Alex',
                  displayName: 'Alex',
                  languageCode: 'en-US',
                  gender: 'male',
                  source: 'SYSTEM',
                },
              ],
              nextPageToken: '1-1',
            }
          : {
              voices: [
                {
                  voiceId: 'ws__mine',
                  displayName: 'Mine',
                  languageCode: 'fr-FR',
                  promptLanguages: ['fr-FR', 'en-US'],
                  gender: '',
                  source: 'IVC',
                },
              ],
            }
      )
    }) as typeof fetch
    try {
      const voices = await InworldTTS.listVoices({ apiKey: 'list-test' })
      assert.deepEqual(pages, ['', '1-1'])
      assert.deepEqual(voices, [
        {
          id: 'Alex',
          name: 'Alex',
          languages: ['en-US'],
          gender: 'male',
          description: undefined,
          custom: false,
        },
        {
          id: 'ws__mine',
          name: 'Mine',
          languages: ['fr-FR', 'en-US'],
          gender: undefined,
          description: undefined,
          custom: true,
        },
      ])
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
