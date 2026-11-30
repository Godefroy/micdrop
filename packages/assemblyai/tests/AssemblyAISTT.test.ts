import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { PassThrough } from 'node:stream'
import { AssemblyAISTT, AssemblyAISTTOptions } from '../src'
import {
  FakeConnection,
  FakeServer,
  startFakeServer,
  until,
  wait,
} from './fakeServer'

const BYTES_PER_SECOND = 32000
const servers: FakeServer[] = []
const instances: AssemblyAISTT[] = []

afterEach(async () => {
  instances.splice(0).forEach((stt) => stt.destroy())
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

/** Milliseconds of audio a connection received */
const received = (connection: FakeConnection) =>
  (connection.audio.reduce((total, chunk) => total + chunk.length, 0) /
    BYTES_PER_SECOND) *
  1000

function turn(
  order: number,
  transcript: string,
  start: number,
  end: number,
  endOfTurn: boolean
) {
  const words = transcript
    ? transcript.split(' ').map((text, index, all) => ({
        start: start + ((end - start) * index) / all.length,
        end: start + ((end - start) * (index + 1)) / all.length,
        text,
        confidence: 0.9,
        word_is_final: endOfTurn,
      }))
    : []
  return {
    type: 'Turn',
    turn_order: order,
    turn_is_formatted: endOfTurn,
    end_of_turn: endOfTurn,
    transcript,
    end_of_turn_confidence: endOfTurn ? 1 : 0,
    words,
    utterance: endOfTurn ? transcript : '',
  }
}

const begin = {
  type: 'Begin',
  id: 'session-1',
  expires_at: 1795709223,
  configuration: { model: 'assemblyai-stt-3-7-realtime-agent' },
}

/**
 * An AssemblyAI that begins the session, and answers each ForceEndpoint with
 * a final turn carrying the next transcript of the list
 */
async function assemblyai(transcripts: string[]) {
  let order = 0
  let start = 0
  const server = await startFakeServer(
    (connection) => connection.send(begin),
    (connection, message) => {
      if (message.type !== 'ForceEndpoint') return
      const end = received(connection)
      connection.send(
        turn(order++, transcripts.shift() ?? '', start, end, true)
      )
      start = end
    }
  )
  servers.push(server)
  return server
}

function create(
  server: FakeServer,
  options: Partial<AssemblyAISTTOptions> = {}
) {
  const stt = new AssemblyAISTT({
    apiKey: 'test-key',
    apiUrl: server.url,
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  instances.push(stt)
  return stt
}

function transcripts(stt: AssemblyAISTT) {
  const list: string[] = []
  stt.on('Transcript', (transcript) => list.push(transcript))
  return list
}

/** Streams an utterance of the given length, in 10 ms chunks */
function speak(stt: AssemblyAISTT, seconds: number, end = true) {
  const stream = new PassThrough()
  stt.transcribe(stream)
  const chunk = Buffer.alloc(BYTES_PER_SECOND / 100, 1)
  for (let i = 0; i < Math.round(seconds * 100); i++) stream.write(chunk)
  if (end) stream.end()
  return stream
}

describe('AssemblyAISTT', () => {
  it('checks its options', () => {
    assert.throws(() => new AssemblyAISTT({}), /apiKey or token/)
    assert.throws(
      () =>
        new AssemblyAISTT({
          apiKey: 'k',
          speechModel: 'universal-3-6-pro',
          mode: 'manual',
        }),
      /-agent model/
    )
    assert.throws(
      () =>
        new AssemblyAISTT({
          apiKey: 'k',
          keyterms: Array.from({ length: 101 }, (_, i) => `term${i}`),
        }),
      /at most 100/
    )
    assert.throws(
      () => new AssemblyAISTT({ apiKey: 'k', keyterms: ['x'.repeat(51)] }),
      /longer than 50/
    )
  })

  it('opens the session with the key in a header, Micdrop ending the turns', async () => {
    const server = await assemblyai([])
    create(server, {
      keyterms: ['Micdrop', 'Dr. Smith'],
      languageCodes: ['en', 'fr'],
    })
    const connection = await server.connection()
    const query = connection.url.searchParams
    assert.equal(connection.url.pathname, '/v3/ws')
    assert.equal(connection.request.headers.authorization, 'test-key')
    assert.equal(query.get('speech_model'), 'assemblyai-stt-3-7-realtime-agent')
    assert.equal(query.get('mode'), 'manual')
    assert.equal(query.get('encoding'), 'pcm_s16le')
    assert.equal(query.get('sample_rate'), '16000')
    assert.equal(query.get('keyterms_prompt'), '["Micdrop","Dr. Smith"]')
    assert.equal(query.get('language_codes'), '["en","fr"]')
  })

  it('leaves the mode to AssemblyAI with a model that is not made for agents', async () => {
    const server = await assemblyai([])
    create(server, { speechModel: 'universal-3-6-pro' })
    const connection = await server.connection()
    assert.equal(connection.url.searchParams.get('mode'), null)
  })

  it('opens the session with a fresh temporary token on each attempt', async () => {
    const server = await assemblyai([])
    let tokens = 0
    create(server, {
      apiKey: undefined,
      token: async () => `token-${++tokens}`,
    })
    const connection = await server.connection()
    assert.equal(connection.url.searchParams.get('token'), 'token-1')
    assert.equal(connection.request.headers.authorization, undefined)
  })

  it('ends the turn with ForceEndpoint, in 50 ms chunks of 20 ms at the least', async () => {
    const server = await assemblyai(['My name is Sonny.'])
    const stt = create(server)
    const list = transcripts(stt)
    const connection = await server.connection()
    speak(stt, 0.11)
    await until(() => list.length === 1)
    assert.deepEqual(list, ['My name is Sonny.'])
    // The last 10 ms are padded with silence up to 20 ms
    assert.deepEqual(
      connection.audio.map((chunk) => chunk.length),
      [1600, 1600, 640]
    )
  })

  it('completes on the empty answer to ForceEndpoint when no word was spoken', async () => {
    const server = await assemblyai([''])
    const stt = create(server)
    const list = transcripts(stt)
    await server.connection()
    speak(stt, 0.2)
    await until(() => list.length === 1)
    assert.deepEqual(list, [''])
  })

  it('gives the partial transcript, and replaces it with the final one', async () => {
    const server = await assemblyai(['Book a table.'])
    const partials: string[] = []
    const stt = create(server, { onPartial: (text) => partials.push(text) })
    const list = transcripts(stt)
    const connection = await server.connection()
    const stream = speak(stt, 0.5, false)
    await until(() => received(connection) >= 400)
    connection.send(turn(0, 'book a', 0, 300, false))
    await until(() => partials.length === 1)
    stream.end()
    await until(() => list.length === 1)
    assert.deepEqual(partials, ['book a', 'Book a table.'])
    assert.deepEqual(list, ['Book a table.'])
  })

  it('joins the turns AssemblyAI ended on its own in another mode', async () => {
    const server = await startFakeServer((connection) => connection.send(begin))
    servers.push(server)
    const stt = create(server, { mode: 'balanced' })
    const list = transcripts(stt)
    const connection = await server.connection()
    assert.equal(connection.url.searchParams.get('mode'), 'balanced')
    const stream = speak(stt, 1, false)
    await until(() => received(connection) >= 950)
    connection.send(turn(0, 'Hello.', 0, 400, true))
    connection.send(turn(1, 'How are you?', 500, 900, true))
    stream.end()
    // No answer to ForceEndpoint: the turns all ended, so the grace period
    // completes the utterance
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Hello. How are you?'])
  })

  it('keeps the order of the utterances', async () => {
    const server = await assemblyai(['First.', 'Second.'])
    const stt = create(server)
    const list = transcripts(stt)
    await server.connection()
    speak(stt, 0.3)
    speak(stt, 0.3)
    await until(() => list.length === 2)
    assert.deepEqual(list, ['First.', 'Second.'])
  })

  it('sends the pending audio again on a new session', async () => {
    let first = true
    let order = 0
    const server = await startFakeServer(
      (connection) => connection.send(begin),
      (connection, message) => {
        if (message.type !== 'ForceEndpoint') return
        if (first) {
          first = false
          connection.socket.close(3005, 'See Error message for details')
          return
        }
        connection.send(turn(order++, 'Again.', 0, received(connection), true))
      }
    )
    servers.push(server)
    const stt = create(server)
    const list = transcripts(stt)
    await server.connection()
    speak(stt, 0.2)
    await until(() => list.length === 1)
    assert.deepEqual(list, ['Again.'])
    assert.equal(received(await server.connection(1)), 200)
  })

  it('fails the attempt on a refused session', async () => {
    const server = await startFakeServer((connection) => {
      connection.send({
        type: 'Error',
        error_code: 1008,
        error: 'Invalid API key',
      })
      connection.socket.close(1008, 'See Error message for details')
    })
    servers.push(server)
    const stt = create(server, { maxRetry: 1 })
    const failed: Buffer[][] = []
    stt.on('Failed', (chunks) => failed.push(chunks))
    await until(() => failed.length === 1)
  })

  it('terminates the session on destroy', async () => {
    const server = await assemblyai([])
    const stt = create(server)
    const connection = await server.connection()
    await wait(20)
    stt.destroy()
    await until(() =>
      connection.messages.some((message) => message.type === 'Terminate')
    )
  })

  it('creates a temporary token', async () => {
    const realFetch = globalThis.fetch
    let request: { url: string; init?: RequestInit } | undefined
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      request = { url: String(input), init }
      return Response.json({ token: 'temp', expires_in_seconds: 120 })
    }) as typeof fetch
    try {
      const token = await AssemblyAISTT.createToken({
        apiKey: 'key',
        expiresInSeconds: 120,
        region: 'eu',
      })
      assert.equal(token, 'temp')
      assert.equal(request?.url, 'https://token.eu.assemblyai.com/v1/token')
      assert.deepEqual(JSON.parse(String(request?.init?.body)), {
        product: 'streaming',
        expires_in_seconds: 120,
      })
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
