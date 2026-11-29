import type { RawData, WebSocket } from 'ws'
import {
  isStandardWebSocket,
  StandardWebSocket,
} from '../socket/StandardWebSocket'
import { DEFAULT_SAMPLE_RATE } from '../types'
import { MicdropTransport } from './MicdropTransport'
import {
  decodeClientMessage,
  encodeServerMessage,
  MicdropServerMessage,
} from './protocol'

// Below this size, a message whose kind is unknown is read as a command. Only
// for sockets that do not say whether a message is text or binary: the longest
// command is 13 bytes, the shortest audio chunk the client sends is 3200.
const COMMAND_MAX_BYTES = 15

/**
 * The Micdrop protocol over a WebSocket, the transport of `@micdrop/client`.
 *
 * Commands and messages travel as text frames, audio as binary frames: PCM16
 * mono at 16 kHz from the client, at the rate announced by `SampleRate` from
 * the server. The client detects the turns of its user unless the server
 * announces `ServerTurns`.
 *
 * The socket is the one of a `ws` server in Node, or a standard WebSocket, the
 * server half of a `WebSocketPair` on Cloudflare Workers for instance.
 */
export class WebSocketTransport<
  Socket extends WebSocket | StandardWebSocket = WebSocket,
> extends MicdropTransport {
  readonly clientTurns = true

  // Rate the client plays the assistant voice at, which it takes as the
  // default until told otherwise
  private assistantSampleRate = DEFAULT_SAMPLE_RATE

  // Messages of a standard socket that wait for a Blob to be read before them
  private pendingMessages?: Promise<void>

  /**
   * @param socket - The socket of the call, as the `ws` server hands it, or a
   *   standard WebSocket, accepted already
   */
  constructor(public readonly socket: Socket) {
    super()
    if (isStandardWebSocket(socket)) {
      // Read synchronously, unlike the Blob of the standard default
      trySetBinaryType(socket)
      socket.addEventListener('message', this.onStandardMessage)
      socket.addEventListener('close', this.onStandardClose)
      return
    }
    const nodeSocket = socket as WebSocket
    nodeSocket.on('message', this.onMessage)
    nodeSocket.on('close', this.onClose)
  }

  get isOpen(): boolean {
    // The fake sockets of tests leave readyState out
    return this.socket.readyState === undefined || this.socket.readyState === 1
  }

  send(message: MicdropServerMessage) {
    if (!this.isOpen) return
    this.socket.send(encodeServerMessage(message))
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    if (!this.isOpen) return
    // Audio goes out at the rate it was produced, the client resamples it
    // once to its own output, and hears of a new rate before its first chunk
    if (sampleRate !== this.assistantSampleRate) {
      this.log(`Assistant voice now at ${sampleRate} Hz`)
      this.assistantSampleRate = sampleRate
      this.send({ type: 'SampleRate', sampleRate })
    }
    this.socket.send(audio)
  }

  close(code?: number, reason?: string) {
    this.socket.close(code, reason)
  }

  private onMessage = (data: RawData, isBinary?: boolean) => {
    const buffer = toBuffer(data)
    if (buffer.byteLength === 0) return

    const isText =
      isBinary === undefined
        ? buffer.byteLength < COMMAND_MAX_BYTES || buffer[0] === 0x7b /* { */
        : !isBinary
    if (!isText) {
      this.emit('Audio', buffer)
      return
    }

    const text = buffer.toString()
    const command = decodeClientMessage(text)
    if (command) {
      this.log(`Command: ${text}`)
      this.emit('Command', command)
      return
    }

    // Anything else in text is the parameters of the call, sent first
    try {
      this.receiveParams(JSON.parse(text))
    } catch {
      // An unknown audio chunk of a socket that does not tell text from
      // binary, or a command of a newer client: neither breaks the call
      if (isBinary === undefined) this.emit('Audio', buffer)
      else this.log(`Unknown message: ${text.substring(0, 100)}`)
    }
  }

  private onClose = (code?: number, reason?: Buffer | string) => {
    const nodeSocket = this.socket as WebSocket
    nodeSocket.off('message', this.onMessage)
    nodeSocket.off('close', this.onClose)
    this.emit('Close', code, reason?.toString() || undefined)
  }

  private onStandardMessage = (event: { data: unknown }) => {
    const { data } = event
    // A Blob only reads asynchronously, and the messages after it wait their
    // turn, so a command never overtakes the audio sent before it
    if (this.pendingMessages || isBlob(data)) {
      const previous = this.pendingMessages ?? Promise.resolve()
      const current = previous
        .then(() => (isBlob(data) ? data.arrayBuffer() : data))
        .then((read) => this.onStandardData(read))
        .catch((error) => this.log('Unreadable message:', error))
        .finally(() => {
          if (this.pendingMessages === current) this.pendingMessages = undefined
        })
      this.pendingMessages = current
      return
    }
    this.onStandardData(data)
  }

  private onStandardData(data: unknown) {
    if (typeof data === 'string') {
      this.onMessage(Buffer.from(data), false)
    } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      this.onMessage(toBuffer(data as ArrayBuffer), true)
    }
  }

  private onStandardClose = (event: { code?: number; reason?: string }) => {
    const socket = this.socket as StandardWebSocket
    socket.removeEventListener('message', this.onStandardMessage)
    socket.removeEventListener('close', this.onStandardClose)
    this.emit('Close', event.code, event.reason || undefined)
  }
}

function trySetBinaryType(socket: StandardWebSocket) {
  try {
    socket.binaryType = 'arraybuffer'
  } catch {
    // A runtime that only gives ArrayBuffer may refuse the change
  }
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
