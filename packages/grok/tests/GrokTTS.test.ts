import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { GrokTTS, GrokTTSOptions } from '../src/index'
import {
  FakeConnection,
  FakeServer,
  onCleanup,
  startServer,
  tick,
  waitFor,
} from './helpers'

class TestGrokTTS extends GrokTTS {
  static base = ''
  protected url() {
    return super.url().replace('wss://api.x.ai', TestGrokTTS.base)
  }
}

/**
 * A server speaking the Grok streaming text to speech: one chunk of audio
 * per `text.delta`, then `audio.done` on `text.done`.
 */
async function startTTS(
  answer?: (connection: FakeConnection, message: any) => boolean | void
) {
  const server = await startServer()
  server.onMessage = (connection, message) => {
    if (answer?.(connection, message)) return
    if (message.type === 'text.delta') {
      connection.send({
        type: 'audio.delta',
        delta: Buffer.from(message.delta).toString('base64'),
      })
    }
    if (message.type === 'text.done') connection.send({ type: 'audio.done' })
  }
  return server
}

function createTTS(server: FakeServer, options: Partial<GrokTTSOptions> = {}) {
  TestGrokTTS.base = server.url
  const tts = new TestGrokTTS({
    apiKey: 'xai-key',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  onCleanup(() => tts.destroy())
  return tts
}

function recordAudio(tts: GrokTTS) {
  const audio: string[] = []
  tts.on('Audio', (chunk) => audio.push(chunk.toString()))
  return audio
}

describe('GrokTTS', () => {
  it('streams the text and emits raw PCM at the chosen rate', async () => {
    const server = await startTTS()
    const tts = createTTS(server, {
      voice: 'ara',
      language: 'fr',
      sampleRate: 16000,
      speed: 1.2,
    })
    const audio = recordAudio(tts)
    await waitFor(() => server.connections.length === 1)
    await tick()

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Bonjour ')
    stream.write('le monde.')
    stream.end()

    await waitFor(() => audio.length === 2)
    const [connection] = server.connections
    assert.equal(connection.headers.authorization, 'Bearer xai-key')
    const params = new URL(connection.url, 'http://x').searchParams
    assert.equal(params.get('voice'), 'ara')
    assert.equal(params.get('language'), 'fr')
    assert.equal(params.get('codec'), 'pcm')
    assert.equal(params.get('sample_rate'), '16000')
    assert.equal(params.get('speed'), '1.2')
    assert.equal(params.get('optimize_streaming_latency'), '1')
    assert.equal(tts.sampleRate, 16000)
    assert.deepEqual(audio, ['Bonjour ', 'le monde.'])
    assert.deepEqual(
      connection.messages.map((m) => m.type),
      ['text.delta', 'text.delta', 'text.done']
    )
  })

  it('speaks several utterances on the same connection', async () => {
    const server = await startTTS()
    const tts = createTTS(server)
    const audio = recordAudio(tts)

    for (const text of ['One.', 'Two.']) {
      const stream = new PassThrough()
      tts.speak(stream)
      stream.end(text)
      await waitFor(() => audio.includes(text))
    }
    await tick()
    assert.equal(server.connections.length, 1)
  })

  it('cancels by opening a new connection, and drops the old audio', async () => {
    // Audio comes only once the text is done, after the cancel
    const server = await startTTS((connection, message) => {
      if (message.type === 'text.delta') return true
    })
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await waitFor(() => server.connections.length === 1)

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Long answer')
    await waitFor(() => server.connections[0].messages.length === 1)
    tts.cancel()
    await waitFor(() => server.connections.length === 2)
    // Late audio of the first connection is never heard
    server.connections[0].send({
      type: 'audio.delta',
      delta: Buffer.from('late').toString('base64'),
    })
    await tick()
    assert.deepEqual(audio, [])
  })

  it('sends the text again when the connection drops', async () => {
    let dropped = false
    const server = await startTTS((connection, message) => {
      if (message.type !== 'text.done' || dropped) return
      dropped = true
      connection.socket.close(1011)
      return true
    })
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    await waitFor(() => server.connections.length === 1)
    await tick()

    const stream = new PassThrough()
    tts.speak(stream)
    stream.write('Hello ')
    stream.end('again.')
    await waitFor(() => audio.includes('Hello again.'))
    assert.equal(server.connections.length, 2)
  })

  it('hands the text over on a synthesis error', async () => {
    const server = await startTTS((connection, message) => {
      if (message.type !== 'text.done') return
      connection.send({ type: 'error', message: 'TTS failed' })
      return true
    })
    const tts = createTTS(server)
    const failed = new Promise<string[]>((resolve) =>
      tts.once('Failed', resolve)
    )
    const stream = new PassThrough()
    tts.speak(stream)
    stream.end('Lost words.')
    assert.deepEqual(await failed, ['Lost words.'])
  })

  it('opens nothing for a stream without text', async () => {
    const server = await startTTS()
    const tts = createTTS(server)
    const audio = recordAudio(tts)
    const first = new PassThrough()
    tts.speak(first)
    first.write('Still playing')
    await waitFor(() => audio.length === 1)

    // An empty answer leaves the one playing alone
    const empty = new PassThrough()
    tts.speak(empty)
    empty.end()
    await tick()
    assert.equal(server.connections.length, 1)
  })

  it('lists its voices', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      Response.json({
        voices: [
          { voice_id: 'eve', name: 'Eve', language: 'en' },
          { voice_id: 'leo', name: 'Leo', language: null },
        ],
      })) as typeof fetch
    try {
      const voices = await GrokTTS.listVoices({ apiKey: 'list-test' })
      assert.deepEqual(voices, [
        { id: 'eve', name: 'Eve', languages: ['en'] },
        { id: 'leo', name: 'Leo', languages: undefined },
      ])
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
