import { alawToPcm16, mulawToPcm16, pcm16ToAlaw, pcm16ToMulaw } from './g711'
import { callApi, requireOption } from './http'
import {
  MachineDetection,
  parseJson,
  TelephonyTransport,
  TransferOptions,
  WarmTransferFailure,
  WarmTransferOptions,
  WarmTransferResult,
} from './TelephonyTransport'

export type TelnyxCodec = 'PCMU' | 'PCMA'

export interface TelnyxTransportOptions {
  /**
   * Codec of the stream, both ways, `PCMU` by default. It has to match the
   * `stream_codec` and `stream_bidirectional_codec` of the call.
   */
  codec?: TelnyxCodec
  /**
   * API key, to hang up when the assistant ends the call, transfer it and
   * send keys. Telnyx keeps a call going when its stream closes, so without
   * it the call stays on the line until the caller hangs up.
   */
  apiKey?: string
  /**
   * Call Control application that dials the person of a warm transfer. Its
   * webhooks have to reach `TelephonyCalls.telnyxWebhook()`.
   */
  connectionId?: string
  /**
   * Voice that speaks the briefing of a warm transfer, as Telnyx names it,
   * `AWS.Polly.Joanna-Neural` by default
   */
  briefingVoice?: string
  /** Language of the briefing, such as `en-US` */
  briefingLanguage?: string
}

const API = 'https://api.telnyx.com/v2'
const DEFAULT_VOICE = 'AWS.Polly.Joanna-Neural'
const DEFAULT_RING_TIMEOUT = 30 // s
// Keys of the client state that belong to this package, kept out of the params
const OUTBOUND_KEY = 'micdropOutbound'
const TRANSFER_KEY = 'micdropTransferOf'

/** A Call Control event, as Telnyx posts it to the webhook of an application */
export interface TelnyxEvent {
  event_type: string
  payload: {
    call_control_id: string
    client_state?: string
    result?: string
    hangup_cause?: string
    [key: string]: any
  }
}

/** The warm transfer under way, waiting for the events of the person called */
interface PendingTransfer {
  personId: string
  briefing?: string
  resolve: (result: WarmTransferResult) => void
  reject: (error: Error) => void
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
  private pendingTransfer?: PendingTransfer
  // Events of a transfer that came before Telnyx answered the dial
  private earlyTransferEvents: TelnyxEvent[] = []

  /**
   * @param socket - The socket Telnyx opened
   * @param options - Codec of the stream, and what Call Control needs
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
        const format = start.media_format ?? {}
        const { encoding } = format
        if (encoding === 'PCMU' || encoding === 'PCMA') {
          this.codec = encoding
        } else if (encoding) {
          this.fail(
            `Telnyx streams ${encoding}, TelnyxTransport reads PCMU or PCMA: set stream_codec and stream_bidirectional_codec, as telnyxStreamOptions() does`
          )
          return
        }
        if (format.sample_rate && Number(format.sample_rate) !== 8000) {
          this.fail(
            `Telnyx streams at ${format.sample_rate} Hz, TelnyxTransport reads 8000 Hz: leave stream_bidirectional_sampling_rate at 8000`
          )
          return
        }
        const { params, outbound } = readParams(start)
        this.startStream(
          {
            callId: start.call_control_id,
            streamId: message.stream_id,
            from: start.from,
            to: start.to,
            ...(outbound ? { direction: 'outbound' as const } : {}),
          },
          params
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
        this.receiveDtmf(message.dtmf?.digit)
        break
      case 'error':
        this.logger.error('Telnyx error', { payload: message.payload })
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    const bytes = this.codec === 'PCMA' ? pcm16ToAlaw(pcm) : pcm16ToMulaw(pcm)
    this.sendJson({
      event: 'media',
      media: { payload: bytes.toString('base64') },
    })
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
    await this.action('hang up', callId, 'hangup', {})
  }

  /** Sends the keys with Call Control, or in the audio without an API key */
  async sendDtmf(digits: string) {
    if (!this.options.apiKey) return super.sendDtmf(digits)
    await this.action('send DTMF', this.requireCallId(), 'send_dtmf', {
      digits,
    })
  }

  /**
   * Transfers the call with Call Control, then stops the stream. `from`
   * defaults to the number the call was made to.
   */
  async transfer({ to, from, timeout }: TransferOptions) {
    const callId = this.requireCallId()
    await this.action('transfer the call', callId, 'transfer', {
      to,
      ...(from ? { from } : {}),
      ...(timeout ? { timeout_secs: Math.round(timeout) } : {}),
    })
    await this.stopStreaming(callId)
    this.handOff(to)
  }

  /**
   * Dials the person, speaks the briefing to them once they pick up, then
   * bridges the caller to them. Telnyx reports each step to the webhook of
   * the application only, so its events have to reach
   * `TelephonyCalls.telnyxWebhook()`.
   *
   * `from` defaults to the number of your account on the call.
   */
  async warmTransfer({
    to,
    from,
    timeout = DEFAULT_RING_TIMEOUT,
    briefing,
  }: WarmTransferOptions): Promise<WarmTransferResult> {
    const callId = this.requireCallId()
    const connectionId = requireOption(
      this.options.connectionId,
      'TelnyxTransport needs connectionId, the Call Control application that dials, to make a warm transfer'
    )
    const callerId = requireOption(
      from ?? this.ownNumber,
      'TelnyxTransport: set `from` to make a warm transfer'
    )
    if (this.pendingTransfer) {
      throw new Error('TelnyxTransport: a warm transfer is already under way')
    }
    this.earlyTransferEvents = []
    const response = await callApi(
      'Telnyx dial',
      `${API}/calls`,
      this.request({
        connection_id: connectionId,
        to,
        from: callerId,
        timeout_secs: Math.round(timeout),
        link_to: callId,
        client_state: encodeState({ [TRANSFER_KEY]: callId }),
      })
    )
    const personId: string = response?.data?.call_control_id
    if (!personId) throw new Error('Telnyx dial returned no call_control_id')

    // Telnyx reports the answer within the timeout, or the end of the call
    const result = await new Promise<WarmTransferResult>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pendingTransfer = undefined
          this.action('hang up', personId, 'hangup', {}).catch(() => {})
          reject(
            new Error(
              'TelnyxTransport: no event of the transfer reached the transport. Hand the webhooks of the application to TelephonyCalls.telnyxWebhook()'
            )
          )
        },
        (timeout + 60) * 1000
      )
      this.pendingTransfer = {
        personId,
        briefing,
        resolve: (result) => {
          clearTimeout(timer)
          this.pendingTransfer = undefined
          resolve(result)
        },
        reject: (error) => {
          clearTimeout(timer)
          this.pendingTransfer = undefined
          reject(error)
        },
      }
      const early = this.earlyTransferEvents
      this.earlyTransferEvents = []
      for (const event of early) this.receiveTelnyxEvent(event)
    })
    if (result.transferred) this.handOff(to)
    return result
  }

  /**
   * Takes a Call Control event about the person of a warm transfer, which
   * `TelephonyCalls.telnyxWebhook()` routes here
   */
  receiveTelnyxEvent(event: TelnyxEvent) {
    const transfer = this.pendingTransfer
    if (!transfer) {
      // The webhook can beat the answer of the dial
      this.earlyTransferEvents.push(event)
      return
    }
    if (event.payload?.call_control_id !== transfer.personId) return
    const step = async () => {
      switch (event.event_type) {
        case 'call.answered':
          if (transfer.briefing) {
            await this.action(
              'speak the briefing',
              transfer.personId,
              'speak',
              {
                payload: transfer.briefing,
                voice: this.options.briefingVoice ?? DEFAULT_VOICE,
                ...(this.options.briefingLanguage
                  ? { language: this.options.briefingLanguage }
                  : {}),
              }
            )
          } else {
            await this.bridgeTo(transfer)
          }
          break
        case 'call.speak.ended':
          await this.bridgeTo(transfer)
          break
        case 'call.hangup':
          transfer.resolve({
            transferred: false,
            reason: hangupReason(event.payload.hangup_cause),
          })
          break
      }
    }
    step().catch((error) => transfer.reject(error))
  }

  private async bridgeTo(transfer: PendingTransfer) {
    const callId = this.requireCallId()
    await this.stopStreaming(callId)
    await this.action('bridge the transfer', callId, 'bridge', {
      call_control_id: transfer.personId,
    })
    transfer.resolve({ transferred: true })
  }

  private async stopStreaming(callId: string) {
    await this.action('stop the stream', callId, 'streaming_stop', {
      ...(this.call.streamId ? { stream_id: this.call.streamId } : {}),
    }).catch((error) =>
      this.logger.warn('Stopping the stream failed', { error })
    )
  }

  private requireCallId(): string {
    return requireOption(
      this.call.callId,
      'TelnyxTransport: the stream has not started, the call is unknown'
    )
  }

  private action(what: string, callId: string, name: string, body: object) {
    return callApi(
      `Telnyx ${what}`,
      `${API}/calls/${encodeURIComponent(callId)}/actions/${name}`,
      this.request(body, what)
    )
  }

  private request(body: object, what = 'act on the call'): RequestInit {
    const apiKey = requireOption(
      this.options.apiKey,
      `TelnyxTransport needs apiKey to ${what}`
    )
    return {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

function hangupReason(cause?: string): WarmTransferFailure {
  switch (cause) {
    case 'user_busy':
    case 'busy':
    case 'call_rejected':
      return 'busy'
    case 'timeout':
    case 'no_answer':
    case 'originator_cancel':
      return 'no-answer'
    case 'normal_clearing':
      return 'hung-up'
    default:
      return 'failed'
  }
}

function encodeState(state: object): string {
  return Buffer.from(JSON.stringify(state)).toString('base64')
}

/** Reads a client state this package or the application wrote */
export function decodeTelnyxState(state: unknown): Record<string, any> {
  if (typeof state !== 'string') return {}
  try {
    const value = JSON.parse(Buffer.from(state, 'base64').toString())
    return value && typeof value === 'object' ? value : {}
  } catch {
    // A client state the application wrote for itself
    return {}
  }
}

/** The parameters of the call, from its client state or custom parameters */
function readParams(start: any): { params: any; outbound: boolean } {
  const params: Record<string, any> = {}
  const custom = start.custom_parameters
  if (Array.isArray(custom)) {
    for (const { name, value } of custom) params[name] = value
  } else if (custom && typeof custom === 'object') {
    Object.assign(params, custom)
  }
  Object.assign(params, decodeTelnyxState(start.client_state))
  const outbound = !!params[OUTBOUND_KEY]
  delete params[OUTBOUND_KEY]
  return { params, outbound }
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
    ...(parameters ? { client_state: encodeState(parameters) } : {}),
  }
}

export interface TelnyxCallOptions extends TelnyxStreamOptions {
  /** API key of the account */
  apiKey: string
  /** Call Control application that places the call */
  connectionId: string
  /** Number to call, in E.164 format, or a SIP URI */
  to: string
  /** Number of your account that calls */
  from: string
  /** How long to let the phone ring, in seconds, 30 by default */
  timeout?: number
  /**
   * Detects whether a person or a machine picked up, `greeting_end` to also
   * hear when the greeting of a machine ends. Telnyx posts the result to the
   * webhook of the application: hand it to `TelephonyCalls.telnyxWebhook()`.
   */
  machineDetection?: boolean | 'detect' | 'greeting_end' | 'premium'
}

/**
 * Calls a number, and streams the call to a Micdrop server once picked up
 * @returns The Call Control ID of the call, which the transport gets as
 *   `call.callId`
 * @see https://developers.telnyx.com/api-reference/call-commands/dial
 */
export async function telnyxCall(
  options: TelnyxCallOptions
): Promise<{ callId: string }> {
  const { apiKey, connectionId, to, from, timeout, machineDetection } = options
  const detection =
    machineDetection === true ? 'greeting_end' : machineDetection || undefined
  const response = await callApi('Telnyx dial', `${API}/calls`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      connection_id: connectionId,
      to,
      from,
      ...(timeout ? { timeout_secs: Math.round(timeout) } : {}),
      ...(detection ? { answering_machine_detection: detection } : {}),
      ...telnyxStreamOptions({
        ...options,
        parameters: { ...options.parameters, [OUTBOUND_KEY]: true },
      }),
    }),
  })
  const callId = response?.data?.call_control_id
  if (!callId) throw new Error('Telnyx dial returned no call_control_id')
  return { callId }
}

/**
 * Reads a result of the machine detection of Telnyx from a webhook event
 * @param body - The JSON body of the webhook
 */
export function telnyxMachineDetection(
  body: any
): { callId: string; detection: MachineDetection } | undefined {
  const data = body?.data ?? body
  const type: string | undefined = data?.event_type
  const payload = data?.payload
  if (!type || !payload?.call_control_id) return undefined
  const result: string | undefined = payload.result
  const callId: string = payload.call_control_id
  const detection = (
    answeredBy: MachineDetection['answeredBy'],
    greetingEnded = false
  ) => ({ callId, detection: { answeredBy, greetingEnded, raw: data } })

  switch (type) {
    case 'call.machine.detection.ended':
      if (result === 'human') return detection('human')
      if (result === 'machine') return detection('machine')
      return detection('unknown')
    case 'call.machine.premium.detection.ended':
      if (result === 'human_residence' || result === 'human_business') {
        return detection('human')
      }
      if (result === 'machine') return detection('machine')
      if (result === 'fax_detected') return detection('fax')
      return detection('unknown')
    case 'call.machine.greeting.ended':
    case 'call.machine.premium.greeting.ended':
      return detection('unknown', true)
    default:
      return undefined
  }
}

/**
 * Reads the call a webhook event belongs to: the call itself, or the call a
 * warm transfer was dialing the person for
 * @param body - The JSON body of the webhook
 */
export function telnyxEventTarget(
  body: any
): { callId: string; event: TelnyxEvent; transfer: boolean } | undefined {
  const event = body?.data ?? body
  const callId = event?.payload?.call_control_id
  if (!event?.event_type || !callId) return undefined
  const transferOf = decodeTelnyxState(event.payload.client_state)[TRANSFER_KEY]
  return transferOf
    ? { callId: transferOf, event, transfer: true }
    : { callId, event, transfer: false }
}
