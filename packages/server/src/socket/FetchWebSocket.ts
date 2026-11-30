import { EventEmitter } from 'eventemitter3'
import { StandardWebSocket } from './StandardWebSocket'

interface FetchWebSocketEvents {
  open: []
  message: [Buffer, boolean]
  close: [number, Buffer]
  error: [Error]
}

/**
 * Whether the code runs in Cloudflare Workers, whose WebSocket constructor
 * takes no headers. Its outgoing WebSockets open with a fetch instead.
 */
export function isCloudflareWorkers(): boolean {
  return typeof (globalThis as any).WebSocketPair === 'function'
}

/**
 * A WebSocket to a provider opened by a fetch with an `Upgrade` header, the
 * way Cloudflare Workers sends headers with it, behind the few methods and
 * events of the `ws` client that `ReconnectingSocket` uses.
 */
export class FetchWebSocket extends EventEmitter<FetchWebSocketEvents> {
  /** Same values as a WebSocket: 0 connecting, 1 open, 3 closed */
  readyState = 0
  private socket?: StandardWebSocket

  constructor(url: string, headers: Record<string, string> = {}) {
    super()
    this.open(url, headers)
  }

  send(data: string | Buffer) {
    if (this.readyState !== 1 || !this.socket) {
      throw new Error('WebSocket is not open')
    }
    this.socket.send(data)
  }

  close(code?: number, reason?: string) {
    if (this.readyState === 3) return
    this.readyState = 3
    // Still connecting, the socket closes as soon as the fetch hands it over
    this.socket?.close(code, reason)
  }

  private async open(url: string, headers: Record<string, string>) {
    let socket: StandardWebSocket | undefined
    try {
      const response = await fetch(url.replace(/^ws(s?):/, 'http$1:'), {
        headers: { ...headers, Upgrade: 'websocket' },
      })
      socket = (response as any).webSocket
      if (!socket) {
        throw new Error(`Unexpected server response: ${response.status}`)
      }
    } catch (error) {
      if (this.readyState === 3) return
      this.readyState = 3
      this.emit('error', error as Error)
      return
    }

    // Binary frames arrive as Blob otherwise, which only reads asynchronously
    socket.binaryType = 'arraybuffer'
    ;(socket as any).accept()
    if (this.readyState === 3) {
      socket.close(1000)
      return
    }
    this.socket = socket
    socket.addEventListener('message', (event: { data: unknown }) => {
      const { data } = event
      if (typeof data === 'string') {
        this.emit('message', Buffer.from(data), false)
      } else {
        this.emit('message', Buffer.from(data as ArrayBuffer), true)
      }
    })
    socket.addEventListener(
      'close',
      (event: { code: number; reason: string }) => {
        this.readyState = 3
        this.emit('close', event.code, Buffer.from(event.reason || ''))
      }
    )
    socket.addEventListener('error', (event: { message?: string }) => {
      this.emit('error', new Error(event.message || 'WebSocket error'))
    })
    this.readyState = 1
    this.emit('open')
  }
}
