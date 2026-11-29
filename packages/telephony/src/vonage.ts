import { createSign, randomUUID } from 'node:crypto'
import { callApi, requireOption, sleep } from './http'
import {
  MachineDetection,
  parseJson,
  TelephonyTransport,
  TransferOptions,
  WarmTransferOptions,
  WarmTransferResult,
} from './TelephonyTransport'

// Keys of the headers that carry the call itself, set by vonageConnectNcco()
const CALL_HEADERS = {
  callId: 'micdropCallId',
  from: 'micdropFrom',
  to: 'micdropTo',
  direction: 'micdropDirection',
  ref: 'micdropRef',
} as const

const API = 'https://api.nexmo.com/v1'
const POLL_INTERVAL = 1000 // ms
const DEFAULT_RING_TIMEOUT = 30 // s
const DEFAULT_FALLBACK =
  'Sorry, nobody could take your call. Please call back later.'

/**
 * Calls placed by `vonageCall()`, by the reference their NCCO carries: Vonage
 * gives the call its identifier only once created, after the NCCO is written
 */
const outboundCalls = new Map<string, string>()

/** Credentials of a Vonage application, to act on calls through its API */
export interface VonageCredentials {
  /** ID of the Vonage application */
  applicationId: string
  /** Private key of the application, in PEM format */
  privateKey: string
}

export interface VonageTransportOptions extends Partial<VonageCredentials> {
  /** The rate of the NCCO, read again from the first message */
  sampleRate?: number
  /**
   * Plays to the caller while the person reached in a warm transfer hears
   * the briefing, the address of an audio file. Silence by default.
   */
  holdMusicUrl?: string
  /**
   * Said to the caller when the person reached in a warm transfer hangs up
   * before joining
   */
  transferFallback?: string
}

/**
 * A call from the Vonage Voice API, connected to a WebSocket by the
 * `connect` action of its NCCO, which {@link vonageConnectNcco} writes.
 *
 * Audio travels both ways as binary frames of 16 bits linear PCM, little
 * endian, at the rate of the `content-type` of the NCCO: 16 kHz by default,
 * twice the quality of a regular phone line. The NCCO headers are the
 * parameters of the call.
 *
 * Transfers and keys go through the Voice API, and need the credentials of
 * the application.
 *
 * @see https://developer.vonage.com/en/voice/voice-api/concepts/websockets
 */
export class VonageTransport extends TelephonyTransport {
  private rate: number

  /**
   * @param socket - The socket Vonage opened
   * @param options - The rate of the NCCO, and the credentials of the
   *   application for the transfers and keys
   */
  constructor(
    socket: ConstructorParameters<typeof TelephonyTransport>[0],
    private options: VonageTransportOptions = {}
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
        if (contentType && !/^audio\/l16/i.test(contentType)) {
          this.fail(
            `Vonage streams ${contentType}, VonageTransport reads audio/l16: set the content-type of the NCCO, as vonageConnectNcco() does`
          )
          return
        }
        const rate = /rate=(\d+)/.exec(contentType ?? '')?.[1]
        if (rate) this.rate = Number(rate)
        const ref = headers[CALL_HEADERS.ref]
        const call = {
          callId: headers[CALL_HEADERS.callId] ?? outboundCalls.get(ref),
          from: headers[CALL_HEADERS.from],
          to: headers[CALL_HEADERS.to],
          direction: headers[CALL_HEADERS.direction],
        }
        if (ref) outboundCalls.delete(ref)
        for (const key of Object.values(CALL_HEADERS)) delete headers[key]
        delete headers.reconnect_attempt
        this.startStream(call, headers)
        break
      }
      case 'websocket:notify':
        this.markPlayed(message.payload?.micdropMark)
        break
      case 'websocket:dtmf':
        this.receiveDtmf(message.digit)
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

  /** Sends the keys with the Voice API, or in the audio without credentials */
  async sendDtmf(digits: string) {
    if (!this.options.applicationId || !this.options.privateKey) {
      return super.sendDtmf(digits)
    }
    const callId = this.requireCallId()
    await this.sendDtmfWithPauses(digits, (keys) =>
      this.api('send DTMF').request(
        'Vonage DTMF',
        'PUT',
        `/calls/${encodeURIComponent(callId)}/dtmf`,
        { digits: keys }
      )
    )
  }

  /**
   * Moves the call to an NCCO that connects it to the number. `from`
   * defaults to the number of your account on the call.
   */
  async transfer({ to, from, timeout }: TransferOptions) {
    const api = this.api('transfer the call')
    const callId = this.requireCallId()
    const callerId = requireOption(
      from ?? this.ownNumber,
      'VonageTransport: set `from` to transfer the call'
    )
    await api.transfer(callId, [
      {
        action: 'connect',
        from: vonageNumber(callerId),
        ...(timeout ? { timeout: Math.round(timeout) } : {}),
        endpoint: [vonageEndpoint(to)],
      },
    ])
    this.handOff(to)
  }

  /**
   * Calls the person with the briefing and a named conversation, then moves
   * the caller into it once they picked up. The person joins right after the
   * briefing.
   *
   * `from` defaults to the number of your account on the call.
   */
  async warmTransfer({
    to,
    from,
    timeout = DEFAULT_RING_TIMEOUT,
    briefing,
  }: WarmTransferOptions): Promise<WarmTransferResult> {
    const api = this.api('make a warm transfer')
    const callId = this.requireCallId()
    const callerId = requireOption(
      from ?? this.ownNumber,
      'VonageTransport: set `from` to make a warm transfer'
    )
    const room = `micdrop-${callId}`
    const person = await api.request('Vonage call creation', 'POST', '/calls', {
      to: [vonageEndpoint(to)],
      from: { type: 'phone', number: vonageNumber(callerId) },
      ringing_timer: Math.round(timeout),
      ncco: [
        ...(briefing ? [{ action: 'talk', text: briefing }] : []),
        {
          action: 'conversation',
          name: room,
          startOnEnter: true,
          endOnExit: true,
        },
      ],
    })

    // Wait for the person to pick up, or for the call to fail
    const deadline = Date.now() + (timeout + 15) * 1000
    let status: string = person?.status ?? 'started'
    while (Date.now() < deadline && isRinging(status)) {
      await sleep(POLL_INTERVAL)
      status = (await api.getCall(person.uuid)).status
    }
    if (status !== 'answered') {
      if (isRinging(status)) await api.hangUp(person.uuid).catch(() => {})
      return { transferred: false, reason: transferFailure(status) }
    }

    const { holdMusicUrl } = this.options
    await api.transfer(callId, [
      {
        action: 'conversation',
        name: room,
        startOnEnter: false,
        endOnExit: true,
        ...(holdMusicUrl ? { musicOnHoldUrl: [holdMusicUrl] } : {}),
      },
    ])
    this.handOff(to)
    this.rescueIfAbandoned(api, callId, person.uuid)
    return { transferred: true }
  }

  /**
   * Tells the caller nobody is there when the person hangs up during the
   * briefing: had they joined, their leaving would have ended the call
   */
  private async rescueIfAbandoned(
    api: VonageApi,
    callId: string,
    personId: string
  ) {
    const deadline = Date.now() + 5 * 60 * 1000
    try {
      while (Date.now() < deadline) {
        await sleep(POLL_INTERVAL * 2)
        if ((await api.getCall(personId)).status === 'answered') continue
        await sleep(3000)
        if ((await api.getCall(callId)).status !== 'answered') return
        this.log(
          'The person left before joining, the caller hears the fallback'
        )
        await api.transfer(callId, [
          {
            action: 'talk',
            text: this.options.transferFallback ?? DEFAULT_FALLBACK,
          },
        ])
        return
      }
    } catch (error) {
      console.error('[VonageTransport] Watching the transfer failed:', error)
    }
  }

  private requireCallId(): string {
    return requireOption(
      this.call.callId,
      'VonageTransport: the call is unknown, pass the answer webhook call to vonageConnectNcco() or place it with vonageCall()'
    )
  }

  private api(action: string): VonageApi {
    const message = `VonageTransport needs applicationId and privateKey to ${action}`
    return new VonageApi({
      applicationId: requireOption(this.options.applicationId, message),
      privateKey: requireOption(this.options.privateKey, message),
    })
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

/** The calls of a Vonage application, through the Voice API */
class VonageApi {
  constructor(private credentials: VonageCredentials) {}

  request(what: string, method: string, path: string, body?: object) {
    return callApi(what, `${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${vonageJwt(this.credentials)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  }

  getCall(uuid: string) {
    return this.request(
      'Vonage call fetch',
      'GET',
      `/calls/${encodeURIComponent(uuid)}`
    )
  }

  transfer(uuid: string, ncco: object[]) {
    return this.request(
      'Vonage transfer',
      'PUT',
      `/calls/${encodeURIComponent(uuid)}`,
      { action: 'transfer', destination: { type: 'ncco', ncco } }
    )
  }

  hangUp(uuid: string) {
    return this.request(
      'Vonage hang up',
      'PUT',
      `/calls/${encodeURIComponent(uuid)}`,
      { action: 'hangup' }
    )
  }
}

function isRinging(status: string) {
  return status === 'started' || status === 'ringing'
}

function transferFailure(status: string) {
  switch (status) {
    case 'busy':
    case 'rejected':
      return 'busy'
    case 'timeout':
    case 'unanswered':
    case 'cancelled':
    case 'started':
    case 'ringing':
      return 'no-answer'
    case 'machine':
      return 'voicemail'
    case 'completed':
      return 'hung-up'
    default:
      return 'failed'
  }
}

/** A number as Vonage writes it, digits only */
function vonageNumber(number: string): string {
  return number.replace(/^\+/, '')
}

function vonageEndpoint(to: string) {
  return /^sips?:/i.test(to)
    ? { type: 'sip', uri: to }
    : { type: 'phone', number: vonageNumber(to) }
}

/**
 * Signs the token the Voice API takes, valid 5 minutes
 * @see https://developer.vonage.com/en/getting-started/concepts/authentication
 */
export function vonageJwt({ applicationId, privateKey }: VonageCredentials) {
  const now = Math.floor(Date.now() / 1000)
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    application_id: applicationId,
    iat: now,
    nbf: now - 10,
    exp: now + 300,
    jti: randomUUID(),
  })}`
  const signature = createSign('RSA-SHA256')
    .update(unsigned)
    .sign(privateKey.replace(/\\n/g, '\n'))
    .toString('base64url')
  return `${unsigned}.${signature}`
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

export interface VonageCallOptions
  extends VonageCredentials, Omit<VonageConnectOptions, 'call'> {
  /** Number to call, in E.164 format, or a SIP URI */
  to: string
  /** Number of your application that calls */
  from: string
  /** How long to let the phone ring, in seconds, 30 by default */
  timeout?: number
  /**
   * Detects whether a person or a machine picked up, and when the beep of a
   * machine sounds. Vonage posts the result to `eventUrl`: hand it to
   * `TelephonyCalls.vonageEvent()`.
   */
  machineDetection?: boolean
}

/**
 * Calls a number, and streams the call to a Micdrop server once picked up.
 *
 * The transport learns the identifier of the call from this function, so the
 * WebSocket has to land on the same process.
 *
 * @returns The UUID of the call, which the transport gets as `call.callId`
 * @see https://developer.vonage.com/en/api/voice#createCall
 */
export async function vonageCall(
  options: VonageCallOptions
): Promise<{ callId: string }> {
  const { to, from, timeout, machineDetection, eventUrl } = options
  if (machineDetection && !eventUrl) {
    throw new Error(
      'vonageCall: machineDetection needs eventUrl, where Vonage posts the result'
    )
  }
  const ref = randomUUID()
  const ncco = vonageConnectNcco({ ...options, call: { from, to } })
  const headers = (ncco[0] as any).endpoint[0].headers
  headers[CALL_HEADERS.direction] = 'outbound'
  headers[CALL_HEADERS.ref] = ref
  const call = await new VonageApi(options).request(
    'Vonage call creation',
    'POST',
    '/calls',
    {
      to: [vonageEndpoint(to)],
      from: { type: 'phone', number: vonageNumber(from) },
      ncco,
      ...(timeout ? { ringing_timer: Math.round(timeout) } : {}),
      ...(eventUrl ? { event_url: [eventUrl] } : {}),
      ...(machineDetection
        ? {
            advanced_machine_detection: {
              behavior: 'continue',
              mode: 'detect_beep',
            },
          }
        : {}),
    }
  )
  const callId: string | undefined = call?.uuid
  if (!callId) throw new Error('Vonage returned no uuid for the call')
  outboundCalls.set(ref, callId)
  setTimeout(() => outboundCalls.delete(ref), 10 * 60 * 1000).unref?.()
  return { callId }
}

/**
 * Reads a result of the machine detection of Vonage from an event
 * @param body - The JSON body Vonage posted to the event URL
 */
export function vonageMachineDetection(
  body: any
): { callId: string; detection: MachineDetection } | undefined {
  const callId = body?.call_uuid ?? body?.uuid
  const status = body?.status
  if (!callId || (status !== 'human' && status !== 'machine')) return undefined
  const subState = body?.sub_state
  if (subState === 'fax') {
    return {
      callId,
      detection: { answeredBy: 'fax', greetingEnded: false, raw: body },
    }
  }
  return {
    callId,
    detection: {
      answeredBy: status,
      greetingEnded: subState === 'beep_start' || subState === 'beep_timeout',
      raw: body,
    },
  }
}
