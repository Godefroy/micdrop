import type { RawData, WebSocket } from 'ws'
import { getDefaultLogger } from '../Logger'
import { isStandardWebSocket, StandardWebSocket } from './StandardWebSocket'

export interface WebSocketListeners {
  /**
   * A message arrived
   * @param data - Its bytes, text included
   * @param isBinary - Whether it came as a binary frame, undefined for the
   *   fake sockets of tests that do not tell
   */
  message(data: Buffer, isBinary: boolean | undefined): void
  /** The socket closed, with the code and reason the far end gave */
  close(code: number | undefined, reason: string | undefined): void
}

/**
 * Listens to the server side of a WebSocket, whether a `ws` socket or a
 * standard one, the server half of a Cloudflare `WebSocketPair` for instance.
 * Messages keep their order, and listening stops once the socket closes.
 * @param socket - The socket of the call
 * @param listeners - What to do with its messages and its close
 * @returns A function that stops listening
 */
export function listenToWebSocket(
  socket: WebSocket | StandardWebSocket,
  listeners: WebSocketListeners
): () => void {
  if (isStandardWebSocket(socket)) {
    return listenToStandardWebSocket(socket, listeners)
  }
  // A `ws` socket, which a standard one matches by its shape
  const nodeSocket = socket as WebSocket
  const onMessage = (data: RawData | string, isBinary?: boolean) =>
    listeners.message(toBuffer(data), isBinary)
  const onClose = (code?: number, reason?: Buffer | string) => {
    stop()
    listeners.close(code, reason?.toString() || undefined)
  }
  const stop = () => {
    nodeSocket.off('message', onMessage)
    nodeSocket.off('close', onClose)
  }
  nodeSocket.on('message', onMessage)
  nodeSocket.on('close', onClose)
  return stop
}

function listenToStandardWebSocket(
  socket: StandardWebSocket,
  listeners: WebSocketListeners
): () => void {
  // Read synchronously, unlike the Blob of the standard default
  try {
    socket.binaryType = 'arraybuffer'
  } catch {
    // A runtime that only gives ArrayBuffer may refuse the change
  }

  // Messages that wait for a Blob before them to be read
  let pending: Promise<void> | undefined

  const deliver = (data: unknown) => {
    if (typeof data === 'string') {
      listeners.message(Buffer.from(data), false)
    } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      listeners.message(toBuffer(data as ArrayBuffer), true)
    }
  }

  // A Blob only reads asynchronously, and the messages after it wait their
  // turn, so a command never overtakes the audio sent before it
  const onMessage = (event: { data: unknown }) => {
    const { data } = event
    if (!pending && !isBlob(data)) {
      deliver(data)
      return
    }
    const current = (pending ?? Promise.resolve())
      .then(() => (isBlob(data) ? data.arrayBuffer() : data))
      .then(deliver)
      .catch((error) =>
        getDefaultLogger().warn('Unreadable WebSocket message', {
          component: 'transport',
          error,
        })
      )
      .finally(() => {
        if (pending === current) pending = undefined
      })
    pending = current
  }

  const onClose = (event: { code?: number; reason?: string }) => {
    stop()
    const close = () => listeners.close(event.code, event.reason || undefined)
    // After the messages still being read, which came before it
    if (pending) pending.then(close)
    else close()
  }

  const stop = () => {
    socket.removeEventListener('message', onMessage)
    socket.removeEventListener('close', onClose)
  }

  socket.addEventListener('message', onMessage)
  socket.addEventListener('close', onClose)
  return stop
}

function isBlob(data: unknown): data is Blob {
  return typeof Blob !== 'undefined' && data instanceof Blob
}

function toBuffer(data: RawData | ArrayBufferView | string): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (typeof data === 'string') return Buffer.from(data)
  if (Array.isArray(data)) return Buffer.concat(data)
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }
  return Buffer.from(data)
}
