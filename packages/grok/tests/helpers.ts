import { AddressInfo } from 'node:net'
import { afterEach } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'

/** A connection the fake server accepted */
export interface FakeConnection {
  socket: WebSocket
  url: string
  headers: Record<string, string | string[] | undefined>
  /** JSON messages received, in order */
  messages: any[]
  /** Binary frames received, in order */
  frames: Buffer[]
  send(message: object): void
}

export interface FakeServer {
  url: string
  connections: FakeConnection[]
  /** Called on each connection, before any message */
  onConnection?: (connection: FakeConnection) => void
  /** Called on each JSON message */
  onMessage?: (connection: FakeConnection, message: any) => void
}

const servers: WebSocketServer[] = []
const cleanups: Array<() => void> = []

afterEach(async () => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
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

/** Runs once the test ends, to destroy what it created */
export function onCleanup(cleanup: () => void) {
  cleanups.push(cleanup)
}

export async function startServer(): Promise<FakeServer> {
  const server = new WebSocketServer({ port: 0 })
  servers.push(server)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const fake: FakeServer = { url: `ws://127.0.0.1:${port}`, connections: [] }
  server.on('connection', (socket, request) => {
    const connection: FakeConnection = {
      socket,
      url: request.url ?? '',
      headers: request.headers,
      messages: [],
      frames: [],
      send: (message) => socket.send(JSON.stringify(message)),
    }
    fake.connections.push(connection)
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        connection.frames.push(data as Buffer)
        return
      }
      const message = JSON.parse(data.toString())
      connection.messages.push(message)
      fake.onMessage?.(connection, message)
    })
    fake.onConnection?.(connection)
  })
  return fake
}

export async function waitFor(condition: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export const tick = (ms = 20) =>
  new Promise((resolve) => setTimeout(resolve, ms))
