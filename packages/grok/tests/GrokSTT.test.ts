import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { GrokSTT, GrokSTTOptions } from '../src/index'
import {
  FakeConnection,
  FakeServer,
  onCleanup,
  startServer,
  tick,
  waitFor,
} from './helpers'

class TestGrokSTT extends GrokSTT {
  static base = ''
  protected url() {
    return super.url().replace('wss://api.x.ai', TestGrokSTT.base)
  }
}

/**
 * A server speaking the Grok streaming speech to text: it announces the
 * transcript, and answers each `finalize` with the words it is given.
 */
async function startSTT(
  words: string[],
  answer?: (connection: FakeConnection, message: any) => boolean | void
) {
  const server = await startServer()
  server.onConnection = (connection) =>
    connection.send({ type: 'transcript.created', id: 'stt_1' })
  server.onMessage = (connection, message) => {
    if (answer?.(connection, message)) return
    if (message.type === 'finalize') {
      connection.send(final(words.shift() ?? '', true))
    }
  }
  return server
}

function final(text: string, speechFinal = false) {
  return {
    type: 'transcript.partial',
    text,
    words: [],
    is_final: true,
    speech_final: speechFinal,
    start: 0,
    duration: 1,
  }
}

function createSTT(server: FakeServer, options: Partial<GrokSTTOptions> = {}) {
  TestGrokSTT.base = server.url
  const stt = new TestGrokSTT({
    apiKey: 'xai-key',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  onCleanup(() => stt.destroy())
  return stt
}

const chunk = (size = 3200) => Buffer.alloc(size, 1)

describe('GrokSTT', () => {
  it('finalizes each utterance when its audio ends', async () => {
    const server = await startSTT(['Hello there.'])
    const stt = createSTT(server, {
      language: 'en',
      keyterms: ['Micdrop', 'Grok'],
    })
    const transcript = new Promise((resolve) => stt.once('Transcript', resolve))

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk())
    stream.end()

    assert.equal(await transcript, 'Hello there.')
    const [connection] = server.connections
    assert.equal(connection.headers.authorization, 'Bearer xai-key')
    const params = new URL(connection.url, 'http://x').searchParams
    assert.equal(params.get('sample_rate'), '16000')
    assert.equal(params.get('encoding'), 'pcm')
    assert.equal(params.get('endpointing'), '5000')
    assert.equal(params.get('language'), 'en')
    assert.deepEqual(params.getAll('keyterm'), ['Micdrop', 'Grok'])
    assert.equal(connection.frames.length, 1)
  })

  it('joins the words finalized while the user speaks, and goes on after a pause', async () => {
    const server = await startSTT(['again.'])
    const stt = createSTT(server)
    await waitFor(() => server.connections.length === 1)
    const transcript = new Promise((resolve) => stt.once('Transcript', resolve))

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk())
    await waitFor(() => server.connections[0].frames.length === 1)
    server.connections[0].send(final('Say it'))
    // An end of speech while the stream runs is only a pause
    server.connections[0].send(final('', true))
    await tick()
    stream.end()

    assert.equal(await transcript, 'Say it again.')
  })

  it('gives each utterance its own words, in order', async () => {
    const server = await startSTT(['First.', 'Second.'])
    const stt = createSTT(server)
    const transcripts: string[] = []
    stt.on('Transcript', (text) => transcripts.push(text))

    for (let i = 0; i < 2; i++) {
      const stream = new PassThrough()
      stt.transcribe(stream)
      stream.write(chunk())
      stream.end()
    }
    await waitFor(() => transcripts.length === 2)
    assert.deepEqual(transcripts, ['First.', 'Second.'])
  })

  it('sends the audio again when the connection drops', async () => {
    let dropped = false
    const server = await startSTT(
      ['After the drop.'],
      (connection, message) => {
        if (message.type !== 'finalize' || dropped) return
        dropped = true
        connection.socket.close(1011)
        return true
      }
    )
    const stt = createSTT(server)
    const transcript = new Promise((resolve) => stt.once('Transcript', resolve))

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk())
    stream.write(chunk())
    stream.end()

    assert.equal(await transcript, 'After the drop.')
    assert.equal(server.connections[1].frames.length, 2)
  })

  it('emits what it heard on timeout', async () => {
    const server = await startSTT([], (connection, message) => {
      if (message.type === 'finalize') return true
    })
    const stt = createSTT(server, { transcriptionTimeout: 50 })
    await waitFor(() => server.connections.length === 1)
    const transcript = new Promise((resolve) => stt.once('Transcript', resolve))

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk())
    await waitFor(() => server.connections[0].frames.length === 1)
    server.connections[0].send(final('Partly'))
    await tick()
    stream.end()

    assert.equal(await transcript, 'Partly')
  })

  it('hands the audio back once refused on every attempt', async () => {
    const server = await startServer()
    server.onConnection = (connection) => {
      connection.send({ type: 'error', message: 'Invalid API key' })
      connection.socket.close(1008)
    }
    const stt = createSTT(server, { maxRetry: 1 })
    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk(100))

    const chunks = await new Promise<Buffer[]>((resolve) =>
      stt.once('Failed', resolve)
    )
    assert.deepEqual(
      chunks.map((c) => c.byteLength),
      [100]
    )
  })
})
