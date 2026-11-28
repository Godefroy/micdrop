import { parseJson, TelephonyTransport } from './TelephonyTransport'

// Keys of the headers that carry the call itself, set by vonageConnectNcco()
const CALL_HEADERS = {
  callId: 'micdropCallId',
  from: 'micdropFrom',
  to: 'micdropTo',
} as const

/**
 * A call from the Vonage Voice API, connected to a WebSocket by the
 * `connect` action of its NCCO, which {@link vonageConnectNcco} writes.
 *
 * Audio travels both ways as binary frames of 16 bits linear PCM, little
 * endian, at the rate of the `content-type` of the NCCO: 16 kHz by default,
 * twice the quality of a regular phone line. The NCCO headers are the
 * parameters of the call.
 *
 * @see https://developer.vonage.com/en/voice/voice-api/concepts/websockets
 */
export class VonageTransport extends TelephonyTransport {
  private rate: number

  /**
   * @param socket - The socket Vonage opened
   * @param options - The rate of the NCCO, read again from the first message
   */
  constructor(
    socket: ConstructorParameters<typeof TelephonyTransport>[0],
    options: { sampleRate?: number } = {}
  ) {
    super(socket)
    this.rate = options.sampleRate ?? 16000
  }

  protected get lineRate() {
    return this.rate
  }

  protected onProviderMessage(data: Buffer, isBinary: boolean) {
    if (isBinary) {
      this.receiveAudio(data)
      return
    }
    const message = parseJson(data)
    switch (message?.event) {
      case 'websocket:connected': {
        const { event, 'content-type': contentType, ...headers } = message
        const rate = /rate=(\d+)/.exec(contentType ?? '')?.[1]
        if (rate) this.rate = Number(rate)
        const call = {
          callId: headers[CALL_HEADERS.callId],
          from: headers[CALL_HEADERS.from],
          to: headers[CALL_HEADERS.to],
        }
        for (const key of Object.values(CALL_HEADERS)) delete headers[key]
        delete headers.reconnect_attempt
        this.startStream(call, headers)
        break
      }
      case 'websocket:notify':
        this.markPlayed(message.payload?.micdropMark)
        break
      case 'websocket:dtmf':
        this.receiveDtmf(String(message.digit))
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    if (this.isOpen) this.socket.send(pcm)
  }

  protected writeClear() {
    this.sendJson({ action: 'clear' })
  }

  protected writeMark(name: string) {
    this.sendJson({ action: 'notify', payload: { micdropMark: name } })
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

export interface VonageConnectOptions {
  /** Address of the WebSocket that runs the call */
  url: string
  /** Parameters of the call, which `waitForParams` hands back */
  parameters?: Record<string, string | number | boolean>
  /**
   * The call, as the answer webhook describes it (`uuid`, `from`, `to`), so
   * the transport knows which call it carries
   */
  call?: { uuid?: string; from?: string; to?: string }
  /** Rate of the audio, 16000 by default */
  sampleRate?: 8000 | 16000 | 24000
  /** Where Vonage sends the events of the WebSocket leg */
  eventUrl?: string
}

/**
 * Writes the NCCO that connects a call to a Micdrop server, to answer the
 * answer webhook of a Vonage application with
 * @returns The NCCO, to send as JSON
 */
export function vonageConnectNcco({
  url,
  parameters = {},
  call,
  sampleRate = 16000,
  eventUrl,
}: VonageConnectOptions): object[] {
  const headers: Record<string, string | number | boolean> = { ...parameters }
  if (call?.uuid) headers[CALL_HEADERS.callId] = call.uuid
  if (call?.from) headers[CALL_HEADERS.from] = call.from
  if (call?.to) headers[CALL_HEADERS.to] = call.to
  return [
    {
      action: 'connect',
      ...(eventUrl ? { eventUrl: [eventUrl] } : {}),
      endpoint: [
        {
          type: 'websocket',
          uri: url,
          'content-type': `audio/l16;rate=${sampleRate}`,
          headers,
        },
      ],
    },
  ]
}
