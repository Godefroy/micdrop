import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { FallbackSTT, MockSTT } from '@micdrop/server'
import { ElevenLabsSTT, ElevenLabsSTTOptions } from '../src'
import {
  FakeConnection,
  FakeServer,
  onCleanup,
  startServer,
  tick,
  waitFor,
} from './helpers'

const BYTES_PER_SECOND = 32000

const query = (connection: FakeConnection) =>
  new URL(connection.url, 'ws://localhost').searchParams

const commits = (connection: FakeConnection) =>
  connection.messages.filter((message) => message.commit)

/** The audio a connection received, put back together */
const audioOf = (connection: FakeConnection) =>
  Buffer.concat(
    connection.messages.map((m) => Buffer.from(m.audio_base_64, 'base64'))
  )

/** Seconds of audio a connection received */
const received = (connection: FakeConnection) =>
  audioOf(connection).length / BYTES_PER_SECOND

const partial = (text: string) => ({ message_type: 'partial_transcript', text })
const committed = (text: string) => ({
  message_type: 'committed_transcript',
  text,
})

/** An ElevenLabs that starts every session, and only answers when told to */
async function scribe(): Promise<FakeServer> {
  const server = await startServer()
  server.onConnection = (connection) =>
    connection.send({
      message_type: 'session_started',
      session_id: 'session',
      config: {},
    })
  return server
}

/** An ElevenLabs that answers each commit with the next text of the list */
async function answeringScribe(texts: string[]): Promise<FakeServer> {
  const server = await scribe()
  server.onMessage = (connection, message) => {
    if (message.commit) connection.send(committed(texts.shift() ?? ''))
  }
  return server
}

function create(
  server: FakeServer,
  options: Partial<ElevenLabsSTTOptions> = {}
) {
  const stt = new ElevenLabsSTT({
    apiKey: 'test-key',
    apiUrl: server.url,
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  onCleanup(() => stt.destroy())
  const transcripts: string[] = []
  const failed: Buffer[][] = []
  stt.on('Transcript', (transcript) => transcripts.push(transcript))
  stt.on('Failed', (chunks) => failed.push(chunks))
  return { stt, transcripts, failed }
}

/** Streams an utterance of the given length, in 20 ms chunks */
function speak(
  stt: ElevenLabsSTT,
  seconds: number,
  { end = true, level = 5000 } = {}
) {
  const stream = new PassThrough()
  stt.transcribe(stream)
  write(stream, seconds, level)
  if (end) stream.end()
  return stream
}

function write(stream: PassThrough, seconds: number, level = 5000) {
  const chunk = Buffer.alloc(BYTES_PER_SECOND / 50)
  for (let i = 0; i < chunk.length; i += 2) chunk.writeInt16LE(level, i)
  for (let i = 0; i < Math.round(seconds * 50); i++) stream.write(chunk)
}

describe('ElevenLabsSTT', () => {
  it('refuses a missing key and keyterms over the limits', () => {
    assert.throws(() => new ElevenLabsSTT({ apiKey: '' }), /apiKey is required/)
    assert.throws(
      () =>
        new ElevenLabsSTT({
          apiKey: 'key',
          keyterms: Array.from({ length: 101 }, () => 'a'),
        }),
      /at most 100 terms/
    )
    assert.throws(
      () => new ElevenLabsSTT({ apiKey: 'key', keyterms: ['a'.repeat(1001)] }),
      /at most 1000 characters/
    )
  })

  it('opens the session with the options in the query and the key in a header', async () => {
    const server = await scribe()
    create(server, {
      language: 'fr',
      secondaryLanguages: ['en', 'es'],
      keyterms: ['Micdrop', 'Godefroy'],
      noVerbatim: true,
      params: { enable_logging: false, commit_strategy: 'vad' },
    })
    await waitFor(() => server.connections.length === 1)
    const [connection] = server.connections
    const params = query(connection)
    assert.match(connection.url, /^\/v1\/speech-to-text\/realtime\?/)
    assert.equal(connection.headers['xi-api-key'], 'test-key')
    assert.equal(params.get('model_id'), 'scribe_v3_live')
    assert.equal(params.get('audio_format'), 'pcm_16000')
    assert.equal(params.get('commit_strategy'), 'manual')
    assert.equal(params.get('language_code'), 'fr')
    assert.deepEqual(params.getAll('secondary_languages'), ['en', 'es'])
    assert.deepEqual(params.getAll('keyterms'), ['Micdrop', 'Godefroy'])
    assert.equal(params.get('no_verbatim'), 'true')
    assert.equal(params.get('enable_logging'), 'false')
  })

  it('leaves out the options not set', async () => {
    const server = await scribe()
    create(server)
    await waitFor(() => server.connections.length === 1)
    assert.deepEqual(
      [...query(server.connections[0]).keys()],
      ['model_id', 'audio_format', 'commit_strategy']
    )
  })

  it('streams a turn in 100 ms chunks, commits it and gives its transcript', async () => {
    const server = await answeringScribe(['Hello world.'])
    const { stt, transcripts } = create(server)
    speak(stt, 0.66)
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Hello world.'])

    const { messages } = server.connections[0]
    assert.deepEqual(
      messages.map((m) => Buffer.from(m.audio_base_64, 'base64').length),
      [3200, 3200, 3200, 3200, 3200, 3200, 1920, 0]
    )
    assert.deepEqual(
      messages.map((m) => m.commit),
      [false, false, false, false, false, false, false, true]
    )
    for (const message of messages) {
      assert.equal(message.message_type, 'input_audio_chunk')
      assert.equal(message.sample_rate, 16000)
    }
  })

  it('completes with silence a turn too short to commit', async () => {
    const server = await answeringScribe(['Yes.'])
    const { stt, transcripts } = create(server)
    speak(stt, 0.1)
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Yes.'])
    assert.equal(received(server.connections[0]), 0.5)
  })

  it('gives an empty transcript when nothing was recognized', async () => {
    const server = await answeringScribe([''])
    const { stt, transcripts } = create(server)
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, [''])
  })

  it('expects no transcript from a stream without audio', async () => {
    const server = await answeringScribe(['Real.'])
    const { stt, transcripts } = create(server)
    speak(stt, 0)
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 1)
    await tick()
    assert.deepEqual(transcripts, ['Real.'])
    assert.equal(commits(server.connections[0]).length, 1)
  })

  it('gives the partial transcripts as they grow, without the repeats', async () => {
    const server = await scribe()
    const partials: string[] = []
    const { stt, transcripts } = create(server, {
      onPartial: (transcript) => partials.push(transcript),
    })
    const stream = speak(stt, 0.5, { end: false })
    await waitFor(() => server.connections[0]?.messages.length === 5)
    const [connection] = server.connections
    for (const text of ['', 'Hello', 'Hello', 'Hello wor', '']) {
      connection.send(partial(text))
    }
    await waitFor(() => partials.length === 2)
    assert.deepEqual(transcripts, [])
    stream.end()
    await waitFor(() => commits(connection).length === 1)
    connection.send(committed('Hello world.'))
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(partials, ['Hello', 'Hello wor', 'Hello world.'])
    assert.deepEqual(transcripts, ['Hello world.'])
  })

  it('gives each turn its own transcript when two wait for theirs', async () => {
    const server = await scribe()
    const partials: string[] = []
    const { stt, transcripts } = create(server, {
      onPartial: (transcript) => partials.push(transcript),
    })
    speak(stt, 0.5)
    speak(stt, 0.5)
    await waitFor(
      () => server.connections[0] && commits(server.connections[0]).length === 2
    )
    const [connection] = server.connections
    connection.send(partial('Fir'))
    connection.send(committed('First.'))
    connection.send(partial('Sec'))
    connection.send(committed('Second.'))
    await waitFor(() => transcripts.length === 2)
    assert.deepEqual(transcripts, ['First.', 'Second.'])
    assert.deepEqual(partials, ['Fir', 'First.', 'Sec', 'Second.'])
  })

  it('keeps the text ElevenLabs commits on its own during a turn', async () => {
    const server = await scribe()
    const { stt, transcripts } = create(server)
    const stream = speak(stt, 0.5, { end: false })
    await waitFor(() => server.connections[0]?.messages.length === 5)
    const [connection] = server.connections
    connection.send(committed('First part,'))
    await tick()
    write(stream, 0.5)
    stream.end()
    await waitFor(() => commits(connection).length === 1)
    connection.send(committed('second part.'))
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['First part, second part.'])
  })

  it('commits a long turn on a pause, under the pace ElevenLabs takes', async () => {
    const server = await answeringScribe(['One,', 'two.'])
    const { stt, transcripts } = create(server)
    await waitFor(() => server.connections.length === 1)
    const start = Date.now()
    const stream = speak(stt, 21, { end: false })
    write(stream, 0.2, 0)
    write(stream, 1)
    stream.end()
    await waitFor(() => transcripts.length === 1, 8000)
    assert.deepEqual(transcripts, ['One, two.'])
    const elapsed = (Date.now() - start) / 1000
    assert.ok(received(server.connections[0]) / elapsed < 8)

    const { messages } = server.connections[0]
    const first = messages.findIndex((message) => message.commit)
    // The commit comes with the first quiet chunk
    assert.equal(first, 211)
    assert.equal(commits(server.connections[0]).length, 2)
  })

  it('sends the audio of a turn again after a disconnection', async () => {
    const server = await scribe()
    const { stt, transcripts, failed } = create(server)
    const stream = speak(stt, 0.5, { end: false })
    await waitFor(() => server.connections[0]?.messages.length === 5)
    server.connections[0].send(partial('Lost'))
    server.connections[0].socket.terminate()
    // The user keeps talking meanwhile
    write(stream, 0.5)
    stream.end()
    await waitFor(
      () => server.connections[1] && commits(server.connections[1]).length === 1
    )
    assert.equal(received(server.connections[1]), 1)
    server.connections[1].send(committed('Back again.'))
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Back again.'])
    assert.deepEqual(failed, [])
  })

  it('sends a turn again when its session ends with an error', async () => {
    const server = await scribe()
    server.onMessage = (connection, message) => {
      if (!message.commit) return
      if (server.connections.length === 1) {
        connection.send({ message_type: 'transcriber_error', error: 'Oops' })
        connection.socket.close(1000, 'transcriber_error')
      } else {
        connection.send(committed('Recovered.'))
      }
    }
    const { stt, transcripts } = create(server)
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Recovered.'])
    assert.equal(server.connections.length, 2)
  })

  it('gives up on a refused key, and tries again for the next turn', async () => {
    const server = await startServer()
    server.onConnection = (connection) => {
      connection.send({ message_type: 'auth_error', error: 'Invalid key' })
      connection.socket.close(1008)
    }
    const { stt, failed } = create(server, { maxRetry: 1 })
    await waitFor(() => failed.length === 1)
    assert.equal(server.connections.length, 2)
    assert.deepEqual(failed, [[]])

    speak(stt, 0.24)
    await waitFor(() => failed.length === 2)
    assert.equal(server.connections.length, 4)
    assert.equal(Buffer.concat(failed[1]).length, 0.24 * BYTES_PER_SECOND)
  })

  it('gives up when every session starts then ends with an error', async () => {
    const server = await scribe()
    server.onMessage = (connection, message) => {
      if (!message.commit) return
      connection.send({ message_type: 'quota_exceeded', error: 'No credit' })
      connection.socket.close(1008)
    }
    const { stt, transcripts, failed } = create(server, { maxRetry: 2 })
    speak(stt, 0.5)
    await waitFor(() => failed.length === 1)
    assert.equal(server.connections.length, 3)
    assert.equal(Buffer.concat(failed[0]).length, 0.5 * BYTES_PER_SECOND)
    assert.deepEqual(transcripts, [])

    // The next turn gets a connection of its own
    server.onMessage = (connection, message) => {
      if (message.commit) connection.send(committed('Paid.'))
    }
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Paid.'])
  })

  it('hands a turn over to the next provider of a FallbackSTT', async () => {
    const server = await startServer()
    server.onConnection = (connection) => connection.socket.close(1008)
    const stt = new FallbackSTT({
      factories: [
        () =>
          new ElevenLabsSTT({
            apiKey: 'test-key',
            apiUrl: server.url,
            maxRetry: 0,
          }),
        () => new MockSTT(),
      ],
    })
    onCleanup(() => stt.destroy())
    const transcripts: string[] = []
    stt.on('Transcript', (transcript) => transcripts.push(transcript))
    const stream = new PassThrough()
    stt.transcribe(stream)
    write(stream, 0.5)
    stream.end()
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['User Message 0'])
  })

  it('gives what it heard after the timeout, and starts a new session', async () => {
    const server = await scribe()
    const { stt, transcripts } = create(server, { transcriptionTimeout: 60 })
    speak(stt, 0.5)
    await waitFor(
      () => server.connections[0] && commits(server.connections[0]).length === 1
    )
    server.connections[0].send(partial('Half a sen'))
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Half a sen'])

    // The late answer of the first turn cannot land in the second one
    server.onMessage = (connection, message) => {
      if (message.commit) connection.send(committed('Second.'))
    }
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 2)
    assert.deepEqual(transcripts, ['Half a sen', 'Second.'])
    assert.equal(server.connections.length, 2)
  })

  it('leaves an idle connection closed until the next turn', async () => {
    const server = await answeringScribe(['One.', 'Two.'])
    const { stt, transcripts } = create(server)
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 1)
    server.connections[0].socket.close(1000)
    await tick(60)
    assert.equal(server.connections.length, 1)
    speak(stt, 0.5)
    await waitFor(() => transcripts.length === 2)
    assert.deepEqual(transcripts, ['One.', 'Two.'])
    assert.equal(server.connections.length, 2)
  })

  it('sends a moment of silence when nothing went out for 10 seconds', async (t) => {
    const server = await scribe()
    // The sockets of the previous test close first, with their own timers
    await tick(50)
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { stt } = create(server)
    // The clock is stopped, so the test waits on the events of the sockets
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    while (!(stt as any).socket.isOpen) await turn()
    const [connection] = server.connections
    t.mock.timers.tick(9999)
    for (let i = 0; i < 20; i++) await turn()
    assert.equal(connection.messages.length, 0)
    t.mock.timers.tick(1)
    while (connection.messages.length === 0) await turn()
    assert.equal(connection.messages[0].commit, false)
    assert.deepEqual(audioOf(connection), Buffer.alloc(3200))
    t.mock.timers.reset()
  })

  it('ends a turn whose stream is destroyed', async () => {
    const server = await answeringScribe(['Cut.'])
    const { stt, transcripts } = create(server)
    const stream = speak(stt, 0.5, { end: false })
    await tick()
    stream.destroy()
    await waitFor(() => transcripts.length === 1)
    assert.deepEqual(transcripts, ['Cut.'])
  })

  it('closes the connection and emits nothing more once destroyed', async () => {
    const server = await scribe()
    const { stt, transcripts, failed } = create(server, {
      transcriptionTimeout: 30,
    })
    speak(stt, 0.5)
    const stream = speak(stt, 0.5, { end: false })
    await waitFor(
      () => server.connections[0] && commits(server.connections[0]).length === 1
    )
    const [connection] = server.connections
    let closed = false
    connection.socket.on('close', () => (closed = true))
    const { length } = connection.messages
    stt.destroy()
    write(stream, 0.5)
    stream.end()
    speak(stt, 0.5)
    await waitFor(() => closed)
    await tick(60)
    assert.deepEqual(transcripts, [])
    assert.deepEqual(failed, [])
    assert.ok(connection.messages.length <= length + 5)
    assert.equal(server.connections.length, 1)
  })
})
