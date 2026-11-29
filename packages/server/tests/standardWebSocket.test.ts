import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import {
  handleError,
  MicdropError,
  MicdropErrorCode,
  MicdropServer,
  MockAgent,
  ReconnectingSocket,
  StandardWebSocket,
  waitForParams,
  WebSocketTransport,
} from '../src/index'
import { CountingSTT, ToneTTS, waitFor } from './helpers'

/**
 * A WebSocket that follows the web standard, the way Cloudflare Workers hands
 * one to a Durable Object. `deliver` plays the far end.
 */
class FakeStandardSocket extends EventTarget implements StandardWebSocket {
  readyState = 1
  binaryType = 'blob'
  accepted = false
  sent: (string | Buffer)[] = []
  closed?: { code?: number; reason?: string }

  accept() {
    this.accepted = true
  }

  send(data: string | ArrayBuffer | ArrayBufferView) {
    if (typeof data === 'string') this.sent.push(data)
    else if (ArrayBuffer.isView(data)) {
      this.sent.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength))
    } else this.sent.push(Buffer.from(data))
  }

  close(code?: number, reason?: string) {
    this.readyState = 3
    this.closed = { code, reason }
  }

  deliver(data: string | ArrayBuffer | Blob) {
    const event = new Event('message') as Event & { data: unknown }
    event.data = data
    this.dispatchEvent(event)
  }

  hangUp(code: number, reason: string) {
    this.readyState = 3
    const event = new Event('close') as Event & { code: number; reason: string }
    event.code = code
    event.reason = reason
    this.dispatchEvent(event)
  }
}

const texts = (socket: FakeStandardSocket) =>
  socket.sent.filter((data): data is string => typeof data === 'string')

describe('WebSocketTransport, over a standard socket', () => {
  it('asks for binary frames as ArrayBuffer', () => {
    const socket = new FakeStandardSocket()
    new WebSocketTransport(socket)
    assert.equal(socket.binaryType, 'arraybuffer')
  })

  it('tells audio from commands and parameters', () => {
    const socket = new FakeStandardSocket()
    const transport = new WebSocketTransport(socket)
    const audio: number[] = []
    const commands: string[] = []
    transport.on('Audio', (chunk) => audio.push(chunk.byteLength))
    transport.on('Command', (command) => commands.push(command.type))

    socket.deliver(JSON.stringify({ lang: 'fr' }))
    socket.deliver('StartSpeaking')
    socket.deliver(new ArrayBuffer(4))
    socket.deliver('StopSpeaking')

    assert.deepEqual(transport.params, { lang: 'fr' })
    assert.deepEqual(commands, ['StartSpeaking', 'StopSpeaking'])
    assert.deepEqual(audio, [4])
  })

  it('keeps the order of the messages when binary frames come as Blob', async () => {
    const socket = new FakeStandardSocket()
    const transport = new WebSocketTransport(socket)
    const events: string[] = []
    transport.on('Audio', (chunk) => events.push(`audio ${chunk.byteLength}`))
    transport.on('Command', (command) => events.push(command.type))

    socket.deliver('StartSpeaking')
    socket.deliver(new Blob([new Uint8Array(3200)]))
    socket.deliver('StopSpeaking')

    await waitFor(() => events.length === 3, 'the messages')
    assert.deepEqual(events, ['StartSpeaking', 'audio 3200', 'StopSpeaking'])
  })

  it('reports the close code and reason of the client', () => {
    const socket = new FakeStandardSocket()
    const transport = new WebSocketTransport(socket)
    const closes: [number | undefined, string | undefined][] = []
    transport.on('Close', (code, reason) => closes.push([code, reason]))
    socket.hangUp(4000, 'Bye')
    assert.deepEqual(closes, [[4000, 'Bye']])
    assert.equal(transport.isOpen, false)
  })

  it('carries a whole call when MicdropServer gets the socket', async () => {
    const socket = new FakeStandardSocket()
    const stt = new CountingSTT()
    const server = new MicdropServer(socket, {
      firstMessage: 'Hello',
      agent: new MockAgent(),
      stt,
      tts: new ToneTTS(),
    })
    const messages = () => texts(socket).filter((t) => t.startsWith('Message'))

    await waitFor(() => messages().length === 1, 'the greeting')
    socket.deliver('StartSpeaking')
    socket.deliver(new ArrayBuffer(3200))
    socket.deliver(new ArrayBuffer(3200))
    socket.deliver('StopSpeaking')

    await waitFor(() => messages().length === 3, 'the answer')
    assert.deepEqual(stt.bytes, [6400])
    assert.ok(socket.sent.some((data) => Buffer.isBuffer(data)))
    // The deprecated getter only ever gave a `ws` socket
    assert.equal(server.socket, null)

    const ended = new Promise((resolve) => server.once('End', resolve))
    socket.hangUp(1000, '')
    await ended
  })

  it('reads the parameters with waitForParams, and refuses with handleError', async () => {
    const socket = new FakeStandardSocket()
    const params = waitForParams(socket, (value) => value as { lang: string })
    socket.deliver(JSON.stringify({ lang: 'fr' }))
    assert.deepEqual(await params, { lang: 'fr' })

    handleError(
      socket,
      new MicdropError(MicdropErrorCode.Unauthorized, 'Bad token')
    )
    assert.deepEqual(socket.closed, { code: 4401, reason: 'Bad token' })
  })
})

describe('ReconnectingSocket on Cloudflare Workers', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
    delete (globalThis as any).WebSocketPair
  })

  /** Plays the runtime: a WebSocketPair, and a fetch that upgrades */
  function fakeWorkers(respond: (url: string, init?: RequestInit) => any) {
    ;(globalThis as any).WebSocketPair = function WebSocketPair() {}
    const requests: { url: string; headers: Record<string, string> }[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      requests.push({
        url,
        headers: { ...(init?.headers as Record<string, string>) },
      })
      return respond(url, init)
    }) as typeof fetch
    return requests
  }

  it('opens with a fetch that carries the headers, then sends and receives', async () => {
    const provider = new FakeStandardSocket()
    provider.readyState = 0
    const requests = fakeWorkers(() => ({ status: 101, webSocket: provider }))
    const socket = new ReconnectingSocket({
      url: 'wss://api.example.com/v1/stream?x=1',
      clientOptions: { headers: { Authorization: 'Bearer key' } },
    })
    const received: [string, boolean][] = []
    socket.on('Message', (data, isBinary) =>
      received.push([data.toString(), isBinary])
    )

    socket.connect()
    assert.equal(await socket.ready(), true)
    assert.equal(provider.accepted, true)
    assert.equal(provider.binaryType, 'arraybuffer')
    assert.deepEqual(requests, [
      {
        url: 'https://api.example.com/v1/stream?x=1',
        headers: { Authorization: 'Bearer key', Upgrade: 'websocket' },
      },
    ])

    assert.equal(socket.send('hello'), true)
    assert.deepEqual(provider.sent, ['hello'])
    provider.deliver('{"type":"ready"}')
    provider.deliver(new TextEncoder().encode('bin').buffer as ArrayBuffer)
    assert.deepEqual(received, [
      ['{"type":"ready"}', false],
      ['bin', true],
    ])

    socket.destroy()
    assert.deepEqual(provider.closed, { code: 1000, reason: undefined })
  })

  it('counts a refused upgrade as a failed attempt', async () => {
    fakeWorkers(() => ({ status: 401 }))
    const socket = new ReconnectingSocket({
      url: 'wss://api.example.com',
      maxRetry: 1,
      retryDelay: 1,
    })
    const failed = new Promise<Error>((resolve) => socket.on('Failed', resolve))
    socket.connect()
    assert.equal(await socket.ready(), false)
    assert.match((await failed).message, /401/)
    socket.destroy()
  })

  it('reconnects when the provider closes the connection', async () => {
    const providers: FakeStandardSocket[] = []
    fakeWorkers(() => {
      const provider = new FakeStandardSocket()
      providers.push(provider)
      return { status: 101, webSocket: provider }
    })
    const socket = new ReconnectingSocket({
      url: 'wss://api.example.com',
      retryDelay: 1,
    })
    const opens: boolean[] = []
    socket.on('Open', ({ reconnected }) => opens.push(reconnected))
    socket.connect()
    await socket.ready()
    providers[0].hangUp(1011, 'Oops')
    await waitFor(() => opens.length === 2, 'the reconnection')
    assert.deepEqual(opens, [false, true])
    socket.destroy()
  })
})
