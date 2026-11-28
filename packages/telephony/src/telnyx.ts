import { alawToPcm16, mulawToPcm16, pcm16ToAlaw, pcm16ToMulaw } from './g711'
import { parseJson, TelephonyTransport } from './TelephonyTransport'

export type TelnyxCodec = 'PCMU' | 'PCMA'

export interface TelnyxTransportOptions {
  /**
   * Codec of the stream, both ways, `PCMU` by default. It has to match the
   * `stream_codec` and `stream_bidirectional_codec` of the call.
   */
  codec?: TelnyxCodec
  /**
   * API key, to hang up when the assistant ends the call. Telnyx keeps a
   * call going when its stream closes, so without it the call stays on the
   * line until the caller hangs up.
   */
  apiKey?: string
}

/**
 * A call from Telnyx, streamed with bidirectional RTP media streaming.
 *
 * The call is answered with Call Control, with the stream options that
 * {@link telnyxStreamOptions} writes, and Telnyx opens the WebSocket. The
 * caller comes in G.711 at 8 kHz and the assistant goes back the same way.
 * The parameters of the call travel in its `client_state`.
 *
 * @see https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming
 */
export class TelnyxTransport extends TelephonyTransport {
  private codec: TelnyxCodec

  /**
   * @param socket - The socket Telnyx opened
   * @param options - Codec of the stream and key to hang up with
   */
  constructor(
    socket: ConstructorParameters<typeof TelephonyTransport>[0],
    private options: TelnyxTransportOptions = {}
  ) {
    super(socket)
    this.codec = options.codec ?? 'PCMU'
  }

  protected get lineRate() {
    return 8000
  }

  protected onProviderMessage(data: Buffer) {
    const message = parseJson(data)
    switch (message?.event) {
      case 'start': {
        const start = message.start ?? {}
        const encoding = start.media_format?.encoding
        if (encoding === 'PCMU' || encoding === 'PCMA') this.codec = encoding
        this.startStream(
          {
            callId: start.call_control_id,
            streamId: message.stream_id,
            from: start.from,
            to: start.to,
          },
          readParams(start)
        )
        break
      }
      case 'media': {
        if (message.media?.track && message.media.track !== 'inbound') return
        const bytes = Buffer.from(message.media?.payload ?? '', 'base64')
        this.receiveAudio(
          this.codec === 'PCMA' ? alawToPcm16(bytes) : mulawToPcm16(bytes)
        )
        break
      }
      case 'mark':
        this.markPlayed(message.mark?.name)
        break
      case 'dtmf':
        this.receiveDtmf(String(message.dtmf?.digit))
        break
      case 'error':
        this.log('Telnyx error:', message.payload)
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    const bytes = this.codec === 'PCMA' ? pcm16ToAlaw(pcm) : pcm16ToMulaw(pcm)
    this.sendJson({ event: 'media', media: { payload: bytes.toString('base64') } })
  }

  protected writeClear() {
    this.sendJson({ event: 'clear' })
  }

  protected writeMark(name: string) {
    this.sendJson({ event: 'mark', mark: { name } })
  }

  protected async hangUp() {
    const { apiKey } = this.options
    const callId = this.call.callId
    if (!apiKey || !callId) return
    const response = await fetch(
      `https://api.telnyx.com/v2/calls/${encodeURIComponent(callId)}/actions/hangup`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      }
    )
    if (!response.ok) {
      throw new Error(`Telnyx answered ${response.status} to the hang up`)
    }
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

/** The parameters of the call, from its client state or custom parameters */
function readParams(start: any): any {
  const params: Record<string, any> = {}
  const custom = start.custom_parameters
  if (Array.isArray(custom)) {
    for (const { name, value } of custom) params[name] = value
  } else if (custom && typeof custom === 'object') {
    Object.assign(params, custom)
  }
  if (typeof start.client_state === 'string') {
    try {
      const state = JSON.parse(
        Buffer.from(start.client_state, 'base64').toString()
      )
      if (state && typeof state === 'object') Object.assign(params, state)
    } catch {
      // A client state the application wrote for itself
    }
  }
  return params
}

export interface TelnyxStreamOptions {
  /** Address of the WebSocket that runs the call */
  url: string
  /** Parameters of the call, which `waitForParams` hands back */
  parameters?: Record<string, unknown>
  /** Codec of the stream, both ways, `PCMU` by default */
  codec?: TelnyxCodec
}

/**
 * Writes the stream options of a Call Control `answer`, `dial` or
 * `streaming_start` command, to merge into its body
 * @returns The fields to send to Telnyx
 */
export function telnyxStreamOptions({
  url,
  parameters,
  codec = 'PCMU',
}: TelnyxStreamOptions) {
  return {
    stream_url: url,
    stream_track: 'inbound_track',
    stream_codec: codec,
    stream_bidirectional_mode: 'rtp',
    stream_bidirectional_codec: codec,
    ...(parameters
      ? {
          client_state: Buffer.from(JSON.stringify(parameters)).toString(
            'base64'
          ),
        }
      : {}),
  }
}
