import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { PassThrough } from 'node:stream'
import { DeepgramSTT, DeepgramSTTOptions } from '../src'
import {
  FakeConnection,
  FakeServer,
  startFakeServer,
  until,
  wait,
} from './fakeServer'

const BYTES_PER_SECOND = 32000
const servers: FakeServer[] = []
const instances: DeepgramSTT[] = []

afterEach(async () => {
  instances.splice(0).forEach((stt) => stt.destroy())
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

/** Seconds of audio a connection received */
const received = (connection: FakeConnection) =>
  connection.audio.reduce((total, chunk) => total + chunk.length, 0) /
  BYTES_PER_SECOND

function result(
  start: number,
  end: number,
  transcript: string,
  flags: { is_final?: boolean; from_finalize?: boolean } = {}
) {
  return {
    type: 'Results',
    start,
    duration: end - start,
    is_final: flags.is_final ?? true,
    speech_final: false,
    from_finalize: flags.from_finalize ?? false,
    channel: { alternatives: [{ transcript, confidence: 0.9 }] },
  }
}

/**
 * A Deepgram that answers each Finalize with a final result covering the audio
 * received since the previous one, carrying the next transcript of the list
 */
async function deepgram(transcripts: string[]) {
  let finalized = 0
  const server = await startFakeServer(undefined, (connection, message) => {
    if (message.type !== 'Finalize') return
    const end = received(connection)
    connection.send(
      result(finalized, end, transcripts.shift() ?? '', { from_finalize: true })
    )
    finalized = end
  })
  servers.push(server)
  return server
}

function create(server: FakeServer, options: Partial<DeepgramSTTOptions> = {}) {
  const stt = new DeepgramSTT({
    apiKey: 'test-key',
    apiUrl: server.url,
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  instances.push(stt)
  return stt
}

function transcripts(stt: DeepgramSTT) {
  const list: string[] = []
  stt.on('Transcript', (transcript) => list.push(transcript))
  return list
}

/** Streams an utterance of the given length, in 20 ms chunks */
function speak(stt: DeepgramSTT, seconds: number, end = true) {
  const stream = new PassThrough()
  stt.transcribe(stream)
  const chunk = Buffer.alloc(BYTES_PER_SECOND / 50, 1)
  for (let i = 0; i < seconds * 50; i++) stream.write(chunk)
  if (end) stream.end()
  return stream
}

describe('DeepgramSTT', () => {
  it('throws without an API key', () => {
    assert.throws(() => new DeepgramSTT({ apiKey: '' }), /apiKey is required/)
  })

  it('opens the session with the options in the query and the key in a header', async () => {
    const server = await deepgram([])
    create(server, {
      language: 'fr',
      keyterms: ['Micdrop', 'Godefroy'],
      tag: ['a', 'b'],
      params: { endpointing: 300 },
    })
    const connection = await server.connection()
    const query = connection.url.searchParams
    assert.equal(connection.url.pathname, '/v1/listen')
    assert.equal(connection.request.headers.authorization, 'Token test-key')
    assert.equal(query.get('model'), 'nova-3')
    assert.equal(query.get('language'), 'fr')
    assert.equal(query.get('encoding'), 'linear16')
    assert.equal(query.get('sample_rate'), '16000')
    assert.equal(query.get('smart_format'), 'true')
    assert.equal(query.get('interim_results'), 'false')
    assert.equal(query.get('endpointing'), '300')
    assert.deepEqual(query.getAll('keyterm'), ['Micdrop', 'Godefroy'])
    assert.deepEqual(query.getAll('tag'), ['a', 'b'])
    assert.equal(query.get('keywords'), null)
  })

  it('sends keywords rather than key terms to the models before Nova-3', async () => {
    const server = await deepgram([])
    create(server, { model: 'nova-2', keyterms: ['Micdrop'] })
    const connection = await server.connection()
    assert.deepEqual(connection.url.searchParams.getAll('keywords'), [
      'Micdrop',
    ])
    assert.equal(connection.url.searchParams.get('keyterm'), null)
  })

  it('streams the audio in 50 ms chunks and finalizes the utterance', async () => {
    const server = await deepgram(['Hello world.'])
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.32)
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Hello world.'])
    // 320 ms in six chunks of 50 ms and one of 20 ms
    assert.deepEqual(
      connection.audio.map((chunk) => chunk.length),
      [1600, 1600, 1600, 1600, 1600, 1600, 640]
    )
    assert.deepEqual(
      connection.messages.filter((m) => m.type === 'Finalize').length,
      1
    )
  })

  it('joins the final results of an utterance', async () => {
    const server = await startFakeServer(undefined, (connection, message) => {
      if (message.type !== 'Finalize') return
      connection.send(
        result(0.6, received(connection), 'world.', { from_finalize: true })
      )
    })
    servers.push(server)
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    const stream = speak(stt, 1, false)
    await until(() => received(connection) >= 1)
    connection.send(result(0, 0.6, 'Hel', { is_final: false }))
    connection.send(result(0, 0.6, 'Hello'))
    stream.end()
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Hello world.'])
  })

  it('completes on a final result that reaches the end, without from_finalize', async () => {
    // A Deepgram that already finalized everything, and says nothing more
    const server = await startFakeServer()
    servers.push(server)
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.5)
    await until(() =>
      connection.messages.some((message) => message.type === 'Finalize')
    )
    connection.send(result(0, 0.5, 'Done.'))
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Done.'])
  })

  it('keeps the order of the utterances, and drops the late words of a timed out one', async () => {
    const server = await startFakeServer()
    servers.push(server)
    const stt = create(server, { transcriptionTimeout: 100 })
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.5)
    await until(() => connection.messages.length === 1)
    // Nothing comes for the first one, which times out empty
    await until(() => list.length === 1, 500)
    speak(stt, 0.5)
    await until(() => connection.messages.length === 2)
    // Its late words do not land in the second one
    connection.send(result(0, 0.5, 'Too late.', { from_finalize: true }))
    connection.send(result(0.5, 1, 'Second.', { from_finalize: true }))
    await until(() => list.length === 2)
    assert.deepEqual(list, ['', 'Second.'])
  })

  it('emits the first utterance before the second when both end', async () => {
    const server = await startFakeServer()
    servers.push(server)
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.5)
    speak(stt, 0.5)
    await until(() => connection.messages.length === 2)
    connection.send(result(0, 0.5, 'First.'))
    connection.send(result(0.5, 1, 'Second.', { from_finalize: true }))
    await until(() => list.length === 2)
    assert.deepEqual(list, ['First.', 'Second.'])
  })

  it('reads interim results when asked for the partial transcript', async () => {
    const server = await deepgram(['Hello there.'])
    const partials: string[] = []
    const stt = create(server, {
      onPartial: (transcript) => partials.push(transcript),
    })
    const list = transcripts(stt)
    const connection = await server.connection()
    assert.equal(connection.url.searchParams.get('interim_results'), 'true')
    speak(stt, 0.5, false)
    await until(() => received(connection) >= 0.5)
    connection.send(result(0, 0.5, 'Hello', { is_final: false }))
    await until(() => partials.length === 1)
    assert.deepEqual(partials, ['Hello'])
  })

  it('sends the pending audio again on a new connection', async () => {
    let first = true
    const server = await startFakeServer(undefined, (connection, message) => {
      if (message.type !== 'Finalize') return
      // The first connection drops before it answers
      if (first) {
        first = false
        connection.socket.close(1011, 'NET-0000')
        return
      }
      connection.send(
        result(0, received(connection), 'Again.', { from_finalize: true })
      )
    })
    servers.push(server)
    const stt = create(server)
    const list = transcripts(stt)
    await server.connection()
    speak(stt, 0.2)
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Again.'])
    const second = await server.connection(1)
    assert.equal(received(second), 0.2)
  })

  it('drops an idle connection the server closes, and opens one for the next utterance', async () => {
    const server = await deepgram(['Back.'])
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    // Long enough for the connection to prove itself, then closed by Deepgram
    await wait(50)
    connection.socket.close(1011, 'NET-0001')
    await wait(100)
    assert.equal(server.connections.length, 1)
    speak(stt, 0.2)
    await until(() => list.length === 1)
    assert.equal(server.connections.length, 2)
  })

  it('hands the audio back once every attempt failed', async () => {
    const server = await startFakeServer()
    await server.close()
    const stt = create(server, { maxRetry: 2 })
    const failed: Buffer[][] = []
    stt.on('Failed', (chunks) => failed.push(chunks))
    // The first failure comes from the connection opened at once
    await until(() => failed.length === 1)
    speak(stt, 0.1)
    await until(() => failed.length === 2)
    const bytes = failed[1].reduce((total, chunk) => total + chunk.length, 0)
    assert.equal(bytes, 0.1 * BYTES_PER_SECOND)
  })

  it('sends CloseStream on destroy', async () => {
    const server = await deepgram([])
    const stt = create(server)
    const connection = await server.connection()
    await wait(50)
    stt.destroy()
    await until(() =>
      connection.messages.some((message) => message.type === 'CloseStream')
    )
  })
})
