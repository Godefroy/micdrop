import { mulawToPcm16, pcm16ToMulaw } from './g711'
import { callApi, requireOption } from './http'
import {
  MachineDetection,
  parseJson,
  TelephonyTransport,
  TransferOptions,
} from './TelephonyTransport'
import { escapeXml } from './xml'

/** Credentials of a Plivo account, to act on calls through its API */
export interface PlivoCredentials {
  authId: string
  authToken: string
}

export interface PlivoTransportOptions extends Partial<PlivoCredentials> {
  /**
   * Address of the XML that dials the destination of a transfer, as Plivo
   * only transfers a call to an XML it fetches. Given the transfer, it
   * returns the address of a route of your server that answers with
   * {@link plivoTransferXml}.
   */
  transferUrl?: (options: TransferOptions) => string
}

const API = 'https://api.plivo.com/v1'
// How long Plivo takes to play a key, a little more than its tone
const DTMF_KEY_DURATION = 250 // ms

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
   * @param options - Credentials to hang up and transfer with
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
        const format = start.mediaFormat
        if (
          format &&
          (format.encoding !== 'audio/x-mulaw' ||
            Number(format.sampleRate) !== 8000)
        ) {
          this.fail(
            `Plivo streams ${format.encoding} at ${format.sampleRate} Hz, PlivoTransport reads audio/x-mulaw at 8000 Hz: set the contentType of the <Stream>, as plivoStreamXml() does`
          )
          return
        }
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
        this.receiveDtmf(message.dtmf?.digit)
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

  /** Sends the keys over the stream, which Plivo plays on the call */
  async sendDtmf(digits: string) {
    await this.sendDtmfWithPauses(digits, async (keys) => {
      this.sendJson({ event: 'sendDTMF', dtmf: keys })
      await new Promise((resolve) =>
        setTimeout(resolve, keys.length * DTMF_KEY_DURATION)
      )
    })
  }

  /**
   * Transfers the call to the XML at `transferUrl`, which dials the
   * destination and ends the stream
   */
  async transfer(options: TransferOptions) {
    const { authId, authToken, transferUrl } = this.options
    const callId = requireOption(
      this.call.callId,
      'PlivoTransport: the stream has not started, the call is unknown'
    )
    const url = requireOption(
      transferUrl?.(options),
      'PlivoTransport needs transferUrl, a route that answers with plivoTransferXml(), to transfer a call'
    )
    const api = plivoApi({
      authId: requireOption(
        authId,
        'PlivoTransport needs authId and authToken to transfer a call'
      ),
      authToken: requireOption(
        authToken,
        'PlivoTransport needs authId and authToken to transfer a call'
      ),
    })
    await api(
      'Plivo transfer',
      'POST',
      `/Call/${encodeURIComponent(callId)}/`,
      {
        legs: 'aleg',
        aleg_url: url,
        aleg_method: 'POST',
      }
    )
    this.handOff(options.to)
  }

  protected async hangUp() {
    const { authId, authToken } = this.options
    const callId = this.call.callId
    if (!authId || !authToken || !callId) return
    try {
      await plivoApi({ authId, authToken })(
        'Plivo hang up',
        'DELETE',
        `/Call/${encodeURIComponent(callId)}/`
      )
    } catch (error: any) {
      // The call ended already
      if (error?.status !== 404) throw error
    }
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

/** Calls the API of a Plivo account */
function plivoApi({ authId, authToken }: PlivoCredentials) {
  const authorization = `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`
  return (what: string, method: string, path: string, body?: object) =>
    callApi(what, `${API}/Account/${encodeURIComponent(authId)}${path}`, {
      method,
      headers: {
        Authorization: authorization,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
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
  const extra = extraHeaders ? ` extraHeaders="${escapeXml(extraHeaders)}"` : ''
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000"${extra}>${escapeXml(url)}</Stream></Response>`
}

/**
 * Writes the XML that dials the destination of a transfer, for the route
 * `transferUrl` points to
 * @returns The XML document
 */
export function plivoTransferXml({ to, from, timeout }: TransferOptions) {
  const attributes = [
    from ? ` callerId="${escapeXml(from)}"` : '',
    timeout ? ` timeout="${Math.round(timeout)}"` : '',
  ].join('')
  const target = /^sips?:/i.test(to)
    ? `<User>${escapeXml(to)}</User>`
    : `<Number>${escapeXml(to.replace(/^\+/, ''))}</Number>`
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial${attributes}>${target}</Dial></Response>`
}

export interface PlivoCallOptions extends PlivoCredentials {
  /** Number to call, in E.164 format */
  to: string
  /** Number of your account that calls */
  from: string
  /**
   * Address of the XML of the call once picked up, a route of your server
   * that answers with {@link plivoStreamXml}
   */
  answerUrl: string
  /** How long to let the phone ring, in seconds */
  timeout?: number
  /**
   * Detects whether a machine picked up, without holding the call: Plivo
   * posts the result to `machineDetectionUrl`. Hand the request to
   * `TelephonyCalls.plivoMachineDetection()`.
   */
  machineDetection?: boolean
  /** Where Plivo posts the result of the machine detection */
  machineDetectionUrl?: string
}

/**
 * Calls a number, and runs the XML of `answerUrl` once picked up
 * @returns The request UUID of the call, Plivo gives the call UUID to the
 *   answer URL and to the stream
 * @see https://www.plivo.com/docs/voice/api/call/make-a-call
 */
export async function plivoCall(
  options: PlivoCallOptions
): Promise<{ requestId: string }> {
  const { to, from, answerUrl, timeout, machineDetection } = options
  if (machineDetection && !options.machineDetectionUrl) {
    throw new Error(
      'plivoCall: machineDetection needs machineDetectionUrl, where Plivo posts the result'
    )
  }
  const result = await plivoApi(options)(
    'Plivo call creation',
    'POST',
    '/Call/',
    {
      to: to.replace(/^\+/, ''),
      from: from.replace(/^\+/, ''),
      answer_url: answerUrl,
      answer_method: 'POST',
      ...(timeout ? { ring_timeout: Math.round(timeout) } : {}),
      ...(machineDetection
        ? {
            machine_detection: 'true',
            machine_detection_url: options.machineDetectionUrl,
            machine_detection_method: 'POST',
          }
        : {}),
    }
  )
  return { requestId: result?.request_uuid }
}

/**
 * Reads the result of the machine detection of Plivo, as it posts it to the
 * `machine_detection_url`
 * @param params - The fields of the request, parsed from its form body
 */
export function plivoMachineDetection(
  params: Record<string, any> | URLSearchParams
): { callId: string; detection: MachineDetection } | undefined {
  const get = (key: string) =>
    params instanceof URLSearchParams ? params.get(key) : params[key]
  const callId = get('CallUUID')
  const machine = get('Machine')
  if (!callId || machine === undefined || machine === null) return undefined
  const raw = Object.fromEntries(
    params instanceof URLSearchParams ? params : Object.entries(params)
  )
  return {
    callId,
    detection: {
      answeredBy: String(machine) === 'true' ? 'machine' : 'human',
      greetingEnded: false,
      raw,
    },
  }
}
