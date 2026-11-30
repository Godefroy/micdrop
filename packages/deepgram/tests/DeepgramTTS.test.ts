import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { PassThrough } from 'node:stream'
import { DeepgramTTS, DeepgramTTSOptions, toMicdropVoice } from '../src'
import { FakeServer, startFakeServer, until, wait } from './fakeServer'

const servers: FakeServer[] = []
const instances: DeepgramTTS[] = []

afterEach(async () => {
  instances.splice(0).forEach((tts) => tts.destroy())
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

/**
 * An Aura that answers each Flush with one audio frame per sentence it held,
 * then Flushed, and each Clear with Cleared
 */
async function aura() {
  let held: string[] = []
  let flushes = 0
  const server = await startFakeServer(undefined, (connection, message) => {
    switch (message.type) {
      case 'Speak':
        held.push(message.text)
        break
      case 'Flush':
        held.forEach((text) => connection.sendBinary(Buffer.from(text)))
        held = []
        connection.send({ type: 'Flushed', sequence_id: flushes++ })
        break
      case 'Clear':
        held = []
        connection.send({ type: 'Cleared', sequence_id: flushes })
        break
    }
  })
  servers.push(server)
  return server
}

function create(server: FakeServer, options: Partial<DeepgramTTSOptions> = {}) {
  const tts = new DeepgramTTS({
    apiKey: 'test-key',
    apiUrl: server.url,
    retryDelay: 10,
    connectionTimeout: 500,
    ...options,
  })
  instances.push(tts)
  return tts
}

function audio(tts: DeepgramTTS) {
  const list: string[] = []
  tts.on('Audio', (chunk) => list.push(chunk.toString()))
  return list
}

describe('DeepgramTTS', () => {
  it('checks its options', () => {
    assert.throws(() => new DeepgramTTS({ apiKey: '' }), /apiKey/)
    assert.throws(
      () => new DeepgramTTS({ apiKey: 'k', sampleRate: 22050 as any }),
      /sampleRate/
    )
    assert.throws(() => new DeepgramTTS({ apiKey: 'k', speed: 3 }), /speed/)
  })

  it('opens the session with the voice and the rate', async () => {
    const server = await aura()
    const tts = create(server, { voice: 'aura-2-agathe-fr', sampleRate: 48000 })
    const connection = await server.connection()
    assert.equal(connection.url.pathname, '/v1/speak')
    assert.equal(connection.request.headers.authorization, 'Token test-key')
    assert.equal(connection.url.searchParams.get('model'), 'aura-2-agathe-fr')
    assert.equal(connection.url.searchParams.get('encoding'), 'linear16')
    assert.equal(connection.url.searchParams.get('sample_rate'), '48000')
    assert.equal(tts.sampleRate, 48000)
  })

  it('speaks the first sentence alone, then the next ones in groups', async () => {
    const server = await aura()
    const tts = create(server, { flushChars: 15 })
    const list = audio(tts)
    const connection = await server.connection()
    await wait(20)
    const text = new PassThrough()
    tts.speak(text)
    text.write('Hello there. How ')
    text.write('are you? Fine. ')
    text.write('Good to hear')
    text.end(' it.')
    await until(() => list.length === 4)
    assert.deepEqual(
      connection.messages.map((m) => (m.type === 'Speak' ? m.text : m.type)),
      [
        'Hello there.',
        'Flush',
        ' How are you?',
        ' Fine.',
        'Flush',
        ' Good to hear it.',
        'Flush',
      ]
    )
    assert.deepEqual(list, [
      'Hello there.',
      ' How are you?',
      ' Fine.',
      ' Good to hear it.',
    ])
  })

  it('clears the answer on cancel, and drops its audio until Cleared', async () => {
    // An Aura slow to answer the flush, so the audio comes after the cancel
    const server = await startFakeServer(undefined, (connection, message) => {
      if (message.type === 'Flush') {
        setTimeout(() => {
          connection.sendBinary(Buffer.from('late'))
          connection.send({ type: 'Flushed', sequence_id: 0 })
        }, 30)
      }
      if (message.type === 'Clear') {
        setTimeout(
          () => connection.send({ type: 'Cleared', sequence_id: 0 }),
          60
        )
      }
    })
    servers.push(server)
    const tts = create(server)
    const list = audio(tts)
    const connection = await server.connection()
    await wait(20)
    const text = new PassThrough()
    tts.speak(text)
    text.write('Hello there. ')
    await until(() => connection.messages.some((m) => m.type === 'Flush'))
    tts.cancel()
    await wait(120)
    assert.deepEqual(list, [])
    assert.ok(connection.messages.some((m) => m.type === 'Clear'))
  })

  it('clears the answer still spoken when the next one starts', async () => {
    const server = await aura()
    const tts = create(server)
    const connection = await server.connection()
    await wait(20)
    const first = new PassThrough()
    tts.speak(first)
    first.write('First answer, which never ends')
    const second = new PassThrough()
    tts.speak(second)
    // A stream without a word clears nothing
    second.end()
    await wait(20)
    assert.ok(!connection.messages.some((m) => m.type === 'Clear'))
    const third = new PassThrough()
    tts.speak(third)
    third.end('Third.')
    await until(() => connection.messages.some((m) => m.type === 'Clear'))
  })

  it('hands the text back once every attempt failed', async () => {
    const server = await startFakeServer()
    await server.close()
    const tts = create(server, { maxRetry: 1 })
    const failed: string[][] = []
    tts.on('Failed', (texts) => failed.push(texts))
    await until(() => failed.length === 1)
    const text = new PassThrough()
    tts.speak(text)
    text.end('Lost words.')
    await until(() => failed.length === 2)
    assert.deepEqual(failed[1], ['Lost words.'])
  })

  it('sends the text again on a new connection', async () => {
    let first = true
    const server = await startFakeServer(undefined, (connection, message) => {
      if (message.type !== 'Flush') return
      if (first) {
        first = false
        connection.socket.close(1011, 'NET-0000')
        return
      }
      connection.sendBinary(Buffer.from('voice'))
      connection.send({ type: 'Flushed', sequence_id: 0 })
    })
    servers.push(server)
    const tts = create(server)
    const list = audio(tts)
    await server.connection()
    await wait(20)
    const text = new PassThrough()
    tts.speak(text)
    text.end('Once more.')
    await until(() => list.length === 1)
    const second = await server.connection(1)
    assert.deepEqual(second.messages, [
      { type: 'Speak', text: 'Once more.' },
      { type: 'Flush' },
    ])
  })

  it('describes a voice from the models endpoint', () => {
    assert.deepEqual(
      toMicdropVoice({
        name: 'thalia',
        canonical_name: 'aura-2-thalia-en',
        architecture: 'aura-2',
        languages: ['en', 'en-US'],
        metadata: {
          accent: 'American',
          tags: ['feminine', 'clear', 'confident'],
          sample: 'https://example.com/thalia.wav',
        },
      }),
      {
        id: 'aura-2-thalia-en',
        name: 'Thalia',
        languages: ['en', 'en-US'],
        gender: 'female',
        description: 'American, clear, confident',
        previewUrl: 'https://example.com/thalia.wav',
      }
    )
  })

  it('lists the Aura-2 voices of a language', async () => {
    const realFetch = globalThis.fetch
    let url = ''
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input)
      return Response.json({
        stt: [],
        tts: [
          {
            name: 'thalia',
            canonical_name: 'aura-2-thalia-en',
            languages: ['en'],
          },
          {
            name: 'agathe',
            canonical_name: 'aura-2-agathe-fr',
            languages: ['fr'],
          },
          {
            name: 'asteria',
            canonical_name: 'aura-asteria-en',
            languages: ['en'],
          },
        ],
      })
    }) as typeof fetch
    try {
      const voices = await DeepgramTTS.listVoices({
        apiKey: 'list-key',
        language: 'fr-FR',
      })
      assert.equal(url, 'https://api.deepgram.com/v1/models')
      assert.deepEqual(
        voices.map((voice) => voice.id),
        ['aura-2-agathe-fr']
      )
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
