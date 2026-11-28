import { pcm16ToArrayBuffer } from '@micdrop/vad'
import {
  decodeServerMessage,
  encodeClientMessage,
} from '../../../server/src/transport/protocol'
import { DEFAULT_SAMPLE_RATE } from '../types'
import {
  MicdropClientMessage,
  MicdropClientTransport,
} from './MicdropClientTransport'

/**
 * The Micdrop protocol over a WebSocket, the transport a client uses unless
 * told otherwise.
 *
 * The parameters go first as a JSON text frame, then commands as text and the
 * microphone as binary frames of PCM16 at 16 kHz. The assistant voice comes
 * back in binary frames, at the rate the last `SampleRate` announced.
 */
export class WebSocketClientTransport extends MicdropClientTransport {
  private ws?: WebSocket
  // A new connection is a new server, which starts from the default rate
  private assistantSampleRate = DEFAULT_SAMPLE_RATE

  /**
   * @param url - Address of the server, `wss://` in production
   */
  constructor(public readonly url: string) {
    super()
  }

  get isOpen(): boolean {
    return this.ws?.readyState === 1 // WebSocket.OPEN
  }

  get isConnecting(): boolean {
    return this.ws?.readyState === 0 // WebSocket.CONNECTING
  }

  connect(params?: Record<string, any>) {
    if (this.ws) return
    const ws = new WebSocket(this.url)
    ws.binaryType = 'arraybuffer'
    this.ws = ws

    const isCurrent = () => this.ws === ws
    ws.onopen = () => {
      if (!isCurrent()) return
      if (params) ws.send(JSON.stringify(params))
      this.emit('Open')
    }
    ws.onmessage = (event) => isCurrent() && this.onMessage(event.data)
    ws.onclose = (event) => {
      if (!isCurrent()) return
      this.ws = undefined
      this.emit('Close', { code: event?.code, reason: event?.reason })
    }
    ws.onerror = () => isCurrent() && this.emit('Error', undefined)
  }

  send(message: MicdropClientMessage) {
    if (this.isOpen) this.ws?.send(encodeClientMessage(message))
  }

  sendAudio(pcm: Int16Array) {
    if (this.isOpen) this.ws?.send(pcm16ToArrayBuffer(pcm))
  }

  close() {
    const ws = this.ws
    if (!ws) return
    // Forgotten before it closes, so its close event finds nobody to act on
    this.ws = undefined
    if (ws.readyState === 1 || ws.readyState === 0) {
      ws.close()
    }
  }

  private onMessage(data: unknown) {
    if (data instanceof ArrayBuffer) {
      this.emit('Audio', new Int16Array(data), this.assistantSampleRate)
      return
    }
    if (typeof data !== 'string') {
      console.warn(`[MicdropClient] Unknown message type: ${data}`)
      return
    }

    let message
    try {
      message = decodeServerMessage(data)
    } catch (error) {
      console.error('[MicdropClient] Error parsing message:', data, error)
      return
    }
    if (!message) return

    // The audio that follows comes at another rate
    if (message.type === 'SampleRate') {
      this.assistantSampleRate = message.sampleRate
      return
    }
    this.emit('Message', message)
  }
}
