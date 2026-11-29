import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import { SpeechmaticsSTT, SpeechmaticsSTTOptions } from '../src/index'

/**
 * A server speaking the Speechmatics Realtime protocol: it accepts the
 * recognition, counts the audio, and answers each `ForceEndOfUtterance` with
 * the final words it was given for that utterance, then a forced
 * `EndOfUtterance`.
 */
interface FakeSession {
  socket: WebSocket
  start: any
  headers: Record<string, string | string[] | undefined>
  audioBytes: number
  forces: number
}

interface FakeServer {
  url: string
  sessions: FakeSession[]
  /** Words answered to each force, in order, across sessions */
  words: string[]
  /** Called on each message, before the default answer. True skips it */
  onMessage?: (session: FakeSession, message: any) => boolean | void
  /** Refuses the recognition with this error */
  refuse?: { type: string; reason: string }
}

const servers: WebSocketServer[] = []
const stts: SpeechmaticsSTT[] = []

afterEach(async () => {
  stts.splice(0).forEach((stt) => stt.destroy())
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

async function startServer(): Promise<FakeServer> {
  const server = new WebSocketServer({ port: 0 })
  servers.push(server)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const fake: FakeServer = {
    url: `ws://127.0.0.1:${port}/v2`,
    sessions: [],
    words: [],
  }
  server.on('connection', (socket, request) => {
    const session: FakeSession = {
      socket,
      start: undefined,
      headers: request.headers,
      audioBytes: 0,
      forces: 0,
    }
    fake.sessions.push(session)
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        session.audioBytes += (data as Buffer).byteLength
        return
      }
      const message = JSON.parse(data.toString())
      if (fake.onMessage?.(session, message)) return
      if (message.message === 'StartRecognition') {
        session.start = message
        if (fake.refuse) {
          socket.send(JSON.stringify({ message: 'Error', ...fake.refuse }))
          socket.close(4001)
          return
        }
        socket.send(
          JSON.stringify({
            message: 'RecognitionStarted',
            id: 'session-id',
            language_pack_info: { word_delimiter: ' ' },
          })
        )
      }
      if (message.message === 'ForceEndOfUtterance') {
        session.forces++
        const transcript = fake.words.shift() ?? ''
        sendFinal(socket, transcript)
        socket.send(
          JSON.stringify({
            message: 'EndOfUtterance',
            metadata: { start_time: 1, end_time: 1 },
            forced: true,
          })
        )
      }
    })
  })
  return fake
}

function sendFinal(socket: WebSocket, transcript: string, forced = true) {
  socket.send(
    JSON.stringify({
      message: 'AddTranscript',
      metadata: { start_time: 0, end_time: 1, transcript },
      results: [],
      ...(forced ? { forced: true } : {}),
    })
  )
}

function createSTT(options: Partial<SpeechmaticsSTTOptions> & { url: string }) {
  const stt = new SpeechmaticsSTT({
    apiKey: 'test-key',
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  stts.push(stt)
  return stt
}

function nextTranscript(stt: SpeechmaticsSTT): Promise<string> {
  return new Promise((resolve) => stt.once('Transcript', resolve))
}

async function waitFor(condition: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const chunk = (size = 3200) => Buffer.alloc(size, 1)

describe('SpeechmaticsSTT', () => {
  it('starts the recognition and emits the final words of an utterance', async () => {
    const server = await startServer()
    server.words.push('Hello there.')
    const stt = createSTT({ url: server.url })

    const stream = new PassThrough()
    const transcript = nextTranscript(stt)
    stt.transcribe(stream)
    stream.write(chunk())
    stream.write(chunk())
    stream.end()

    assert.equal(await transcript, 'Hello there.')
    const [session] = server.sessions
    assert.equal(session.headers.authorization, 'Bearer test-key')
    assert.deepEqual(session.start, {
      message: 'StartRecognition',
      audio_format: { type: 'raw', encoding: 'pcm_s16le', sample_rate: 16000 },
      transcription_config: {
        language: 'en',
        model: 'enhanced',
        max_delay: 0.7,
      },
    })
    assert.equal(session.audioBytes, 6400)
    assert.equal(session.forces, 1)
  })

  it('joins the words finalized while the user speaks', async () => {
    const server = await startServer()
    server.words.push('again.')
    const stt = createSTT({ url: server.url })
    await waitFor(() => server.sessions[0]?.start !== undefined)

    const stream = new PassThrough()
    const transcript = nextTranscript(stt)
    stt.transcribe(stream)
    stream.write(chunk())
    await waitFor(() => server.sessions[0].audioBytes > 0)
    sendFinal(server.sessions[0].socket, 'Say it', false)
    // An end found in a silence does not end the turn
    server.sessions[0].socket.send(
      JSON.stringify({ message: 'EndOfUtterance', metadata: {} })
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    stream.end()

    assert.equal(await transcript, 'Say it again.')
  })

  it('gives each utterance its own words, in order', async () => {
    const server = await startServer()
    server.words.push('First one.', 'Second one.')
    const stt = createSTT({ url: server.url })
    const transcripts: string[] = []
    stt.on('Transcript', (text) => transcripts.push(text))

    const first = new PassThrough()
    stt.transcribe(first)
    first.write(chunk())
    first.end()
    const second = new PassThrough()
    stt.transcribe(second)
    second.write(chunk())
    second.end()

    await waitFor(() => transcripts.length === 2)
    assert.deepEqual(transcripts, ['First one.', 'Second one.'])
  })

  it('emits what it heard on timeout, and drops the late words', async () => {
    const server = await startServer()
    let held: FakeSession | undefined
    // The first end is never answered until the second utterance starts
    server.onMessage = (session, message) => {
      if (message.message !== 'ForceEndOfUtterance' || held) return
      held = session
      sendFinal(session.socket, 'Partly', false)
      return true
    }
    const stt = createSTT({ url: server.url, transcriptionTimeout: 50 })
    const transcripts: string[] = []
    stt.on('Transcript', (text) => transcripts.push(text))

    const first = new PassThrough()
    stt.transcribe(first)
    first.write(chunk())
    first.end()
    await waitFor(() => transcripts.length === 1)
    assert.equal(transcripts[0], 'Partly')

    // Its end comes late, with words of its own, before the next one
    sendFinal(held!.socket, 'late words')
    held!.socket.send(
      JSON.stringify({ message: 'EndOfUtterance', forced: true })
    )
    server.words.push('Next one.')
    const second = new PassThrough()
    stt.transcribe(second)
    second.write(chunk())
    second.end()

    await waitFor(() => transcripts.length === 2)
    assert.equal(transcripts[1], 'Next one.')
  })

  it('sends the audio again to a new session when the connection drops', async () => {
    const server = await startServer()
    let dropped = false
    server.onMessage = (session, message) => {
      if (message.message !== 'ForceEndOfUtterance' || dropped) return
      dropped = true
      session.socket.close(1011)
      return true
    }
    server.words.push('After the drop.')
    const stt = createSTT({ url: server.url })

    const stream = new PassThrough()
    const transcript = nextTranscript(stt)
    stt.transcribe(stream)
    stream.write(chunk())
    stream.write(chunk())
    stream.end()

    assert.equal(await transcript, 'After the drop.')
    assert.equal(server.sessions.length, 2)
    assert.equal(server.sessions[1].audioBytes, 6400)
    assert.equal(server.sessions[1].forces, 1)
  })

  it('sends the audio read before the session started', async () => {
    const server = await startServer()
    server.words.push('Early words.')
    const stt = createSTT({ url: server.url })

    // Written in the same tick as the constructor, before any connection
    const stream = new PassThrough()
    const transcript = nextTranscript(stt)
    stt.transcribe(stream)
    stream.write(chunk())
    stream.end()

    assert.equal(await transcript, 'Early words.')
    assert.equal(server.sessions[0].audioBytes, 3200)
  })

  it('hands the audio back once the session is refused on every attempt', async () => {
    const server = await startServer()
    server.refuse = { type: 'not_authorised', reason: 'invalid key' }
    const stt = createSTT({ url: server.url, maxRetry: 1 })

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.write(chunk(100))
    stream.write(chunk(200))

    const chunks = await new Promise<Buffer[]>((resolve) =>
      stt.once('Failed', resolve)
    )
    assert.deepEqual(
      chunks.map((c) => c.byteLength),
      [100, 200]
    )
    assert.equal(server.sessions.length, 2)
  })

  it('leaves no utterance behind a stream without audio', async () => {
    const server = await startServer()
    const stt = createSTT({ url: server.url })
    await waitFor(() => server.sessions[0]?.start !== undefined)
    let emitted = false
    stt.on('Transcript', () => (emitted = true))

    const stream = new PassThrough()
    stt.transcribe(stream)
    stream.end()
    await new Promise((resolve) => setTimeout(resolve, 50))

    assert.equal(emitted, false)
    assert.equal(server.sessions[0].forces, 0)
  })

  it('sends no max_delay to the multilingual models', async () => {
    const server = await startServer()
    createSTT({
      url: server.url,
      model: 'melia-1',
      settings: { language_hints: ['fr', 'en'] },
    })
    await waitFor(() => server.sessions[0]?.start !== undefined)
    assert.deepEqual(server.sessions[0].start.transcription_config, {
      language: 'multi',
      model: 'melia-1',
      language_hints: ['fr', 'en'],
    })
  })

  it('lets the settings override the options', async () => {
    const server = await startServer()
    createSTT({
      url: server.url,
      language: 'fr',
      settings: {
        max_delay: 1.5,
        additional_vocab: ['Micdrop'],
        conversation_config: { end_of_utterance_silence_trigger: 0.6 },
      },
    })
    await waitFor(() => server.sessions[0]?.start !== undefined)
    assert.deepEqual(server.sessions[0].start.transcription_config, {
      language: 'fr',
      model: 'enhanced',
      max_delay: 1.5,
      additional_vocab: ['Micdrop'],
      conversation_config: { end_of_utterance_silence_trigger: 0.6 },
    })
  })

  it('joins the words without a space for a language written without', async () => {
    const server = await startServer()
    server.onMessage = (session, message) => {
      if (message.message !== 'StartRecognition') return
      session.start = message
      session.socket.send(
        JSON.stringify({
          message: 'RecognitionStarted',
          language_pack_info: { word_delimiter: '' },
        })
      )
      return true
    }
    server.words.push('世界')
    const stt = createSTT({ url: server.url, language: 'cmn' })
    await waitFor(() => server.sessions[0]?.start !== undefined)

    const stream = new PassThrough()
    const transcript = nextTranscript(stt)
    stt.transcribe(stream)
    stream.write(chunk())
    await waitFor(() => server.sessions[0].audioBytes > 0)
    sendFinal(server.sessions[0].socket, '你好', false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    stream.end()

    assert.equal(await transcript, '你好世界')
  })
})
