import { IncomingMessage } from 'node:http'
import { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

/** A connection the fake server accepted, with what it received */
export interface FakeConnection {
  socket: WebSocket
  request: IncomingMessage
  url: URL
  /** Binary frames, the audio */
  audio: Buffer[]
  /** Text frames, parsed */
  messages: any[]
  send(message: unknown): void
  sendBinary(data: Buffer): void
}

export interface FakeServer {
  url: string
  connections: FakeConnection[]
  /** Resolves with the next connection, or the nth one counted from 0 */
  connection(index?: number): Promise<FakeConnection>
  close(): Promise<void>
}

/**
 * A local WebSocket server standing for the provider, so the protocol is
 * tested without calling the real API.
 */
export async function startFakeServer(
  onConnection?: (connection: FakeConnection) => void,
  onMessage?: (connection: FakeConnection, message: any) => void
): Promise<FakeServer> {
  const server = new WebSocketServer({ port: 0 })
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const connections: FakeConnection[] = []
  const waiters: Array<() => void> = []

  server.on('connection', (socket, request) => {
    const connection: FakeConnection = {
      socket,
      request,
      url: new URL(request.url ?? '/', `ws://127.0.0.1:${port}`),
      audio: [],
      messages: [],
      send: (message) => socket.send(JSON.stringify(message)),
      sendBinary: (data) => socket.send(data),
    }
    connections.push(connection)
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        connection.audio.push(data as Buffer)
        return
      }
      const message = JSON.parse(data.toString())
      connection.messages.push(message)
      onMessage?.(connection, message)
    })
    onConnection?.(connection)
    waiters.splice(0).forEach((resolve) => resolve())
  })

  const connection = async (index = connections.length) => {
    while (connections.length <= index) {
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
    return connections[index]
  }

  return {
    url: `ws://127.0.0.1:${port}`,
    connections,
    connection,
    close: () =>
      new Promise<void>((resolve) => {
        server.clients.forEach((client) => client.terminate())
        server.close(() => resolve())
      }),
  }
}

export const wait = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** Waits until the condition holds, failing after a second */
export async function until(condition: () => boolean, timeout = 1000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('Condition not met')
    await wait(5)
  }
}
