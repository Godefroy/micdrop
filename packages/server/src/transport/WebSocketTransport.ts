import type { RawData, WebSocket } from 'ws'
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
 */
export class WebSocketTransport extends MicdropTransport {
  readonly clientTurns = true

  // Rate the client plays the assistant voice at, which it takes as the
  // default until told otherwise
  private assistantSampleRate = DEFAULT_SAMPLE_RATE

  /**
   * @param socket - The socket of the call, as the `ws` server hands it
   */
  constructor(public readonly socket: WebSocket) {
    super()
    socket.on('message', this.onMessage)
    socket.on('close', this.onClose)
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
        ? buffer.byteLength < COMMAND_MAX_BYTES ||
          buffer[0] === 0x7b /* { */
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
    this.socket.off('message', this.onMessage)
    this.socket.off('close', this.onClose)
    this.emit('Close', code, reason?.toString() || undefined)
  }
}

function toBuffer(data: RawData | string): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (typeof data === 'string') return Buffer.from(data)
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}
