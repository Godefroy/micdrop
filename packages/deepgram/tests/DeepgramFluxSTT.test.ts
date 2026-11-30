import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { PassThrough } from 'node:stream'
import { DeepgramFluxSTT, DeepgramFluxSTTOptions } from '../src'
import {
  FakeConnection,
  FakeServer,
  startFakeServer,
  until,
} from './fakeServer'

const BYTES_PER_SECOND = 32000
const servers: FakeServer[] = []
const instances: DeepgramFluxSTT[] = []

afterEach(async () => {
  instances.splice(0).forEach((stt) => stt.destroy())
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const received = (connection: FakeConnection) =>
  connection.audio.reduce((total, chunk) => total + chunk.length, 0) /
  BYTES_PER_SECOND

function turnInfo(
  event: string,
  turnIndex: number,
  start: number,
  end: number,
  transcript: string,
  trigger?: string
) {
  return {
    type: 'TurnInfo',
    request_id: 'r',
    sequence_id: 1,
    event,
    turn_index: turnIndex,
    audio_window_start: start,
    audio_window_end: end,
    transcript,
    words: [],
    end_of_turn_confidence: event === 'EndOfTurn' ? 0.9 : 0.1,
    ...(trigger ? { trigger } : {}),
  }
}

/**
 * A Flux that greets with Connected, and answers ForceEndTurn with the
 * EndOfTurn of the turn under way, carrying the next transcript of the list
 */
async function flux(transcripts: string[], firstTurn = 0, firstStart = 0) {
  let turn = firstTurn
  let turnStart = firstStart
  const server = await startFakeServer(
    (connection) =>
      connection.send({ type: 'Connected', request_id: 'r', sequence_id: 0 }),
    (connection, message) => {
      if (message.type !== 'ForceEndTurn') return
      const end = received(connection)
      connection.send(
        turnInfo(
          'EndOfTurn',
          turn++,
          turnStart,
          end,
          transcripts.shift() ?? '',
          'manual'
        )
      )
      turnStart = end
    }
  )
  servers.push(server)
  return server
}

function create(
  server: FakeServer,
  options: Partial<DeepgramFluxSTTOptions> = {}
) {
  const stt = new DeepgramFluxSTT({
    apiKey: 'test-key',
    apiUrl: server.url,
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  instances.push(stt)
  return stt
}

function transcripts(stt: DeepgramFluxSTT) {
  const list: string[] = []
  stt.on('Transcript', (transcript) => list.push(transcript))
  return list
}

function speak(stt: DeepgramFluxSTT, seconds: number, end = true) {
  const stream = new PassThrough()
  stt.transcribe(stream)
  const chunk = Buffer.alloc(BYTES_PER_SECOND / 50, 1)
  for (let i = 0; i < Math.round(seconds * 50); i++) stream.write(chunk)
  if (end) stream.end()
  return stream
}

describe('DeepgramFluxSTT', () => {
  it('checks its options', () => {
    assert.throws(
      () => new DeepgramFluxSTT({ apiKey: 'k', eotThreshold: 0.2 }),
      /eotThreshold/
    )
    assert.throws(
      () => new DeepgramFluxSTT({ apiKey: 'k', eotTimeoutMs: 100 }),
      /eotTimeoutMs/
    )
    assert.throws(
      () => new DeepgramFluxSTT({ apiKey: 'k', languageHints: ['fr'] }),
      /flux-general-multi/
    )
  })

  it('opens the v2 session, Micdrop ending the turns by default', async () => {
    const server = await flux([])
    create(server, { keyterms: ['Micdrop'] })
    const connection = await server.connection()
    const query = connection.url.searchParams
    assert.equal(connection.url.pathname, '/v2/listen')
    assert.equal(connection.request.headers.authorization, 'Token test-key')
    assert.equal(query.get('model'), 'flux-general-en')
    assert.equal(query.get('eot_threshold'), '1')
    assert.equal(query.get('sample_rate'), '16000')
    assert.deepEqual(query.getAll('keyterm'), ['Micdrop'])
  })

  it('ends the turn with ForceEndTurn, in 80 ms chunks', async () => {
    const server = await flux(['Book a table.'])
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.2)
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Book a table.'])
    assert.deepEqual(
      connection.audio.map((chunk) => chunk.length),
      [2560, 2560, 1280]
    )
  })

  it('waits for a turn under way, and joins the turns Flux ended on its own', async () => {
    const server = await flux(['for two.'], 1, 0.7)
    const stt = create(server, { eotThreshold: 0.7 })
    const list = transcripts(stt)
    const connection = await server.connection()
    const stream = speak(stt, 1, false)
    await until(() => received(connection) >= 0.9)
    connection.send(turnInfo('StartOfTurn', 0, 0, 0.3, 'Book'))
    connection.send(turnInfo('EndOfTurn', 0, 0, 0.6, 'Book a table', 'model'))
    connection.send(turnInfo('StartOfTurn', 1, 0.7, 0.9, 'for'))
    stream.end()
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Book a table for two.'])
  })

  it('completes an utterance whose turns all ended, when ForceEndTurn gets no answer', async () => {
    const server = await startFakeServer((connection) =>
      connection.send({ type: 'Connected', request_id: 'r', sequence_id: 0 })
    )
    servers.push(server)
    const stt = create(server, { eotThreshold: 0.7 })
    const list = transcripts(stt)
    const connection = await server.connection()
    const stream = speak(stt, 0.5, false)
    await until(() => received(connection) >= 0.4)
    connection.send(turnInfo('EndOfTurn', 0, 0, 0.4, 'Yes.', 'model'))
    stream.end()
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Yes.'])
  })

  it('gives the partial transcript from the updates', async () => {
    const server = await flux(['Hello there.'])
    const partials: string[] = []
    const stt = create(server, { onPartial: (text) => partials.push(text) })
    const connection = await server.connection()
    const stream = speak(stt, 0.5, false)
    await until(() => received(connection) >= 0.4)
    connection.send(turnInfo('Update', 0, 0, 0.4, 'Hello'))
    await until(() => partials.length === 1)
    stream.end()
    assert.deepEqual(partials, ['Hello'])
  })

  it('fails the attempt on an error before Connected', async () => {
    const server = await startFakeServer((connection) =>
      connection.send({ type: 'Error', code: 'BAD_REQUEST', description: 'no' })
    )
    servers.push(server)
    const stt = create(server, { maxRetry: 1 })
    const failed: Buffer[][] = []
    stt.on('Failed', (chunks) => failed.push(chunks))
    await until(() => failed.length === 1)
  })
})
