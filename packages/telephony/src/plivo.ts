import { mulawToPcm16, pcm16ToMulaw } from './g711'
import { escapeXml } from './xml'
import { parseJson, TelephonyTransport } from './TelephonyTransport'

export interface PlivoTransportOptions {
  /**
   * Credentials of the account, to hang up through the API when the assistant
   * ends the call, whatever the XML says after the stream
   */
  authId?: string
  authToken?: string
}

/**
 * A call from Plivo, over a bidirectional audio stream.
 *
 * Plivo opens the WebSocket when the call reaches the `<Stream>` of its XML,
 * which {@link plivoStreamXml} writes. The caller comes in μ-law at 8 kHz, and
 * the assistant goes back the same way. The extra headers of the stream are
 * the parameters of the call.
 *
 * @see https://www.plivo.com/docs/voice-agents/audio-streaming/concepts/audio-streaming-reference
 */
export class PlivoTransport extends TelephonyTransport {
  /**
   * @param socket - The socket Plivo opened
   * @param options - Credentials to hang up with
   */
  constructor(
    socket: ConstructorParameters<typeof TelephonyTransport>[0],
    private options: PlivoTransportOptions = {}
  ) {
    super(socket)
  }

  protected get lineRate() {
    return 8000
  }

  protected onProviderMessage(data: Buffer) {
    const message = parseJson(data)
    switch (message?.event) {
      case 'start': {
        const start = message.start ?? {}
        this.startStream(
          {
            callId: start.callId,
            streamId: start.streamId,
            from: start.from,
            to: start.to,
          },
          parseExtraHeaders(message.extra_headers)
        )
        break
      }
      case 'media':
        if (message.media?.track && message.media.track !== 'inbound') return
        this.receiveAudio(
          mulawToPcm16(Buffer.from(message.media?.payload ?? '', 'base64'))
        )
        break
      case 'playedStream':
        this.markPlayed(message.name)
        break
      case 'dtmf':
        this.receiveDtmf(String(message.dtmf?.digit))
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    this.sendJson({
      event: 'playAudio',
      media: {
        contentType: 'audio/x-mulaw',
        sampleRate: 8000,
        payload: pcm16ToMulaw(pcm).toString('base64'),
      },
    })
  }

  protected writeClear() {
    this.sendJson({ event: 'clearAudio', streamId: this.call.streamId })
  }

  protected writeMark(name: string) {
    this.sendJson({ event: 'checkpoint', streamId: this.call.streamId, name })
  }

  protected async hangUp() {
    const { authId, authToken } = this.options
    const callId = this.call.callId
    if (!authId || !authToken || !callId) return
    const credentials = Buffer.from(`${authId}:${authToken}`).toString('base64')
    const response = await fetch(
      `https://api.plivo.com/v1/Account/${encodeURIComponent(authId)}/Call/${encodeURIComponent(callId)}/`,
      { method: 'DELETE', headers: { Authorization: `Basic ${credentials}` } }
    )
    if (!response.ok && response.status !== 404) {
      throw new Error(`Plivo answered ${response.status} to the hang up`)
    }
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

/** Reads `key=value` pairs, separated by `;` or `,` */
function parseExtraHeaders(headers: unknown): Record<string, string> {
  const params: Record<string, string> = {}
  if (typeof headers !== 'string') return params
  for (const pair of headers.split(/[;,]/)) {
    const index = pair.indexOf('=')
    if (index <= 0) continue
    params[pair.substring(0, index).trim()] = pair.substring(index + 1).trim()
  }
  return params
}

export interface PlivoStreamOptions {
  /** Address of the WebSocket that runs the call */
  url: string
  /**
   * Parameters of the call, which `waitForParams` hands back. Plivo only
   * takes letters and digits in them, 512 bytes at most.
   */
  parameters?: Record<string, string | number>
}

/**
 * Writes the XML that connects a call to a Micdrop server, to answer the
 * answer URL of a Plivo application with
 * @returns The XML document
 */
export function plivoStreamXml({ url, parameters = {} }: PlivoStreamOptions) {
  const extraHeaders = Object.entries(parameters)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')
  const extra = extraHeaders
    ? ` extraHeaders="${escapeXml(extraHeaders)}"`
    : ''
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000"${extra}>${escapeXml(url)}</Stream></Response>`
}
