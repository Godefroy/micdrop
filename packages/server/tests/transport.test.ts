import assert from 'node:assert/strict'
import { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import {
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  MicdropClientMessage,
  MicdropServerMessage,
  MockAgent,
  MicdropServer,
  waitForParams,
  WebSocketTransport,
} from '../src/index'
import { CountingSTT, ToneTTS, waitFor } from './helpers'

describe('the Micdrop protocol', () => {
  const serverMessages: [MicdropServerMessage, string][] = [
    [
      { type: 'Message', message: { role: 'user', content: 'Hi' } },
      'Message {"role":"user","content":"Hi"}',
    ],
    [
      { type: 'PartialAssistantMessage', content: 'Hel' },
      'PartialAssistantMessage "Hel"',
    ],
    [{ type: 'CancelLastUserMessage' }, 'CancelLastUserMessage'],
    [{ type: 'SkipAnswer' }, 'SkipAnswer'],
    [{ type: 'EndCall' }, 'EndCall'],
    [
      { type: 'ToolCall', toolCall: { name: 'x', parameters: {}, output: 1 } },
      'ToolCall {"name":"x","parameters":{},"output":1}',
    ],
    [
      {
        type: 'Classification',
        classification: { input: 'a', result: 'b', duration: 3 },
      },
      'Classification {"input":"a","result":"b","duration":3}',
    ],
    [{ type: 'SampleRate', sampleRate: 24000 }, 'SampleRate 24000'],
    [{ type: 'ServerTurns' }, 'ServerTurns'],
    [{ type: 'UserStartSpeaking' }, 'UserStartSpeaking'],
    [{ type: 'UserStopSpeaking' }, 'UserStopSpeaking'],
  ]

  it('writes every server message in the text format clients read', () => {
    for (const [message, text] of serverMessages) {
      assert.equal(encodeServerMessage(message), text)
      assert.deepEqual(decodeServerMessage(text), message)
    }
  })

  it('reads an unknown command as nothing, for clients older than it', () => {
    assert.equal(decodeServerMessage('SomethingNew'), undefined)
    assert.equal(decodeServerMessage('SkipAnswer now'), undefined)
  })

  it('refuses a sample rate that is not one', () => {
    assert.throws(() => decodeServerMessage('SampleRate fast'))
    assert.throws(() => decodeServerMessage('SampleRate -1'))
  })

  it('writes and reads the commands of the client', () => {
    const commands: MicdropClientMessage[] = [
      { type: 'StartSpeaking' },
      { type: 'StopSpeaking' },
      { type: 'Mute' },
    ]
    for (const command of commands) {
      assert.deepEqual(
        decodeClientMessage(encodeClientMessage(command)),
        command
      )
    }
    assert.equal(decodeClientMessage('{"lang":"fr"}'), undefined)
  })
})

describe('WebSocketTransport, over a real socket', () => {
  let wss: WebSocketServer
  let url: string
  let transports: WebSocketTransport[] = []

  before(async () => {
    wss = new WebSocketServer({ port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    url = `ws://localhost:${(wss.address() as AddressInfo).port}`
    wss.on('connection', (socket) => {
      transports.push(new WebSocketTransport(socket))
    })
  })

  after(() => wss.close())

  async function connect() {
    const client = new WebSocket(url)
    const received: (string | Buffer)[] = []
    client.on('message', (data, isBinary) => {
      received.push(isBinary ? (data as Buffer) : data.toString())
    })
    await new Promise((resolve) => client.once('open', resolve))
    await waitFor(() => transports.length > 0, 'the server side')
    const transport = transports.shift()!
    return { client, received, transport }
  }

  it('tells audio from commands by the kind of frame, not its size', async () => {
    const { client, transport } = await connect()
    const audio: Buffer[] = []
    const commands: string[] = []
    transport.on('Audio', (chunk) => audio.push(chunk))
    transport.on('Command', (command) => commands.push(command.type))

    // A tiny audio chunk would have passed for a command before
    client.send(Buffer.from([1, 2, 3, 4]))
    client.send('StartSpeaking')
    client.send(Buffer.alloc(3200))
    client.send('StopSpeaking')

    await waitFor(() => commands.length === 2, 'the commands')
    assert.deepEqual(commands, ['StartSpeaking', 'StopSpeaking'])
    assert.deepEqual(
      audio.map((chunk) => chunk.byteLength),
      [4, 3200]
    )
    client.close()
  })

  it('hands the parameters of the call to waitForParams', async () => {
    const { client, transport } = await connect()
    const params = waitForParams(
      transport,
      (value) => value as { lang: string }
    )
    client.send(JSON.stringify({ lang: 'fr' }))
    assert.deepEqual(await params, { lang: 'fr' })
    // Asked again, they are already there
    assert.deepEqual(await waitForParams(transport, (value) => value), {
      lang: 'fr',
    })
    client.close()
  })

  it('announces the rate of the assistant voice before the first chunk at it', async () => {
    const { client, received, transport } = await connect()
    transport.sendAudio(Buffer.alloc(320), 16000)
    transport.sendAudio(Buffer.alloc(480), 24000)
    transport.sendAudio(Buffer.alloc(480), 24000)
    await waitFor(() => received.length === 4, 'the audio')
    assert.deepEqual(
      received.map((data) =>
        typeof data === 'string' ? data : `${data.byteLength} bytes`
      ),
      ['320 bytes', 'SampleRate 24000', '480 bytes', '480 bytes']
    )
    client.close()
  })

  it('reports the close code and reason of the client', async () => {
    const { client, transport } = await connect()
    const closed = new Promise<[number | undefined, string | undefined]>(
      (resolve) =>
        transport.once('Close', (code, reason) => resolve([code, reason]))
    )
    client.close(4000, 'Bye')
    assert.deepEqual(await closed, [4000, 'Bye'])
  })

  it('carries a whole call with the mock models', async () => {
    const { client, received, transport } = await connect()
    const stt = new CountingSTT()
    const server = new MicdropServer(transport, {
      firstMessage: 'Hello',
      agent: new MockAgent(),
      stt,
      tts: new ToneTTS(),
    })
    const texts = () =>
      received.filter((d): d is string => typeof d === 'string')

    await waitFor(
      () => texts().some((t) => t.startsWith('Message')),
      'the greeting'
    )
    client.send('StartSpeaking')
    client.send(Buffer.alloc(3200))
    client.send(Buffer.alloc(3200))
    client.send('StopSpeaking')

    await waitFor(
      () => texts().filter((t) => t.startsWith('Message')).length === 3,
      'the answer'
    )
    assert.deepEqual(stt.bytes, [6400])
    assert.deepEqual(
      texts()
        .filter((t) => t.startsWith('Message'))
        .map((t) => JSON.parse(t.substring(8)).content),
      ['Hello', '6400 bytes of speech', 'Assistant Message 0']
    )
    assert.ok(
      received.some((d) => Buffer.isBuffer(d)),
      'the voice arrived'
    )

    const ended = new Promise((resolve) => server.once('End', resolve))
    client.close()
    await ended
    assert.equal(server.transport, null)
  })
})
